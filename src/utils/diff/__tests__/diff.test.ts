import { createFileDiff, diffLines, formatUnifiedDiff, splitLines } from '@/utils/diff';

function apply(oldLines: string[], newLines: string[]) {
    // Rebuild both sides from the edit script to prove it is a valid transformation
    const ops = diffLines(oldLines, newLines);
    const rebuiltOld: string[] = [];
    const rebuiltNew: string[] = [];
    for (const op of ops) {
        if (op.kind !== 'add') rebuiltOld.push(oldLines[op.oldIndex]);
        if (op.kind !== 'del') rebuiltNew.push(newLines[op.newIndex]);
    }
    return { rebuiltOld, rebuiltNew, ops };
}

describe('diffLines', () => {
    test.each([
        [[], []],
        [[], ['a', 'b']],
        [['a', 'b'], []],
        [['a', 'b', 'c'], ['a', 'x', 'c']],
        [['a', 'b', 'c', 'a', 'b', 'b', 'a'], ['c', 'b', 'a', 'b', 'a', 'c']],
        [['one', 'two', 'three'], ['zero', 'one', 'two', 'three', 'four']],
    ])('edit script reproduces both sides (%j -> %j)', (oldLines, newLines) => {
        const { rebuiltOld, rebuiltNew } = apply(oldLines, newLines);
        expect(rebuiltOld).toEqual(oldLines);
        expect(rebuiltNew).toEqual(newLines);
    });

    test('finds the minimal edit for the classic Myers example', () => {
        const { ops } = apply('ABCABBA'.split(''), 'CBABAC'.split(''));
        expect(ops.filter((op) => op.kind !== 'context')).toHaveLength(5);
    });

    test('random inputs always round-trip', () => {
        let seed = 7;
        const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
        for (let round = 0; round < 200; round++) {
            const a = Array.from({ length: Math.floor(rand() * 20) }, () => 'abcd'[Math.floor(rand() * 4)]);
            const b = Array.from({ length: Math.floor(rand() * 20) }, () => 'abcd'[Math.floor(rand() * 4)]);
            const { rebuiltOld, rebuiltNew } = apply(a, b);
            expect(rebuiltOld).toEqual(a);
            expect(rebuiltNew).toEqual(b);
        }
    });
});

describe('createFileDiff', () => {
    const oldText = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';

    test('counts and hunks for a one-line change', () => {
        const newText = oldText.replace('line 10\n', 'line ten\n');
        const diff = createFileDiff(oldText, newText);
        expect(diff.additions).toBe(1);
        expect(diff.deletions).toBe(1);
        expect(diff.hunks).toHaveLength(1);
        const [hunk] = diff.hunks;
        expect(hunk.oldStart).toBe(7);
        expect(hunk.oldLines).toBe(7);
        expect(hunk.newLines).toBe(7);
        expect(hunk.lines.map((l) => l.kind)).toEqual(['context', 'context', 'context', 'del', 'add', 'context', 'context', 'context']);
    });

    test('separate changes far apart become separate hunks', () => {
        const newText = oldText.replace('line 2\n', 'line 2b\n').replace('line 18\n', 'line 18b\n');
        expect(createFileDiff(oldText, newText).hunks).toHaveLength(2);
    });

    test('new file is all additions, CRLF is normalized', () => {
        const diff = createFileDiff('', 'a\r\nb\r\n');
        expect(diff.additions).toBe(2);
        expect(diff.deletions).toBe(0);
        expect(diff.hunks[0].lines.map((l) => l.text)).toEqual(['a', 'b']);
    });

    test('truncates long diffs but keeps exact counts', () => {
        const big = Array.from({ length: 1000 }, (_, i) => `x${i}`).join('\n');
        const diff = createFileDiff('', big, { maxLines: 50 });
        expect(diff.additions).toBe(1000);
        expect(diff.truncated).toBe(true);
        expect(diff.hunks.reduce((n, h) => n + h.lines.length, 0)).toBe(50);
    });

    test('binary content is detected', () => {
        expect(createFileDiff('a\u0000b', 'c').binary).toBe(true);
    });

    test('unified text output', () => {
        const text = formatUnifiedDiff(createFileDiff('a\nb\n', 'a\nc\n'), 'a/file.txt', 'b/file.txt');
        expect(text).toBe('--- a/file.txt\n+++ b/file.txt\n@@ -1,2 +1,2 @@\n a\n-b\n+c');
    });

    test('splitLines ignores the trailing newline', () => {
        expect(splitLines('a\nb\n')).toEqual(['a', 'b']);
        expect(splitLines('')).toEqual([]);
    });
});
