import { memo, useMemo, useState } from "react";
import { ScrollView, Text, TouchableOpacity, View, type TextStyle } from "react-native";
import Clipboard from "@react-native-clipboard/clipboard";
import { Check, Copy } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { CODE_BACKGROUND, CODE_TEXT_COLOR, HIGHLIGHT_THEME, highlightToTokens, type HighlightToken } from "@/utils/highlight";
import { type DiffLine, type FileDiff } from "@/utils/diff";

export const MONO_FONT = 'monospace';

export const CODE_COLORS = {
    background: CODE_BACKGROUND,
    header: '#2A2B2F',
    border: 'rgba(255,255,255,0.08)',
    text: CODE_TEXT_COLOR,
    muted: '#8B8D93',
    accent: '#84CAFF',
    /** green-400 text / green bg for added lines */
    addText: '#86EFAC',
    addBackground: 'rgba(34,197,94,0.16)',
    addGutter: 'rgba(34,197,94,0.28)',
    /** red-400 text / red bg for removed lines */
    delText: '#FCA5A5',
    delBackground: 'rgba(239,68,68,0.16)',
    delGutter: 'rgba(239,68,68,0.28)',
    hunk: 'rgba(132,202,255,0.10)',
} as const;

/** Highlighted code as one selectable <Text> with nested coloured runs */
export const HighlightedText = memo(function HighlightedText({ tokens, style }: { tokens: HighlightToken[]; style?: TextStyle }) {
    return (
        <Text selectable style={[{ color: CODE_COLORS.text, fontFamily: MONO_FONT, fontSize: 13, lineHeight: 19 }, style]}>
            {tokens.map((token, index) => (
                token.scope && HIGHLIGHT_THEME[token.scope]
                    ? <Text key={index} style={{ color: HIGHLIGHT_THEME[token.scope], fontStyle: token.scope === 'comment' ? 'italic' : 'normal' }}>{token.text}</Text>
                    : token.text
            ))}
        </Text>
    );
});

export function useCopy(text: string) {
    const [copied, setCopied] = useState(false);
    const copy = () => {
        Clipboard.setString(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
    };
    return { copied, copy };
}

/**
 * Fenced code block: language label + copy button header, syntax highlighted body that scrolls
 * sideways instead of wrapping (wrapped code is hard to read on a phone).
 */
export const CodeBlock = memo(function CodeBlock({ code, language, maxHeight }: { code: string; language?: string | null; maxHeight?: number }) {
    const { t } = useTranslation();
    const trimmed = code.replace(/\n$/, '');
    const { tokens, language: detected } = useMemo(() => highlightToTokens(trimmed, language), [trimmed, language]);
    const { copied, copy } = useCopy(trimmed);
    const label = detected || language || t('code.block.plain');
    return (
        <View style={{ width: '100%', backgroundColor: CODE_COLORS.background, borderRadius: 10, borderWidth: 1, borderColor: CODE_COLORS.border, overflow: 'hidden', marginVertical: 6 }}>
            <View className="flex flex-row items-center justify-between" style={{ backgroundColor: CODE_COLORS.header, paddingLeft: 12, paddingRight: 6, height: 34 }}>
                <Text style={{ color: CODE_COLORS.muted, fontSize: 12, fontFamily: MONO_FONT }}>{label}</Text>
                <TouchableOpacity
                    onPress={copy}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('code.block.copy_label')}
                    className="flex flex-row items-center"
                    style={{ gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}
                >
                    {copied ? <Check size={14} color={CODE_COLORS.addText} weight="bold" /> : <Copy size={14} color={CODE_COLORS.muted} />}
                    <Text style={{ color: copied ? CODE_COLORS.addText : CODE_COLORS.muted, fontSize: 12 }}>{copied ? t('common.copied') : t('common.copy')}</Text>
                </TouchableOpacity>
            </View>
            <ScrollView nestedScrollEnabled style={maxHeight ? { maxHeight } : undefined}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ padding: 12 }}>
                    <HighlightedText tokens={tokens} />
                </ScrollView>
            </ScrollView>
        </View>
    );
});

function lineColors(kind: DiffLine['kind']) {
    if (kind === 'add') return { background: CODE_COLORS.addBackground, gutter: CODE_COLORS.addGutter, text: CODE_COLORS.addText, sign: '+' };
    if (kind === 'del') return { background: CODE_COLORS.delBackground, gutter: CODE_COLORS.delGutter, text: CODE_COLORS.delText, sign: '-' };
    return { background: 'transparent', gutter: 'transparent', text: CODE_COLORS.text, sign: ' ' };
}

