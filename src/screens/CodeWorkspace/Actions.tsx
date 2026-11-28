import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Linking, RefreshControl, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { ArrowsClockwise, CheckCircle, CircleNotch, Clock, GithubLogo, Globe, Lightning, Play, Prohibit, XCircle } from "phosphor-react-native";
import { MONO_FONT } from "@/components/Code";
import { showToast } from "@/utils/Notification";
import { tKey } from "@/i18n";
import * as Git from "@/utils/git";
import * as GitHub from "@/utils/git/github";
import { Card, COLORS, EmptyState, Field, ListRow, Loading, SectionLabel, SubHeader, ToolButton, formatRelativeTime, type BackHandlerRef } from "./ui";
import { formatDuration } from "@/screens/WorkspaceChat/ChatHistory/Messages/Assistant/WorkspaceCards";

type Target = { owner: string; repo: string; branch: string | null };
type Page = { name: 'runs' } | { name: 'run'; run: GitHub.WorkflowRun };

/** Poll while something is queued or running */
const POLL_MS = 15_000;

const OUTCOME_COLORS: Record<ReturnType<typeof GitHub.runOutcome>, string> = {
    success: COLORS.success,
    failure: COLORS.danger,
    running: COLORS.warning,
    queued: COLORS.muted,
    cancelled: COLORS.muted,
    skipped: COLORS.muted,
};

const OUTCOME_LABELS: Record<ReturnType<typeof GitHub.runOutcome>, string> = {
    success: tKey('code.actions.outcome_success'),
    failure: tKey('code.actions.outcome_failure'),
    running: tKey('code.actions.outcome_running'),
    queued: tKey('code.actions.outcome_queued'),
    cancelled: tKey('code.actions.outcome_cancelled'),
    skipped: tKey('code.actions.outcome_skipped'),
};

export function OutcomeIcon({ status, conclusion, size = 18 }: { status: string; conclusion: string | null; size?: number }) {
    const outcome = GitHub.runOutcome({ status, conclusion });
    const color = OUTCOME_COLORS[outcome];
    if (outcome === 'success') return <CheckCircle size={size} color={color} weight="fill" />;
    if (outcome === 'failure') return <XCircle size={size} color={color} weight="fill" />;
    if (outcome === 'running') return <CircleNotch size={size} color={color} weight="bold" />;
    if (outcome === 'queued') return <Clock size={size} color={color} />;
    return <Prohibit size={size} color={color} />;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function ActionsTab({ selectedRepo, backRef }: { selectedRepo: string | null; backRef: BackHandlerRef }) {
    const { t } = useTranslation();
    const [repos, setRepos] = useState<(Git.GitRepoSummary & { github: { owner: string; repo: string } })[] | null>(null);
    const [target, setTarget] = useState<Target | null>(null);
    const [manual, setManual] = useState('');
    const [page, setPage] = useState<Page>({ name: 'runs' });

    useEffect(() => {
        Git.listRepositories()
            .then((all) => {
                const withGitHub = all.flatMap((repo) => {
                    const github = Git.parseGitHubRemote(repo.remoteUrl);
                    return github ? [{ ...repo, github }] : [];
                });
                setRepos(withGitHub);
                const preferred = withGitHub.find((repo) => repo.dir === selectedRepo) ?? withGitHub[0];
                if (preferred) setTarget((current) => current ?? { ...preferred.github, branch: preferred.branch });
            })
            .catch(() => setRepos([]));
    }, [selectedRepo]);

    useEffect(() => {
        backRef.current = () => {
            if (page.name === 'run') { setPage({ name: 'runs' }); return true; }
            return false;
        };
    }, [page, backRef]);

    if (repos === null) return <Loading />;

    if (page.name === 'run' && target) {
        return <RunDetail target={target} run={page.run} onBack={() => setPage({ name: 'runs' })} />;
    }

    const useManual = () => {
        const match = manual.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/, '').match(/^([^/\s]+)\/([^/\s]+)$/);
        if (!match) return showToast(t('code.actions.invalid_repo'));
        setTarget({ owner: match[1], repo: match[2], branch: null });
    };

    return (
        <View className="flex-1">
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 8, paddingBottom: 10 }}>
                {repos.map((repo) => {
                    const active = target?.owner === repo.github.owner && target?.repo === repo.github.repo;
                    return (
                        <TouchableOpacity key={repo.dir} onPress={() => setTarget({ ...repo.github, branch: repo.branch })} style={{ backgroundColor: active ? COLORS.accent : COLORS.row, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6 }}>
                            <Text style={{ color: active ? '#0E0F0F' : '#FFF', fontFamily: MONO_FONT, fontSize: 12 }}>{`${repo.github.owner}/${repo.github.repo}`}</Text>
                        </TouchableOpacity>
                    );
                })}
            </ScrollView>
            {!target ? (
                <ScrollView contentContainerStyle={{ paddingHorizontal: 8, gap: 12 }} keyboardShouldPersistTaps="handled">
                    <Card>
                        <EmptyState icon={<GithubLogo size={36} color={COLORS.muted} />} title={t('code.actions.no_repo_title')} body={t('code.actions.no_repo_body')} />
                        <Field mono value={manual} onChangeText={setManual} placeholder="owner/repo" onSubmitEditing={useManual} />
                        <ToolButton label={t('code.actions.open_repo')} tone="accent" onPress={useManual} />
                    </Card>
                </ScrollView>
            ) : (
                <RunList target={target} onOpen={(run) => setPage({ name: 'run', run })} />
            )}
        </View>
    );
}

