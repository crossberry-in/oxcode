import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, ArrowSquareOut, ArrowsClockwise, Eye, EyeSlash, Key, Lock, PencilSimple, Trash } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import SafeView from '@/components/SafeView';
import ToggleSwitch from '@/components/ToggleSwitch';
import AwaitableAlert from '@/components/AwaitableAlert';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import { showToast } from '@/utils/Notification';
import ToolsManager from '@/utils/ToolsManager';
import { McpTool } from '@/utils/MCP/client';
import {
  getConnectorState,
  getConnectorToken,
  isWriteTool,
  MCP_CONNECTORS,
  McpConnectorState,
  resetConnector,
  saveConnectorState,
  setConnectorToken,
  syncConnectorTools,
} from '@/utils/MCP/connectors';
import { IWorkspacePageKey } from '../index';
import { NXMIRROR_ICON } from '../Tools';

interface NxMirrorConnectorProps {
  goToPage: (page: IWorkspacePageKey) => void;
}

const CONNECTOR = MCP_CONNECTORS.nxmirror;
const INPUT_STYLE = {
  height: 44,
  paddingHorizontal: 14,
  borderRadius: 8,
  backgroundColor: '#27282A',
  color: 'white',
  flex: 1,
} as const;

/** Show `nxsk_••••abcd` instead of the whole secret once it is saved */
function maskToken(token: string) {
  const prefix = token.match(/^[a-z]+_(at_)?/i)?.[0] ?? '';
  return `${prefix}••••••••${token.slice(-4)}`;
}

/**
 * Settings > Tools > NxMirror: connect the NxMirror MCP server (https://nxmirror.netlify.app/llm-connect)
 * so the chat model can search docs, skills and packages, and - with a full-access account token -
 * work with the user's NxDB databases and publish Mozhi packages.
 *
 * The token is kept in the device keychain. Connecting fetches the server's tool list, which the
 * user can then narrow down per tool; data-changing tools are off unless explicitly allowed and
 * always ask for approval in the chat before they run.
 */
