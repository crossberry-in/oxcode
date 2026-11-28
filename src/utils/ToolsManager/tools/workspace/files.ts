import i18n from "@/i18n";
import ToolApproval from "@/utils/ToolsManager/toolApproval";
import {
    deletePath,
    displayPath,
    editTextFile,
    ensureWorkspace,
    formatSize,
    listTree,
    previewEdit,
    previewWrite,
    readTextFile,
    searchFiles,
    sliceLines,
    statPath,
    writeTextFile,
    type EditOperation,
} from "@/utils/workspace";
import { createFileDiff } from "@/utils/diff";
import { compactDiffForModel, diffStat, errorMessage, forModel, parseToolArgs, reportFileEdit, type StreamEmitter } from "./shared";
import { type ToolExecutionContext } from "@/utils/ToolsManager";

const WORKSPACE_NOTE = 'Paths are relative to the OxCode workspace folder (use "." for its root).';

/** Lines returned by one read_file call when no range is given */
const DEFAULT_READ_LINES = 400;

export const listFiles = {
    id: 'workspaceListFiles',
    get name() { return i18n.t('tools.workspace.list_files.name'); },
    get description() { return i18n.t('tools.workspace.list_files.description'); },
    defaultEnabled: false,
    category: 'default',
    group: 'workspace',
    supportsOnDevice: true,
    definition: {
        type: 'function',
        function: {
            name: 'list_files',
            description: `List files and folders in the coding workspace as a tree. ${WORKSPACE_NOTE} Heavy folders like node_modules and .git are not expanded.`,
            parameters: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'Folder to list. Defaults to the workspace root.' },
                    depth: { type: 'number', description: 'How many folder levels to show (1-5). Defaults to 2.' },
                },
                required: [],
            },
        },
    },
    config: {},
    execute: async function (args: unknown, streamEmitter: StreamEmitter): Promise<string> {
        try {
            const { path, depth } = parseToolArgs<{ path?: string; depth?: number }>(args, {});
            await ensureWorkspace();
            streamEmitter('report_status', i18n.t('tools.workspace.status.listing', { path: displayPath(String(path ?? '')) }));
            const tree = await listTree(path, { depth: Math.min(5, Math.max(1, Number(depth) || 2)) });
            if (tree.count === 0) return `${displayPath(String(path ?? ''))} is empty.`;
            return forModel(`${tree.text}${tree.truncated ? '\n… (listing truncated - list a subfolder to see more)' : ''}`);
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;

export const readFile = {
    id: 'workspaceReadFile',
    get name() { return i18n.t('tools.workspace.read_file.name'); },
    get description() { return i18n.t('tools.workspace.read_file.description'); },
    defaultEnabled: false,
    category: 'default',
    group: 'workspace',
    supportsOnDevice: true,
    definition: {
        type: 'function',
        function: {
            name: 'read_file',
            description: `Read a text file from the coding workspace. Lines are returned with line numbers ("12| code") - the numbers are not part of the file. ${WORKSPACE_NOTE} Large files: pass start_line / end_line to read a section.`,
            parameters: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'File to read.' },
                    start_line: { type: 'number', description: 'First line to read (1-based). Defaults to 1.' },
                    end_line: { type: 'number', description: 'Last line to read (inclusive).' },
                },
                required: ['path'],
            },
        },
    },
    config: {},
    execute: async function (args: unknown, streamEmitter: StreamEmitter): Promise<string> {
        try {
            const { path, start_line, end_line } = parseToolArgs<{ path: string; start_line?: number; end_line?: number }>(args, { path: '' });
            if (!path) return 'Error: path is required.';
            streamEmitter('report_status', i18n.t('tools.workspace.status.reading', { path }));
            const file = await readTextFile(path);
            if (file.content.includes('\u0000')) return `${file.path} is a binary file (${formatSize(file.size)}) and cannot be shown as text.`;
            if (!file.content.length) return `${file.path} is empty.`;
            const start = Number(start_line) || 1;
            const end = end_line ? Number(end_line) : start + DEFAULT_READ_LINES - 1;
            const slice = sliceLines(file.content, start, end);
            const header = `${file.path} (${slice.totalLines} lines, ${formatSize(file.size)}) - showing lines ${slice.start}-${slice.end}`;
            const more = slice.end < slice.totalLines ? `\n… ${slice.totalLines - slice.end} more lines. Call read_file with start_line ${slice.end + 1} to continue.` : '';
            return forModel(`${header}\n${slice.text}${more}`);
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;

export const searchWorkspace = {
    id: 'workspaceSearchFiles',
    get name() { return i18n.t('tools.workspace.search_files.name'); },
    get description() { return i18n.t('tools.workspace.search_files.description'); },
    defaultEnabled: false,
    category: 'default',
    group: 'workspace',
    supportsOnDevice: true,
    definition: {
        type: 'function',
        function: {
            name: 'search_files',
            description: `Find files in the coding workspace by name (glob) and/or search their content. ${WORKSPACE_NOTE} Returns matching paths, or path:line: text when a query is given.`,
            parameters: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Text to search for inside files (case-insensitive). Wrap in slashes for a regex, eg: "/use[A-Z]\\w+/". Omit to only match file names.' },
                    glob: { type: 'string', description: 'File name pattern eg: "*.ts", "src/**/*.tsx", "*.{js,json}". Defaults to all files.' },
                    path: { type: 'string', description: 'Folder to search in. Defaults to the workspace root.' },
                },
                required: [],
            },
        },
    },
    config: {},
    execute: async function (args: unknown, streamEmitter: StreamEmitter): Promise<string> {
        try {
            const { query, glob, path } = parseToolArgs<{ query?: string; glob?: string; path?: string }>(args, {});
            await ensureWorkspace();
            streamEmitter('report_status', i18n.t('tools.workspace.status.searching', { query: query || glob || '*' }));
            const result = await searchFiles({ query: query ?? '', glob: glob || '**/*', path: path ?? '' });
            if (result.matches.length === 0) return query ? `No matches for "${query}".` : 'No files matched.';
            const lines = result.matches.map((match) => (match.line ? `${match.path}:${match.line}: ${match.text}` : match.path));
            return forModel(`${lines.join('\n')}${result.truncated ? '\n… (more results - narrow the search)' : ''}`);
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;

export const writeFile = {
    id: 'workspaceWriteFile',
    get name() { return i18n.t('tools.workspace.write_file.name'); },
    get description() { return i18n.t('tools.workspace.write_file.description'); },
    defaultEnabled: false,
    category: 'default',
    group: 'workspace',
    supportsOnDevice: true,
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function',
        function: {
            name: 'write_file',
            description: `Create a new file, or replace the whole content of an existing one, in the coding workspace. Parent folders are created automatically. ${WORKSPACE_NOTE} To change part of an existing file prefer edit_file. The user approves the change after seeing a diff.`,
            parameters: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'File to write eg: "my-app/src/index.js".' },
                    content: { type: 'string', description: 'The complete new file content.' },
                },
                required: ['path', 'content'],
            },
        },
    },
    config: {},
    execute: async function (args: unknown, streamEmitter: StreamEmitter, context: ToolExecutionContext = {}): Promise<string> {
        try {
            const { path, content } = parseToolArgs<{ path: string; content: string }>(args, { path: '', content: '' });
            if (!path) return 'Error: path is required.';
            const text = String(content ?? '');
            await ensureWorkspace();
            const preview = await previewWrite(path, text);
            if (!preview.created && preview.before === text) return `${preview.path} already has exactly this content. Nothing changed.`;

            const approval = await ToolApproval.request({
                skillName: 'write_file',
                description: preview.created
                    ? i18n.t('tools.workspace.approval.create_file', { path: preview.path })
                    : i18n.t('tools.workspace.approval.overwrite_file', { path: preview.path }),
                payload: { path: preview.path, diff: preview.diff },
                streamEmitter,
                signal: context.signal,
                autoApprove: context.autoApproveTools,
            });
            if (!approval.approved) return `${approval.message} ${preview.path} was not written.`;

            const result = await writeTextFile(path, text);
            reportFileEdit(streamEmitter, result.path, result.created ? 'create' : 'overwrite', result.diff);
            return `${result.created ? 'Created' : 'Overwrote'} ${result.path} (${diffStat(result.diff)}, ${formatSize(result.bytes)}).`;
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;

type RawEdit = { old_text?: string; new_text?: string; replace_all?: boolean; oldText?: string; newText?: string };

function normalizeEdits(args: { edits?: RawEdit[] | string; old_text?: string; new_text?: string; replace_all?: boolean }): EditOperation[] {
    let raw: RawEdit[] = [];
    if (Array.isArray(args.edits)) raw = args.edits;
    else if (typeof args.edits === 'string') {
        try {
            const parsed = JSON.parse(args.edits);
            raw = Array.isArray(parsed) ? parsed : [];
        } catch {
            raw = [];
        }
    }
    if (raw.length === 0 && typeof args.old_text === 'string') raw = [{ old_text: args.old_text, new_text: args.new_text, replace_all: args.replace_all }];
    return raw.map((edit) => ({
        oldText: String(edit.old_text ?? edit.oldText ?? ''),
        newText: String(edit.new_text ?? edit.newText ?? ''),
        replaceAll: !!edit.replace_all,
    }));
}

export const editFile = {
    id: 'workspaceEditFile',
    get name() { return i18n.t('tools.workspace.edit_file.name'); },
    get description() { return i18n.t('tools.workspace.edit_file.description'); },
    defaultEnabled: false,
    category: 'default',
    group: 'workspace',
    supportsOnDevice: true,
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function',
        function: {
            name: 'edit_file',
            description: `Change part of an existing file in the coding workspace by exact search and replace. Each old_text must match the file exactly once (copy it from read_file output without the line number prefix, keep indentation). Include a few surrounding lines to make it unique. ${WORKSPACE_NOTE} The user approves the change after seeing a diff.`,
            parameters: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'File to edit.' },
                    edits: {
                        type: 'array',
                        description: 'Replacements applied in order.',
                        items: {
                            type: 'object',
                            properties: {
                                old_text: { type: 'string', description: 'Exact text currently in the file.' },
                                new_text: { type: 'string', description: 'Text to put in its place (empty string deletes it).' },
                                replace_all: { type: 'boolean', description: 'Replace every occurrence instead of requiring exactly one.' },
                            },
                            required: ['old_text', 'new_text'],
                        },
                    },
                },
                required: ['path', 'edits'],
            },
        },
    },
    config: {},
    execute: async function (args: unknown, streamEmitter: StreamEmitter, context: ToolExecutionContext = {}): Promise<string> {
        try {
            const parsed = parseToolArgs<{ path: string; edits?: RawEdit[]; old_text?: string; new_text?: string; replace_all?: boolean }>(args, { path: '' });
            if (!parsed.path) return 'Error: path is required.';
            const edits = normalizeEdits(parsed);
            if (edits.length === 0) return 'Error: edits is required - a list of { old_text, new_text }.';
            const preview = await previewEdit(parsed.path, edits);
            if (preview.before === preview.after) return 'The edits produce no change.';

            const approval = await ToolApproval.request({
                skillName: 'edit_file',
                description: i18n.t('tools.workspace.approval.edit_file', { path: preview.path }),
                payload: { path: preview.path, diff: preview.diff },
                streamEmitter,
                signal: context.signal,
                autoApprove: context.autoApproveTools,
            });
            if (!approval.approved) return `${approval.message} ${preview.path} was not changed.`;

            const result = await editTextFile(parsed.path, edits);
            reportFileEdit(streamEmitter, result.path, 'edit', result.diff);
            return `Edited ${result.path} (${diffStat(result.diff)}):\n${compactDiffForModel(result.diff, 40)}`;
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;

export const deleteFile = {
    id: 'workspaceDeleteFile',
    get name() { return i18n.t('tools.workspace.delete_file.name'); },
    get description() { return i18n.t('tools.workspace.delete_file.description'); },
    defaultEnabled: false,
    category: 'default',
    group: 'workspace',
    supportsOnDevice: true,
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function',
        function: {
            name: 'delete_file',
            description: `Delete a file or a folder (with everything in it) from the coding workspace. ${WORKSPACE_NOTE} The user approves first.`,
            parameters: {
                type: 'object',
                properties: { path: { type: 'string', description: 'File or folder to delete.' } },
                required: ['path'],
            },
        },
    },
    config: {},
    execute: async function (args: unknown, streamEmitter: StreamEmitter, context: ToolExecutionContext = {}): Promise<string> {
        try {
            const { path } = parseToolArgs<{ path: string }>(args, { path: '' });
            if (!path) return 'Error: path is required.';
            const info = await statPath(path);
            if (!info) return `Error: ${path} does not exist.`;
            let diff: ReturnType<typeof createFileDiff> | null = null;
            if (info.type === 'file' && info.size < 256 * 1024) {
                const { content } = await readTextFile(path);
                diff = createFileDiff(content, '');
            }
            const approval = await ToolApproval.request({
                skillName: 'delete_file',
                description: info.type === 'dir'
                    ? i18n.t('tools.workspace.approval.delete_folder', { path: info.path })
                    : i18n.t('tools.workspace.approval.delete_file', { path: info.path }),
                payload: diff ? { path: info.path, diff } : { path: info.path },
                streamEmitter,
                signal: context.signal,
                autoApprove: context.autoApproveTools,
            });
            if (!approval.approved) return `${approval.message} ${info.path} was not deleted.`;
            await deletePath(path);
            if (diff) reportFileEdit(streamEmitter, info.path, 'delete', diff);
            return `Deleted ${info.type === 'dir' ? 'folder' : 'file'} ${info.path}.`;
        } catch (error) {
            return `Error: ${errorMessage(error)}`;
        }
    },
} as const;
