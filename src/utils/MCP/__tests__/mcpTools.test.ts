const storage: Record<string, any> = {};
jest.mock('@/store/UIStore', () => ({
  __esModule: true,
  default: {
    getFromStorage: jest.fn(async (key: string, fallback: any) => storage[key] ?? fallback),
    setToStorage: jest.fn(async (key: string, value: any) => { storage[key] = value; }),
  },
}));
jest.mock('react-native-keychain', () => ({
  getGenericPassword: jest.fn(async () => false),
  setGenericPassword: jest.fn(async () => true),
  resetGenericPassword: jest.fn(async () => true),
  ACCESSIBLE: { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'x' },
}));
jest.mock('react-native-device-info', () => ({ __esModule: true, default: { getVersion: () => '1.0.0' } }));
jest.mock('@/i18n', () => ({ __esModule: true, default: { t: (key: string) => key } }));
const mockApproval = jest.fn();
jest.mock('@/utils/ToolsManager/toolApproval', () => ({ __esModule: true, default: { request: (...args: any[]) => mockApproval(...args) } }));
const mockCallTool = jest.fn();
jest.mock('../client', () => {
  const actual = jest.requireActual('../client');
  return { ...actual, McpHttpClient: jest.fn().mockImplementation(() => ({ callTool: mockCallTool, close: jest.fn(async () => { }) })) };
});

import { allowedConnectorTools, isWriteTool, saveConnectorState } from '../connectors';
import { getMcpToolManagerTools } from '../mcpTools';

const TOOLS = [
  { name: 'nxmirror_search_docs', description: 'Search docs', inputSchema: { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
  { name: 'nxmirror_whoami' },
  { name: 'nxmirror_nxdb_insert', annotations: { readOnlyHint: false } },
  { name: 'nxmirror_publish_mozhi_package' },
];

describe('isWriteTool', () => {
  test('uses annotations first, then the tool name', () => {
    expect(isWriteTool({ name: 'nxmirror_nxdb_delete' })).toBe(true);
    expect(isWriteTool({ name: 'nxmirror_nxdb_query' })).toBe(true);
    expect(isWriteTool({ name: 'nxmirror_nxdb_select' })).toBe(false);
    expect(isWriteTool({ name: 'nxmirror_read_doc' })).toBe(false);
    expect(isWriteTool({ name: 'nxmirror_nxdb_execute', annotations: { readOnlyHint: true } })).toBe(false);
    expect(isWriteTool({ name: 'something', annotations: { destructiveHint: true } })).toBe(true);
  });
});

describe('MCP connector tools', () => {
  beforeEach(() => {
    for (const key of Object.keys(storage)) delete storage[key];
    mockApproval.mockReset();
    mockCallTool.mockReset();
  });

  test('nothing is offered until the connector is enabled', async () => {
    await saveConnectorState('nxmirror', { tools: TOOLS, enabled: false });
    expect(await getMcpToolManagerTools()).toEqual([]);
  });

  test('write tools are hidden by default, individual tools can be switched off', async () => {
    const state = await saveConnectorState('nxmirror', { tools: TOOLS, enabled: true, disabledTools: ['nxmirror_whoami'] });
    expect(allowedConnectorTools(state).map(tool => tool.name)).toEqual(['nxmirror_search_docs']);
    const withWrites = await saveConnectorState('nxmirror', { allowWriteTools: true });
    expect(allowedConnectorTools(withWrites).map(tool => tool.name)).toEqual(['nxmirror_search_docs', 'nxmirror_nxdb_insert', 'nxmirror_publish_mozhi_package']);
  });

  test('builds provider-safe definitions and calls the server', async () => {
    await saveConnectorState('nxmirror', { tools: TOOLS, enabled: true });
    const [search] = await getMcpToolManagerTools();
    expect(search.id).toBe('mcp:nxmirror:nxmirror_search_docs');
    expect(search.definition.function.name).toBe('nxmirror_search_docs');
    expect(search.definition.function.parameters).toEqual({ type: 'object', properties: { query: { type: 'string' } }, required: ['query'] });

    mockCallTool.mockResolvedValue({ content: [{ type: 'text', text: '3 docs found' }] });
    const emitter = jest.fn();
    await expect(search.execute('{"query":"nxdb"}', emitter, {})).resolves.toBe('3 docs found');
    expect(mockCallTool).toHaveBeenCalledWith('nxmirror_search_docs', { query: 'nxdb' }, null);
    expect(mockApproval).not.toHaveBeenCalled();
  });

  test('write tools wait for approval and do nothing when denied', async () => {
    await saveConnectorState('nxmirror', { tools: TOOLS, enabled: true, allowWriteTools: true });
    const insert = (await getMcpToolManagerTools()).find(tool => tool.definition.function.name === 'nxmirror_nxdb_insert')!;

    mockApproval.mockResolvedValueOnce({ approved: false, message: 'User denied' });
    await expect(insert.execute({ table: 't' }, jest.fn(), {})).resolves.toBe('User denied');
    expect(mockCallTool).not.toHaveBeenCalled();

    mockApproval.mockResolvedValueOnce({ approved: true, message: '' });
    mockCallTool.mockResolvedValue({ content: [{ type: 'text', text: 'inserted' }] });
    await expect(insert.execute({ table: 't' }, jest.fn(), {})).resolves.toBe('inserted');
    expect(mockApproval).toHaveBeenLastCalledWith(expect.objectContaining({ skillName: 'nxmirror_nxdb_insert', payload: { table: 't' } }));
  });

  test('server failures come back as a readable error for the model', async () => {
    await saveConnectorState('nxmirror', { tools: TOOLS, enabled: true });
    const [search] = await getMcpToolManagerTools();
    mockCallTool.mockRejectedValue(new Error('llm_connect_disabled'));
    await expect(search.execute({}, jest.fn(), {})).resolves.toMatch(/Allow LLM Connect/);
  });
});
