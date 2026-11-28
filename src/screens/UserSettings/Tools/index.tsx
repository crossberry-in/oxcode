import { useCallback, useEffect, useState } from 'react';
import { Image, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, CaretRight, ShieldCheck } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import SafeView from '@/components/SafeView';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import { allowedConnectorTools, getConnectorState, MCP_CONNECTORS, McpConnectorState } from '@/utils/MCP/connectors';
import { IWorkspacePageKey } from '../index';

interface ToolsSettingsProps {
  goToPage: (page: IWorkspacePageKey) => void;
}

export const NXMIRROR_ICON = require('@/assets/connectors/nxmirror.png');

/**
 * Settings > Tools: the tool connectors (remote MCP servers) the chat model can use, plus a
 * shortcut to the tool auto-approval list. Each connector row opens its own settings page.
 */
export default function ToolsSettings({ goToPage }: ToolsSettingsProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [nxmirror, setNxmirror] = useState<McpConnectorState | null>(null);
  const goBack = () => {
    goToPage('main');
    return true;
  };
  useHighjackBackButtonPress(goBack);

  const load = useCallback(() => {
    getConnectorState('nxmirror').then(setNxmirror).catch(() => { });
  }, []);
  useEffect(load, [load]);

  return (
    <SafeView
      scrollable={false}
      safeAreaClassNames="pt-[21px]"
      containerClassNames="flex flex-col flex-1"
      safeAreaStyle={{ backgroundColor: '#0E0F0F' }}>
      <View
        style={{ paddingTop: insets.top, paddingBottom: 20 }}
        className="w-full flex flex-row items-center justify-center relative">
        <TouchableOpacity onPress={goBack} className="absolute left-0 flex flex-row items-center gap-2">
          <ArrowLeft size={24} color="#FFF" weight="bold" />
        </TouchableOpacity>
        <Text className="text-white text-lg font-medium">{t('settings.tools.page_title')}</Text>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 24 }}>
        <View className="w-full flex flex-col" style={{ gap: 12 }}>
          <Text style={{ color: '#9F9FA0' }} className="text-sm uppercase">{t('settings.tools.connectors')}</Text>
          <View className="flex flex-col rounded-lg" style={{ backgroundColor: '#1B1B1E', padding: 14, gap: 12 }}>
            <ConnectorRow
              name={MCP_CONNECTORS.nxmirror.name}
              description={t('settings.tools.nxmirror_description')}
              status={statusText(t, nxmirror)}
              active={!!nxmirror?.enabled && nxmirror.tools.length > 0}
              onPress={() => goToPage('nxmirror_connector')}
            />
          </View>
          <Text style={{ color: '#9F9FA0' }} className="text-sm">{t('settings.tools.connectors_description')}</Text>
        </View>

        <View className="w-full flex flex-col" style={{ gap: 12 }}>
          <Text style={{ color: '#9F9FA0' }} className="text-sm uppercase">{t('settings.tools.approvals')}</Text>
          <TouchableOpacity
            onPress={() => goToPage('tool_auto_approvals')}
            className="flex flex-row items-center rounded-lg"
            style={{ backgroundColor: '#1B1B1E', padding: 14, gap: 10 }}>
            <ShieldCheck size={20} color="#FFF" />
            <Text className="text-white text-lg flex-1">{t('settings.utility.tool_auto_approvals')}</Text>
            <CaretRight size={18} color="#9F9FA0" />
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeView>
  );
}

function statusText(t: (key: string, options?: any) => string, state: McpConnectorState | null) {
  if (!state) return '';
  if (!state.lastSyncedAt) return t('settings.tools.status_not_connected');
  if (!state.enabled) return t('settings.tools.status_off');
  return t('settings.tools.status_tools', { count: allowedConnectorTools(state).length });
}

function ConnectorRow({ name, description, status, active, onPress }: {
  name: string;
  description: string;
  status: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity onPress={onPress} className="flex flex-row items-center" style={{ gap: 12 }}>
      <Image source={NXMIRROR_ICON} style={{ width: 40, height: 40, borderRadius: 10 }} />
      <View className="flex-1" style={{ gap: 2 }}>
        <Text className="text-white text-lg">{name}</Text>
        <Text numberOfLines={2} style={{ color: '#9F9FA0' }} className="text-sm">{description}</Text>
        {!!status && (
          <View className="flex flex-row items-center" style={{ gap: 6, marginTop: 2 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: active ? '#34c759' : '#6B6B6E' }} />
            <Text style={{ color: active ? '#34c759' : '#9F9FA0' }} className="text-xs">{status}</Text>
          </View>
        )}
      </View>
      <CaretRight size={18} color="#9F9FA0" />
    </TouchableOpacity>
  );
}
