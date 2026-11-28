/**
 * Line diff for the green/red "+ / -" views (chat edit cards, approval previews, the Git screen).
 *
 * Myers' O((N+M)·D) shortest-edit-script algorithm on lines, then grouped into unified-diff
 * hunks with a few lines of context. Pure TypeScript with no React Native imports so it can be
 * unit tested and reused by the agent tools.
 */

export type DiffLineKind = 'context' | 'add' | 'del';

export type DiffLine = {
    kind: DiffLineKind;
    text: string;
    /** 1-based line number in the old text (absent for additions) */
    oldLine?: number;
    /** 1-based line number in the new text (absent for deletions) */
    newLine?: number;
};

export type DiffHunk = {
    oldStart: number;
    oldLines: number;
    newStart: number;
    newLines: number;
    lines: DiffLine[];
};

export type FileDiff = {
    hunks: DiffHunk[];
    additions: number;
    deletions: number;
    /** Hunks were cut to keep the payload small - the counts above are still exact */
    truncated: boolean;
    /** One side looked binary - no line diff was computed */
    binary?: boolean;
};

/** Split text into lines, ignoring the trailing newline (so "a\n" is one line, not two) */
export function splitLines(text: string): string[] {
    if (!text) return [];
    const normalized = text.replace(/\r\n?/g, '\n');
    const lines = normalized.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    return lines;
}

/** Heuristic used by git: a NUL byte in the first 8000 chars means binary */
export function looksBinary(text: string): boolean {
    return text.slice(0, 8000).includes('\u0000');
}

type Op = { kind: DiffLineKind; oldIndex: number; newIndex: number };

/**
 * Myers diff on two line arrays. Returns the edit script as a list of ops in order.
 * Falls back to "delete everything, add everything" when the edit distance would be huge, so a
 * rewrite of a big file never freezes the JS thread.
 */
export function diffLines(oldLines: string[], newLines: string[], maxEditDistance = 4000): Op[] {
    // Trim the common prefix / suffix first - typical edits touch a small middle section
    let start = 0;
    while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++;
    let oldEnd = oldLines.length;
    let newEnd = newLines.length;
    while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
        oldEnd--;
        newEnd--;
    }

    const ops: Op[] = [];
    for (let i = 0; i < start; i++) ops.push({ kind: 'context', oldIndex: i, newIndex: i });

    const a = oldLines.slice(start, oldEnd);
    const b = newLines.slice(start, newEnd);
    const middle = myers(a, b, maxEditDistance);
    for (const op of middle) ops.push({ kind: op.kind, oldIndex: op.oldIndex + start, newIndex: op.newIndex + start });

    for (let i = 0; i < oldLines.length - oldEnd; i++) {
        ops.push({ kind: 'context', oldIndex: oldEnd + i, newIndex: newEnd + i });
    }
    return ops;
}

function myers(a: string[], b: string[], maxD: number): Op[] {
    const n = a.length;
    const m = b.length;
    if (n === 0) return b.map((_, j) => ({ kind: 'add' as const, oldIndex: 0, newIndex: j }));
    if (m === 0) return a.map((_, i) => ({ kind: 'del' as const, oldIndex: i, newIndex: 0 }));

    const max = Math.min(n + m, maxD);
    const offset = max;
    let v = new Int32Array(2 * max + 2);
    const trace: Int32Array[] = [];
    let found = false;

    outer: for (let d = 0; d <= max; d++) {
        trace.push(v.slice());
        for (let k = -d; k <= d; k += 2) {
            let x: number;
            if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) x = v[offset + k + 1];
            else x = v[offset + k - 1] + 1;
            let y = x - k;
            while (x < n && y < m && a[x] === b[y]) {
                x++;
                y++;
            }
            v[offset + k] = x;
            if (x >= n && y >= m) {
                found = true;
                break outer;
            }
        }
    }

    if (!found) {
        // Too different - show it as a full replacement
        return [
            ...a.map((_, i) => ({ kind: 'del' as const, oldIndex: i, newIndex: 0 })),
            ...b.map((_, j) => ({ kind: 'add' as const, oldIndex: n, newIndex: j })),
        ];
    }

    // Backtrack through the saved V arrays
    const ops: Op[] = [];
    let x = n;
    let y = m;
    for (let d = trace.length - 1; d >= 0; d--) {
        const vd = trace[d];
        const k = x - y;
        let prevK: number;
        if (k === -d || (k !== d && vd[offset + k - 1] < vd[offset + k + 1])) prevK = k + 1;
        else prevK = k - 1;
        const prevX = vd[offset + prevK];
        const prevY = prevX - prevK;
        while (x > prevX && y > prevY) {
            x--;
            y--;
            ops.push({ kind: 'context', oldIndex: x, newIndex: y });
        }
        if (d > 0) {
            if (x === prevX) ops.push({ kind: 'add', oldIndex: x, newIndex: prevY });
            else ops.push({ kind: 'del', oldIndex: prevX, newIndex: y });
        }
        x = prevX;
        y = prevY;
    }
    return ops.reverse();
}