function RunList({ target, onOpen }: { target: Target; onOpen: (run: GitHub.WorkflowRun) => void }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const [runs, setRuns] = useState<GitHub.WorkflowRun[] | null>(null);
    const [workflows, setWorkflows] = useState<GitHub.Workflow[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [showWorkflows, setShowWorkflows] = useState(false);

    const load = useCallback(async () => {
        try {
            const [nextRuns, nextWorkflows] = await Promise.all([
                GitHub.listWorkflowRuns(target.owner, target.repo),
                GitHub.listWorkflows(target.owner, target.repo).catch(() => [] as GitHub.Workflow[]),
            ]);
            setRuns(nextRuns);
            setWorkflows(nextWorkflows);
            setError(null);
        } catch (e) {
            setError(errorText(e));
            setRuns([]);
        }
    }, [target.owner, target.repo]);

    useEffect(() => {
        setRuns(null);
        load();
    }, [load]);

    const active = useMemo(() => (runs ?? []).some((run) => run.status !== 'completed'), [runs]);
    useEffect(() => {
        if (!active) return;
        const timer = setInterval(load, POLL_MS);
        return () => clearInterval(timer);
    }, [active, load]);

    const dispatch = (workflow: GitHub.Workflow) => {
        const ref = target.branch || 'main';
        Alert.alert(t('code.actions.dispatch_title', { name: workflow.name }), t('code.actions.dispatch_body', { ref }), [
            { text: t('common.cancel'), style: 'cancel' },
            {
                text: t('code.actions.run'),
                onPress: async () => {
                    try {
                        await GitHub.dispatchWorkflow(target.owner, target.repo, workflow.id, ref);
                        showToast(t('code.actions.dispatched'));
                        setTimeout(load, 3000);
                    } catch (e) {
                        Alert.alert(t('code.actions.failed'), errorText(e));
                    }
                },
            },
        ]);
    };

    return (
        <ScrollView
            contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 16 }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} tintColor="#FFF" />}
        >
            <View className="flex flex-row" style={{ gap: 8 }}>
                <ToolButton icon={<Lightning size={16} color={COLORS.accent} />} label={t('code.actions.workflows', { count: workflows.length })} tone="accent" onPress={() => setShowWorkflows((value) => !value)} style={{ flex: 1 }} />
                <ToolButton icon={<Globe size={16} color="#FFF" />} label={t('code.actions.open_github')} onPress={() => Linking.openURL(`https://github.com/${target.owner}/${target.repo}/actions`)} />
            </View>

            {showWorkflows && (
                <Card style={{ gap: 0, paddingVertical: 2 }}>
                    {workflows.length === 0 ? <Text style={{ color: COLORS.muted, fontSize: 13, paddingVertical: 10 }}>{t('code.actions.no_workflows')}</Text> : workflows.map((workflow, index) => (
                        <ListRow
                            key={workflow.id}
                            last={index === workflows.length - 1}
                            icon={<Lightning size={18} color={workflow.state === 'active' ? COLORS.accent : COLORS.muted} />}
                            title={workflow.name}
                            subtitle={workflow.path}
                            trailing={<ToolButton icon={<Play size={14} color={COLORS.success} weight="fill" />} label={t('code.actions.run')} onPress={() => dispatch(workflow)} />}
                        />
                    ))}
                    {workflows.length > 0 && <Text style={{ color: COLORS.muted, fontSize: 11, paddingVertical: 8 }}>{t('code.actions.dispatch_hint')}</Text>}
                </Card>
            )}

            <View style={{ gap: 8 }}>
                <SectionLabel>{t('code.actions.recent_runs')}</SectionLabel>
                {runs === null ? <Loading /> : error ? (
                    <Card><Text style={{ color: COLORS.danger, fontSize: 13 }}>{error}</Text></Card>
                ) : runs.length === 0 ? (
                    <Card><EmptyState icon={<Lightning size={32} color={COLORS.muted} />} title={t('code.actions.no_runs')} /></Card>
                ) : (
                    <Card style={{ gap: 0, paddingVertical: 2 }}>
                        {runs.map((run, index) => (
                            <ListRow
                                key={run.id}
                                last={index === runs.length - 1}
                                icon={<OutcomeIcon status={run.status} conclusion={run.conclusion} />}
                                title={run.displayTitle || run.name}
                                subtitle={`${run.name} #${run.runNumber} · ${run.branch} · ${run.event} · ${formatRelativeTime(run.createdAt)}`}
                                onPress={() => onOpen(run)}
                            />
                        ))}
                    </Card>
                )}
            </View>
        </ScrollView>
    );
}

