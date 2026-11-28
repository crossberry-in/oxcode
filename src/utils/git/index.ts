import git from 'isomorphic-git';
import * as Keychain from 'react-native-keychain';
import uiStore from '@/store/UIStore';
import { createFileDiff, looksBinary, type FileDiff } from '@/utils/diff';
import { WORKSPACE_ROOT, ensureWorkspace, resolvePath } from '@/utils/workspace';
import { joinPosix } from '@/utils/workspace/paths';
import gitFs from './fs';
import gitHttp from './http';

/**
 * Local git for the coding workspace, powered by isomorphic-git (pure JS - no git binary
 * needed, works on Android and iOS). Repositories live in folders inside the workspace.
 *
 * Remote auth: one GitHub (or any HTTPS host) personal access token in the Keychain, sent as
 * basic auth. Commit author name / email live in the ui store.
 */

const TOKEN_SERVICE = 'in.crossberry.oxcode.git.token';
const AUTHOR_KEY = 'git_author';

export type GitAuthor = { name: string; email: string };

export type GitFileStatus = {
    path: string;
    /** What changed compared to the last commit */
    change: 'added' | 'modified' | 'deleted' | 'untracked';
    /** Whether the change is in the index (will be committed) */
    staged: boolean;
    /** Staged, then edited again */
    partiallyStaged: boolean;
};

export type GitCommit = {
    oid: string;
    message: string;
    author: string;
    email: string;
    timestamp: number;
};

export type GitRepoSummary = {
    /** Folder relative to the workspace root */
    dir: string;
    name: string;
    branch: string | null;
    remoteUrl: string | null;
};

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

export async function getGitToken(): Promise<string | null> {
    try {
        const stored = await Keychain.getGenericPassword({ service: TOKEN_SERVICE });
        return stored ? stored.password : null;
    } catch {
        return null;
    }
}