/**
 * Unified diff between two texts, grouped into hunks with `context` lines around each change.
 * `maxLines` caps the lines kept across all hunks (the counts stay exact).
 */
export function createFileDiff(oldText: string, newText: string, { context = 3, maxLines = 400 }: { context?: number; maxLines?: number } = {}): FileDiff {
    if (looksBinary(oldText) || looksBinary(newText)) {
        return { hunks: [], additions: 0, deletions: 0, truncated: false, binary: true };
    }
    const oldLines = splitLines(oldText);
    const newLines = splitLines(newText);
    const ops = diffLines(oldLines, newLines);

    let additions = 0;
    let deletions = 0;
    const lines: DiffLine[] = ops.map((op) => {
        if (op.kind === 'add') {
            additions++;
            return { kind: 'add', text: newLines[op.newIndex], newLine: op.newIndex + 1 };
        }
        if (op.kind === 'del') {
            deletions++;
            return { kind: 'del', text: oldLines[op.oldIndex], oldLine: op.oldIndex + 1 };
        }
        return { kind: 'context', text: oldLines[op.oldIndex], oldLine: op.oldIndex + 1, newLine: op.newIndex + 1 };
    });

    // Group changes into hunks
    const hunks: DiffHunk[] = [];
    let i = 0;
    let kept = 0;
    let truncated = false;
    while (i < lines.length) {
        if (lines[i].kind === 'context') {
            i++;
            continue;
        }
        const hunkStart = Math.max(0, i - context);
        let end = i;
        // Extend while the next change is within 2*context lines
        while (end < lines.length) {
            if (lines[end].kind !== 'context') {
                end++;
                continue;
            }
            let next = end;
            while (next < lines.length && lines[next].kind === 'context') next++;
            if (next < lines.length && next - end <= context * 2) {
                end = next;
                continue;
            }
            break;
        }
        const hunkEnd = Math.min(lines.length, end + context);
        let hunkLines = lines.slice(hunkStart, hunkEnd);
        if (kept + hunkLines.length > maxLines) {
            hunkLines = hunkLines.slice(0, Math.max(0, maxLines - kept));
            truncated = true;
        }
        if (hunkLines.length > 0) {
            const firstOld = hunkLines.find((line) => line.oldLine !== undefined)?.oldLine;
            const firstNew = hunkLines.find((line) => line.newLine !== undefined)?.newLine;
            const oldCount = hunkLines.filter((line) => line.kind !== 'add').length;
            const newCount = hunkLines.filter((line) => line.kind !== 'del').length;
            hunks.push({
                oldStart: firstOld ?? (oldCount === 0 ? Math.max(0, (lines[hunkStart - 1]?.oldLine ?? 0)) : 1),
                oldLines: oldCount,
                newStart: firstNew ?? (newCount === 0 ? Math.max(0, (lines[hunkStart - 1]?.newLine ?? 0)) : 1),
                newLines: newCount,
                lines: hunkLines,
            });
            kept += hunkLines.length;
        }
        if (truncated) break;
        i = hunkEnd;
    }

    return { hunks, additions, deletions, truncated };
}

/** Render a FileDiff as classic unified diff text (used for tool results the model reads) */
export function formatUnifiedDiff(diff: FileDiff, oldName = 'a', newName = 'b'): string {
    if (diff.binary) return `Binary files ${oldName} and ${newName} differ`;
    const out: string[] = [`--- ${oldName}`, `+++ ${newName}`];
    for (const hunk of diff.hunks) {
        out.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`);
        for (const line of hunk.lines) {
            out.push(`${line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}${line.text}`);
        }
    }
    if (diff.truncated) out.push('... (diff truncated)');
    return out.join('\n');
}
