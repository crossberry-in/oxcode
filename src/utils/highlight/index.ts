import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import dart from 'highlight.js/lib/languages/dart';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import gradle from 'highlight.js/lib/languages/gradle';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import lua from 'highlight.js/lib/languages/lua';
import makefile from 'highlight.js/lib/languages/makefile';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import plaintext from 'highlight.js/lib/languages/plaintext';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import scss from 'highlight.js/lib/languages/scss';
import shell from 'highlight.js/lib/languages/shell';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

/**
 * Syntax highlighting for chat code blocks and the workspace file viewer. highlight.js produces
 * HTML (`<span class="hljs-keyword">`); `highlightToTokens` turns that into a flat list of
 * `{ text, scope }` runs that React Native renders as nested <Text>.
 */

const LANGUAGES = {
    bash, c, cpp, csharp, css, dart, diff, dockerfile, go, gradle, ini, java, javascript, json, kotlin, lua,
    makefile, markdown, php, plaintext, python, ruby, rust, scss, shell, sql, swift, typescript, xml, yaml,
};

let registered = false;
function ensureRegistered() {
    if (registered) return;
    for (const [name, language] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, language);
    hljs.registerAliases(['sh', 'zsh', 'console', 'terminal'], { languageName: 'bash' });
    hljs.registerAliases(['js', 'jsx', 'mjs', 'cjs'], { languageName: 'javascript' });
    hljs.registerAliases(['ts', 'tsx', 'mts'], { languageName: 'typescript' });
    hljs.registerAliases(['py'], { languageName: 'python' });
    hljs.registerAliases(['kt', 'kts'], { languageName: 'kotlin' });
    hljs.registerAliases(['html', 'svg', 'xhtml', 'plist'], { languageName: 'xml' });
    hljs.registerAliases(['yml'], { languageName: 'yaml' });
    hljs.registerAliases(['toml', 'properties', 'conf', 'env'], { languageName: 'ini' });
    hljs.registerAliases(['md', 'mdx'], { languageName: 'markdown' });
    hljs.registerAliases(['rs'], { languageName: 'rust' });
    hljs.registerAliases(['rb'], { languageName: 'ruby' });
    hljs.registerAliases(['cs'], { languageName: 'csharp' });
    hljs.registerAliases(['h', 'hpp', 'cc'], { languageName: 'cpp' });
    hljs.registerAliases(['text', 'txt', 'plain'], { languageName: 'plaintext' });
    hljs.registerAliases(['patch'], { languageName: 'diff' });
    hljs.registerAliases(['jsonc', 'json5'], { languageName: 'json' });
    registered = true;
}

/** Highlighting very large blocks blocks the JS thread - show them plain */
export const MAX_HIGHLIGHT_CHARS = 30_000;

export type HighlightToken = { text: string; scope: string | null };

/** Language from a fence info string ("```ts title=x" -> "ts") or a file name ("src/a.tsx" -> "tsx") */
export function languageFromInfo(info: string | null | undefined): string {
    return String(info ?? '').trim().split(/\s+/)[0].replace(/^\{?\.?/, '').replace(/\}$/, '').toLowerCase();
}

const FILE_LANGUAGE: Record<string, string> = {
    dockerfile: 'dockerfile',
    makefile: 'makefile',
    'build.gradle': 'gradle',
    'settings.gradle': 'gradle',
    '.gitignore': 'bash',
    '.bashrc': 'bash',
    '.env': 'ini',
};

export function languageFromPath(path: string): string {
    const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    if (FILE_LANGUAGE[name]) return FILE_LANGUAGE[name];
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1) : '';
}

export function isSupportedLanguage(language: string): boolean {
    ensureRegistered();
    return !!language && !!hljs.getLanguage(language);
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'", '&#39;': "'" };
function unescapeHtml(text: string): string {
    return text.replace(/&(amp|lt|gt|quot|#x27|#39);/g, (entity) => ENTITIES[entity] ?? entity);
}

/** Flatten highlight.js HTML into runs, keeping the innermost scope of each run */
export function htmlToTokens(html: string): HighlightToken[] {
    const tokens: HighlightToken[] = [];
    const stack: string[] = [];
    const pattern = /<span class="([^"]+)">|<\/span>|([^<]+)/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(html)) !== null) {
        if (match[1] !== undefined) {
            // "hljs-title function_" -> "title"
            stack.push(match[1].split(' ')[0].replace(/^hljs-/, ''));
        } else if (match[0] === '</span>') {
            stack.pop();
        } else if (match[2] !== undefined) {
            const text = unescapeHtml(match[2]);
            const scope = stack.length ? stack[stack.length - 1] : null;
            const last = tokens[tokens.length - 1];
            if (last && last.scope === scope) last.text += text;
            else tokens.push({ text, scope });
        }
    }
    return tokens;
}

/**
 * Highlight `code`. Unknown languages are auto-detected only for short snippets (detection runs
 * every grammar); returns the detected language so the header can show it.
 */
export function highlightToTokens(code: string, language?: string | null): { tokens: HighlightToken[]; language: string | null } {
    if (!code || code.length > MAX_HIGHLIGHT_CHARS) return { tokens: [{ text: code, scope: null }], language: language || null };
    ensureRegistered();
    try {
        const lang = languageFromInfo(language);
        if (lang && hljs.getLanguage(lang)) {
            const result = hljs.highlight(code, { language: lang, ignoreIllegals: true });
            return { tokens: htmlToTokens(result.value), language: lang };
        }
        if (code.length <= 4_000) {
            const result = hljs.highlightAuto(code, ['javascript', 'typescript', 'python', 'bash', 'json', 'kotlin', 'java', 'xml', 'css', 'yaml', 'sql', 'go', 'rust', 'cpp']);
            if (result.relevance >= 5) return { tokens: htmlToTokens(result.value), language: result.language ?? null };
        }
    } catch {
        // fall through to plain text
    }
    return { tokens: [{ text: code, scope: null }], language: language ? languageFromInfo(language) : null };
}

/** One Dark-like palette keyed by highlight.js scope */
export const HIGHLIGHT_THEME: Record<string, string> = {
    keyword: '#C678DD',
    built_in: '#E5C07B',
    type: '#E5C07B',
    literal: '#56B6C2',
    number: '#D19A66',
    regexp: '#98C379',
    string: '#98C379',
    subst: '#E06C75',
    symbol: '#61AEEE',
    class: '#E5C07B',
    function: '#61AEEE',
    title: '#61AEEE',
    params: '#ABB2BF',
    comment: '#7F848E',
    doctag: '#C678DD',
    meta: '#61AEEE',
    'meta-keyword': '#C678DD',
    'meta-string': '#98C379',
    section: '#E06C75',
    tag: '#E06C75',
    name: '#E06C75',
    attr: '#D19A66',
    attribute: '#98C379',
    variable: '#E06C75',
    'template-variable': '#E06C75',
    property: '#E06C75',
    bullet: '#61AEEE',
    code: '#98C379',
    emphasis: '#C678DD',
    strong: '#D19A66',
    formula: '#56B6C2',
    link: '#61AEEE',
    quote: '#7F848E',
    selector: '#E06C75',
    'selector-tag': '#E06C75',
    'selector-id': '#61AEEE',
    'selector-class': '#D19A66',
    'selector-attr': '#C678DD',
    'selector-pseudo': '#56B6C2',
    addition: '#98C379',
    deletion: '#E06C75',
    operator: '#56B6C2',
    punctuation: '#ABB2BF',
    char: '#98C379',
};

export const CODE_TEXT_COLOR = '#ABB2BF';
export const CODE_BACKGROUND = '#1E1F22';
