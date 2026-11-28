import { NativeEventEmitter, NativeModules } from 'react-native';
import { generateUUID } from '@/utils/constants';
import { WORKSPACE_ROOT, ensureWorkspace, resolvePath, shellSupported } from './index';
import { extractCwd, validateCommand, wrapWithCwdTracking } from './commandPolicy';

/**
 * JS side of the native `OxShell` module (android/.../shell/ShellModule.kt): runs one shell
 * command in the workspace with a timeout and capped output. Android only.
 */

export type ShellResult = {
    id: string;
    command: string;
    exitCode: number;
    stdout: string;
    stderr: string;
    durationMs: number;
    timedOut: boolean;
    killed: boolean;
    truncated: boolean;
    /** Directory the command ended in, relative to the workspace root ('' = root) */
    cwd: string;
};

export type ShellOutputEvent = { id: string; stream: 'stdout' | 'stderr'; chunk: string };

const OxShell = NativeModules.OxShell;
const emitter = OxShell ? new NativeEventEmitter(OxShell) : null;

export class ShellUnavailableError extends Error {
    constructor() {
        super('Running shell commands is only available in the Android app.');
    }
}

export async function runCommand({
    command,
    cwd = '',
    timeoutMs = 60_000,
    maxOutputBytes = 64 * 1024,
    onOutput,
    signal,
    skipValidation = false,
}: {
    command: string;
    /** Relative to the workspace root */
    cwd?: string;
    timeoutMs?: number;
    maxOutputBytes?: number;
    /** Live output chunks (the terminal screen) */
    onOutput?: (event: ShellOutputEvent) => void;
    signal?: AbortSignal | null;
    /** The user typed it in the terminal themselves - only the model is held to the policy */
    skipValidation?: boolean;
}): Promise<ShellResult> {
    if (!shellSupported || !OxShell) throw new ShellUnavailableError();
    if (!skipValidation) {
        const check = validateCommand(command);
        if (!check.ok) throw new Error(check.reason);
    }
    await ensureWorkspace();
    const workingDir = resolvePath(cwd);
    const id = generateUUID();
    const subscription = onOutput && emitter
        ? emitter.addListener('OxShellOutput', (event: ShellOutputEvent) => {
            if (event?.id === id) onOutput(event);
        })
        : null;
    const onAbort = () => { OxShell.kill(id).catch(() => { }); };
    signal?.addEventListener?.('abort', onAbort, { once: true } as any);
    try {
        const raw = await OxShell.exec({
            id,
            command: wrapWithCwdTracking(command),
            cwd: workingDir.absolute,
            timeoutMs,
            maxOutputBytes,
            stream: !!onOutput,
        });
        const { output, cwd: endedIn } = extractCwd(String(raw.stdout ?? ''));
        let relativeCwd = workingDir.relative;
        if (endedIn) {
            try {
                relativeCwd = resolvePath(endedIn).relative;
            } catch {
                // `cd` left the workspace - the next command starts back at the previous directory
            }
        }
        return {
            id,
            command,
            exitCode: Number(raw.exitCode),
            stdout: output,
            stderr: String(raw.stderr ?? ''),
            durationMs: Number(raw.durationMs) || 0,
            timedOut: !!raw.timedOut,
            killed: !!raw.killed || !!signal?.aborted,
            truncated: !!raw.truncated,
            cwd: relativeCwd,
        };
    } finally {
        subscription?.remove();
        signal?.removeEventListener?.('abort', onAbort);
    }
}

/** Strip the cwd marker from a streamed chunk before showing it */
export function cleanStreamChunk(chunk: string): string {
    return chunk.replace(/\n?__OXCODE_CWD__[^\n]*\n?/g, '');
}

export const SHELL_WORKSPACE = WORKSPACE_ROOT;
