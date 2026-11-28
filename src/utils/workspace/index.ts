import * as RNFS from '@dr.pogodin/react-native-fs';
import { NativeModules, Platform } from 'react-native';
import { createFileDiff, type FileDiff } from '@/utils/diff';
import {
    globToRegExp,
    joinPosix,
    resolveWorkspacePath,
    SKIPPED_DIRECTORIES,
    type ResolvedPath,
} from './paths';
import { applyEdits, type EditOperation } from './sharedEdits';

export { applyEdits, EditError, sliceLines, type EditOperation } from './sharedEdits';

/**
 * The coding agent's workspace: a folder in the app's private storage where the model (and the
 * user, through the Code screen) can create, read, edit and delete files, clone git repositories
 * and run shell commands. Nothing here can reach outside the folder - see `paths.ts`.
 *
 *   Android: /data/user/0/in.crossberry.oxcode/files/workspace
 *   iOS:     <app documents>/workspace (file tools only - iOS apps cannot run a shell)
 */
export const WORKSPACE_ROOT: string = NativeModules.OxShell?.workspaceDir ?? `${RNFS.DocumentDirectoryPath}/workspace`;

/** Files bigger than this are not loaded as text */
export const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;

export async function ensureWorkspace(): Promise<string> {
    if (!(await RNFS.exists(WORKSPACE_ROOT))) await RNFS.mkdir(WORKSPACE_ROOT);
    return WORKSPACE_ROOT;
}

export function resolvePath(input: string | null | undefined, options?: { forWrite?: boolean }): ResolvedPath {
    return resolveWorkspacePath(WORKSPACE_ROOT, input, options);
}

export function displayPath(relative: string): string {
    return relative ? relative : '.';
}

export type WorkspaceEntry = {
    name: string;
    /** Relative to the workspace root */
    path: string;
    type: 'file' | 'dir';
    size: number;
    mtime: number | null;
};

function sortEntries(entries: WorkspaceEntry[]): WorkspaceEntry[] {
    return entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
}

/** One directory level, folders first */
export async function listDirectory(input: string | null | undefined, { showHidden = true }: { showHidden?: boolean } = {}): Promise<WorkspaceEntry[]> {
    await ensureWorkspace();
    const { absolute, relative } = resolvePath(input);
    if (!(await RNFS.exists(absolute))) throw new Error(`No such directory: ${relative || '.'}`);
    const stat = await RNFS.stat(absolute);
    if (!stat.isDirectory()) throw new Error(`Not a directory: ${relative}`);
    const items = await RNFS.readDir(absolute);
    return sortEntries(items
        .filter((item) => showHidden || !item.name.startsWith('.'))
        .map((item) => ({
            name: item.name,
            path: joinPosix(relative, item.name),
            type: item.isDirectory() ? 'dir' : 'file',
            size: item.size,
            mtime: item.mtime ? new Date(item.mtime).getTime() : null,
        })));
}

/**
 * Recursive listing as an indented tree, for the model. Skips heavy folders (node_modules, .git, ...)
 * and stops after `maxEntries`.
 */
export async function listTree(input: string | null | undefined, { depth = 2, maxEntries = 300 }: { depth?: number; maxEntries?: number } = {}): Promise<{ text: string; count: number; truncated: boolean }> {
    const lines: string[] = [];
    let count = 0;
    let truncated = false;
    async function walk(path: string, level: number) {
        if (truncated) return;
        const entries = await listDirectory(path);
        for (const entry of entries) {
            if (count >= maxEntries) {
                truncated = true;
                return;
            }
            count++;
            const indent = '  '.repeat(level);
            if (entry.type === 'dir') {
                const skipped = SKIPPED_DIRECTORIES.has(entry.name);
                lines.push(`${indent}${entry.name}/${skipped ? ' (skipped)' : ''}`);
                if (!skipped && level + 1 < depth) await walk(entry.path, level + 1);
            } else {
                lines.push(`${indent}${entry.name} (${formatSize(entry.size)})`);
            }
        }
    }
    await walk(String(input ?? ''), 0);
    return { text: lines.join('\n'), count, truncated };
}

export function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function pathExists(input: string): Promise<boolean> {
    const { absolute } = resolvePath(input);
    return RNFS.exists(absolute);
}

export async function statPath(input: string): Promise<{ path: string; type: 'file' | 'dir'; size: number; mtime: number | null } | null> {
    const { absolute, relative } = resolvePath(input);
    if (!(await RNFS.exists(absolute))) return null;
    const stat = await RNFS.stat(absolute);
    return { path: relative, type: stat.isDirectory() ? 'dir' : 'file', size: Number(stat.size) || 0, mtime: stat.mtime ? new Date(stat.mtime).getTime() : null };
}

/** Read a text file. Throws for directories, missing files and files over `MAX_TEXT_FILE_BYTES`. */
export async function readTextFile(input: string): Promise<{ path: string; content: string; size: number }> {
    const { absolute, relative } = resolvePath(input);
    if (!(await RNFS.exists(absolute))) throw new Error(`File not found: ${relative}`);
    const stat = await RNFS.stat(absolute);
    if (stat.isDirectory()) throw new Error(`${relative} is a directory - list it instead`);
    const size = Number(stat.size) || 0;
    if (size > MAX_TEXT_FILE_BYTES) throw new Error(`${relative} is ${formatSize(size)} - too large to open as text`);
    const content = await RNFS.readFile(absolute, 'utf8');
    return { path: relative, content, size };
}

export type WriteResult = {
    path: string;
    created: boolean;
    diff: FileDiff;
    bytes: number;
};

