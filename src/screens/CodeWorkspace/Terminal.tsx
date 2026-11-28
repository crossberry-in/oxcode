import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { ArrowUp, PaperPlaneRight, Stop, TerminalWindow } from "phosphor-react-native";
import { CODE_COLORS, MONO_FONT } from "@/components/Code";
import { shellSupported } from "@/utils/workspace";
import { cleanStreamChunk, runCommand } from "@/utils/workspace/shell";
import { generateUUID } from "@/utils/constants";
import { COLORS, EmptyState, type BackHandlerRef } from "./ui";

type Entry = {
    id: string;
    command: string;
    cwd: string;
    output: string;
    exitCode: number | null;
    running: boolean;
    timedOut?: boolean;
};

/** Output kept per command in the UI */
const MAX_ENTRY_OUTPUT = 64 * 1024;
const MAX_ENTRIES = 100;
const QUICK_COMMANDS = ['ls -la', 'pwd', 'cd ..', 'cat ', 'grep -rn "" .', 'clear'];

/**
 * Simple line terminal over the native OxShell module: each line runs as its own `sh -c` in the
 * workspace (no PTY - interactive programs are not supported). `cd` carries over between lines.
 * Unlike the agent, commands typed here by the user are not filtered by the command policy.
 */
export default function TerminalTab({ backRef }: { backRef: BackHandlerRef }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const [entries, setEntries] = useState<Entry[]>([]);
    const [input, setInput] = useState('');
    const [cwd, setCwd] = useState('');
    const [history, setHistory] = useState<string[]>([]);
    const [historyIndex, setHistoryIndex] = useState(-1);
    const abortRef = useRef<AbortController | null>(null);
    const scrollRef = useRef<ScrollView>(null);
    const running = entries.some((entry) => entry.running);

    useEffect(() => {
        backRef.current = () => false;
    }, [backRef]);

    useEffect(() => () => abortRef.current?.abort(), []);

    if (!shellSupported) {
        return <EmptyState icon={<TerminalWindow size={36} color={COLORS.muted} />} title={t('code.terminal.unsupported_title')} body={t('code.terminal.unsupported_body')} />;
    }

    const update = (id: string, patch: Partial<Entry> | ((entry: Entry) => Partial<Entry>)) => {
        setEntries((current) => current.map((entry) => (entry.id === id ? { ...entry, ...(typeof patch === 'function' ? patch(entry) : patch) } : entry)));
    };

    const run = async (raw: string) => {
        const command = raw.trim();
        if (!command || running) return;
        setInput('');
        setHistory((current) => [command, ...current.filter((item) => item !== command)].slice(0, 50));
        setHistoryIndex(-1);
        if (command === 'clear') {
            setEntries([]);
            return;
        }
        const id = generateUUID();
        setEntries((current) => [...current.slice(-(MAX_ENTRIES - 1)), { id, command, cwd, output: '', exitCode: null, running: true }]);
        const controller = new AbortController();
        abortRef.current = controller;
        try {
            const result = await runCommand({
                command,
                cwd,
                timeoutMs: 10 * 60_000,
                maxOutputBytes: 512 * 1024,
                skipValidation: true,
                signal: controller.signal,
                onOutput: ({ chunk }) => update(id, (entry) => ({ output: (entry.output + cleanStreamChunk(chunk)).slice(-MAX_ENTRY_OUTPUT) })),
            });
            const output = [result.stdout, result.stderr].filter(Boolean).join(result.stdout && result.stderr && !result.stdout.endsWith('\n') ? '\n' : '');
            update(id, { output: output.slice(-MAX_ENTRY_OUTPUT), exitCode: result.exitCode, running: false, timedOut: result.timedOut });
            setCwd(result.cwd);
        } catch (error: any) {
            update(id, { output: String(error?.message ?? error), exitCode: -1, running: false });
        } finally {
            abortRef.current = null;
        }
    };

    const recall = () => {
        if (history.length === 0) return;
        const next = Math.min(history.length - 1, historyIndex + 1);
        setHistoryIndex(next);
        setInput(history[next]);
    };

    const prompt = `~${cwd ? `/${cwd}` : ''}`;

    return (
        <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <ScrollView
                ref={scrollRef}
                onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
                style={{ flex: 1, marginHorizontal: 8, backgroundColor: CODE_COLORS.background, borderRadius: 10 }}
                contentContainerStyle={{ padding: 12, gap: 10 }}
                keyboardShouldPersistTaps="handled"
            >
                {entries.length === 0 && (
                    <Text style={{ color: CODE_COLORS.muted, fontFamily: MONO_FONT, fontSize: 12, lineHeight: 18 }}>{t('code.terminal.welcome')}</Text>
                )}
                {entries.map((entry) => (
                    <View key={entry.id} style={{ gap: 2 }}>
                        <Text selectable style={{ fontFamily: MONO_FONT, fontSize: 12, lineHeight: 18 }}>
                            <Text style={{ color: COLORS.accent }}>{`~${entry.cwd ? `/${entry.cwd}` : ''}`}</Text>
                            <Text style={{ color: COLORS.success }}> $ </Text>
                            <Text style={{ color: '#FFF' }}>{entry.command}</Text>
                        </Text>
                        {!!entry.output && <Text selectable style={{ color: CODE_COLORS.text, fontFamily: MONO_FONT, fontSize: 12, lineHeight: 18 }}>{entry.output.replace(/\n$/, '')}</Text>}
                        {entry.running && <Text style={{ color: COLORS.warning, fontFamily: MONO_FONT, fontSize: 11 }}>{t('code.terminal.running')}</Text>}
                        {!entry.running && entry.exitCode !== 0 && (
                            <Text style={{ color: COLORS.danger, fontFamily: MONO_FONT, fontSize: 11 }}>
                                {entry.timedOut ? t('code.terminal.timed_out') : t('code.terminal.exit_code', { code: entry.exitCode })}
                            </Text>
                        )}
                    </View>
                ))}
            </ScrollView>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 8, paddingVertical: 8 }}>
                {QUICK_COMMANDS.map((command) => (
                    <TouchableOpacity
                        key={command}
                        onPress={() => (command.endsWith(' ') || command.includes('""') ? setInput(command) : run(command))}
                        style={{ backgroundColor: COLORS.row, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6 }}
                    >
                        <Text style={{ color: '#FFF', fontFamily: MONO_FONT, fontSize: 12 }}>{command.trim()}</Text>
                    </TouchableOpacity>
                ))}
            </ScrollView>

            <View className="flex flex-row items-center" style={{ marginHorizontal: 8, marginBottom: insets.bottom + 8, backgroundColor: COLORS.row, borderRadius: 10, paddingLeft: 12, gap: 6 }}>
                <Text numberOfLines={1} style={{ color: COLORS.accent, fontFamily: MONO_FONT, fontSize: 12, maxWidth: '35%' }}>{prompt} $</Text>
                <TextInput
                    value={input}
                    onChangeText={setInput}
                    onSubmitEditing={() => run(input)}
                    placeholder={t('code.terminal.placeholder')}
                    placeholderTextColor="#6B6B6E"
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    blurOnSubmit={false}
                    returnKeyType="send"
                    style={{ flex: 1, color: '#FFF', fontFamily: MONO_FONT, fontSize: 13, paddingVertical: 12 }}
                />
                <TouchableOpacity onPress={recall} hitSlop={6} accessibilityLabel={t('code.terminal.previous_command')} style={{ padding: 6 }}>
                    <ArrowUp size={18} color={COLORS.muted} />
                </TouchableOpacity>
                {running ? (
                    <TouchableOpacity onPress={() => abortRef.current?.abort()} accessibilityLabel={t('common.stop')} style={{ padding: 10 }}>
                        <Stop size={20} color={COLORS.danger} weight="fill" />
                    </TouchableOpacity>
                ) : (
                    <TouchableOpacity onPress={() => run(input)} disabled={!input.trim()} accessibilityLabel={t('code.terminal.run')} style={{ padding: 10, opacity: input.trim() ? 1 : 0.4 }}>
                        <PaperPlaneRight size={20} color={COLORS.accent} weight="fill" />
                    </TouchableOpacity>
                )}
            </View>
        </KeyboardAvoidingView>
    );
}
