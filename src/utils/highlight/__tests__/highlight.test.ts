import { highlightToTokens, isSupportedLanguage, htmlToTokens, languageFromInfo, languageFromPath } from '@/utils/highlight';

describe('highlight', () => {
  it('reads the language from a fence info string', () => {
    expect(languageFromInfo('ts')).toBe('ts');
    expect(languageFromInfo('Python {.numberLines}')).toBe('python');
    expect(languageFromInfo('')).toBe('');
    expect(languageFromInfo(undefined)).toBe('');
  });

  it('maps file extensions to languages', () => {
    // Extensions are returned as highlight.js aliases, which all resolve to a registered grammar.
    expect(isSupportedLanguage(languageFromPath('src/App.tsx'))).toBe(true);
    expect(isSupportedLanguage(languageFromPath('main.py'))).toBe(true);
    expect(isSupportedLanguage(languageFromPath('build.gradle.kts'))).toBe(true);
  });

  it('turns highlight.js html into flat tokens and unescapes entities', () => {
    const tokens = htmlToTokens('<span class="hljs-keyword">const</span> a = <span class="hljs-string">&quot;&lt;b&gt;&quot;</span>');
    expect(tokens.map((token) => token.text).join('')).toBe('const a = "<b>"');
    expect(tokens[0]).toEqual({ text: 'const', scope: 'keyword' });
    expect(tokens.find((token) => token.scope === 'string')?.text).toBe('"<b>"');
  });

  it('keeps the exact source text when highlighting', () => {
    const code = 'def add(a, b):\n    return a + b  # sum\n';
    const { tokens, language } = highlightToTokens(code, 'python');
    expect(language).toBe('python');
    expect(tokens.map((token) => token.text).join('')).toBe(code);
    expect(tokens.some((token) => token.scope === 'keyword')).toBe(true);
  });

  it('falls back to plain text for unknown languages without throwing', () => {
    const { tokens } = highlightToTokens('hello <world>', 'definitely-not-a-language');
    expect(tokens.map((token) => token.text).join('')).toBe('hello <world>');
  });
});