/** The diff a write would produce, without touching the disk (used for approval previews) */
export async function previewWrite(input: string, content: string): Promise<{ path: string; created: boolean; diff: FileDiff; before: string }> {
    const { absolute, relative } = resolvePath(input, { forWrite: true });
    const exists = await RNFS.exists(absolute);
    let before = '';
    if (exists) {
        const stat = await RNFS.stat(absolute);
        if (stat.isDirectory()) throw new Error(`${relative} is a directory`);
        if ((Number(stat.size) || 0) <= MAX_TEXT_FILE_BYTES) before = await RNFS.readFile(absolute, 'utf8');
    }
    return { path: relative, created: !exists, diff: createFileDiff(before, content), before };
}

async function ensureParent(absolute: string) {
    const parent = absolute.slice(0, absolute.lastIndexOf('/'));
    if (parent && !(await RNFS.exists(parent))) await RNFS.mkdir(parent);
}

/** Create or overwrite a text file (parent folders are created) */
export async function writeTextFile(input: string, content: string): Promise<WriteResult> {
    const preview = await previewWrite(input, content);
    const { absolute } = resolvePath(input, { forWrite: true });
    await ensureParent(absolute);
    await RNFS.writeFile(absolute, content, 'utf8');
    return { path: preview.path, created: preview.created, diff: preview.diff, bytes: content.length };
}

export async function previewEdit(input: string, edits: EditOperation[]): Promise<{ path: string; before: string; after: string; diff: FileDiff }> {
    const { content, path } = await readTextFile(input);
    resolvePath(input, { forWrite: true });
    const after = applyEdits(content, edits);
    return { path, before: content, after, diff: createFileDiff(content, after) };
}

export async function editTextFile(input: string, edits: EditOperation[]): Promise<WriteResult> {
    const preview = await previewEdit(input, edits);
    const { absolute } = resolvePath(input, { forWrite: true });
    await RNFS.writeFile(absolute, preview.after, 'utf8');
    return { path: preview.path, created: false, diff: preview.diff, bytes: preview.after.length };
}

/** Delete a file or a folder (recursively) */
export async function deletePath(input: string): Promise<{ path: string; type: 'file' | 'dir' }> {
    const { absolute, relative } = resolvePath(input, { forWrite: true });
    if (!(await RNFS.exists(absolute))) throw new Error(`Not found: ${relative}`);
    const stat = await RNFS.stat(absolute);
    await RNFS.unlink(absolute);
    return { path: relative, type: stat.isDirectory() ? 'dir' : 'file' };
}

export async function makeDirectory(input: string): Promise<string> {
    const { absolute, relative } = resolvePath(input, { forWrite: true });
    await RNFS.mkdir(absolute);
    return relative;
}

export async function movePath(from: string, to: string): Promise<{ from: string; to: string }> {
    const source = resolvePath(from, { forWrite: true });
    const target = resolvePath(to, { forWrite: true });
    if (!(await RNFS.exists(source.absolute))) throw new Error(`Not found: ${source.relative}`);
    if (await RNFS.exists(target.absolute)) throw new Error(`Already exists: ${target.relative}`);
    await ensureParent(target.absolute);
    await RNFS.moveFile(source.absolute, target.absolute);
    return { from: source.relative, to: target.relative };
}

export type SearchMatch = { path: string; line?: number; text?: string };

/**
 * Find files by glob and optionally grep their content.
 * `query` is a case-insensitive substring, or a regex when wrapped in slashes (`/foo\d+/`).
 */
export async function searchFiles({ path = '', glob = '**/*', query = '', maxResults = 100 }: { path?: string; glob?: string; query?: string; maxResults?: number }): Promise<{ matches: SearchMatch[]; filesScanned: number; truncated: boolean }> {
    const base = resolvePath(path);
    const matcher = globToRegExp(glob || '**/*');
    let contentMatcher: RegExp | null = null;
    if (query) {
        const regex = query.match(/^\/(.+)\/([gimsuy]*)$/);
        try {
            contentMatcher = regex ? new RegExp(regex[1], regex[2].includes('i') ? 'i' : '') : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        } catch {
            throw new Error(`Invalid regular expression: ${query}`);
        }
    }
    const matches: SearchMatch[] = [];
    let filesScanned = 0;
    let truncated = false;

    async function walk(relative: string, depth: number) {
        if (truncated || depth > 12) return;
        const entries = await listDirectory(relative);
        for (const entry of entries) {
            if (truncated) return;
            if (entry.type === 'dir') {
                if (!SKIPPED_DIRECTORIES.has(entry.name)) await walk(entry.path, depth + 1);
                continue;
            }
            const pathFromBase = base.relative ? entry.path.slice(base.relative.length + 1) : entry.path;
            if (!matcher.test(pathFromBase)) continue;
            if (!contentMatcher) {
                matches.push({ path: entry.path });
                if (matches.length >= maxResults) truncated = true;
                continue;
            }
            if (entry.size > 512 * 1024) continue;
            filesScanned++;
            let content: string;
            try {
                content = await RNFS.readFile(resolvePath(entry.path).absolute, 'utf8');
            } catch {
                continue;
            }
            if (content.includes('\u0000')) continue;
            const lines = content.split('\n');
            for (let i = 0; i < lines.length; i++) {
                if (contentMatcher.test(lines[i])) {
                    matches.push({ path: entry.path, line: i + 1, text: lines[i].trim().slice(0, 200) });
                    if (matches.length >= maxResults) {
                        truncated = true;
                        return;
                    }
                }
            }
        }
    }

    await walk(base.relative, 0);
    return { matches, filesScanned, truncated };
}

export const shellSupported = Platform.OS === 'android' && !!NativeModules.OxShell;
