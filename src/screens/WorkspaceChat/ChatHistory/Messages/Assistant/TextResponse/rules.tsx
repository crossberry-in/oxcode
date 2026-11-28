import { useState } from "react";
import { Image, Linking, StyleSheet, Text, View } from "react-native";
import { Globe } from "phosphor-react-native";
import { CodeBlock } from "@/components/Code";

/**
 * Favicon for a link chip. Google's favicon service returns a PNG for any domain (RN cannot
 * decode .ico); a globe is shown when it fails or the URL has no host (mailto:, tel:).
 */
export function faviconUrl(href: string): string | null {
    try {
        const url = new URL(href);
        if (!/^https?:$/.test(url.protocol) || !url.hostname) return null;
        return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(url.hostname)}&sz=64`;
    } catch {
        return null;
    }
}

/** "https://www.example.com/docs/getting-started?x=1" -> "example.com/docs/getting-started" */
export function shortLinkLabel(href: string, max = 42): string {
    try {
        const url = new URL(href);
        const host = url.hostname.replace(/^www\./, '');
        const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '');
        const label = `${host}${path}`;
        return label.length > max ? `${label.slice(0, max - 1)}…` : label;
    } catch {
        return href.length > max ? `${href.slice(0, max - 1)}…` : href;
    }
}

function Favicon({ href }: { href: string }) {
    const [failed, setFailed] = useState(false);
    const uri = faviconUrl(href);
    return (
        <View style={linkStyles.faviconWrap}>
            {uri && !failed
                ? <Image source={{ uri }} style={linkStyles.favicon} onError={() => setFailed(true)} />
                : <Globe size={11} color="#0E0F0F" weight="bold" />}
        </View>
    );
}

/** Plain text of a markdown-it node's children - used to spot bare (linkified) URLs */
function nodeText(node: any): string {
    if (!node) return '';
    if (typeof node.content === 'string' && node.type === 'text') return node.content;
    return (node.children ?? []).map(nodeText).join('');
}

function openLink(href: string, onLinkPress?: (url: string) => boolean | void) {
    if (onLinkPress && onLinkPress(href) === false) return;
    Linking.openURL(href).catch(() => { });
}

export const markdownRules = {
    // Horizontal Rule
    hr: (node, _children, _parent, _styles) => (
        <View key={node.key} style={[{ backgroundColor: 'rgba(178,221,255,0.2)', height: 1 }]} />
    ),

    // ```lang fences: syntax highlighted with a copy button
    fence: (node, _children, _parent, _styles) => {
        return <CodeBlock key={node.key} code={String(node.content ?? '')} language={node?.sourceInfo} maxHeight={560} />;
    },

    // Indented (4 space) code blocks
    code_block: (node, _children, _parent, _styles) => {
        return <CodeBlock key={node.key} code={String(node.content ?? '')} maxHeight={560} />;
    },

    // Links: highlighted chip with the site's round favicon. Bare URLs show a short host/path label.
    link: (node, children, _parent, _styles, onLinkPress) => {
        const href = String(node.attributes?.href ?? '');
        const text = nodeText(node);
        const isBareUrl = !text || text === href || text === href.replace(/^mailto:/, '') || text.replace(/^https?:\/\//, '') === href.replace(/^https?:\/\//, '');
        return (
            <Text key={node.key} onPress={() => openLink(href, onLinkPress)} style={linkStyles.chip} accessibilityRole="link">
                <Favicon href={href} />
                <Text style={linkStyles.label}>{' '}{isBareUrl ? shortLinkLabel(href) : children}</Text>
            </Text>
        );
    },
}

const linkStyles = StyleSheet.create({
    chip: {
        color: '#B9E6FE',
        backgroundColor: 'rgba(124,212,253,0.14)',
        borderRadius: 6,
    },
    label: {
        color: '#B9E6FE',
        fontWeight: '500',
    },
    faviconWrap: {
        width: 15,
        height: 15,
        borderRadius: 8,
        backgroundColor: '#FFFFFF',
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ translateY: 2 }],
    },
    favicon: {
        width: 15,
        height: 15,
        borderRadius: 8,
    },
});

/**
 * Styles for markdown elements that are overrides for styling
 * https://github.com/iamacup/react-native-markdown-display/blob/master/src/lib/styles.js
 */
const TABLE_BORDER = 'rgba(255,255,255,0.18)';

export const markdownStyles = StyleSheet.create({
    body: {
        color: 'white',
    },
    // `mergeStyle` is off, so each key below replaces the library's light-theme default entirely.
    code_inline: {
        color: 'white',
        backgroundColor: 'rgba(178,221,255,0.2)',
        borderRadius: 4,
        paddingHorizontal: 4,
        fontFamily: 'monospace',
    },
    code_block: {
        color: 'white',
        backgroundColor: 'rgba(178,221,255,0.2)',
    },
    link: {
        color: '#7cd4fd',
        textDecorationLine: 'underline',
    },
    // Blockquote: default is a light grey box (#F5F5F5) which swallows the white text.
    blockquote: {
        backgroundColor: 'rgba(255,255,255,0.06)',
        borderColor: '#7cd4fd',
        borderLeftWidth: 3,
        borderRadius: 6,
        paddingHorizontal: 12,
        paddingVertical: 6,
        marginVertical: 6,
    },
    // Tables: defaults draw black borders (#000) which vanish on the dark background.
    table: {
        borderWidth: 1,
        borderColor: TABLE_BORDER,
        borderRadius: 6,
        overflow: 'hidden',
        marginVertical: 8,
    },
    thead: {
        backgroundColor: 'rgba(255,255,255,0.08)',
    },
    th: {
        flex: 1,
        padding: 8,
        borderRightWidth: 1,
        borderColor: TABLE_BORDER,
    },
    tr: {
        flexDirection: 'row',
        borderBottomWidth: 1,
        borderColor: TABLE_BORDER,
    },
    td: {
        flex: 1,
        padding: 8,
        borderRightWidth: 1,
        borderColor: TABLE_BORDER,
    },
})