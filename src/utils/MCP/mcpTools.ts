import i18n from '@/i18n';
import { safeJsonParse } from '@/utils/formatters';
import type { IStreamEvent } from '@/utils/AiProviders/baseOpenAILikeProvider';
import type { ToolExecutionContext, ToolManagerTool } from '@/utils/ToolsManager';
import ToolApproval from '@/utils/ToolsManager/toolApproval';
import { formatMcpToolResult, McpError, McpTool } from './client';
import {
    allowedConnectorTools,
    getConnectorClient,
    getConnectorState,
    isWriteTool,
    MCP_CONNECTORS,
    McpConnectorId,
} from './connectors';

/** Tool ids of MCP tools look like `mcp:<connector>:<tool name>` */
export const MCP_TOOL_ID_PREFIX = 'mcp:';

/** OpenAI-style function names: letters, digits, `_` and `-`, at most 64 chars */
function functionNameFor(tool: McpTool): string {
    return tool.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

/**
 * MCP input schemas are JSON Schema; providers want a plain `{ type: 'object', properties, required }`.
 * Drop `$schema` (Gemini rejects it) and make sure the required shape is present.
 */
function parametersFor(tool: McpTool): ToolManagerTool['definition']['function']['parameters'] {
    const schema: Record<string, any> = { ...(tool.inputSchema ?? {}) };
    delete schema.$schema;
    return {
        ...schema,
        type: 'object',
        properties: schema.properties && typeof schema.properties === 'object' ? schema.properties : {},
        required: Array.isArray(schema.required) ? schema.required : [],
    };
}

function parseArgs(args: unknown): Record<string, any> {
    if (args == null) return {};
    if (typeof args === 'string') return safeJsonParse(args, {}) ?? {};
    if (typeof args === 'object') return args as Record<string, any>;
    return {};
}

function describeError(connectorName: string, toolName: string, error: unknown): string {
    if (error instanceof McpError && error.isAuthError) {
        return `Error: ${connectorName} rejected the request (${error.message}). The user should check the ${connectorName} API key in Settings > Tools > ${connectorName}.`;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (/llm_connect_disabled/i.test(message)) {
        return `Error: ${message}. "Allow LLM Connect" is turned off for this ${connectorName} account - the user can enable it at ${MCP_CONNECTORS.nxmirror.connectUrl}.`;
    }
    return `Error calling ${toolName} on ${connectorName}: ${message}`;
}

function toToolManagerTool(connectorId: McpConnectorId, tool: McpTool): ToolManagerTool {
    const connector = MCP_CONNECTORS[connectorId];
    const writes = isWriteTool(tool);
    const displayName = tool.title || tool.annotations?.title || tool.name;
    return {
        id: `${MCP_TOOL_ID_PREFIX}${connectorId}:${tool.name}`,
        name: `${connector.name}: ${displayName}`,
        description: tool.description ?? '',
        defaultEnabled: true,
        category: 'default',
        // Remote tools need the user around (approvals, tokens) - keep them out of unattended job runs
        hiddenFromScheduledJobs: true,
        definition: {
            type: 'function',
            function: {
                name: functionNameFor(tool),
                description: `[${connector.name}] ${tool.description ?? displayName}`.slice(0, 1024),
                parameters: parametersFor(tool),
            },
        },
        config: { connectorId, mcpToolName: tool.name, writes },
        execute: async (rawArgs: unknown, streamEmitter: (event: IStreamEvent, data: any) => void, context?: ToolExecutionContext) => {
            const args = parseArgs(rawArgs);

            // Anything that changes data on the user's account waits for a tap on the approval card
            if (writes) {
                const approval = await ToolApproval.request({
                    skillName: tool.name,
                    description: i18n.t('tools.mcp.approval_description', { tool: displayName, connector: connector.name }),
                    payload: args,
                    streamEmitter,
                    signal: context?.signal ?? null,
                    autoApprove: !!context?.autoApproveTools,
                });
                if (!approval.approved) return approval.message;
            }

            streamEmitter('report_status', i18n.t('tools.mcp.calling', { tool: displayName, connector: connector.name }));
            try {
                const client = await getConnectorClient(connectorId);
                const result = await client.callTool(tool.name, args, context?.signal ?? null);
                return formatMcpToolResult(result);
            } catch (error) {
                return describeError(connector.name, tool.name, error);
            }
        },
    };
}

/** The tools of every enabled MCP connector that the user allows the chat model to call */
export async function getMcpToolManagerTools(): Promise<ToolManagerTool[]> {
    const tools: ToolManagerTool[] = [];
    for (const connectorId of Object.keys(MCP_CONNECTORS) as McpConnectorId[]) {
        const state = await getConnectorState(connectorId);
        for (const tool of allowedConnectorTools(state)) tools.push(toToolManagerTool(connectorId, tool));
    }
    return tools;
}
