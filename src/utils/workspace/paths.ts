/**
 * Path handling for the coding agent workspace - pure functions, no React Native imports, so the
 * guard rules are unit tested.
 *
 * Every path the model (or the user) hands to a file tool is resolved against the workspace root
 * and must stay inside it: `..` cannot climb out, absolute paths elsewhere are refused, and a few
 * locations are protected (credential files anywhere, and `.git` internals for writes - those are
 * changed through the git tools so a stray write cannot corrupt a repository).
 * Same idea as the Noxs AI agent's PathGuard (crossberry-in/noxs linux-runtime/nx/ai/tools.py).
 */

export class WorkspacePathError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'WorkspacePathError';
    }
}

/** Collapse `.`, `..` and duplicate slashes in a POSIX path (keeps a leading slash) */
export function normalizePosix(path: string): string {
    const absolute = path.startsWith('/');
    const parts: string[] = [];
    for (const part of path.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') {
            if (parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop();
            else if (!absolute) parts.push('..');
            // `..` above `/` stays at `/`
            continue;
        }
        parts.push(part);
    }
    return (absolute ? '/' : '') + parts.join('/');
}

export function joinPosix(...parts: string[]): string {
    return normalizePosix(parts.filter(Boolean).join('/'));
}

/** Credential / secret files the agent may never read or write */
const PROTECTED_PATTERNS: RegExp[] = [
    /(^|\/)\.ssh\/(id_[^/]*|[^/]*_rsa|[^/]*_ed25519|authorized_keys)$/,
    /(^|\/)\.gnupg(\/|$)/,
    /(^|\/)\.aws\/credentials$/,
    /(^|\/)\.netrc$/,
    /(^|\/)\.git-credentials$/,
    /(^|\/)\.kube\/config$/,
];

export function isProtectedPath(relativePath: string): boolean {
    return PROTECTED_PATTERNS.some((pattern) => pattern.test(relativePath));
}

/** `.git` internals - readable, but only the git tools may change them */
export function isGitInternalPath(relativePath: string): boolean {
    return /(^|\/)\.git(\/|$)/.test(relativePath);
}

export type ResolvedPath = {
    /** Absolute path on disk */
    absolute: string;
    /** Path relative to the workspace root ('' for the root itself) */
    relative: string;
};

/**
 * Resolve a user / model supplied path inside `root`.
 * Accepts relative paths, `~` / `~/x` (the root), `/workspace/x` and absolute paths under the root.
 */
export function resolveWorkspacePath(root: string, input: string | null | undefined, { forWrite = false }: { forWrite?: boolean } = {}): ResolvedPath {
    const normalizedRoot = normalizePosix(root);
    let raw = String(input ?? '').trim();
    if (raw === '' || raw === '.' || raw === '~' || raw === '~/' || raw === '/workspace' || raw === '/workspace/') raw = '';
    else if (raw.startsWith('~/')) raw = raw.slice(2);
    else if (raw.startsWith('/workspace/')) raw = raw.slice('/workspace/'.length);

    if (raw.includes('\u0000')) throw new WorkspacePathError('Invalid path');

    let absolute: string;
    if (raw.startsWith('/')) {
        absolute = normalizePosix(raw);
    } else {
        absolute = normalizePosix(`${normalizedRoot}/${raw}`);
    }
    if (absolute !== normalizedRoot && !absolute.startsWith(`${normalizedRoot}/`)) {
        throw new WorkspacePathError(`Path is outside the workspace: ${input}. Use a path relative to the workspace root.`);
    }
    const relative = absolute === normalizedRoot ? '' : absolute.slice(normalizedRoot.length + 1);
    if (isProtectedPath(relative)) throw new WorkspacePathError('Access to credential files is not allowed');
    if (forWrite) {
        if (relative === '') throw new WorkspacePathError('Cannot write to the workspace root itself');
        if (isGitInternalPath(relative)) throw new WorkspacePathError('Files inside .git can only be changed with the git tools');
    }
    return { absolute, relative };
}

/** Convert a glob (`*`, `**`, `?`, `{a,b}`) to a RegExp matched against workspace-relative paths */
export function globToRegExp(glob: string): RegExp {
    let pattern = '';
    let i = 0;
    let inGroup = false;
    while (i < glob.length) {
        const char = glob[i];
        if (char === '*') {
            if (glob[i + 1] === '*') {
                // `**/` matches zero or more directories
                if (glob[i + 2] === '/') {
                    pattern += '(?:.*/)?';
                    i += 3;
                    continue;
                }
                pattern += '.*';
                i += 2;
                continue;
            }
            pattern += '[^/]*';
        } else if (char === '?') {
            pattern += '[^/]';
        } else if (char === '{') {
            inGroup = true;
            pattern += '(?:';
        } else if (char === '}' && inGroup) {
            inGroup = false;
            pattern += ')';
        } else if (char === ',' && inGroup) {
            pattern += '|';
        } else if ('\\^$+.()|[]'.includes(char)) {
            pattern += `\\${char}`;
        } else {
            pattern += char;
        }
        i++;
    }
    // A pattern without a slash matches the file name anywhere (like .gitignore)
    if (!glob.includes('/')) return new RegExp(`(?:^|/)${pattern}$`, 'i');
    return new RegExp(`^${pattern}$`, 'i');
}

/** Directories never walked by listing / search (huge, generated or VCS internals) */
export const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules', '.gradle', 'build', 'dist', '.next', '.cache', '__pycache__', '.venv', 'target', 'Pods']);

/** Head + tail truncation so huge text never floods the model */
export function truncateMiddle(text: string, limit: number): string {
    if (text.length <= limit) return text;
    const half = Math.floor(limit / 2);
    return `${text.slice(0, half)}\n... [${text.length - limit} characters truncated] ...\n${text.slice(-half)}`;
}

const SECRET_PATTERNS: RegExp[] = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/g,
    /\bsk-[A-Za-z0-9_-]{20,}\b/g,
    /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /\bnxsk_[A-Za-z0-9_-]{8,}\b/g,
];

/** Mask well-known secret formats before tool output reaches the model */
export function redactSecrets(text: string): string {
    let result = text;
    for (const pattern of SECRET_PATTERNS) result = result.replace(pattern, '[REDACTED]');
    return result;
}