/** "+12 −3" in green / red */
export function DiffStat({ additions, deletions, size = 12 }: { additions: number; deletions: number; size?: number }) {
    return (
        <Text style={{ fontFamily: MONO_FONT, fontSize: size }}>
            <Text style={{ color: CODE_COLORS.addText }}>+{additions}</Text>
            <Text style={{ color: CODE_COLORS.muted }}> </Text>
            <Text style={{ color: CODE_COLORS.delText }}>−{deletions}</Text>
        </Text>
    );
}

/**
 * Unified diff: old / new line numbers, +/− sign, green background for added lines and red for
 * removed ones, a blue separator per hunk. Scrolls sideways for long lines.
 */
export const DiffView = memo(function DiffView({ diff, maxLines, maxHeight }: { diff: FileDiff; maxLines?: number; maxHeight?: number }) {
    const { t } = useTranslation();
    if (diff.binary) return <Text style={{ color: CODE_COLORS.muted, fontSize: 13, padding: 12 }}>{t('code.diff.binary')}</Text>;
    if (diff.hunks.length === 0) return <Text style={{ color: CODE_COLORS.muted, fontSize: 13, padding: 12 }}>{t('code.diff.no_changes')}</Text>;

    let shown = 0;
    let hidden = 0;
    const width = String(Math.max(...diff.hunks.map((hunk) => Math.max(hunk.oldStart + hunk.oldLines, hunk.newStart + hunk.newLines)))).length;
    const gutterWidth = Math.max(2, width) * 8 + 6;

    const body = (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ minWidth: '100%', paddingVertical: 4 }}>
                {diff.hunks.map((hunk, hunkIndex) => {
                    if (maxLines && shown >= maxLines) {
                        hidden += hunk.lines.length;
                        return null;
                    }
                    return (
                        <View key={hunkIndex}>
                            <View style={{ backgroundColor: CODE_COLORS.hunk, paddingHorizontal: 8, paddingVertical: 2 }}>
                                <Text style={{ color: CODE_COLORS.accent, fontFamily: MONO_FONT, fontSize: 11 }}>
                                    {`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`}
                                </Text>
                            </View>
                            {hunk.lines.map((line, lineIndex) => {
                                if (maxLines && shown >= maxLines) {
                                    hidden++;
                                    return null;
                                }
                                shown++;
                                const colors = lineColors(line.kind);
                                return (
                                    <View key={lineIndex} className="flex flex-row" style={{ backgroundColor: colors.background }}>
                                        <Text style={{ width: gutterWidth, textAlign: 'right', color: CODE_COLORS.muted, fontFamily: MONO_FONT, fontSize: 11, lineHeight: 18, backgroundColor: colors.gutter, paddingRight: 4 }}>
                                            {line.oldLine ?? ''}
                                        </Text>
                                        <Text style={{ width: gutterWidth, textAlign: 'right', color: CODE_COLORS.muted, fontFamily: MONO_FONT, fontSize: 11, lineHeight: 18, backgroundColor: colors.gutter, paddingRight: 4 }}>
                                            {line.newLine ?? ''}
                                        </Text>
                                        <Text selectable style={{ color: colors.text, fontFamily: MONO_FONT, fontSize: 12, lineHeight: 18, paddingLeft: 6, paddingRight: 12 }}>
                                            {`${colors.sign} ${line.text}`}
                                        </Text>
                                    </View>
                                );
                            })}
                        </View>
                    );
                })}
            </View>
        </ScrollView>
    );

    return (
        <View style={{ backgroundColor: CODE_COLORS.background, borderRadius: 8, overflow: 'hidden' }}>
            {maxHeight ? <ScrollView nestedScrollEnabled style={{ maxHeight }}>{body}</ScrollView> : body}
            {(hidden > 0 || diff.truncated) && (
                <Text style={{ color: CODE_COLORS.muted, fontSize: 12, paddingHorizontal: 10, paddingVertical: 6 }}>
                    {hidden > 0 ? t('code.diff.more_lines', { count: hidden }) : t('code.diff.truncated')}
                </Text>
            )}
        </View>
    );
});
