import { useCallback, useEffect, useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { ArrowCounterClockwise, CloudArrowDown, CloudArrowUp, Gear, GitBranch, GitCommit, GitFork, Key, MinusCircle, Plus, PlusCircle } from "phosphor-react-native";
import { CODE_COLORS, DiffStat, DiffView, MONO_FONT } from "@/components/Code";
import { showToast } from "@/utils/Notification";
import { tKey } from "@/i18n";
import { type FileDiff } from "@/utils/diff";
import * as Git from "@/utils/git";
import { ActionButton, Card, COLORS, EmptyState, Field, ListRow, Loading, SectionLabel, SubHeader, ToolButton, formatRelativeTime, type BackHandlerRef } from "./ui";

type Page =
    | { name: 'repos' }
    | { name: 'repo'; dir: string }
    | { name: 'diff'; dir: string; file: Git.GitFileStatus }
    | { name: 'clone' }
    | { name: 'settings'; from: Page };

const CHANGE_COLORS: Record<Git.GitFileStatus['change'], string> = {
    added: COLORS.success,
    untracked: COLORS.success,
    modified: COLORS.warning,
    deleted: COLORS.danger,
};

const CHANGE_LABELS: Record<Git.GitFileStatus['change'], string> = {
    added: tKey('code.git.change_added'),
    untracked: tKey('code.git.change_untracked'),
    modified: tKey('code.git.change_modified'),
    deleted: tKey('code.git.change_deleted'),
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function GitTab({ initialRepo, onRepoChange, backRef }: { initialRepo?: string | null; onRepoChange: (dir: string | null) => void; backRef: BackHandlerRef }) {
    const [page, setPage] = useState<Page>(initialRepo != null ? { name: 'repo', dir: initialRepo } : { name: 'repos' });

    useEffect(() => {
        if (initialRepo != null) setPage({ name: 'repo', dir: initialRepo });
    }, [initialRepo]);

    useEffect(() => {
        onRepoChange(page.name === 'repo' || page.name === 'diff' ? page.dir : null);
    }, [page, onRepoChange]);

    useEffect(() => {
        backRef.current = () => {
            if (page.name === 'diff') { setPage({ name: 'repo', dir: page.dir }); return true; }
            if (page.name === 'settings') { setPage(page.from); return true; }
            if (page.name === 'repo' || page.name === 'clone') { setPage({ name: 'repos' }); return true; }
            return false;
        };
    }, [page, backRef]);

    switch (page.name) {
        case 'repo':
            return <RepoPage dir={page.dir} onBack={() => setPage({ name: 'repos' })} onOpenDiff={(file) => setPage({ name: 'diff', dir: page.dir, file })} onSettings={() => setPage({ name: 'settings', from: page })} />;
        case 'diff':
            return <DiffPage dir={page.dir} file={page.file} onBack={() => setPage({ name: 'repo', dir: page.dir })} />;
        case 'clone':
            return <ClonePage onBack={() => setPage({ name: 'repos' })} onCloned={(dir) => setPage({ name: 'repo', dir })} />;
        case 'settings':
            return <SettingsPage onBack={() => setPage(page.from)} />;
        case 'repos':
        default:
            return <ReposPage onOpen={(dir) => setPage({ name: 'repo', dir })} onClone={() => setPage({ name: 'clone' })} onSettings={() => setPage({ name: 'settings', from: { name: 'repos' } })} />;
    }
}

function ReposPage({ onOpen, onClone, onSettings }: { onOpen: (dir: string) => void; onClone: () => void; onSettings: () => void }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const [repos, setRepos] = useState<Git.GitRepoSummary[] | null>(null);
    const [newRepo, setNewRepo] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            setRepos(await Git.listRepositories());
        } catch (error) {
            showToast(errorText(error));
            setRepos([]);
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const init = async () => {
        const name = (newRepo ?? '').trim();
        if (!name) return;
        try {
            const repo = await Git.initRepository(name);
            setNewRepo(null);
            onOpen(repo.dir);
        } catch (error) {
            showToast(errorText(error));
        }
    };

    return (
        <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 16 }} refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor="#FFF" />}>
            <View className="flex flex-row" style={{ gap: 8 }}>
                <ToolButton label={t('code.git.clone')} icon={<CloudArrowDown size={16} color="#FFF" />} onPress={onClone} style={{ flex: 1 }} />
                <ToolButton label={t('code.git.new_repo')} icon={<Plus size={16} color="#FFF" />} onPress={() => setNewRepo('')} style={{ flex: 1 }} />
                <ToolButton icon={<Gear size={16} color="#FFF" />} onPress={onSettings} />
            </View>
            {newRepo !== null && (
                <Card>
                    <Field label={t('code.git.new_repo_label')} mono autoFocus value={newRepo} onChangeText={setNewRepo} onSubmitEditing={init} placeholder="my-project" help={t('code.git.new_repo_help')} />
                    <View className="flex flex-row" style={{ gap: 8 }}>
                        <ToolButton label={t('common.cancel')} onPress={() => setNewRepo(null)} style={{ flex: 1 }} />
                        <ToolButton label={t('common.create')} tone="accent" onPress={init} style={{ flex: 1 }} />
                    </View>
                </Card>
            )}
            <View style={{ gap: 10 }}>
                <SectionLabel>{t('code.git.repositories')}</SectionLabel>
                {repos === null ? <Loading /> : repos.length === 0 ? (
                    <Card>
                        <EmptyState icon={<GitFork size={36} color={COLORS.muted} />} title={t('code.git.no_repos_title')} body={t('code.git.no_repos_body')} />
                    </Card>
                ) : (
                    <Card style={{ gap: 0, paddingVertical: 2 }}>
                        {repos.map((repo, index) => (
                            <ListRow
                                key={repo.dir || '.'}
                                mono
                                last={index === repos.length - 1}
                                icon={<GitBranch size={18} color={COLORS.accent} />}
                                title={repo.name}
                                subtitle={[repo.branch, repo.remoteUrl?.replace(/^https:\/\//, '')].filter(Boolean).join(' · ')}
                                onPress={() => onOpen(repo.dir)}
                            />
                        ))}
                    </Card>
                )}
            </View>
        </ScrollView>
    );
}

function RepoPage({ dir, onBack, onOpenDiff, onSettings }: { dir: string; onBack: () => void; onOpenDiff: (file: Git.GitFileStatus) => void; onSettings: () => void }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const [status, setStatus] = useState<Git.GitFileStatus[] | null>(null);
    const [branches, setBranches] = useState<{ current: string | null; local: string[]; remote: string[] } | null>(null);
    const [log, setLog] = useState<Git.GitCommit[]>([]);
    const [remote, setRemote] = useState<string | null>(null);
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState<null | 'commit' | 'pull' | 'push' | 'refresh'>(null);
    const [showBranches, setShowBranches] = useState(false);
    const [newBranch, setNewBranch] = useState('');
    const [editingRemote, setEditingRemote] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const [nextStatus, nextBranches, nextLog, nextRemote] = await Promise.all([Git.getStatus(dir), Git.getBranches(dir), Git.getLog(dir, 15), Git.getRemoteUrl(dir)]);
            setStatus(nextStatus);
            setBranches(nextBranches);
            setLog(nextLog);
            setRemote(nextRemote);
        } catch (error) {
            showToast(errorText(error));
            setStatus([]);
        }
    }, [dir]);
    useEffect(() => { load(); }, [load]);

    const act = async (kind: 'commit' | 'pull' | 'push' | 'refresh', work: () => Promise<string | void>) => {
        setBusy(kind);
        try {
            const done = await work();
            if (done) showToast(done);
        } catch (error) {
            Alert.alert(t('code.git.failed'), errorText(error));
        } finally {
            setBusy(null);
            load();
        }
    };

    const staged = (status ?? []).filter((file) => file.staged);
    const unstaged = (status ?? []).filter((file) => !file.staged || file.partiallyStaged);

    const toggleStage = async (file: Git.GitFileStatus, stage: boolean) => {
        try {
            if (stage) await Git.stageFile(dir, file);
            else await Git.unstageFile(dir, file.path);
            load();
        } catch (error) {
            showToast(errorText(error));
        }
    };

    const discard = (file: Git.GitFileStatus) => {
        Alert.alert(t('code.git.discard_title'), t('code.git.discard_body', { path: file.path }), [
            { text: t('common.cancel'), style: 'cancel' },
            {
                text: t('code.git.discard'),
                style: 'destructive',
                onPress: async () => {
                    try {
                        await Git.discardFile(dir, file);
                        load();
                    } catch (error) { showToast(errorText(error)); }
                },
            },
        ]);
    };

    const commit = () => act('commit', async () => {
        const result = await Git.commit(dir, message, { stageEverything: staged.length === 0 });
        setMessage('');
        return t('code.git.committed', { count: result.files, oid: result.oid.slice(0, 7) });
    });

    const switchBranch = (branch: string, create = false) => act('refresh', async () => {
        await Git.checkoutBranch(dir, branch, { create });
        setShowBranches(false);
        setNewBranch('');
        return t('code.git.switched', { branch });
    });

    const renderFile = (file: Git.GitFileStatus, inStaged: boolean, index: number, total: number) => (
        <ListRow
            key={`${inStaged ? 's' : 'u'}-${file.path}`}
            mono
            last={index === total - 1}
            icon={<Text style={{ color: CHANGE_COLORS[file.change], fontFamily: MONO_FONT, fontWeight: '700', width: 14 }}>{Git.GIT_STATUS_SYMBOL[file.change]}</Text>}
            title={file.path}
            onPress={() => onOpenDiff(file)}
            onLongPress={() => discard(file)}
            trailing={
                <TouchableOpacity onPress={() => toggleStage(file, !inStaged)} hitSlop={8} accessibilityLabel={inStaged ? t('code.git.unstage') : t('code.git.stage')}>
                    {inStaged ? <MinusCircle size={22} color={COLORS.muted} /> : <PlusCircle size={22} color={COLORS.success} />}
                </TouchableOpacity>
            }
        />
    );

    return (
        <View className="flex-1">
            <SubHeader
                title={dir || 'workspace'}
                subtitle={remote?.replace(/^https:\/\//, '') ?? t('code.git.no_remote')}
                backLabel={t('common.back')}
                onBack={onBack}
                right={<ToolButton icon={<Gear size={16} color="#FFF" />} onPress={onSettings} />}
            />
            <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 16 }} refreshControl={<RefreshControl refreshing={busy === 'refresh'} onRefresh={load} tintColor="#FFF" />} keyboardShouldPersistTaps="handled">
                <View className="flex flex-row" style={{ gap: 8 }}>
                    <ToolButton icon={<GitBranch size={16} color={COLORS.accent} />} label={branches?.current ?? t('code.git.detached')} tone="accent" onPress={() => setShowBranches((value) => !value)} style={{ flex: 1, justifyContent: 'flex-start' }} />
                    <ToolButton icon={<CloudArrowDown size={16} color="#FFF" />} label={t('code.git.pull')} loading={busy === 'pull'} disabled={!remote} onPress={() => act('pull', async () => { await Git.pull(dir); return t('code.git.pulled'); })} />
                    <ToolButton icon={<CloudArrowUp size={16} color="#FFF" />} label={t('code.git.push')} loading={busy === 'push'} disabled={!remote} onPress={() => act('push', async () => { await Git.push(dir); return t('code.git.pushed'); })} />
                </View>

                {showBranches && branches && (
                    <Card>
                        <SectionLabel>{t('code.git.branches')}</SectionLabel>
                        <View className="flex flex-row flex-wrap" style={{ gap: 6 }}>
                            {[...new Set([...branches.local, ...branches.remote])].map((branch) => (
                                <TouchableOpacity key={branch} onPress={() => branch !== branches.current && switchBranch(branch)} style={{ backgroundColor: branch === branches.current ? COLORS.accent : COLORS.row, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6 }}>
                                    <Text style={{ color: branch === branches.current ? '#0E0F0F' : '#FFF', fontFamily: MONO_FONT, fontSize: 12 }}>{branch}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                        <View className="flex flex-row items-end" style={{ gap: 8 }}>
                            <View className="flex-1"><Field mono value={newBranch} onChangeText={setNewBranch} placeholder={t('code.git.new_branch_placeholder')} /></View>
                            <ToolButton label={t('common.create')} tone="accent" disabled={!newBranch.trim()} onPress={() => switchBranch(newBranch.trim(), true)} style={{ paddingVertical: 11 }} />
                        </View>
                    </Card>
                )}

                {status === null ? <Loading /> : status.length === 0 ? (
                    <Card><Text style={{ color: COLORS.muted, fontSize: 13 }}>{t('code.git.clean')}</Text></Card>
                ) : (
                    <>
                        {staged.length > 0 && (
                            <View style={{ gap: 8 }}>
                                <SectionLabel trailing={<Text onPress={() => Promise.all(staged.map((f) => Git.unstageFile(dir, f.path))).then(load)} style={{ color: COLORS.accent, fontSize: 13 }}>{t('code.git.unstage_all')}</Text>}>
                                    {t('code.git.staged_changes', { count: staged.length })}
                                </SectionLabel>
                                <Card style={{ gap: 0, paddingVertical: 2 }}>{staged.map((file, index) => renderFile(file, true, index, staged.length))}</Card>
                            </View>
                        )}
                        {unstaged.length > 0 && (
                            <View style={{ gap: 8 }}>
                                <SectionLabel trailing={<Text onPress={() => Git.stageAll(dir).then(load)} style={{ color: COLORS.accent, fontSize: 13 }}>{t('code.git.stage_all')}</Text>}>
                                    {t('code.git.changes', { count: unstaged.length })}
                                </SectionLabel>
                                <Card style={{ gap: 0, paddingVertical: 2 }}>{unstaged.map((file, index) => renderFile(file, false, index, unstaged.length))}</Card>
                            </View>
                        )}
                        <Card>
                            <Field value={message} onChangeText={setMessage} placeholder={t('code.git.commit_placeholder')} multiline autoCapitalize="sentences" autoCorrect style={{ minHeight: 60, textAlignVertical: 'top' }} />
                            <ActionButton
                                title={staged.length > 0 ? t('code.git.commit_staged', { count: staged.length }) : t('code.git.commit_all', { count: status.length })}
                                icon={<GitCommit size={20} color="#0E0F0F" />}
                                loading={busy === 'commit'}
                                disabled={!message.trim()}
                                onPress={commit}
                            />
                            <Text style={{ color: COLORS.muted, fontSize: 12 }}>{t('code.git.long_press_hint')}</Text>
                        </Card>
                    </>
                )}

                <View style={{ gap: 8 }}>
                    <SectionLabel>{t('code.git.history')}</SectionLabel>
                    <Card style={{ gap: 0, paddingVertical: 2 }}>
                        {log.length === 0 ? <Text style={{ color: COLORS.muted, fontSize: 13, paddingVertical: 10 }}>{t('code.git.no_commits')}</Text> : log.map((entry, index) => (
                            <ListRow
                                key={entry.oid}
                                last={index === log.length - 1}
                                icon={<Text style={{ color: COLORS.accent, fontFamily: MONO_FONT, fontSize: 12 }}>{entry.oid.slice(0, 7)}</Text>}
                                title={entry.message.split('\n')[0]}
                                subtitle={`${entry.author} · ${formatRelativeTime(entry.timestamp)}`}
                            />
                        ))}
                    </Card>
                </View>

                <View style={{ gap: 8 }}>
                    <SectionLabel trailing={<Text onPress={() => setEditingRemote(remote ?? '')} style={{ color: COLORS.accent, fontSize: 13 }}>{t('common.edit')}</Text>}>{t('code.git.remote')}</SectionLabel>
                    <Card>
                        {editingRemote === null ? (
                            <Text selectable style={{ color: remote ? '#FFF' : COLORS.muted, fontFamily: MONO_FONT, fontSize: 12 }}>{remote ?? t('code.git.no_remote')}</Text>
                        ) : (
                            <>
                                <Field mono value={editingRemote} onChangeText={setEditingRemote} placeholder="https://github.com/owner/repo.git" keyboardType="url" />
                                <View className="flex flex-row" style={{ gap: 8 }}>
                                    <ToolButton label={t('common.cancel')} onPress={() => setEditingRemote(null)} style={{ flex: 1 }} />
                                    <ToolButton label={t('common.save')} tone="accent" onPress={async () => {
                                        try {
                                            await Git.setRemoteUrl(dir, editingRemote);
                                            setEditingRemote(null);
                                            load();
                                        } catch (error) { showToast(errorText(error)); }
                                    }} style={{ flex: 1 }} />
                                </View>
                            </>
                        )}
                    </Card>
                </View>
            </ScrollView>
        </View>
    );
}

function DiffPage({ dir, file, onBack }: { dir: string; file: Git.GitFileStatus; onBack: () => void }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const [diff, setDiff] = useState<FileDiff | null>(null);

    useEffect(() => {
        Git.getFileDiff(dir, file.path).then(setDiff).catch((error) => {
            showToast(errorText(error));
            setDiff({ hunks: [], additions: 0, deletions: 0, truncated: false });
        });
    }, [dir, file.path]);

    return (
        <View className="flex-1">
            <SubHeader
                title={file.path}
                subtitle={t(CHANGE_LABELS[file.change])}
                backLabel={t('common.back')}
                onBack={onBack}
                right={diff ? <DiffStat additions={diff.additions} deletions={diff.deletions} size={13} /> : undefined}
            />
            <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 12 }}>
                {diff === null ? <Loading /> : <DiffView diff={diff} />}
                <View className="flex flex-row" style={{ gap: 8 }}>
                    <ToolButton
                        label={file.staged ? t('code.git.unstage') : t('code.git.stage')}
                        icon={file.staged ? <MinusCircle size={16} color="#FFF" /> : <PlusCircle size={16} color={COLORS.success} />}
                        onPress={async () => {
                            try {
                                if (file.staged) await Git.unstageFile(dir, file.path);
                                else await Git.stageFile(dir, file);
                                onBack();
                            } catch (error) { showToast(errorText(error)); }
                        }}
                        style={{ flex: 1 }}
                    />
                    <ToolButton
                        label={t('code.git.discard')}
                        tone="danger"
                        icon={<ArrowCounterClockwise size={16} color={COLORS.danger} />}
                        onPress={() => Alert.alert(t('code.git.discard_title'), t('code.git.discard_body', { path: file.path }), [
                            { text: t('common.cancel'), style: 'cancel' },
                            { text: t('code.git.discard'), style: 'destructive', onPress: async () => { await Git.discardFile(dir, file).catch((error) => showToast(errorText(error))); onBack(); } },
                        ])}
                        style={{ flex: 1 }}
                    />
                </View>
            </ScrollView>
        </View>
    );
}

