import { memo, useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import { CaretDown, FilePlus, GitCommit, PencilSimple, TerminalWindow, Trash } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { type IAgentAction, type ICommandRunAction, type IFileEditAction, type IGitAction } from "@/database/models/WorkspaceChat";
import { CODE_COLORS, DiffStat, DiffView, MONO_FONT } from "@/components/Code";
import { navigateWhenReady } from "@/utils/navigationRef";
import { PATHS } from "@/utils/paths";

/**
 * Cards for the coding workspace tools: file changes with a green / red diff, shell commands
 * as a small terminal, git operations. Like the other cards they wait for the reply to finish.
 */

export const WORKSPACE_CARD_TYPES = ['file_edit', 'command_run', 'git_operation'];

const COLORS = {
    card: '#27272A',
    iconChip: '#3F3F46',
    text: '#FFFFFF',
    muted: '#A1A1AA',
    accent: '#84CAFF',
    success: '#46C08A',
    danger: '#F97066',
} as const;

/** Small diffs open expanded, bigger ones start collapsed */
const AUTO_EXPAND_LINES = 24;

export default memo(function WorkspaceCards({ actions = [], isLoading = false }: { actions?: IAgentAction[]; isLoading?: boolean }) {
    if (isLoading) return null;
    const cards = actions.filter((action): action is IFileEditAction | ICommandRunAction | IGitAction => WORKSPACE_CARD_TYPES.includes(action.type));
    if (cards.length === 0) return null;
    return (
        <View style={{ width: '100%', gap: 8 }}>
            {cards.map((action, index) => {
                if (action.type === 'file_edit') return <FileEditCard key={`edit-${index}`} action={action} />;
                if (action.type === 'command_run') return <CommandRunCard key={`cmd-${index}`} action={action} />;
                return <GitOperationCard key={`git-${index}`} action={action} />;
            })}
        </View>
    );
});

function FileEditCard({ action }: { action: IFileEditAction }) {
    const { t } = useTranslation();
    const { path, operation, additions, deletions, hunks, truncated, binary } = action.action;
    const lineCount = hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
    const [expanded, setExpanded] = useState(lineCount <= AUTO_EXPAND_LINES);
    const Icon = operation === 'create' ? FilePlus : operation === 'delete' ? Trash : PencilSimple;
    const iconColor = operation === 'create' ? COLORS.success : operation === 'delete' ? COLORS.danger : COLORS.accent;
    const label = operation === 'create' ? t('chat.workspace_card.created')
        : operation === 'delete' ? t('chat.workspace_card.deleted')
            : operation === 'overwrite' ? t('chat.workspace_card.overwritten')
                : t('chat.workspace_card.edited');
    const fileName = path.slice(path.lastIndexOf('/') + 1);
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';

    return (
        <View style={{ backgroundColor: COLORS.card, borderRadius: 12, padding: 12, gap: 10, width: '100%' }}>
            <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setExpanded((value) => !value)}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                className="flex flex-row items-center"
                style={{ gap: 12 }}
            >
                <View style={{ backgroundColor: COLORS.iconChip, width: 40, height: 40 }} className="flex items-center justify-center rounded-lg">
                    <Icon size={20} color={iconColor} />
                </View>
                <View className="flex-1 flex flex-col" style={{ gap: 2, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: COLORS.text, fontFamily: MONO_FONT }} className="text-sm font-medium">{fileName}</Text>
                    <Text numberOfLines={1} style={{ color: COLORS.muted }} className="text-xs">{folder ? `${label} · ${folder}` : label}</Text>
                </View>
                <DiffStat additions={additions} deletions={deletions} />
                <View style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }}>
                    <CaretDown size={14} color={COLORS.muted} weight="bold" />
                </View>
            </TouchableOpacity>
            {expanded && <DiffView diff={{ hunks, additions, deletions, truncated, binary }} maxLines={200} maxHeight={420} />}
            {operation !== 'delete' && (
                <TouchableOpacity onPress={() => navigateWhenReady(PATHS.code, { tab: 'files', path })} hitSlop={6} className="self-start">
                    <Text style={{ color: COLORS.accent }} className="text-xs font-medium">{t('chat.workspace_card.open_file')}</Text>
                </TouchableOpacity>
            )}
        </View>
    );
}

const COLLAPSED_OUTPUT_LINES = 12;

