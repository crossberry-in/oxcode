/**
 * Minimal Model Context Protocol (MCP) client for the Streamable HTTP transport.
 * https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http
 *
 * Only what a chat app needs is implemented: the initialize handshake (with session ids),
 * `tools/list` (paginated) and `tools/call`. Every message is a JSON-RPC 2.0 POST to one
 * endpoint; the server answers with either `application/json` or a `text/event-stream` that
 * carries the response (React Native's fetch cannot stream, so the SSE body is read once the
 * server closes it, which it does after sending the response to a POST).
 *
 * Deliberately free of React Native imports so it can be unit tested in Node.
 */

export const MCP_PROTOCOL_VERSION = '2025-06-18';
/** Versions we can talk - the server may answer initialize with any of these */
export const SUPPORTED_MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export type McpToolAnnotations = {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
};

export type McpTool = {
    name: string;
    title?: string;
    description?: string;
    inputSchema?: { type?: string; properties?: Record<string, any>; required?: string[];[key: string]: any };
    annotations?: McpToolAnnotations;
};

export type McpContentItem =
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType?: string }
    | { type: 'audio'; data: string; mimeType?: string }
    | { type: 'resource'; resource: { uri?: string; text?: string; mimeType?: string; blob?: string } }
    | { type: 'resource_link'; uri: string; name?: string; description?: string }
    | { type: string;[key: string]: any };

export type McpCallToolResult = {
    content?: McpContentItem[];
    structuredContent?: unknown;
    isError?: boolean;
};

export type McpInitializeResult = {
    protocolVersion: string;
    capabilities?: Record<string, any>;
    serverInfo?: { name?: string; title?: string; version?: string };
    instructions?: string;
};

export class McpError extends Error {
    /** JSON-RPC error code, when the server answered with a JSON-RPC error */
    code?: number;
    /** HTTP status, when the request failed at the HTTP layer */
    status?: number;
    data?: unknown;
    constructor(message: string, { code, status, data }: { code?: number; status?: number; data?: unknown } = {}) {
        super(message);
        this.name = 'McpError';
        this.code = code;
        this.status = status;
        this.data = data;
    }

    /** The server rejected our credentials (missing, invalid or expired token) */
    get isAuthError() {
        return this.status === 401 || this.status === 403;
    }
}

type FetchLike = (input: string, init?: any) => Promise<any>;

export type McpClientOptions = {
    url: string;
    /** Sent as `Authorization: Bearer <token>` when set */
    token?: string | null;
    clientInfo?: { name: string; version: string };
    /** Per-request timeout */
    timeoutMs?: number;
    /** Injected for tests - defaults to the global fetch */
    fetchImpl?: FetchLike;
};

type JsonRpcMessage = {
    jsonrpc: '2.0';
    id?: number | string | null;
    method?: string;
    params?: any;
    result?: any;
    error?: { code: number; message: string; data?: unknown };
};

/**
 * Pull the JSON payloads out of a complete `text/event-stream` body. Events can span several
 * `data:` lines (joined with newlines, per the SSE spec); events are separated by a blank line.
 */
export function parseSseMessages(body: string): any[] {
    const messages: any[] = [];
    const events = body.replace(/\r\n?/g, '\n').split(/\n\n+/);
    for (const event of events) {
        const dataLines: string[] = [];
        for (const line of event.split('\n')) {
            if (!line.startsWith('data:')) continue;
            dataLines.push(line.slice(5).replace(/^ /, ''));
        }
        if (dataLines.length === 0) continue;
        try {
            messages.push(JSON.parse(dataLines.join('\n')));
        } catch {
            // Not JSON (eg: a keep-alive comment payload) - ignore
        }
    }
    return messages;
}

/**
 * Turn an MCP tool result into the plain text handed back to the LLM.
 * Text parts are joined; other content types get a short readable placeholder. When the server
 * only sent `structuredContent`, it is serialized as JSON.
 */
