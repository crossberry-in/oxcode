import { formatMcpToolResult, McpError, McpHttpClient, parseSseMessages } from '../client';

type Handler = (body: any, headers: Record<string, string>) => { status?: number; headers?: Record<string, string>; body?: string };

/** A fake Streamable HTTP MCP server: records requests and answers through `handler` */
function fakeServer(handler: Handler) {
  const requests: { method: string; body: any; headers: Record<string, string> }[] = [];
  const fetchImpl = jest.fn(async (_url: string, init: any) => {
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ method: init.method, body, headers: init.headers });
    const reply = init.method === 'DELETE' ? { status: 200 } : handler(body, init.headers);
    const status = reply.status ?? 200;
    const headers = Object.fromEntries(Object.entries(reply.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: '',
      headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
      text: async () => reply.body ?? '',
    };
  });
  return { requests, fetchImpl };
}

const json = (message: any, extraHeaders: Record<string, string> = {}) => ({
  headers: { 'Content-Type': 'application/json', ...extraHeaders },
  body: JSON.stringify(message),
});
const sse = (message: any) => ({
  headers: { 'Content-Type': 'text/event-stream' },
  body: `event: message\nid: 1\ndata: ${JSON.stringify(message)}\n\n`,
});

/** Standard happy-path server; `respond` picks JSON or SSE bodies */
function standardHandler(respond: typeof json | typeof sse, sessionId = 'session-1'): Handler {
  return (body) => {
    if (!body.id) return { status: 202 }; // notification
    switch (body.method) {
      case 'initialize':
        return json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'nxmirror' } } }, { 'Mcp-Session-Id': sessionId });
      case 'tools/list':
        return respond({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'nxmirror_search_docs', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }] } });
      case 'tools/call':
        return respond({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: `called ${body.params.name} with ${JSON.stringify(body.params.arguments)}` }] } });
      default:
        return respond({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } });
    }
  };
}

describe('McpHttpClient', () => {
  test.each([['JSON', json], ['SSE', sse]])('handshake, list and call tools with %s responses', async (_label, respond) => {
    const { requests, fetchImpl } = fakeServer(standardHandler(respond as any));
    const client = new McpHttpClient({ url: 'https://example.test/api/mcp', token: 'nxsk_secret', fetchImpl });

    const tools = await client.listTools();
    expect(tools.map(tool => tool.name)).toEqual(['nxmirror_search_docs']);
    const result = await client.callTool('nxmirror_search_docs', { query: 'nxdb' });
    expect(formatMcpToolResult(result)).toBe('called nxmirror_search_docs with {"query":"nxdb"}');

    expect(requests.map(r => r.body.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
    // initialize goes out without a session or protocol version, everything after carries both
    expect(requests[0].headers['Mcp-Session-Id']).toBeUndefined();
    expect(requests[0].headers['MCP-Protocol-Version']).toBeUndefined();
    for (const request of requests.slice(1)) {
      expect(request.headers['Mcp-Session-Id']).toBe('session-1');
      expect(request.headers['MCP-Protocol-Version']).toBe('2025-06-18');
    }
    for (const request of requests) {
      expect(request.headers.Authorization).toBe('Bearer nxsk_secret');
      expect(request.headers.Accept).toBe('application/json, text/event-stream');
    }
  });

  test('anonymous mode sends no Authorization header', async () => {
    const { requests, fetchImpl } = fakeServer(standardHandler(json));
    await new McpHttpClient({ url: 'https://example.test/api/mcp', token: '  ', fetchImpl }).listTools();
    expect(requests.every(r => r.headers.Authorization === undefined)).toBe(true);
  });

  test('re-initializes once when the server forgets the session (404)', async () => {
    let session = 1;
    let expired = false;
    const base = standardHandler(json);
    const { requests, fetchImpl } = fakeServer((body, headers) => {
      if (body.method === 'initialize') return json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18' } }, { 'Mcp-Session-Id': `s${session++}` });
      if (expired && headers['Mcp-Session-Id'] === 's1') return { status: 404, body: '' };
      return base(body, headers);
    });
    const client = new McpHttpClient({ url: 'https://example.test/api/mcp', fetchImpl });
    await client.listTools();
    expired = true;
    const result = await client.callTool('nxmirror_search_docs', {});
    expect(formatMcpToolResult(result)).toContain('called nxmirror_search_docs');
    expect(requests.filter(r => r.body?.method === 'initialize')).toHaveLength(2);
    expect(requests[requests.length - 1].headers['Mcp-Session-Id']).toBe('s2');
  });

  test('401 surfaces as an auth error with the server reason', async () => {
    const { fetchImpl } = fakeServer(() => ({ status: 401, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'invalid_token', error_description: 'Token revoked' }) }));
    const error = await new McpHttpClient({ url: 'https://example.test/api/mcp', token: 'nxsk_bad', fetchImpl }).listTools().catch(e => e);
    expect(error).toBeInstanceOf(McpError);
    expect(error.isAuthError).toBe(true);
    expect(error.message).toContain('Token revoked');
  });

  test('JSON-RPC errors are thrown with their code', async () => {
    const { fetchImpl } = fakeServer(standardHandler(json));
    const client = new McpHttpClient({ url: 'https://example.test/api/mcp', fetchImpl });
    await client.connect();
    const error = await (client as any).request('resources/unknown', {}).catch((e: any) => e);
    expect(error).toBeInstanceOf(McpError);
    expect(error.code).toBe(-32601);
  });

  test('follows tools/list pagination', async () => {
    const { fetchImpl } = fakeServer((body) => {
      if (!body.id) return { status: 202 };
      if (body.method === 'initialize') return json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26' } });
      const page2 = body.params?.cursor === 'next';
      return json({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: page2 ? 'b' : 'a' }], ...(page2 ? {} : { nextCursor: 'next' }) } });
    });
    const tools = await new McpHttpClient({ url: 'https://example.test/api/mcp', fetchImpl }).listTools();
    expect(tools.map(tool => tool.name)).toEqual(['a', 'b']);
  });

  test('rejects an unsupported protocol version', async () => {
    const { fetchImpl } = fakeServer((body) => json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '1999-01-01' } }));
    await expect(new McpHttpClient({ url: 'https://example.test/api/mcp', fetchImpl }).connect()).rejects.toThrow('Unsupported MCP protocol version');
  });
});

describe('parseSseMessages', () => {
  test('joins multi-line data and skips non-JSON events', () => {
    const body = ': keep-alive\n\nevent: message\ndata: {"a":\ndata: 1}\n\ndata: not json\n\r\ndata: {"b":2}\n\n';
    expect(parseSseMessages(body)).toEqual([{ a: 1 }, { b: 2 }]);
  });
});

describe('formatMcpToolResult', () => {
  test('flags tool errors and falls back to structured content', () => {
    expect(formatMcpToolResult({ isError: true, content: [{ type: 'text', text: 'llm_connect_disabled' }] })).toBe('Error: llm_connect_disabled');
    expect(formatMcpToolResult({ structuredContent: { rows: 2 } })).toBe('{\n  "rows": 2\n}');
    expect(formatMcpToolResult({ content: [{ type: 'image', data: 'x', mimeType: 'image/png' }] })).toBe('[image: image/png]');
    expect(formatMcpToolResult({ content: [] })).toBe('(The tool returned an empty result.)');
  });
});
