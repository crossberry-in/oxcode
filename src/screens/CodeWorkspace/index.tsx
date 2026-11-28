import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { FolderSimple, GitBranch, Lightning, TerminalWindow } from 'phosphor-react-native';
import SafeView from '@/components/SafeView';
import useRedirect from '@/hooks/useRedirect';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import { PATHS } from '@/utils/paths';
import { ScreenHeader } from '@/screens/ScheduledJobs/components';
import { COLORS, TabBar, type BackHandlerRef } from './ui';
import FilesTab from './Files';
import TerminalTab from './Terminal';
import GitTab from './Git';
import ActionsTab from './Actions';

export type CodeTab = 'files' | 'terminal' | 'git' | 'actions';

/** Params a chat card can open the screen with */
export type CodeRouteParams = { tab?: CodeTab; path?: string; repo?: string } | undefined;

/**
 * The coding workspace: browse and edit the files the agent works on, run shell commands, use
 * git and follow GitHub Actions - the phone-sized version of the noxs terminal + code-server.
 * One drawer route; tabs and their sub-pages live in local state (like Scheduled Jobs).
 */
export default function CodeWorkspace() {
    useRedirect();
    const { t } = useTranslation();
    const navigation = useNavigation();
    const route = useRoute();
    const params = route.params as CodeRouteParams;
    const [tab, setTab] = useState<CodeTab>(params?.tab ?? 'files');
    const [openPath, setOpenPath] = useState<string | null>(params?.path ?? null);
    const [openRepo, setOpenRepo] = useState<string | null>(params?.repo ?? null);
    const [selectedRepo, setSelectedRepo] = useState<string | null>(params?.repo ?? null);
    const backRef: BackHandlerRef = useRef(null);

    // A tapped chat card carries what to open - consume the params so coming back does not re-open it
    useEffect(() => {
        if (!params?.tab && !params?.path && params?.repo === undefined) return;
        if (params.tab) setTab(params.tab);
        if (params.path) setOpenPath(params.path);
        if (params.repo !== undefined) {
            setOpenRepo(params.repo);
            setSelectedRepo(params.repo);
        }
        // @ts-ignore - params are untyped on the drawer route
        navigation.setParams({ tab: undefined, path: undefined, repo: undefined });
    }, [params?.tab, params?.path, params?.repo]);

    const exit = useCallback(() => {
        navigation.reset({
            index: 0,
            // @ts-ignore
            routes: [{ name: PATHS.home }],
        });
    }, [navigation]);

    useHighjackBackButtonPress(() => {
        if (backRef.current?.()) return true;
        exit();
        return true;
    });

    const onRepoChange = useCallback((dir: string | null) => {
        if (dir !== null) setSelectedRepo(dir);
    }, []);

    const iconColor = (id: CodeTab) => (tab === id ? '#FFF' : COLORS.muted);

    return (
        <SafeView scrollable={false} safeAreaClassNames="pt-[21px]" containerClassNames="flex-1 flex flex-col" safeAreaStyle={{ backgroundColor: COLORS.page }}>
            <ScreenHeader title={t('code.title')} onBack={exit} />
            <TabBar<CodeTab>
                value={tab}
                onChange={(next) => { backRef.current = null; setTab(next); }}
                tabs={[
                    { id: 'files', label: t('code.tabs.files'), icon: <FolderSimple size={16} color={iconColor('files')} /> },
                    { id: 'terminal', label: t('code.tabs.terminal'), icon: <TerminalWindow size={16} color={iconColor('terminal')} /> },
                    { id: 'git', label: t('code.tabs.git'), icon: <GitBranch size={16} color={iconColor('git')} /> },
                    { id: 'actions', label: t('code.tabs.actions'), icon: <Lightning size={16} color={iconColor('actions')} /> },
                ]}
            />
            {tab === 'files' && <FilesTab initialPath={openPath} backRef={backRef} />}
            {tab === 'terminal' && <TerminalTab backRef={backRef} />}
            {tab === 'git' && <GitTab initialRepo={openRepo} onRepoChange={onRepoChange} backRef={backRef} />}
            {tab === 'actions' && <ActionsTab selectedRepo={selectedRepo} backRef={backRef} />}
        </SafeView>
    );
}