export function formatMcpToolResult(result: McpCallToolResult | null | undefined): string {
    if (!result) return 'Error: The tool returned no result.';
    const parts: string[] = [];
    for (const item of result.content ?? []) {
        switch (item?.type) {
            case 'text':
                if (typeof (item as any).text === 'string') parts.push((item as any).text);
                break;
            case 'image':
                parts.push(`[image${(item as any).mimeType ? `: ${(item as any).mimeType}` : ''}]`);
                break;
            case 'audio':
                parts.push(`[audio${(item as any).mimeType ? `: ${(item as any).mimeType}` : ''}]`);
                break;
            case 'resource': {
                const resource = (item as any).resource ?? {};
                if (typeof resource.text === 'string') parts.push(resource.uri ? `Resource ${resource.uri}:\n${resource.text}` : resource.text);
                else if (resource.uri) parts.push(`[resource: ${resource.uri}]`);
                break;
            }
            case 'resource_link':
                parts.push(`Resource: ${(item as any).name ?? (item as any).uri} (${(item as any).uri})`);
                break;
            default:
                break;
        }
    }
    if (parts.length === 0 && result.structuredContent !== undefined) {
        try {
            parts.push(JSON.stringify(result.structuredContent, null, 2));
        } catch {
            parts.push(String(result.structuredContent));
        }
    }
    const text = parts.join('\n\n').trim() || '(The tool returned an empty result.)';
    return result.isError ? `Error: ${text}` : text;
}

export class McpHttpClient {
    readonly url: string;
    private token: string | null;
    private clientInfo: { name: string; version: string };
    private timeoutMs: number;
    private fetchImpl: FetchLike;

    private sessionId: string | null = null;
    private protocolVersion: string | null = null;
    private initializing: Promise<McpInitializeResult> | null = null;
    private initializeResult: McpInitializeResult | null = null;
    private nextId = 1;

    constructor({ url, token = null, clientInfo = { name: 'OxCode', version: '1.0.0' }, timeoutMs = 30_000, fetchImpl }: McpClientOptions) {
        this.url = url;
        this.token = token?.trim() || null;
        this.clientInfo = clientInfo;
        this.timeoutMs = timeoutMs;
        this.fetchImpl = fetchImpl ?? ((input: string, init?: any) => fetch(input, init));
    }

    get serverInfo() {
        return this.initializeResult?.serverInfo ?? null;
    }

    get negotiatedProtocolVersion() {
        return this.protocolVersion;
    }

    /** Run the initialize handshake once; concurrent callers share the same attempt. */
    async connect(signal?: AbortSignal | null): Promise<McpInitializeResult> {
        if (this.initializeResult) return this.initializeResult;
        if (!this.initializing) {
            this.initializing = this.initialize(signal).finally(() => {
                this.initializing = null;
            });
        }
        return this.initializing;
    }

    async listTools(signal?: AbortSignal | null): Promise<McpTool[]> {
        await this.connect(signal);
        const tools: McpTool[] = [];
        let cursor: string | undefined;
        // Guard against servers that keep handing back a cursor
        for (let page = 0; page < 20; page++) {
            const result = await this.request('tools/list', cursor ? { cursor } : {}, signal);
            for (const tool of result?.tools ?? []) {
                if (tool && typeof tool.name === 'string') tools.push(tool);
            }
            cursor = result?.nextCursor || undefined;
            if (!cursor) break;
        }
        return tools;
    }

    async callTool(name: string, args: Record<string, any> = {}, signal?: AbortSignal | null): Promise<McpCallToolResult> {
        await this.connect(signal);
        return this.request('tools/call', { name, arguments: args ?? {} }, signal);
    }

    /** End the session on the server (best effort) and forget it locally */
    async close(): Promise<void> {
        const sessionId = this.sessionId;
        this.reset();
        if (!sessionId) return;
        try {
            await this.fetchImpl(this.url, { method: 'DELETE', headers: this.headers({ sessionId }) });
        } catch {
            // Servers may not support DELETE - nothing to do
        }
    }

    private reset() {
        this.sessionId = null;
        this.protocolVersion = null;
        this.initializeResult = null;
    }

    private async initialize(signal?: AbortSignal | null): Promise<McpInitializeResult> {
        this.reset();
        const result: McpInitializeResult = await this.request('initialize', {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: this.clientInfo,
        }, signal, { isInitialize: true });
        if (result?.protocolVersion && !SUPPORTED_MCP_PROTOCOL_VERSIONS.includes(result.protocolVersion)) {
            throw new McpError(`Unsupported MCP protocol version from server: ${result.protocolVersion}`);
        }
        this.protocolVersion = result?.protocolVersion ?? MCP_PROTOCOL_VERSION;
        this.initializeResult = result ?? { protocolVersion: this.protocolVersion };
        await this.notify('notifications/initialized', undefined, signal);
        return this.initializeResult;
    }