function ClonePage({ onBack, onCloned }: { onBack: () => void; onCloned: (dir: string) => void }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const [url, setUrl] = useState('');
    const [dir, setDir] = useState('');
    const [branch, setBranch] = useState('');
    const [progress, setProgress] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const clone = async () => {
        setBusy(true);
        setProgress(t('code.git.clone_starting'));
        try {
            const repo = await Git.cloneRepository({
                url,
                dir: dir.trim() || undefined,
                branch: branch.trim() || undefined,
                onProgress: (phase, loaded, total) => setProgress(total ? `${phase} ${Math.round((loaded / total) * 100)}%` : `${phase} ${loaded}`),
            });
            showToast(t('code.git.cloned', { dir: repo.dir }));
            onCloned(repo.dir);
        } catch (error) {
            Alert.alert(t('code.git.failed'), errorText(error));
            setProgress(null);
        } finally {
            setBusy(false);
        }
    };

    return (
        <View className="flex-1">
            <SubHeader title={t('code.git.clone_title')} backLabel={t('common.back')} onBack={onBack} />
            <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 16 }} keyboardShouldPersistTaps="handled">
                <Card>
                    <Field label={t('code.git.clone_url')} mono value={url} onChangeText={setUrl} placeholder="https://github.com/owner/repo.git" keyboardType="url" autoFocus />
                    <Field label={t('code.git.clone_folder')} mono value={dir} onChangeText={setDir} placeholder={url ? Git.repoNameFromUrl(url) : 'repo'} />
                    <Field label={t('code.git.clone_branch')} mono value={branch} onChangeText={setBranch} placeholder={t('code.git.clone_branch_placeholder')} help={t('code.git.clone_help')} />
                </Card>
                {!!progress && <Text style={{ color: COLORS.muted, fontFamily: MONO_FONT, fontSize: 12, textAlign: 'center' }}>{progress}</Text>}
                <ActionButton title={t('code.git.clone')} icon={<CloudArrowDown size={20} color="#0E0F0F" />} loading={busy} disabled={!/^https:\/\/.+/i.test(url.trim())} onPress={clone} />
            </ScrollView>
        </View>
    );
}