export async function setGitToken(token: string | null): Promise<void> {
    const value = String(token ?? '').trim();
    if (!value) {
        await Keychain.resetGenericPassword({ service: TOKEN_SERVICE }).catch(() => false);
        return;
    }
    await Keychain.setGenericPassword('git', value, {
        service: TOKEN_SERVICE,
        accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
}

export async function getGitAuthor(): Promise<GitAuthor> {
    const stored = await uiStore.getFromStorage<Partial<GitAuthor> | null>(AUTHOR_KEY, null);
    return {
        name: String(stored?.name || 'OxCode User'),
        email: String(stored?.email || 'oxcode@users.noreply.github.com'),
    };
}

export async function setGitAuthor(author: GitAuthor): Promise<void> {
    await uiStore.setToStorage(AUTHOR_KEY, { name: author.name.trim(), email: author.email.trim() });
}

async function authOptions() {
    const token = await getGitToken();
    return {
        onAuth: () => (token ? { username: 'x-access-token', password: token } : { cancel: true }),
        onAuthFailure: () => ({ cancel: true }),
    };
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

function repoDir(dir: string): string {
    return resolvePath(dir).absolute;
}

/** Throws a friendly error when `dir` is not a git repository */
export async function assertRepo(dir: string): Promise<string> {
    const absolute = repoDir(dir);
    try {
        await gitFs.promises.stat(`${absolute}/.git`);
    } catch {
        throw new Error(`${dir || '.'} is not a git repository. Clone or init one first.`);
    }
    return absolute;
}

export function repoNameFromUrl(url: string): string {
    const cleaned = url.trim().replace(/\/+$/, '').replace(/\.git$/, '');
    const name = cleaned.slice(cleaned.lastIndexOf('/') + 1).replace(/[^A-Za-z0-9._-]/g, '-');
    return name || 'repo';
}

function friendlyError(error: unknown): Error {
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as any)?.code;
    if (code === 'HttpError' && /401|403/.test(message)) return new Error('The remote rejected the credentials. Add a personal access token with repo access in Git settings.');
    if (code === 'UserCanceledError') return new Error('Authentication required. Add a personal access token in Git settings.');
    if (code === 'NotFoundError') return new Error(message);
    if (code === 'MergeNotSupportedError' || code === 'MergeConflictError') return new Error('The branches have conflicting changes that cannot be merged automatically on the phone. Commit or discard your changes and try again.');
    return error instanceof Error ? error : new Error(message);
}

// ---------------------------------------------------------------------------------------------
// Repositories
// ---------------------------------------------------------------------------------------------

/** Git repositories in the workspace (the root itself and one level of folders) */
export async function listRepositories(): Promise<GitRepoSummary[]> {
    await ensureWorkspace();
    const candidates = [''];
    for (const name of await gitFs.promises.readdir(WORKSPACE_ROOT)) {
        if (name.startsWith('.')) continue;
        candidates.push(name);
    }
    const repos: GitRepoSummary[] = [];
    for (const dir of candidates) {
        const absolute = dir ? `${WORKSPACE_ROOT}/${dir}` : WORKSPACE_ROOT;
        try {
            const stat = await gitFs.promises.stat(`${absolute}/.git`);
            if (!stat.isDirectory()) continue;
        } catch {
            continue;
        }
        const branch = await git.currentBranch({ fs: gitFs, dir: absolute }).catch(() => null);
        const remoteUrl = await git.getConfig({ fs: gitFs, dir: absolute, path: 'remote.origin.url' }).catch(() => null);
        repos.push({ dir, name: dir || 'workspace', branch: branch ?? null, remoteUrl: remoteUrl ?? null });
    }
    return repos;
}

export async function cloneRepository({ url, dir, branch, depth = 20, onProgress, signal }: {
    url: string;
    dir?: string;
    branch?: string;
    /** Shallow clone depth - phones have limited storage. 0 = full history. */
    depth?: number;
    onProgress?: (phase: string, loaded: number, total: number) => void;
    signal?: AbortSignal | null;
}): Promise<GitRepoSummary> {
    const cleanUrl = url.trim();
    if (!/^https:\/\//i.test(cleanUrl)) throw new Error('Only https:// repository URLs are supported.');
    await ensureWorkspace();
    const target = resolvePath(dir || repoNameFromUrl(cleanUrl), { forWrite: true });
    try {
        const existing = await gitFs.promises.readdir(target.absolute);
        if (existing.length > 0) throw new Error(`${target.relative} already exists and is not empty.`);
    } catch (error: any) {
        if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
    }
    await mkdirp(target.absolute);
    try {
        await git.clone({
            fs: gitFs,
            http: gitHttp as any,
            dir: target.absolute,
            url: cleanUrl,
            ref: branch || undefined,
            singleBranch: true,
            depth: depth > 0 ? depth : undefined,
            onProgress: onProgress ? (event) => onProgress(event.phase, event.loaded, event.total ?? 0) : undefined,
            ...(await authOptions()),
            ...(signal ? { signal } as any : {}),
        });
    } catch (error) {
        throw friendlyError(error);
    }
    const currentBranch = await git.currentBranch({ fs: gitFs, dir: target.absolute }).catch(() => null);
    return { dir: target.relative, name: target.relative, branch: currentBranch ?? null, remoteUrl: cleanUrl };
}

async function mkdirp(absolute: string) {
    const relative = absolute.slice(WORKSPACE_ROOT.length).split('/').filter(Boolean);
    let current = WORKSPACE_ROOT;
    for (const part of relative) {
        current = `${current}/${part}`;
        try {
            await gitFs.promises.mkdir(current);
        } catch (error: any) {
            if (error?.code !== 'EEXIST') throw error;
        }
    }
}

export async function initRepository(dir: string, defaultBranch = 'main'): Promise<GitRepoSummary> {
    const target = resolvePath(dir, { forWrite: !!dir });
    await ensureWorkspace();
    await mkdirp(target.absolute);
    await git.init({ fs: gitFs, dir: target.absolute, defaultBranch });
    return { dir: target.relative, name: target.relative || 'workspace', branch: defaultBranch, remoteUrl: null };
}

// ---------------------------------------------------------------------------------------------
// Status / diff / staging
// ---------------------------------------------------------------------------------------------

/**
 * isomorphic-git status matrix rows are [path, HEAD, WORKDIR, STAGE]:
 *   HEAD 0 absent, 1 present | WORKDIR 0 absent, 1 same as HEAD, 2 different | STAGE 0 absent, 1 same as HEAD, 2 same as workdir, 3 different from both
 */
export function describeStatusRow([path, head, workdir, stage]: [string, number, number, number]): GitFileStatus | null {
    if (head === 1 && workdir === 1 && stage === 1) return null; // unmodified
    if (head === 0 && workdir === 2 && stage === 0) return { path, change: 'untracked', staged: false, partiallyStaged: false };
    if (head === 0 && stage !== 0) return { path, change: 'added', staged: true, partiallyStaged: stage === 3 || (workdir === 2 && stage !== 2) };
    if (head === 1 && workdir === 0) return { path, change: 'deleted', staged: stage === 0, partiallyStaged: false };
    if (head === 1 && stage === 0) return { path, change: 'deleted', staged: true, partiallyStaged: workdir !== 0 };
    if (head === 1 && workdir === 2) return { path, change: 'modified', staged: stage === 2 || stage === 3, partiallyStaged: stage === 3 };
    if (head === 1 && workdir === 1 && stage !== 1) return { path, change: 'modified', staged: true, partiallyStaged: true };
    if (head === 0 && workdir === 0) return null;
    return { path, change: 'modified', staged: false, partiallyStaged: false };
}

export async function getStatus(dir: string): Promise<GitFileStatus[]> {
    const absolute = await assertRepo(dir);
    const matrix = await git.statusMatrix({ fs: gitFs, dir: absolute });
    return matrix
        .map((row) => describeStatusRow(row as [string, number, number, number]))
        .filter((row): row is GitFileStatus => !!row)
        .sort((a, b) => a.path.localeCompare(b.path));
}

async function readHeadFile(absolute: string, filepath: string): Promise<string> {
    try {
        const oid = await git.resolveRef({ fs: gitFs, dir: absolute, ref: 'HEAD' });
        const { blob } = await git.readBlob({ fs: gitFs, dir: absolute, oid, filepath });
        return new TextDecoder().decode(blob);
    } catch {
        return '';
    }
}

async function readWorkdirFile(absolute: string, filepath: string): Promise<string> {
    try {
        return (await gitFs.promises.readFile(`${absolute}/${filepath}`, 'utf8')) as string;
    } catch {
        return '';
    }
}

/** Diff of one file: last commit vs working copy */
export async function getFileDiff(dir: string, filepath: string): Promise<FileDiff> {
    const absolute = await assertRepo(dir);
    resolvePath(joinPosix(dir, filepath));
    const [before, after] = await Promise.all([readHeadFile(absolute, filepath), readWorkdirFile(absolute, filepath)]);
    if (looksBinary(before) || looksBinary(after)) return { hunks: [], additions: 0, deletions: 0, truncated: false, binary: true };
    return createFileDiff(before, after);
}

export async function stageFile(dir: string, file: GitFileStatus | string): Promise<void> {
    const absolute = await assertRepo(dir);
    const filepath = typeof file === 'string' ? file : file.path;
    const exists = await gitFs.promises.stat(`${absolute}/${filepath}`).then(() => true, () => false);
    if (exists) await git.add({ fs: gitFs, dir: absolute, filepath });
    else await git.remove({ fs: gitFs, dir: absolute, filepath });
}

export async function stageAll(dir: string): Promise<number> {
    const files = await getStatus(dir);
    for (const file of files) await stageFile(dir, file);
    return files.length;
}

export async function unstageFile(dir: string, filepath: string): Promise<void> {
    const absolute = await assertRepo(dir);
    try {
        await git.resetIndex({ fs: gitFs, dir: absolute, filepath });
    } catch {
        // No commits yet - drop it from the index entirely
        await git.remove({ fs: gitFs, dir: absolute, filepath });
    }
}

/** Throw away working copy changes to a file (restores the committed version, deletes untracked files) */
export async function discardFile(dir: string, file: GitFileStatus): Promise<void> {
    const absolute = await assertRepo(dir);
    if (file.change === 'untracked' || file.change === 'added') {
        await gitFs.promises.unlink(`${absolute}/${file.path}`).catch(() => { });
        await git.remove({ fs: gitFs, dir: absolute, filepath: file.path }).catch(() => { });
        return;
    }
    await git.checkout({ fs: gitFs, dir: absolute, filepaths: [file.path], force: true });
}

export async function commit(dir: string, message: string, { stageEverything = false }: { stageEverything?: boolean } = {}): Promise<{ oid: string; files: number }> {
    const absolute = await assertRepo(dir);
    const text = message.trim();
    if (!text) throw new Error('A commit message is required.');
    if (stageEverything) await stageAll(dir);
    const staged = (await getStatus(dir)).filter((file) => file.staged);
    if (staged.length === 0) throw new Error('Nothing is staged to commit.');
    const author = await getGitAuthor();
    const oid = await git.commit({ fs: gitFs, dir: absolute, message: text, author });
    return { oid, files: staged.length };
}

export async function getLog(dir: string, depth = 30): Promise<GitCommit[]> {
    const absolute = await assertRepo(dir);
    try {
        const entries = await git.log({ fs: gitFs, dir: absolute, depth });
        return entries.map(({ oid, commit: c }) => ({
            oid,
            message: c.message.trim(),
            author: c.author.name,
            email: c.author.email,
            timestamp: c.author.timestamp * 1000,
        }));
    } catch (error: any) {
        if (error?.code === 'NotFoundError') return []; // no commits yet
        throw error;
    }
}

// ---------------------------------------------------------------------------------------------
// Branches
// ---------------------------------------------------------------------------------------------

export async function getBranches(dir: string): Promise<{ current: string | null; local: string[]; remote: string[] }> {
    const absolute = await assertRepo(dir);
    const [current, local, remote] = await Promise.all([
        git.currentBranch({ fs: gitFs, dir: absolute }).catch(() => null),
        git.listBranches({ fs: gitFs, dir: absolute }).catch(() => [] as string[]),
        git.listBranches({ fs: gitFs, dir: absolute, remote: 'origin' }).catch(() => [] as string[]),
    ]);
    return { current: current ?? null, local, remote: remote.filter((name) => name !== 'HEAD') };
}

export async function checkoutBranch(dir: string, branch: string, { create = false }: { create?: boolean } = {}): Promise<void> {
    const absolute = await assertRepo(dir);
    const name = branch.trim();
    if (!name) throw new Error('A branch name is required.');
    const dirty = (await getStatus(dir)).filter((file) => file.change !== 'untracked');
    if (dirty.length > 0) throw new Error('Commit or discard your changes before switching branches.');
    if (create) await git.branch({ fs: gitFs, dir: absolute, ref: name, checkout: false });
    await git.checkout({ fs: gitFs, dir: absolute, ref: name });
}

// ---------------------------------------------------------------------------------------------
// Remotes
// ---------------------------------------------------------------------------------------------

export async function getRemoteUrl(dir: string): Promise<string | null> {
    const absolute = await assertRepo(dir);
    const url = await git.getConfig({ fs: gitFs, dir: absolute, path: 'remote.origin.url' }).catch(() => null);
    return url ?? null;
}

export async function setRemoteUrl(dir: string, url: string): Promise<void> {
    const absolute = await assertRepo(dir);
    await git.addRemote({ fs: gitFs, dir: absolute, remote: 'origin', url: url.trim(), force: true });
}

export async function pull(dir: string, onProgress?: (phase: string, loaded: number, total: number) => void): Promise<void> {
    const absolute = await assertRepo(dir);
    const author = await getGitAuthor();
    try {
        await git.pull({
            fs: gitFs,
            http: gitHttp as any,
            dir: absolute,
            singleBranch: true,
            fastForward: true,
            author,
            onProgress: onProgress ? (event) => onProgress(event.phase, event.loaded, event.total ?? 0) : undefined,
            ...(await authOptions()),
        });
    } catch (error) {
        throw friendlyError(error);
    }
}

export async function push(dir: string, { force = false }: { force?: boolean } = {}): Promise<{ ok: boolean; ref: string | null }> {
    const absolute = await assertRepo(dir);
    if (!(await getGitToken())) throw new Error('Pushing needs a personal access token. Add one in Git settings.');
    try {
        const result = await git.push({ fs: gitFs, http: gitHttp as any, dir: absolute, remote: 'origin', force, ...(await authOptions()) });
        const ref = Object.keys(result.refs ?? {})[0] ?? null;
        if (!result.ok) throw new Error(result.error || 'The remote rejected the push.');
        return { ok: true, ref };
    } catch (error) {
        throw friendlyError(error);
    }
}

/** owner/repo from a GitHub remote URL, or null for other hosts */
export function parseGitHubRemote(url: string | null | undefined): { owner: string; repo: string } | null {
    if (!url) return null;
    const match = url.trim().match(/github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
    return match ? { owner: match[1], repo: match[2] } : null;
}

export const GIT_STATUS_SYMBOL: Record<GitFileStatus['change'], string> = {
    added: 'A',
    modified: 'M',
    deleted: 'D',
    untracked: 'U',
};