    private headers({ sessionId = this.sessionId, json = false }: { sessionId?: string | null; json?: boolean } = {}) {
        const headers: Record<string, string> = {
            Accept: 'application/json, text/event-stream',
        };
        if (json) headers['Content-Type'] = 'application/json';
        if (this.token) headers.Authorization = `Bearer ${this.token}`;
        if (sessionId) headers['Mcp-Session-Id'] = sessionId;
        if (this.protocolVersion) headers['MCP-Protocol-Version'] = this.protocolVersion;
        return headers;
    }

    /** POST with a timeout that also follows the caller's abort signal */
    private async post(message: JsonRpcMessage, signal?: AbortSignal | null) {
        const controller = new AbortController();
        const onAbort = () => controller.abort();
        if (signal?.aborted) throw new McpError('Request aborted');
        signal?.addEventListener?.('abort', onAbort, { once: true } as any);
        const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
            return await this.fetchImpl(this.url, {
                method: 'POST',
                headers: this.headers({ json: true }),
                body: JSON.stringify(message),
                signal: controller.signal,
            });
        } catch (error: any) {
            if (signal?.aborted) throw new McpError('Request aborted');
            if (controller.signal.aborted) throw new McpError(`MCP server did not respond within ${Math.round(this.timeoutMs / 1000)}s`);
            throw new McpError(`Could not reach the MCP server: ${error?.message ?? error}`);
        } finally {
            clearTimeout(timeout);
            signal?.removeEventListener?.('abort', onAbort);
        }
    }

    private async notify(method: string, params?: any, signal?: AbortSignal | null) {
        const response = await this.post({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) }, signal);
        // 202 Accepted is the expected answer; drain anything else so the connection is released
        try { await response.text(); } catch { /* ignore */ }
    }

    private async request(
        method: string,
        params: any,
        signal?: AbortSignal | null,
        { isInitialize = false, retried = false }: { isInitialize?: boolean; retried?: boolean } = {},
    ): Promise<any> {
        const id = this.nextId++;
        const response = await this.post({ jsonrpc: '2.0', id, method, params }, signal);

        if (isInitialize) {
            const sessionId = response.headers?.get?.('mcp-session-id');
            if (sessionId) this.sessionId = sessionId;
        }

        // The session expired on the server - start a new one and retry once (spec: 404 = session gone)
        if (response.status === 404 && this.sessionId && !isInitialize && !retried) {
            try { await response.text(); } catch { /* ignore */ }
            this.reset();
            await this.connect(signal);
            return this.request(method, params, signal, { retried: true });
        }

        const contentType: string = response.headers?.get?.('content-type') ?? '';
        const body: string = await response.text();
        const messages = this.parseBody(body, contentType);
        const reply = messages.find((message) => message && message.id === id && ('result' in message || 'error' in message));

        if (!response.ok) {
            const reason = reply?.error?.message ?? messages.find((m) => m?.error)?.error?.message ?? extractErrorText(body) ?? response.statusText;
            const message = response.status === 401 || response.status === 403
                ? `Authentication failed (HTTP ${response.status})${reason ? `: ${reason}` : ''}`
                : `MCP server error (HTTP ${response.status})${reason ? `: ${reason}` : ''}`;
            throw new McpError(message, { status: response.status, code: reply?.error?.code, data: reply?.error?.data });
        }

        if (!reply) throw new McpError(`MCP server sent no response to ${method}`);
        if (reply.error) throw new McpError(reply.error.message || `MCP error ${reply.error.code}`, { code: reply.error.code, data: reply.error.data });
        return reply.result;
    }

    private parseBody(body: string, contentType: string): JsonRpcMessage[] {
        if (!body) return [];
        if (contentType.includes('text/event-stream')) return parseSseMessages(body);
        try {
            const parsed = JSON.parse(body);
            return Array.isArray(parsed) ? parsed : [parsed];
        } catch {
            // Some servers mislabel SSE bodies - try that before giving up
            return body.includes('data:') ? parseSseMessages(body) : [];
        }
    }
}

/** A short human readable reason from a non-JSON-RPC error body (JSON `{ error }` / `{ message }` or plain text) */
function extractErrorText(body: string): string | null {
    if (!body) return null;
    try {
        const parsed = JSON.parse(body);
        const value = parsed?.error_description ?? parsed?.message ?? parsed?.error;
        if (typeof value === 'string') return value;
        if (typeof value?.message === 'string') return value.message;
    } catch {
        // not JSON
    }
    const text = body.trim();
    return text && text.length <= 200 && !text.startsWith('<') ? text : null;
}
