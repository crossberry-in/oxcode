/**
 * Safety checks for shell commands the model asks to run. A port of the Noxs AI agent's
 * CommandValidator (crossberry-in/noxs linux-runtime/nx/ai/tools.py) adapted to Android's sandbox:
 * the app cannot hurt the device, but it can wipe the user's workspace or hang the session, so the
 * obviously destructive patterns are refused outright. Everything else still goes through the
 * approval card unless the user chose to always allow the terminal tool.
 */

export const MAX_COMMAND_LENGTH = 4000;

const FORBIDDEN: { pattern: RegExp; reason: string }[] = [
    { pattern: /\brm\s+(-[a-zA-Z]*\s+)*(\/|\/\*|~|~\/|\$HOME|\$OXCODE_WORKSPACE)\/?(\s|$|;|&|\|)/, reason: 'deleting the whole workspace or filesystem root' },
    { pattern: /\bmkfs(\.\w+)?\b/, reason: 'formatting filesystems' },
    { pattern: /\bdd\s+[^|;]*of=\/dev\//, reason: 'writing to raw devices' },
    { pattern: />\s*\/dev\/(sd[a-z]|block|mmcblk)/, reason: 'writing to raw devices' },
    { pattern: /\b(reboot|shutdown|halt|poweroff)\b/, reason: 'power commands' },
    { pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;?\s*:/, reason: 'fork bombs' },
    { pattern: /\b(curl|wget)\b[^|;]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/, reason: 'piping downloaded scripts straight into a shell' },
    { pattern: /\b(su|sudo)\b/, reason: 'privilege escalation (not available in the app sandbox)' },
    { pattern: /\bkill\s+-9\s+(-1|1)\b|\bkillall\b/, reason: 'killing every process' },
    { pattern: /\bsetprop\b|\bsettings\s+put\b|\bpm\s+(uninstall|clear|disable)/, reason: 'changing system settings or packages' },
];

/** Interactive programs that would wait forever for input in a non-interactive shell */
const INTERACTIVE = /^\s*(vi|vim|nano|top|htop|less|more|man|watch|ssh|python3?|node|irb)\s*$/;

export type CommandCheck = { ok: true } | { ok: false; reason: string };

export function validateCommand(command: string | null | undefined): CommandCheck {
    const text = String(command ?? '');
    if (!text.trim()) return { ok: false, reason: 'The command is empty.' };
    if (text.length > MAX_COMMAND_LENGTH) return { ok: false, reason: `The command is longer than ${MAX_COMMAND_LENGTH} characters.` };
    for (const rule of FORBIDDEN) {
        if (rule.pattern.test(text)) return { ok: false, reason: `This command is blocked by OxCode's terminal safety policy (${rule.reason}).` };
    }
    if (INTERACTIVE.test(text)) return { ok: false, reason: 'Interactive programs are not supported - the terminal has no input. Pass arguments or a script instead.' };
    return { ok: true };
}

/** Marker printed after every command so the terminal can follow `cd` between runs */
export const CWD_MARKER = '__OXCODE_CWD__';

/**
 * Wrap a command so it runs in `cwd` and reports the directory it ended in. The exit code of the
 * user's command is preserved.
 */
export function wrapWithCwdTracking(command: string): string {
    return `${command}\n__ox_ec=$?\nprintf '\\n${CWD_MARKER}%s\\n' "$PWD"\nexit $__ox_ec`;
}

/** Strip the cwd marker from stdout, returning the clean output and the final directory */
export function extractCwd(stdout: string): { output: string; cwd: string | null } {
    const index = stdout.lastIndexOf(`\n${CWD_MARKER}`);
    if (index === -1) {
        if (stdout.startsWith(CWD_MARKER)) {
            const cwd = stdout.slice(CWD_MARKER.length).split('\n')[0].trim();
            return { output: '', cwd: cwd || null };
        }
        return { output: stdout, cwd: null };
    }
    const cwd = stdout.slice(index + CWD_MARKER.length + 1).split('\n')[0].trim();
    return { output: stdout.slice(0, index), cwd: cwd || null };
}
