import i18n from "@/i18n";
import ToolApproval from "@/utils/ToolsManager/toolApproval";
import { type ToolExecutionContext } from "@/utils/ToolsManager";
import * as Git from "@/utils/git";
import { displayPath } from "@/utils/workspace";
import { compactDiffForModel, diffStat, errorMessage, forModel, parseToolArgs, reportGitOperation, type StreamEmitter } from "./shared";

const REPO_PARAM = { type: 'string', description: 'Repository folder relative to the workspace root, eg: "my-app". Use list_git_repos to find it.' } as const;

function base(id: string, nameKey: string, descriptionKey: string) {
    return {
        id,
        get name() { return i18n.t(nameKey); },
        get description() { return i18n.t(descriptionKey); },
        defaultEnabled: false,
        category: 'default' as const,
        group: 'git' as const,
        supportsOnDevice: false,
        config: {},
    };
}

export const gitRepos = {
    ...base('gitListRepos', 'tools.git.list_repos.name', 'tools.git.list_repos.description'),
    definition: {
        type: 'function',
        function: {
            name: 'list_git_repos',
            description: 'List the git repositories in the coding workspace with their current branch and remote.',
            parameters: { type: 'object', properties: {}, required: [] },
        },
    },
    execute: async function (): Promise<string> {
        try {
            const repos = await Git.listRepositories();
            if (repos.length === 0) return 'There are no git repositories in the workspace yet. Use git_clone, or the user can create one in the Git screen.';
            return repos.map((repo) => `${displayPath(repo.dir)} - branch ${repo.branch ?? '(none)'}${repo.remoteUrl ? ` - ${repo.remoteUrl}` : ''}`).join('\n');
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;

export const gitStatus = {
    ...base('gitStatus', 'tools.git.status.name', 'tools.git.status.description'),
    definition: {
        type: 'function',
        function: {
            name: 'git_status',
            description: 'Show changed, staged and untracked files of a git repository in the workspace (like `git status`).',
            parameters: { type: 'object', properties: { repo: REPO_PARAM }, required: ['repo'] },
        },
    },
    execute: async function (args: unknown): Promise<string> {
        try {
            const { repo } = parseToolArgs<{ repo: string }>(args, { repo: '' });
            const [branches, files] = await Promise.all([Git.getBranches(repo), Git.getStatus(repo)]);
            const header = `On branch ${branches.current ?? '(detached)'}`;
            if (files.length === 0) return `${header}\nNothing to commit, working tree clean.`;
            const rows = files.map((file) => `${file.staged ? 'staged  ' : 'unstaged'} ${Git.GIT_STATUS_SYMBOL[file.change]} ${file.path}`);
            return forModel(`${header}\n${rows.join('\n')}`);
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;

export const gitDiff = {
    ...base('gitDiff', 'tools.git.diff.name', 'tools.git.diff.description'),
    definition: {
        type: 'function',
        function: {
            name: 'git_diff',
            description: 'Show the uncommitted changes (last commit vs working copy) of one file, or of every changed file when path is omitted.',
            parameters: {
                type: 'object',
                properties: { repo: REPO_PARAM, path: { type: 'string', description: 'File path inside the repository. Omit for all changed files.' } },
                required: ['repo'],
            },
        },
    },
    execute: async function (args: unknown): Promise<string> {
        try {
            const { repo, path } = parseToolArgs<{ repo: string; path?: string }>(args, { repo: '' });
            const files = path ? [{ path }] : (await Git.getStatus(repo)).slice(0, 20);
            if (files.length === 0) return 'No uncommitted changes.';
            const sections: string[] = [];
            for (const file of files) {
                const diff = await Git.getFileDiff(repo, file.path);
                sections.push(`--- ${file.path} (${diffStat(diff)})\n${compactDiffForModel(diff, 80)}`);
            }
            return forModel(sections.join('\n\n'));
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;

export const gitLog = {
    ...base('gitLog', 'tools.git.log.name', 'tools.git.log.description'),
    definition: {
        type: 'function',
        function: {
            name: 'git_log',
            description: 'Show recent commits of a git repository in the workspace.',
            parameters: {
                type: 'object',
                properties: { repo: REPO_PARAM, limit: { type: 'number', description: 'How many commits (default 15, max 50).' } },
                required: ['repo'],
            },
        },
    },
    execute: async function (args: unknown): Promise<string> {
        try {
            const { repo, limit } = parseToolArgs<{ repo: string; limit?: number }>(args, { repo: '' });
            const commits = await Git.getLog(repo, Math.min(50, Math.max(1, Number(limit) || 15)));
            if (commits.length === 0) return 'No commits yet.';
            return commits.map((c) => `${c.oid.slice(0, 7)} ${new Date(c.timestamp).toISOString().slice(0, 10)} ${c.author}: ${c.message.split('\n')[0]}`).join('\n');
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;

export const gitCommit = {
    ...base('gitCommit', 'tools.git.commit.name', 'tools.git.commit.description'),
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function',
        function: {
            name: 'git_commit',
            description: 'Commit changes in a workspace git repository. By default every change (including new and deleted files) is staged first. The user approves first.',
            parameters: {
                type: 'object',
                properties: {
                    repo: REPO_PARAM,
                    message: { type: 'string', description: 'Commit message - short summary line, optional body after a blank line.' },
                    stage_all: { type: 'boolean', description: 'Stage every change before committing (default true). Set false to commit only what is already staged.' },
                },
                required: ['repo', 'message'],
            },
        },
    },
    execute: async function (args: unknown, streamEmitter: StreamEmitter, context: ToolExecutionContext = {}): Promise<string> {
        try {
            const { repo, message, stage_all } = parseToolArgs<{ repo: string; message: string; stage_all?: boolean }>(args, { repo: '', message: '' });
            if (!String(message ?? '').trim()) return 'Error: message is required.';
            const stageEverything = stage_all !== false;
            const files = (await Git.getStatus(repo)).filter((file) => stageEverything || file.staged);
            if (files.length === 0) return 'Nothing to commit.';
            const approval = await ToolApproval.request({
                skillName: 'git_commit',
                description: i18n.t('tools.git.approval.commit', { count: files.length, repo: displayPath(repo) }),
                payload: { repo: displayPath(repo), message, files: files.map((file) => `${Git.GIT_STATUS_SYMBOL[file.change]} ${file.path}`) },
                streamEmitter,
                signal: context.signal,
                autoApprove: context.autoApproveTools,
            });
            if (!approval.approved) return `${approval.message} Nothing was committed.`;
            const result = await Git.commit(repo, message, { stageEverything });
            const summary = `${result.oid.slice(0, 7)} ${message.split('\n')[0]}`;
            reportGitOperation(streamEmitter, { operation: 'commit', repo, summary });
            return `Committed ${result.files} file(s): ${summary}`;
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;

export const gitClone = {
    ...base('gitClone', 'tools.git.clone.name', 'tools.git.clone.description'),
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function',
        function: {
            name: 'git_clone',
            description: 'Clone a git repository over https into a new folder of the coding workspace (shallow, single branch). The user approves first.',
            parameters: {
                type: 'object',
                properties: {
                    url: { type: 'string', description: 'https URL eg: "https://github.com/owner/repo.git".' },
                    dir: { type: 'string', description: 'Folder name to clone into. Defaults to the repository name.' },
                    branch: { type: 'string', description: 'Branch to check out. Defaults to the remote default branch.' },
                },
                required: ['url'],
            },
        },
    },
    execute: async function (args: unknown, streamEmitter: StreamEmitter, context: ToolExecutionContext = {}): Promise<string> {
        try {
            const { url, dir, branch } = parseToolArgs<{ url: string; dir?: string; branch?: string }>(args, { url: '' });
            if (!url) return 'Error: url is required.';
            const target = dir || Git.repoNameFromUrl(url);
            const approval = await ToolApproval.request({
                skillName: 'git_clone',
                description: i18n.t('tools.git.approval.clone', { url, dir: target }),
                payload: { url, dir: target, ...(branch ? { branch } : {}) },
                streamEmitter,
                signal: context.signal,
                autoApprove: context.autoApproveTools,
            });
            if (!approval.approved) return `${approval.message} Nothing was cloned.`;
            let lastPhase = '';
            const repo = await Git.cloneRepository({
                url,
                dir: target,
                branch,
                signal: context.signal,
                onProgress: (phase) => {
                    if (phase === lastPhase) return;
                    lastPhase = phase;
                    streamEmitter('report_status', i18n.t('tools.git.status.clone_progress', { phase }));
                },
            });
            reportGitOperation(streamEmitter, { operation: 'clone', repo: repo.dir, summary: url });
            return `Cloned ${url} into ${repo.dir} (branch ${repo.branch ?? 'unknown'}). Use list_files to explore it.`;
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;

export const gitPush = {
    ...base('gitPush', 'tools.git.push.name', 'tools.git.push.description'),
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function',
        function: {
            name: 'git_push',
            description: 'Push the current branch of a workspace repository to its origin remote. Needs the user\'s access token (set in the Git screen). The user approves first.',
            parameters: { type: 'object', properties: { repo: REPO_PARAM }, required: ['repo'] },
        },
    },
    execute: async function (args: unknown, streamEmitter: StreamEmitter, context: ToolExecutionContext = {}): Promise<string> {
        try {
            const { repo } = parseToolArgs<{ repo: string }>(args, { repo: '' });
            const [branches, remote] = await Promise.all([Git.getBranches(repo), Git.getRemoteUrl(repo)]);
            if (!remote) return 'Error: this repository has no origin remote.';
            const approval = await ToolApproval.request({
                skillName: 'git_push',
                description: i18n.t('tools.git.approval.push', { branch: branches.current ?? 'HEAD', remote }),
                payload: { repo: displayPath(repo), branch: branches.current, remote },
                streamEmitter,
                signal: context.signal,
                autoApprove: context.autoApproveTools,
            });
            if (!approval.approved) return `${approval.message} Nothing was pushed.`;
            await Git.push(repo);
            reportGitOperation(streamEmitter, { operation: 'push', repo, summary: `${branches.current ?? 'HEAD'} → origin` });
            return `Pushed ${branches.current ?? 'HEAD'} to ${remote}.`;
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;
