import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { ArrowUp, Copy, File, FileCode, FilePlus, FloppyDisk, FolderPlus, FolderSimple, PencilSimple, X } from "phosphor-react-native";
import Clipboard from "@react-native-clipboard/clipboard";
import { CODE_COLORS, DiffStat, DiffView, HighlightedText, MONO_FONT } from "@/components/Code";
import { createFileDiff, type FileDiff } from "@/utils/diff";
import { highlightToTokens, languageFromPath, MAX_HIGHLIGHT_CHARS } from "@/utils/highlight";
import { showToast } from "@/utils/Notification";
import {
    deletePath,
    displayPath,
    ensureWorkspace,
    formatSize,
    listDirectory,
    makeDirectory,
    movePath,
    readTextFile,
    writeTextFile,
    type WorkspaceEntry,
} from "@/utils/workspace";
import { formatRelativeTime } from "@/screens/ScheduledJobs/components";
import { ActionButton, Card, COLORS, EmptyState, Field, ListRow, Loading, SubHeader, ToolButton, type BackHandlerRef } from "./ui";

/** Files bigger than this open read-only and without highlighting */
const MAX_EDITABLE_BYTES = 256 * 1024;

type OpenFile = { path: string; content: string; size: number };
type Mode = { name: 'browse' } | { name: 'view'; file: OpenFile } | { name: 'edit'; file: OpenFile; draft: string } | { name: 'review'; file: OpenFile; draft: string; diff: FileDiff };

