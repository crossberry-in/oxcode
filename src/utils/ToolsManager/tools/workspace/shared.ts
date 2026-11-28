import { type ICommandRunAction, type IFileEditAction, type IGitAction } from "@/database/models/WorkspaceChat";
import { type FileDiff } from "@/utils/diff";
import { redactSecrets, truncateMiddle } from "@/utils/workspace/paths";
import { type StreamEmitter } from "../createFiles/shared";

export { parseToolArgs, type StreamEmitter } from "../createFiles/shared";

/**
 * Bits shared by the coding workspace tools - the mobile counterpart of noxs' `nx ai` tool layer
 * (linux-runtime/nx/ai/tools.py): READ tools run straight away, anything that changes files or
 * runs a command goes through `ToolApproval` first with a preview (diff / command) on the card.
 */

/** Max characters of tool output handed back to the model (head + tail kept), same as noxs */
export const MODEL_OUTPUT_LIMIT = 12_000;

/** Output kept on the persisted terminal card */
export const CARD_OUTPUT_LIMIT = 4_000;

/** Make tool output safe and compact for the model */
export function forModel(text: string, limit = MODEL_OUTPUT_LIMIT): string {
    return truncateMiddle(redactSecrets(text), limit);
}

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export function reportFileEdit(streamEmitter: StreamEmitter, path: string, operation: IFileEditAction['action']['operation'], diff: FileDiff) {
    const action: IFileEditAction = {
        type: 'file_edit',
        action: {
            path,
            operation,
            additions: diff.additions,
            deletions: diff.deletions,
            hunks: diff.hunks,
            truncated: diff.truncated,
            ...(diff.binary ? { binary: true } : {}),
        },
    };
    streamEmitter('report_action', action);
}

export function reportCommandRun(streamEmitter: StreamEmitter, action: ICommandRunAction['action']) {
    const tail = action.output.length > CARD_OUTPUT_LIMIT ? `…\n${action.output.slice(-CARD_OUTPUT_LIMIT)}` : action.output;
    streamEmitter('report_action', { type: 'command_run', action: { ...action, output: redactSecrets(tail) } } satisfies ICommandRunAction);
}

export function reportGitOperation(streamEmitter: StreamEmitter, action: IGitAction['action']) {
    streamEmitter('report_action', { type: 'git_operation', action } satisfies IGitAction);
}

/** One-line diff stat for model-facing messages eg: "+3 -1" */
export function diffStat(diff: FileDiff): string {
    if (diff.binary) return 'binary file';
    return `+${diff.additions} -${diff.deletions}`;
}

/** Plain-text unified-ish preview of a diff for the model (it already knows the content it wrote) */
export function compactDiffForModel(diff: FileDiff, maxLines = 60): string {
    if (diff.binary) return '(binary file)';
    const lines: string[] = [];
    for (const hunk of diff.hunks) {
        lines.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`);
        for (const line of hunk.lines) lines.push(`${line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}${line.text}`);
        if (lines.length >= maxLines) break;
    }
    const more = lines.length > maxLines ? `\n… (${lines.length - maxLines} more diff lines)` : '';
    return lines.slice(0, maxLines).join('\n') + more;
}
