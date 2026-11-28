import * as Keychain from 'react-native-keychain';
import DeviceInfo from 'react-native-device-info';
import uiStore from '@/store/UIStore';
import { McpHttpClient, McpTool, McpInitializeResult } from './client';

/**
 * MCP connectors: remote MCP servers whose tools the chat model may call.
 *
 * Today there is one built-in connector, NxMirror (https://nxmirror.netlify.app/llm-connect).
 * Its settings live in AsyncStorage under `mcp_connectors`; the account token (`nxsk_...`)
 * is a secret and lives in the device keychain instead, never in plain storage.
 *
 * The tool list is fetched when the user connects (or taps refresh) and cached in the settings,
 * so starting a chat never waits on the network - only an actual tool call talks to the server.
 */

export type McpConnectorId = 'nxmirror';

export type McpConnectorDefinition = {
    id: McpConnectorId;
    name: string;
    defaultUrl: string;
    /** Where the user manages LLM Connect permissions and mints tokens */
    connectUrl: string;
    /** Expected token prefix - only used for a gentle warning, any token is accepted */
    tokenPrefix?: string;
    /** Whether the server answers without a token (limited public tools) */
    allowsAnonymous: boolean;
};

export const MCP_CONNECTORS: Record<McpConnectorId, McpConnectorDefinition> = {
    nxmirror: {
        id: 'nxmirror',
        name: 'NxMirror',
        defaultUrl: 'https://nxmirror.netlify.app/api/mcp',
        connectUrl: 'https://nxmirror.netlify.app/llm-connect',
        tokenPrefix: 'nxsk_',
        allowsAnonymous: true,
    },
};

export type McpConnectorState = {
    /** The chat model may use this connector's tools */
    enabled: boolean;
    url: string;
    /** Tools that change data (insert/update/delete/publish...) are offered to the model */
    allowWriteTools: boolean;
    /** Tool names the user switched off individually */
    disabledTools: string[];
    /** Tool list from the last successful sync */
    tools: McpTool[];
    lastSyncedAt: number | null;
    serverInfo: McpInitializeResult['serverInfo'] | null;
    /** Whether the last sync used a token */
    authenticated: boolean;
    lastError: string | null;
};

const DEFAULT_STATE = (id: McpConnectorId): McpConnectorState => ({
    enabled: false,
    url: MCP_CONNECTORS[id].defaultUrl,
    allowWriteTools: false,
    disabledTools: [],
    tools: [],
    lastSyncedAt: null,
    serverInfo: null,
    authenticated: false,
    lastError: null,
});

const keychainService = (id: McpConnectorId) => `in.crossberry.oxcode.mcp.${id}`;

export async function getAllConnectorStates(): Promise<Partial<Record<McpConnectorId, McpConnectorState>>> {
    return uiStore.getFromStorage<Partial<Record<McpConnectorId, McpConnectorState>>>('mcp_connectors', {});
}

export async function getConnectorState(id: McpConnectorId): Promise<McpConnectorState> {
    const all = await getAllConnectorStates();
    return { ...DEFAULT_STATE(id), ...(all[id] ?? {}) };
}

export async function saveConnectorState(id: McpConnectorId, patch: Partial<McpConnectorState>): Promise<McpConnectorState> {
    const all = await getAllConnectorStates();
    const next = { ...DEFAULT_STATE(id), ...(all[id] ?? {}), ...patch };
    await uiStore.setToStorage('mcp_connectors', { ...all, [id]: next });
    // URL changes invalidate the live session
    if (patch.url !== undefined) dropClient(id);
    return next;
}

export async function getConnectorToken(id: McpConnectorId): Promise<string | null> {
    try {
        const stored = await Keychain.getGenericPassword({ service: keychainService(id) });
        return stored ? stored.password || null : null;
    } catch {
        return null;
    }
}

export async function setConnectorToken(id: McpConnectorId, token: string | null): Promise<void> {
    const value = token?.trim();
    if (value) {
        await Keychain.setGenericPassword(id, value, {
            service: keychainService(id),
            accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
        });
    } else {
        await Keychain.resetGenericPassword({ service: keychainService(id) }).catch(() => false);
    }
    dropClient(id);
}

/** Forget everything about a connector - settings, cached tools and token */
export async function resetConnector(id: McpConnectorId): Promise<McpConnectorState> {
    await setConnectorToken(id, null);
    const all = await getAllConnectorStates();
    delete all[id];
    await uiStore.setToStorage('mcp_connectors', all);
    return DEFAULT_STATE(id);
}

// One live client (and MCP session) per connector, reused across tool calls
const clients = new Map<McpConnectorId, Promise<McpHttpClient>>();

function dropClient(id: McpConnectorId) {
    const existing = clients.get(id);
    clients.delete(id);
    existing?.then(client => client.close()).catch(() => { });
}

export async function getConnectorClient(id: McpConnectorId): Promise<McpHttpClient> {
    let client = clients.get(id);
    if (!client) {
        client = (async () => {
            const [state, token] = await Promise.all([getConnectorState(id), getConnectorToken(id)]);
            return new McpHttpClient({
                url: state.url || MCP_CONNECTORS[id].defaultUrl,
                token,
                clientInfo: { name: 'OxCode', version: safeAppVersion() },
                timeoutMs: 45_000,
            });
        })();
        clients.set(id, client);
    }
    return client;
}

/**
 * Connect, fetch the tool list and cache it. Throws (and records `lastError`) when the server
 * cannot be reached or rejects the token.
 */
export async function syncConnectorTools(id: McpConnectorId, signal?: AbortSignal | null): Promise<McpConnectorState> {
    dropClient(id); // fresh session so a new token / URL is picked up
    try {
        const client = await getConnectorClient(id);
        await client.connect(signal);
        const tools = await client.listTools(signal);
        const token = await getConnectorToken(id);
        return saveConnectorState(id, {
            tools,
            lastSyncedAt: Date.now(),
            serverInfo: client.serverInfo,
            authenticated: !!token,
            lastError: null,
        });
    } catch (error: any) {
        dropClient(id);
        await saveConnectorState(id, { lastError: error?.message ?? String(error) });
        throw error;
    }
}

/**
 * Whether a tool changes data. Uses the MCP `readOnlyHint` / `destructiveHint` annotations when
 * the server sends them, otherwise falls back to the tool name.
 */
export function isWriteTool(tool: McpTool): boolean {
    const annotations = tool.annotations ?? {};
    if (annotations.readOnlyHint === true) return false;
    if (annotations.readOnlyHint === false || annotations.destructiveHint === true) return true;
    return /(^|_)(publish|insert|update|delete|execute|query|write|create|remove|drop|upload|set)(_|$)/i.test(tool.name);
}

/** Tools from the last sync the model is allowed to call, per the user's switches */
export function allowedConnectorTools(state: McpConnectorState): McpTool[] {
    if (!state.enabled) return [];
    const disabled = new Set(state.disabledTools);
    return state.tools.filter(tool => !disabled.has(tool.name) && (state.allowWriteTools || !isWriteTool(tool)));
}

function safeAppVersion() {
    try {
        return DeviceInfo.getVersion() || '1.0.0';
    } catch {
        return '1.0.0';
    }
}