const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export default function FilesTab({ initialPath, backRef }: { initialPath?: string | null; backRef: BackHandlerRef }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const [dir, setDir] = useState('');
    const [entries, setEntries] = useState<WorkspaceEntry[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [mode, setMode] = useState<Mode>({ name: 'browse' });
    const [creating, setCreating] = useState<null | 'file' | 'folder' | 'rename'>(null);
    const [renaming, setRenaming] = useState<WorkspaceEntry | null>(null);
    const [newName, setNewName] = useState('');
    const [saving, setSaving] = useState(false);

    const load = useCallback(async (target: string) => {
        try {
            await ensureWorkspace();
            setEntries(await listDirectory(target));
            setDir(target);
            setError(null);
        } catch (e: any) {
            setError(e?.message ?? String(e));
            setEntries([]);
        }
    }, []);

    const openFile = useCallback(async (path: string) => {
        try {
            const file = await readTextFile(path);
            if (file.content.includes('\u0000')) {
                showToast(t('code.files.binary_file'));
                return;
            }
            setMode({ name: 'view', file });
        } catch (e: any) {
            showToast(e?.message ?? String(e));
        }
    }, [t]);

    // Opened from a chat card / deep link: show the file and its folder
    useEffect(() => {
        if (initialPath) {
            load(parentOf(initialPath));
            openFile(initialPath);
        } else {
            load('');
        }
    }, [initialPath, load, openFile]);

    useEffect(() => {
        backRef.current = () => {
            if (mode.name === 'review') { setMode({ name: 'edit', file: mode.file, draft: mode.draft }); return true; }
            if (mode.name === 'edit') { setMode({ name: 'view', file: mode.file }); return true; }
            if (mode.name === 'view') { setMode({ name: 'browse' }); load(dir); return true; }
            if (dir) { load(parentOf(dir)); return true; }
            return false;
        };
    }, [mode, dir, backRef, load]);

    const createEntry = async () => {
        const name = newName.trim();
        if (!name) return setCreating(null);
        const path = dir ? `${dir}/${name}` : name;
        try {
            if (creating === 'rename' && renaming) {
                if (name !== renaming.name) await movePath(renaming.path, path);
                await load(dir);
            } else if (creating === 'folder') {
                await makeDirectory(path);
                await load(dir);
            } else {
                await writeTextFile(path, '');
                await load(dir);
                setMode({ name: 'edit', file: { path, content: '', size: 0 }, draft: '' });
            }
        } catch (e: any) {
            showToast(e?.message ?? String(e));
        }
        setCreating(null);
        setRenaming(null);
        setNewName('');
    };

    const entryMenu = (entry: WorkspaceEntry) => {
        Alert.alert(entry.name, entry.path, [
            {
                text: t('common.rename'),
                onPress: () => {
                    setRenaming(entry);
                    setNewName(entry.name);
                    setCreating('rename');
                },
            },
            {
                text: t('common.delete'),
                style: 'destructive',
                onPress: () => Alert.alert(
                    t('code.files.delete_title', { name: entry.name }),
                    entry.type === 'dir' ? t('code.files.delete_folder_body') : t('code.files.delete_file_body'),
                    [
                        { text: t('common.cancel'), style: 'cancel' },
                        {
                            text: t('common.delete'),
                            style: 'destructive',
                            onPress: async () => {
                                try {
                                    await deletePath(entry.path);
                                    load(dir);
                                } catch (e: any) { showToast(e?.message ?? String(e)); }
                            },
                        },
                    ],
                ),
            },
            { text: t('common.cancel'), style: 'cancel' },
        ]);
    };

    const save = async (file: OpenFile, draft: string) => {
        setSaving(true);
        try {
            await writeTextFile(file.path, draft);
            showToast(t('code.files.saved', { name: file.path }));
            setMode({ name: 'view', file: { ...file, content: draft, size: draft.length } });
        } catch (e: any) {
            showToast(e?.message ?? String(e));
        } finally {
            setSaving(false);
        }
    };

    if (mode.name === 'view') {
        return <FileViewer file={mode.file} onClose={() => { setMode({ name: 'browse' }); load(dir); }} onEdit={() => setMode({ name: 'edit', file: mode.file, draft: mode.file.content })} />;
    }

    if (mode.name === 'edit') {
        return (
            <View className="flex-1">
                <SubHeader
                    title={mode.file.path}
                    subtitle={t('code.files.editing')}
                    backLabel={t('common.back')}
                    onBack={() => setMode({ name: 'view', file: mode.file })}
                    right={
                        <ToolButton
                            label={t('code.files.review')}
                            tone="accent"
                            icon={<FloppyDisk size={16} color={COLORS.accent} />}
                            disabled={mode.draft === mode.file.content}
                            onPress={() => setMode({ name: 'review', file: mode.file, draft: mode.draft, diff: createFileDiff(mode.file.content, mode.draft) })}
                        />
                    }
                />
                <TextInput
                    value={mode.draft}
                    onChangeText={(draft) => setMode({ ...mode, draft })}
                    multiline
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    textAlignVertical="top"
                    scrollEnabled
                    style={{ flex: 1, backgroundColor: CODE_COLORS.background, color: CODE_COLORS.text, fontFamily: MONO_FONT, fontSize: 13, lineHeight: 19, padding: 12, marginHorizontal: 8, marginBottom: insets.bottom + 8, borderRadius: 10 }}
                />
            </View>
        );
    }

    if (mode.name === 'review') {
        return (
            <View className="flex-1">
                <SubHeader title={mode.file.path} subtitle={t('code.files.review_changes')} backLabel={t('common.back')} onBack={() => setMode({ name: 'edit', file: mode.file, draft: mode.draft })} right={<DiffStat additions={mode.diff.additions} deletions={mode.diff.deletions} size={13} />} />
                <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 12 }}>
                    <DiffView diff={mode.diff} />
                </ScrollView>
                <View style={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 12, gap: 8 }}>
                    <ActionButton title={t('common.save')} loading={saving} onPress={() => save(mode.file, mode.draft)} />
                </View>
            </View>
        );
    }

    const crumbs = dir ? dir.split('/') : [];
    return (
        <View className="flex-1">
            <View className="flex flex-row items-center" style={{ paddingHorizontal: 8, gap: 8, paddingBottom: 10 }}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ alignItems: 'center' }}>
                    <Text onPress={() => load('')} style={{ color: dir ? COLORS.accent : '#FFF', fontFamily: MONO_FONT, fontSize: 13 }}>~</Text>
                    {crumbs.map((crumb, index) => (
                        <Text key={index} style={{ fontFamily: MONO_FONT, fontSize: 13 }}>
                            <Text style={{ color: COLORS.muted }}>/</Text>
                            <Text onPress={() => load(crumbs.slice(0, index + 1).join('/'))} style={{ color: index === crumbs.length - 1 ? '#FFF' : COLORS.accent }}>{crumb}</Text>
                        </Text>
                    ))}
                </ScrollView>
                <ToolButton icon={<FilePlus size={18} color="#FFF" />} label={t('code.files.new_file')} onPress={() => { setCreating('file'); setNewName(''); }} />
                <ToolButton icon={<FolderPlus size={18} color="#FFF" />} onPress={() => { setCreating('folder'); setNewName(''); }} label={undefined} />
            </View>

            {creating && (
                <View className="flex flex-row items-end" style={{ paddingHorizontal: 8, gap: 8, paddingBottom: 10 }}>
                    <View className="flex-1">
                        <Field mono autoFocus value={newName} onChangeText={setNewName} onSubmitEditing={createEntry} placeholder={creating === 'folder' ? t('code.files.folder_name_placeholder') : t('code.files.file_name_placeholder')} />
                    </View>
                    <ToolButton label={creating === 'rename' ? t('common.rename') : t('common.create')} tone="accent" onPress={createEntry} style={{ paddingVertical: 11 }} />
                    <ToolButton icon={<X size={16} color="#FFF" />} onPress={() => { setCreating(null); setRenaming(null); }} style={{ paddingVertical: 11 }} />
                </View>
            )}

            <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20 }}>
                {entries === null ? <Loading /> : (
                    <Card style={{ gap: 0, paddingVertical: 2 }}>
                        {!!dir && (
                            <ListRow icon={<ArrowUp size={18} color={COLORS.muted} />} title=".." onPress={() => load(parentOf(dir))} mono last={entries.length === 0} />
                        )}
                        {entries.length === 0 && !dir ? (
                            <EmptyState
                                icon={<FolderSimple size={36} color={COLORS.muted} />}
                                title={t('code.files.empty_title')}
                                body={error ?? t('code.files.empty_body')}
                            />
                        ) : entries.map((entry, index) => (
                            <ListRow
                                key={entry.path}
                                mono
                                last={index === entries.length - 1}
                                icon={entry.type === 'dir' ? <FolderSimple size={18} color={COLORS.accent} weight="fill" /> : languageFromPath(entry.name) ? <FileCode size={18} color={COLORS.muted} /> : <File size={18} color={COLORS.muted} />}
                                title={entry.name}
                                subtitle={entry.type === 'file' ? `${formatSize(entry.size)}${entry.mtime ? ` · ${formatRelativeTime(entry.mtime)}` : ''}` : null}
                                onPress={() => (entry.type === 'dir' ? load(entry.path) : openFile(entry.path))}
                                onLongPress={() => entryMenu(entry)}
                            />
                        ))}
                    </Card>
                )}
                <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: 12, paddingHorizontal: 4 }}>{t('code.files.footer', { path: displayPath(dir) })}</Text>
            </ScrollView>
        </View>
    );
}