function CommandRunCard({ action }: { action: ICommandRunAction }) {
    const { t } = useTranslation();
    const { command, cwd, exitCode, output, durationMs, timedOut, killed } = action.action;
    const [expanded, setExpanded] = useState(false);
    const lines = output.replace(/\n$/, '').split('\n');
    const collapsible = lines.length > COLLAPSED_OUTPUT_LINES;
    const shownOutput = expanded || !collapsible ? output.replace(/\n$/, '') : lines.slice(-COLLAPSED_OUTPUT_LINES).join('\n');
    const ok = exitCode === 0 && !timedOut && !killed;
    const status = timedOut ? t('chat.workspace_card.timed_out') : killed ? t('chat.workspace_card.stopped') : t('chat.workspace_card.exit_code', { code: exitCode });

    return (
        <View style={{ backgroundColor: CODE_COLORS.background, borderRadius: 12, overflow: 'hidden', width: '100%', borderWidth: 1, borderColor: CODE_COLORS.border }}>
            <View className="flex flex-row items-center" style={{ backgroundColor: CODE_COLORS.header, paddingHorizontal: 12, height: 34, gap: 8 }}>
                <TerminalWindow size={16} color={COLORS.accent} />
                <Text numberOfLines={1} style={{ color: CODE_COLORS.muted, fontFamily: MONO_FONT, fontSize: 11, flex: 1 }}>{`~/${cwd}`.replace(/\/$/, '')}</Text>
                <Text style={{ color: ok ? COLORS.success : COLORS.danger, fontSize: 11, fontWeight: '600' }}>{status}</Text>
                <Text style={{ color: CODE_COLORS.muted, fontSize: 11 }}>{formatDuration(durationMs)}</Text>
            </View>
            <View style={{ padding: 12, gap: 6 }}>
                <Text selectable style={{ fontFamily: MONO_FONT, fontSize: 12, lineHeight: 18, color: CODE_COLORS.text }}>
                    <Text style={{ color: COLORS.success }}>$ </Text>{command}
                </Text>
                {!!shownOutput && (
                    <Text selectable style={{ fontFamily: MONO_FONT, fontSize: 12, lineHeight: 18, color: CODE_COLORS.muted }}>{collapsible && !expanded ? `…\n${shownOutput}` : shownOutput}</Text>
                )}
                {collapsible && (
                    <TouchableOpacity onPress={() => setExpanded((value) => !value)} hitSlop={6} className="self-start">
                        <Text style={{ color: COLORS.accent }} className="text-xs font-medium">
                            {expanded ? t('chat.workspace_card.show_less') : t('chat.workspace_card.show_all_output', { count: lines.length })}
                        </Text>
                    </TouchableOpacity>
                )}
            </View>
        </View>
    );
}

function GitOperationCard({ action }: { action: IGitAction }) {
    const { t } = useTranslation();
    const { operation, repo, summary } = action.action;
    const titles: Record<IGitAction['action']['operation'], string> = {
        clone: t('chat.workspace_card.git_clone'),
        commit: t('chat.workspace_card.git_commit'),
        push: t('chat.workspace_card.git_push'),
        pull: t('chat.workspace_card.git_pull'),
        init: t('chat.workspace_card.git_init'),
        checkout: t('chat.workspace_card.git_checkout'),
    };
    return (
        <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => navigateWhenReady(PATHS.code, { tab: 'git', repo })}
            style={{ backgroundColor: COLORS.card, borderRadius: 12, padding: 12, gap: 12, width: '100%' }}
            className="flex flex-row items-center"
        >
            <View style={{ backgroundColor: COLORS.iconChip, width: 40, height: 40 }} className="flex items-center justify-center rounded-lg">
                <GitCommit size={20} color={COLORS.accent} />
            </View>
            <View className="flex-1 flex flex-col" style={{ gap: 2, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: COLORS.text }} className="text-sm font-medium">{`${titles[operation]} · ${repo || 'workspace'}`}</Text>
                <Text numberOfLines={1} style={{ color: COLORS.muted, fontFamily: MONO_FONT }} className="text-xs">{summary}</Text>
            </View>
            <Text style={{ color: COLORS.accent }} className="text-sm font-medium">{t('chat.workspace_card.open_git')}</Text>
        </TouchableOpacity>
    );
}

export function formatDuration(ms: number): string {
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
    return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}
