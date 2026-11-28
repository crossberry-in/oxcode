/**
 * Pure text helpers shared by the file tools (no React Native imports, unit tested).
 */

/** Read a 1-based inclusive line range, with line numbers for the model */
export function sliceLines(content: string, startLine = 1, endLine?: number): { text: string; totalLines: number; start: number; end: number } {
    const lines = content.split('\n');
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    const totalLines = lines.length;
    const start = Math.max(1, Math.floor(startLine || 1));
    const end = Math.min(totalLines, Math.floor(endLine ?? totalLines));
    const width = String(end).length;
    const text = lines
        .slice(start - 1, end)
        .map((line, index) => `${String(start + index).padStart(width, ' ')}| ${line}`)
        .join('\n');
    return { text, totalLines, start, end };
}

export type EditOperation = {
    /** Exact text to find (whitespace included) */
    oldText: string;
    newText: string;
    /** Replace every occurrence instead of requiring exactly one */
    replaceAll?: boolean;
};

export class EditError extends Error { }

/**
 * Apply search / replace edits to file content in memory. Each `oldText` must match exactly once
 * (unless `replaceAll`), so the model cannot silently edit the wrong spot.
 */
export function applyEdits(content: string, edits: EditOperation[]): string {
    let result = content;
    edits.forEach((edit, index) => {
        const label = edits.length > 1 ? `Edit ${index + 1}: ` : '';
        if (typeof edit.oldText !== 'string' || edit.oldText.length === 0) throw new EditError(`${label}old_text is empty. To create or overwrite a file use write_file.`);
        if (typeof edit.newText !== 'string') throw new EditError(`${label}new_text is missing.`);
        if (edit.oldText === edit.newText) throw new EditError(`${label}old_text and new_text are identical.`);
        let occurrences = result.split(edit.oldText).length - 1;
        let oldText = edit.oldText;
        // Models often get line endings wrong - retry with the file's CRLF
        if (occurrences === 0 && result.includes('\r\n') && !oldText.includes('\r\n')) {
            const crlf = oldText.replace(/\n/g, '\r\n');
            const crlfCount = result.split(crlf).length - 1;
            if (crlfCount > 0) {
                oldText = crlf;
                occurrences = crlfCount;
                edit = { ...edit, newText: edit.newText.replace(/\r?\n/g, '\r\n') };
            }
        }
        if (occurrences === 0) throw new EditError(`${label}old_text was not found in the file. Read the file again and copy the exact text, including indentation.`);
        if (occurrences > 1 && !edit.replaceAll) throw new EditError(`${label}old_text matches ${occurrences} places. Include more surrounding lines so it is unique, or set replace_all.`);
        result = edit.replaceAll ? result.split(oldText).join(edit.newText) : result.replace(oldText, () => edit.newText);
    });
    return result;
}