function SettingsPage({ onBack }: { onBack: () => void }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const [token, setToken] = useState('');
    const [hasToken, setHasToken] = useState(false);
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        Git.getGitToken().then((value) => setHasToken(!!value));
        Git.getGitAuthor().then((author) => { setName(author.name); setEmail(author.email); });
    }, []);

    const save = async () => {
        setSaving(true);
        try {
            if (token.trim()) await Git.setGitToken(token.trim());
            await Git.setGitAuthor({ name: name.trim() || 'OxCode User', email: email.trim() || 'oxcode@users.noreply.github.com' });
            showToast(t('code.git.settings_saved'));
            onBack();
        } catch (error) {
            showToast(errorText(error));
        } finally {
            setSaving(false);
        }
    };

    return (
        <View className="flex-1">
            <SubHeader title={t('code.git.settings_title')} backLabel={t('common.back')} onBack={onBack} />
            <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 16 }} keyboardShouldPersistTaps="handled">
                <View style={{ gap: 8 }}>
                    <SectionLabel>{t('code.git.token_section')}</SectionLabel>
                    <Card>
                        <Field
                            label={t('code.git.token_label')}
                            mono
                            secureTextEntry
                            value={token}
                            onChangeText={setToken}
                            placeholder={hasToken ? t('code.git.token_saved_placeholder') : 'ghp_… / github_pat_…'}
                            help={t('code.git.token_help')}
                        />
                        {hasToken && (
                            <ToolButton label={t('code.git.token_remove')} tone="danger" icon={<Key size={16} color={COLORS.danger} />} onPress={async () => { await Git.setGitToken(null); setHasToken(false); showToast(t('code.git.token_removed')); }} />
                        )}
                    </Card>
                </View>
                <View style={{ gap: 8 }}>
                    <SectionLabel>{t('code.git.author_section')}</SectionLabel>
                    <Card>
                        <Field label={t('code.git.author_name')} value={name} onChangeText={setName} autoCapitalize="words" />
                        <Field label={t('code.git.author_email')} value={email} onChangeText={setEmail} keyboardType="email-address" />
                    </Card>
                </View>
                <ActionButton title={t('common.save')} loading={saving} onPress={save} />
                <View style={{ backgroundColor: CODE_COLORS.background, borderRadius: 8, padding: 12 }}>
                    <Text style={{ color: COLORS.muted, fontSize: 12, lineHeight: 18 }}>{t('code.git.engine_note')}</Text>
                </View>
            </ScrollView>
        </View>
    );
}