function FileViewer({ file, onClose, onEdit }: { file: OpenFile; onClose: () => void; onEdit: () => void }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const editable = file.size <= MAX_EDITABLE_BYTES;
    const language = languageFromPath(file.path);
    const { tokens } = useMemo(
        () => (file.content.length <= MAX_HIGHLIGHT_CHARS ? highlightToTokens(file.content, language || null) : { tokens: [{ text: file.content, scope: null }] }),
        [file.content, language],
    );
    const lineCount = file.content.split('\n').length;
    const gutter = useMemo(() => Array.from({ length: lineCount }, (_, i) => String(i + 1)).join('\n'), [lineCount]);

    return (
        <View className="flex-1">
            <SubHeader
                title={file.path}
                subtitle={`${language || t('code.block.plain')} · ${t('code.files.lines', { count: lineCount })} · ${formatSize(file.size)}`}
                backLabel={t('common.back')}
                onBack={onClose}
                right={
                    <View className="flex flex-row" style={{ gap: 6 }}>
                        <ToolButton icon={<Copy size={16} color="#FFF" />} onPress={() => { Clipboard.setString(file.content); showToast(t('common.copied')); }} />
                        {editable && <ToolButton icon={<PencilSimple size={16} color={COLORS.accent} />} label={t('common.edit')} tone="accent" onPress={onEdit} />}
                    </View>
                }
            />
            <ScrollView style={{ flex: 1, marginHorizontal: 8, marginBottom: insets.bottom + 8, backgroundColor: CODE_COLORS.background, borderRadius: 10 }}>
                <View className="flex flex-row">
                    <Text style={{ color: '#5C6370', fontFamily: MONO_FONT, fontSize: 13, lineHeight: 19, textAlign: 'right', paddingVertical: 12, paddingLeft: 8, paddingRight: 10, borderRightWidth: 1, borderColor: CODE_COLORS.border }}>{gutter}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingVertical: 12, paddingHorizontal: 10 }}>
                        <HighlightedText tokens={tokens} />
                    </ScrollView>
                </View>
            </ScrollView>
            {!editable && <Text style={{ color: COLORS.muted, fontSize: 12, paddingHorizontal: 12, paddingBottom: insets.bottom + 8 }}>{t('code.files.too_large_to_edit')}</Text>}
        </View>
    );
}