export default function NxMirrorConnector({ goToPage }: NxMirrorConnectorProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<McpConnectorState | null>(null);
  const [savedToken, setSavedToken] = useState<string | null>(null);
  const [tokenDraft, setTokenDraft] = useState('');
  const [editingToken, setEditingToken] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const goBack = () => {
    abortRef.current?.abort();
    goToPage('tools');
    return true;
  };
  useHighjackBackButtonPress(goBack);

  useEffect(() => {
    Promise.all([getConnectorState('nxmirror'), getConnectorToken('nxmirror')]).then(([nextState, token]) => {
      setState(nextState);
      setSavedToken(token);
      setEditingToken(!token);
    });
    return () => abortRef.current?.abort();
  }, []);

  /** Persist a change and make the next chat reply pick up the new tool list */
  async function update(patch: Partial<McpConnectorState>) {
    const next = await saveConnectorState('nxmirror', patch);
    setState(next);
    ToolsManager.resetTools();
    return next;
  }

  async function connect(tokenToUse: string | null) {
    if (syncing) return;
    const trimmed = tokenToUse?.trim() || null;
    if (trimmed && CONNECTOR.tokenPrefix && !/^(nxsk_|nxmcp_at_)/.test(trimmed)) {
      const proceed = await AwaitableAlert(
        t('settings.nxmirror.token_format_title'),
        t('settings.nxmirror.token_format_message'),
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('common.continue'), style: 'default' },
      );
      if (!proceed) return;
    }

    setSyncing(true);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      if (trimmed !== savedToken) {
        await setConnectorToken('nxmirror', trimmed);
        setSavedToken(trimmed);
      }
      const next = await syncConnectorTools('nxmirror', controller.signal);
      // First successful connection switches the connector on
      const enabled = state?.lastSyncedAt ? next.enabled : true;
      await update({ enabled });
      setEditingToken(false);
      setTokenDraft('');
      setShowToken(false);
      showToast(t('settings.nxmirror.connected_toast', { count: next.tools.length }));
    } catch (error: any) {
      if (controller.signal.aborted) return;
      setState(await getConnectorState('nxmirror'));
      showToast(t('settings.nxmirror.connect_failed', { error: error?.message ?? String(error) }), 'long');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setSyncing(false);
    }
  }

  async function disconnect() {
    const confirmed = await AwaitableAlert(
      t('settings.nxmirror.disconnect_title'),
      t('settings.nxmirror.disconnect_message'),
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('settings.nxmirror.disconnect'), style: 'destructive' },
    );
    if (!confirmed) return;
    abortRef.current?.abort();
    const next = await resetConnector('nxmirror');
    ToolsManager.resetTools();
    setState(next);
    setSavedToken(null);
    setTokenDraft('');
    setEditingToken(true);
  }

  function toggleTool(tool: McpTool) {
    if (!state) return;
    const disabled = new Set(state.disabledTools);
    if (disabled.has(tool.name)) disabled.delete(tool.name);
    else disabled.add(tool.name);
    update({ disabledTools: [...disabled] });
  }

  const connected = !!state?.lastSyncedAt && state.tools.length > 0;
  const readTools = state?.tools.filter(tool => !isWriteTool(tool)) ?? [];
  const writeTools = state?.tools.filter(tool => isWriteTool(tool)) ?? [];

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
        <Text className="text-white text-lg font-medium">{CONNECTOR.name}</Text>
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 24 }}>
          {/* Intro */}
          <View className="flex flex-row items-center rounded-lg" style={{ backgroundColor: '#1B1B1E', padding: 14, gap: 12 }}>
            <Image source={NXMIRROR_ICON} style={{ width: 48, height: 48, borderRadius: 12 }} />
            <View className="flex-1" style={{ gap: 4 }}>
              <Text className="text-white text-lg font-medium">{t('settings.nxmirror.title')}</Text>
              <Text style={{ color: '#9F9FA0' }} className="text-sm">{t('settings.nxmirror.description')}</Text>
            </View>
          </View>

          {state === null ? (
            <ActivityIndicator color="#FFF" />
          ) : (
            <>
              {/* Enable */}
              {connected && (
                <View className="flex flex-row items-center justify-between rounded-lg" style={{ backgroundColor: '#1B1B1E', padding: 14, gap: 12 }}>
                  <View className="flex-1" style={{ gap: 2 }}>
                    <Text className="text-white text-lg">{t('settings.nxmirror.enable')}</Text>
                    <Text style={{ color: '#9F9FA0' }} className="text-sm">{t('settings.nxmirror.enable_description')}</Text>
                  </View>
                  <ToggleSwitch isOn={state.enabled} onToggle={() => update({ enabled: !state.enabled })} />
                </View>
              )}

              {/* API key */}
              <View className="w-full flex flex-col" style={{ gap: 12 }}>
                <Text style={{ color: '#9F9FA0' }} className="text-sm uppercase">{t('settings.nxmirror.api_key')}</Text>
                <View className="flex flex-col rounded-lg" style={{ backgroundColor: '#1B1B1E', padding: 14, gap: 12 }}>
                  {savedToken && !editingToken ? (
                    <View className="flex flex-row items-center" style={{ gap: 10 }}>
                      <Key size={20} color="#FFF" />
                      <Text className="text-white text-base flex-1" numberOfLines={1}>{maskToken(savedToken)}</Text>
                      <TouchableOpacity onPress={() => { setTokenDraft(''); setEditingToken(true); }} hitSlop={10}>
                        <PencilSimple size={20} color="#9F9FA0" />
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View className="flex flex-row items-center" style={{ gap: 8 }}>
                      <TextInput
                        value={tokenDraft}
                        onChangeText={setTokenDraft}
                        autoCapitalize="none"
                        autoCorrect={false}
                        secureTextEntry={!showToken}
                        placeholder="nxsk_..."
                        placeholderTextColor="#6B6B6E"
                        style={INPUT_STYLE}
                        editable={!syncing}
                      />
                      <TouchableOpacity onPress={() => setShowToken(value => !value)} hitSlop={10}>
                        {showToken ? <EyeSlash size={22} color="#9F9FA0" /> : <Eye size={22} color="#9F9FA0" />}
                      </TouchableOpacity>
                    </View>
                  )}

                  <TouchableOpacity
                    disabled={syncing}
                    onPress={() => connect(editingToken ? tokenDraft : savedToken)}
                    className="flex flex-row items-center justify-center rounded-lg"
                    style={{ backgroundColor: syncing ? '#3A3B3E' : '#FFFFFF', height: 44, gap: 8 }}>
                    {syncing ? <ActivityIndicator color="#FFF" /> : null}
                    <Text style={{ color: syncing ? '#FFF' : '#0E0F0F' }} className="text-base font-semibold">
                      {syncing
                        ? t('settings.nxmirror.connecting')
                        : editingToken
                          ? (tokenDraft.trim() ? t('settings.nxmirror.save_and_connect') : t('settings.nxmirror.connect_public'))
                          : t('settings.nxmirror.reconnect')}
                    </Text>
                  </TouchableOpacity>

                  {editingToken && savedToken && !syncing && (
                    <TouchableOpacity onPress={() => { setEditingToken(false); setTokenDraft(''); }}>
                      <Text style={{ color: '#9F9FA0' }} className="text-sm text-center">{t('common.cancel')}</Text>
                    </TouchableOpacity>
                  )}
                </View>
                <Text style={{ color: '#9F9FA0' }} className="text-sm">{t('settings.nxmirror.api_key_help')}</Text>
                <TouchableOpacity onPress={() => Linking.openURL(CONNECTOR.connectUrl)} className="flex flex-row items-center" style={{ gap: 6 }}>
                  <ArrowSquareOut size={16} color="#7AB8FF" />
                  <Text style={{ color: '#7AB8FF' }} className="text-sm">{t('settings.nxmirror.get_token')}</Text>
                </TouchableOpacity>
              </View>

              {/* Status */}
              {(state.lastSyncedAt || state.lastError) && (
                <View className="rounded-lg" style={{ backgroundColor: '#1B1B1E', padding: 14, gap: 6 }}>
                  {state.lastSyncedAt ? (
                    <Text className="text-white text-sm">
                      {t(state.authenticated ? 'settings.nxmirror.status_account' : 'settings.nxmirror.status_public', {
                        count: state.tools.length,
                        server: state.serverInfo?.title || state.serverInfo?.name || CONNECTOR.name,
                      })}
                    </Text>
                  ) : null}
                  {state.lastSyncedAt ? (
                    <Text style={{ color: '#9F9FA0' }} className="text-xs">
                      {t('settings.nxmirror.last_synced', { date: new Date(state.lastSyncedAt).toLocaleString() })}
                    </Text>
                  ) : null}
                  {state.lastError ? (
                    <Text style={{ color: '#FF6B6B' }} className="text-sm">{state.lastError}</Text>
                  ) : null}
                </View>
              )}

              {/* Tools */}
              {connected && (
                <View className="w-full flex flex-col" style={{ gap: 12, opacity: state.enabled ? 1 : 0.5 }}>
                  <View className="flex flex-row items-center justify-between">
                    <Text style={{ color: '#9F9FA0' }} className="text-sm uppercase">{t('settings.nxmirror.read_tools')}</Text>
                    <TouchableOpacity onPress={() => connect(savedToken)} disabled={syncing} hitSlop={10} className="flex flex-row items-center" style={{ gap: 4 }}>
                      <ArrowsClockwise size={14} color="#9F9FA0" />
                      <Text style={{ color: '#9F9FA0' }} className="text-sm">{t('common.refresh')}</Text>
                    </TouchableOpacity>
                  </View>
                  <ToolList tools={readTools} disabledTools={state.disabledTools} onToggle={toggleTool} interactive={state.enabled} />

                  {writeTools.length > 0 && (
                    <>
                      <Text style={{ color: '#9F9FA0', marginTop: 12 }} className="text-sm uppercase">{t('settings.nxmirror.write_tools')}</Text>
                      <View className="flex flex-row items-center justify-between rounded-lg" style={{ backgroundColor: '#1B1B1E', padding: 14, gap: 12 }}>
                        <View className="flex flex-row items-center flex-1" style={{ gap: 10 }}>
                          <Lock size={20} color="#FFF" />
                          <View className="flex-1" style={{ gap: 2 }}>
                            <Text className="text-white text-lg">{t('settings.nxmirror.allow_write')}</Text>
                            <Text style={{ color: '#9F9FA0' }} className="text-sm">{t('settings.nxmirror.allow_write_description')}</Text>
                          </View>
                        </View>
                        <ToggleSwitch isOn={state.allowWriteTools} onToggle={() => state.enabled && update({ allowWriteTools: !state.allowWriteTools })} />
                      </View>
                      {state.allowWriteTools && (
                        <ToolList tools={writeTools} disabledTools={state.disabledTools} onToggle={toggleTool} interactive={state.enabled} />
                      )}
                    </>
                  )}
                </View>
              )}

              {/* Disconnect */}
              {(state.lastSyncedAt || savedToken) && (
                <TouchableOpacity onPress={disconnect} className="flex flex-row items-center justify-center rounded-lg" style={{ backgroundColor: '#1B1B1E', height: 44, gap: 8 }}>
                  <Trash size={18} color="#FF6B6B" />
                  <Text style={{ color: '#FF6B6B' }} className="text-base">{t('settings.nxmirror.disconnect')}</Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeView>
  );
}

function ToolList({ tools, disabledTools, onToggle, interactive }: {
  tools: McpTool[];
  disabledTools: string[];
  onToggle: (tool: McpTool) => void;
  interactive: boolean;
}) {
  if (tools.length === 0) return null;
  const disabled = new Set(disabledTools);
  return (
    <View className="flex flex-col rounded-lg" style={{ backgroundColor: '#1B1B1E', paddingHorizontal: 14, paddingVertical: 4 }}>
      {tools.map((tool, index) => (
        <View
          key={tool.name}
          className="flex flex-row items-center"
          style={{ gap: 12, paddingVertical: 10, borderBottomWidth: index === tools.length - 1 ? 0 : 1, borderBottomColor: '#27282A' }}>
          <View className="flex-1" style={{ gap: 2 }}>
            <Text className="text-white text-base">{tool.title || tool.annotations?.title || tool.name}</Text>
            {!!tool.description && (
              <Text numberOfLines={2} style={{ color: '#9F9FA0' }} className="text-xs">{tool.description}</Text>
            )}
          </View>
          <ToggleSwitch isOn={!disabled.has(tool.name)} onToggle={() => interactive && onToggle(tool)} />
        </View>
      ))}
    </View>
  );
}