function RunDetail({ target, run: initialRun, onBack }: { target: Target; run: GitHub.WorkflowRun; onBack: () => void }) {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const [run, setRun] = useState(initialRun);
    const [jobs, setJobs] = useState<GitHub.WorkflowJob[] | null>(null);
    const [artifacts, setArtifacts] = useState<GitHub.WorkflowArtifact[]>([]);
    const [busy, setBusy] = useState<null | 'rerun' | 'failed' | 'cancel'>(null);

    const load = useCallback(async () => {
        try {
            const [nextRun, nextJobs, nextArtifacts] = await Promise.all([
                GitHub.getWorkflowRun(target.owner, target.repo, initialRun.id),
                GitHub.listRunJobs(target.owner, target.repo, initialRun.id),
                GitHub.listRunArtifacts(target.owner, target.repo, initialRun.id).catch(() => [] as GitHub.WorkflowArtifact[]),
            ]);
            setRun(nextRun);
            setJobs(nextJobs);
            setArtifacts(nextArtifacts);
        } catch (e) {
            showToast(errorText(e));
            setJobs((current) => current ?? []);
        }
    }, [target.owner, target.repo, initialRun.id]);

    useEffect(() => { load(); }, [load]);
    useEffect(() => {
        if (run.status === 'completed') return;
        const timer = setInterval(load, POLL_MS / 2);
        return () => clearInterval(timer);
    }, [run.status, load]);

    const act = async (kind: 'rerun' | 'failed' | 'cancel') => {
        setBusy(kind);
        try {
            if (kind === 'cancel') await GitHub.cancelWorkflowRun(target.owner, target.repo, run.id);
            else await GitHub.rerunWorkflowRun(target.owner, target.repo, run.id, { failedOnly: kind === 'failed' });
            showToast(kind === 'cancel' ? t('code.actions.cancel_requested') : t('code.actions.rerun_requested'));
            setTimeout(load, 2000);
        } catch (e) {
            Alert.alert(t('code.actions.failed'), errorText(e));
        } finally {
            setBusy(null);
        }
    };

    const outcome = GitHub.runOutcome(run);
    const running = run.status !== 'completed';

    return (
        <View className="flex-1">
            <SubHeader title={`${run.name} #${run.runNumber}`} subtitle={`${t(OUTCOME_LABELS[outcome])} · ${run.branch} · ${run.sha}`} backLabel={t('common.back')} onBack={onBack} right={<OutcomeIcon status={run.status} conclusion={run.conclusion} size={22} />} />
            <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 16 }} refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor="#FFF" />}>
                <Card>
                    <Text style={{ color: '#FFF', fontSize: 14 }}>{run.displayTitle}</Text>
                    <Text style={{ color: COLORS.muted, fontSize: 12 }}>{t('code.actions.run_meta', { event: run.event, actor: run.actor ?? '?', time: formatRelativeTime(run.createdAt) })}</Text>
                    <View className="flex flex-row flex-wrap" style={{ gap: 8 }}>
                        {running ? (
                            <ToolButton label={t('code.actions.cancel_run')} tone="danger" icon={<Prohibit size={16} color={COLORS.danger} />} loading={busy === 'cancel'} onPress={() => act('cancel')} />
                        ) : (
                            <>
                                <ToolButton label={t('code.actions.rerun')} icon={<ArrowsClockwise size={16} color="#FFF" />} loading={busy === 'rerun'} onPress={() => act('rerun')} />
                                {outcome === 'failure' && <ToolButton label={t('code.actions.rerun_failed')} tone="accent" icon={<ArrowsClockwise size={16} color={COLORS.accent} />} loading={busy === 'failed'} onPress={() => act('failed')} />}
                            </>
                        )}
                        <ToolButton label={t('code.actions.logs')} icon={<Globe size={16} color="#FFF" />} onPress={() => Linking.openURL(run.htmlUrl)} />
                    </View>
                </Card>

                <View style={{ gap: 8 }}>
                    <SectionLabel>{t('code.actions.jobs')}</SectionLabel>
                    {jobs === null ? <Loading /> : jobs.map((job) => (
                        <Card key={job.id} style={{ gap: 6 }}>
                            <TouchableOpacity onPress={() => Linking.openURL(job.htmlUrl)} className="flex flex-row items-center" style={{ gap: 10 }}>
                                <OutcomeIcon status={job.status} conclusion={job.conclusion} />
                                <Text numberOfLines={1} style={{ color: '#FFF', fontSize: 14, fontWeight: '500', flex: 1 }}>{job.name}</Text>
                                {!!job.startedAt && <Text style={{ color: COLORS.muted, fontSize: 12 }}>{formatDuration((job.completedAt ?? Date.now()) - job.startedAt)}</Text>}
                            </TouchableOpacity>
                            {job.steps.map((step) => (
                                <View key={step.number} className="flex flex-row items-center" style={{ gap: 10, paddingLeft: 4 }}>
                                    <OutcomeIcon status={step.status} conclusion={step.conclusion} size={14} />
                                    <Text numberOfLines={1} style={{ color: step.conclusion === 'failure' ? COLORS.danger : COLORS.muted, fontSize: 12, flex: 1 }}>{step.name}</Text>
                                </View>
                            ))}
                        </Card>
                    ))}
                </View>

                {artifacts.length > 0 && (
                    <View style={{ gap: 8 }}>
                        <SectionLabel>{t('code.actions.artifacts')}</SectionLabel>
                        <Card style={{ gap: 0, paddingVertical: 2 }}>
                            {artifacts.map((artifact, index) => (
                                <ListRow
                                    key={artifact.id}
                                    mono
                                    last={index === artifacts.length - 1}
                                    title={artifact.name}
                                    subtitle={artifact.expired ? t('code.actions.artifact_expired') : `${(artifact.sizeInBytes / (1024 * 1024)).toFixed(1)} MB`}
                                    onPress={artifact.expired ? undefined : () => Linking.openURL(`${run.htmlUrl}#artifacts`)}
                                />
                            ))}
                        </Card>
                    </View>
                )}
            </ScrollView>
        </View>
    );
}
