import i18n from "@/i18n";
import ToolApproval from "@/utils/ToolsManager/toolApproval";
import { type ToolExecutionContext } from "@/utils/ToolsManager";
import { displayPath } from "@/utils/workspace";
import { validateCommand } from "@/utils/workspace/commandPolicy";
import { runCommand } from "@/utils/workspace/shell";
import { errorMessage, forModel, parseToolArgs, reportCommandRun, type StreamEmitter } from "./shared";

/**
 * Where the agent's next command starts. `cd` in one command carries over to the next (like a
 * terminal session) until the app restarts.
 */
let agentCwd = '';

export function resetAgentCwd() {
    agentCwd = '';
}

const MAX_TIMEOUT_SECONDS = 600;

export const runShellCommand = {
    id: 'workspaceRunCommand',
    get name() { return i18n.t('tools.workspace.run_command.name'); },
    get description() { return i18n.t('tools.workspace.run_command.description'); },
    defaultEnabled: false,
    category: 'default',
    group: 'workspace',
    supportsOnDevice: false,
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function',
        function: {
            name: 'run_command',
            description:
                'Run a shell command in the coding workspace on the user\'s Android phone (Android toybox /system/bin/sh - ls, cat, grep, sed, find, wc, sort, diff, tar, etc. Node, Python or git binaries are usually NOT installed; use the git_* tools for git). ' +
                'Runs non-interactively with no stdin, so never start editors, pagers or prompts. `cd` carries over to the next command. ' +
                'Returns exit code, stdout and stderr. The user approves every command first.',
            parameters: {
                type: 'object',
                properties: {
                    command: { type: 'string', description: 'The command line to run. Chain steps with && .' },
                    cwd: { type: 'string', description: 'Folder to run in, relative to the workspace root. Defaults to where the previous command ended.' },
                    timeout_seconds: { type: 'number', description: `Stop the command after this many seconds (default 60, max ${MAX_TIMEOUT_SECONDS}).` },
                },
                required: ['command'],
            },
        },
    },
    config: {},
    execute: async function (args: unknown, streamEmitter: StreamEmitter, context: ToolExecutionContext = {}): Promise<string> {
        try {
            const { command, cwd, timeout_seconds } = parseToolArgs<{ command: string; cwd?: string; timeout_seconds?: number }>(args, { command: '' });
            const line = String(command ?? '').trim();
            const check = validateCommand(line);
            if (!check.ok) return `Blocked: ${check.reason}`;
            const workingDir = typeof cwd === 'string' && cwd.trim() ? cwd.trim() : agentCwd;
            const timeoutSeconds = Math.min(MAX_TIMEOUT_SECONDS, Math.max(1, Number(timeout_seconds) || 60));

            const approval = await ToolApproval.request({
                skillName: 'run_command',
                description: i18n.t('tools.workspace.approval.run_command', { cwd: displayPath(workingDir) }),
                payload: { command: line, cwd: displayPath(workingDir) },
                streamEmitter,
                signal: context.signal,
                autoApprove: context.autoApproveTools,
            });
            if (!approval.approved) return `${approval.message} The command was not run.`;

            streamEmitter('report_status', i18n.t('tools.workspace.status.running', { command: line.length > 60 ? `${line.slice(0, 57)}…` : line }));
            const result = await runCommand({ command: line, cwd: workingDir, timeoutMs: timeoutSeconds * 1000, signal: context.signal });
            agentCwd = result.cwd;

            const combined = [result.stdout, result.stderr].filter(Boolean).join(result.stdout && result.stderr ? '\n' : '');
            reportCommandRun(streamEmitter, {
                command: line,
                cwd: workingDir,
                exitCode: result.exitCode,
                output: combined,
                durationMs: result.durationMs,
                timedOut: result.timedOut,
                killed: result.killed,
            });

            const parts = [
                `exit_code: ${result.exitCode}${result.timedOut ? ` (timed out after ${timeoutSeconds}s)` : ''}${result.killed && !result.timedOut ? ' (stopped)' : ''}`,
                `duration_ms: ${result.durationMs}`,
                `cwd: ${displayPath(result.cwd)}`,
                `stdout:\n${result.stdout || '(empty)'}`,
            ];
            if (result.stderr) parts.push(`stderr:\n${result.stderr}`);
            if (result.truncated) parts.push('(output was truncated - redirect to a file and read parts of it, or filter with grep / head)');
            return forModel(parts.join('\n'));
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;
