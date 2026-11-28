import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, CaretRight, Check, Plus, Trash } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import SafeView from '@/components/SafeView';
import useHighjackBackButtonPress from '@/hooks/useHighjackBackButtonPress';
import useLLMPreference from '@/hooks/useLLMPreference';
import useProviderSwitcher from '@/hooks/useProviderSwitcher';
import useProviderConfigCache from '@/hooks/useProviderConfigCache';
import getLLM from '@/utils/AiProviders';
import { baseUrlCandidates } from '@/utils/llmproviders';
import { showToast } from '@/utils/Notification';
import {
  deleteCustomProvider,
  listCustomProviders,
  providerValueFor,
  saveCustomProvider,
  slugifyProviderId,
  validateCustomProvider,
  type CustomProvider,
} from '@/utils/customProviders';
import { IWorkspacePageKey } from '../index';

const LOGO = require('@/assets/llmprovider/generic-openai.png');
const COLORS = { page: '#0E0F0F', card: '#1B1B1E', row: '#27282A', muted: '#9F9FA0', accent: '#84CAFF', danger: '#F97066', success: '#46C08A' } as const;

type Form = { editingId: string | null; name: string; id: string; idTouched: boolean; baseUrl: string; apiKey: string; model: string };
const EMPTY_FORM: Form = { editingId: null, name: '', id: '', idTouched: false, baseUrl: '', apiKey: '', model: '' };

/**
 * Settings > Custom providers: any number of OpenAI-compatible endpoints (Groq, vLLM, a LAN
 * llama.cpp server, a company gateway ...), each with its own name and id. They show up in the
 * provider pickers next to the built-in ones.
 */
export default function CustomProviders({ goToPage }: { goToPage: (page: IWorkspacePageKey) => void }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { llmPreferences } = useLLMPreference();
  const { switchProvider } = useProviderSwitcher();
  const { restore, save: saveConfig } = useProviderConfigCache();
  const [providers, setProviders] = useState<CustomProvider[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [models, setModels] = useState<string[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    listCustomProviders().then((list) => setProviders([...list])).catch(() => setProviders([]));
  }, []);
  useEffect(load, [load]);

  const goBack = () => {
    if (form) {
      setForm(null);
      setModels(null);
      return true;
    }
    goToPage('main');
    return true;
  };
  useHighjackBackButtonPress(goBack);

  const openEditor = async (provider?: CustomProvider) => {
    setModels(null);
    if (!provider) return setForm({ ...EMPTY_FORM });
    const saved = await restore(providerValueFor(provider.id));
    setForm({ editingId: provider.id, name: provider.name, id: provider.id, idTouched: true, baseUrl: saved?.baseUrl || provider.baseUrl, apiKey: saved?.apiKey ?? '', model: saved?.model ?? '' });
  };

  const update = (patch: Partial<Form>) => setForm((current) => {
    if (!current) return current;
    const next = { ...current, ...patch };
    if (patch.name !== undefined && !current.idTouched && !current.editingId) next.id = slugifyProviderId(patch.name);
    return next;
  });

  const test = async () => {
    if (!form) return;
    setTesting(true);
    setModels(null);
    try {
      let found: string[] = [];
      let lastError: unknown = null;
      for (const candidate of baseUrlCandidates(form.baseUrl.trim(), true)) {
        try {
          const llm = getLLM(providerValueFor(form.id || 'draft'), { baseUrl: candidate, apiKey: form.apiKey.trim() }) as any;
          const list = await llm.availableModels();
          found = (list ?? []).map((model: any) => String(model.id ?? model.name ?? model)).filter(Boolean);
          if (found.length) {
            if (candidate !== form.baseUrl.trim()) update({ baseUrl: candidate });
            break;
          }
        } catch (error) {
          lastError = error;
        }
      }
      if (!found.length && lastError) throw lastError;
      setModels(found);
      if (found.length && !found.includes(form.model)) update({ model: found[0] });
    } catch (error: any) {
      Alert.alert(t('settings.custom_providers.test_failed'), String(error?.message ?? error));
    } finally {
      setTesting(false);
    }
  };

  const persist = async (use: boolean) => {
    if (!form || !providers) return;
    const problem = validateCustomProvider({ id: form.id, name: form.name, baseUrl: form.baseUrl }, providers, form.editingId);
    if (problem) return showToast(t(problem));
    if (use && !form.model.trim()) return showToast(t('settings.custom_providers.errors.model_required'));
    setSaving(true);
    try {
      const saved = await saveCustomProvider({ id: form.id, name: form.name, baseUrl: form.baseUrl }, form.editingId);
      const value = providerValueFor(saved.id);
      const config = { apiKey: form.apiKey.trim(), baseUrl: saved.baseUrl, model: form.model.trim() };
      if (use) {
        await switchProvider(value, config);
        showToast(t('settings.custom_providers.now_using', { name: saved.name }));
      } else {
        await saveConfig(value, config);
        showToast(t('settings.custom_providers.saved', { name: saved.name }));
      }
      setForm(null);
      setModels(null);
      load();
    } catch (error: any) {
      showToast(t(String(error?.message ?? 'common.unknown_error')));
    } finally {
      setSaving(false);
    }
  };

  const remove = (provider: CustomProvider) => {
    const active = llmPreferences.provider === providerValueFor(provider.id);
    Alert.alert(
      t('settings.custom_providers.delete_title', { name: provider.name }),
      active ? t('settings.custom_providers.delete_active_body') : t('settings.custom_providers.delete_body'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: async () => {
            if (active) await switchProvider('native');
            await deleteCustomProvider(provider.id);
            setForm(null);
            load();
          },
        },
      ],
    );
  };

  const header = (
    <View style={{ paddingTop: insets.top, paddingBottom: 20 }} className="w-full flex flex-row items-center justify-center relative">
      <TouchableOpacity onPress={goBack} className="absolute left-0 flex flex-row items-center gap-2" accessibilityLabel={t('common.back')}>
        <ArrowLeft size={24} color="#FFF" weight="bold" />
      </TouchableOpacity>
      <Text className="text-white text-lg font-medium">
        {form ? (form.editingId ? form.name || t('settings.custom_providers.edit_title') : t('settings.custom_providers.new_title')) : t('settings.custom_providers.title')}
      </Text>
    </View>
  );

  return (
    <SafeView scrollable={false} safeAreaClassNames="pt-[21px]" containerClassNames="flex flex-col flex-1" safeAreaStyle={{ backgroundColor: COLORS.page }}>
      {header}
      {form ? (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 16 }}>
          <View className="rounded-lg" style={{ backgroundColor: COLORS.card, padding: 14, gap: 14 }}>
            <Input label={t('settings.custom_providers.name')} value={form.name} onChangeText={(name) => update({ name })} placeholder="Groq" autoCapitalize="words" />
            <Input
              label={t('settings.custom_providers.id')}
              value={form.id}
              editable={!form.editingId}
              onChangeText={(id) => update({ id: id.toLowerCase().replace(/[^a-z0-9-]/g, ''), idTouched: true })}
              placeholder="groq"
              mono
              help={form.editingId ? t('settings.custom_providers.id_locked') : t('settings.custom_providers.id_help', { value: providerValueFor(form.id || 'id') })}
            />
            <Input label={t('settings.custom_providers.base_url')} value={form.baseUrl} onChangeText={(baseUrl) => update({ baseUrl })} placeholder="https://api.groq.com/openai/v1" keyboardType="url" mono />
            <Input label={t('settings.custom_providers.api_key')} value={form.apiKey} onChangeText={(apiKey) => update({ apiKey })} placeholder={t('common.optional')} secureTextEntry mono />
          </View>

          <View className="rounded-lg" style={{ backgroundColor: COLORS.card, padding: 14, gap: 12 }}>
            <View className="flex flex-row items-center justify-between">
              <Text style={{ color: COLORS.muted }} className="text-sm uppercase">{t('settings.custom_providers.model')}</Text>
              <TouchableOpacity onPress={test} disabled={testing || !form.baseUrl.trim()} style={{ opacity: form.baseUrl.trim() ? 1 : 0.4 }}>
                {testing ? <ActivityIndicator size="small" color={COLORS.accent} /> : <Text style={{ color: COLORS.accent }} className="text-sm font-medium">{t('settings.custom_providers.test')}</Text>}
              </TouchableOpacity>
            </View>
            {models && models.length > 0 && (
              <View className="flex flex-row flex-wrap" style={{ gap: 6 }}>
                {models.slice(0, 60).map((model) => (
                  <TouchableOpacity key={model} onPress={() => update({ model })} className="flex flex-row items-center" style={{ gap: 4, backgroundColor: form.model === model ? COLORS.accent : COLORS.row, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6 }}>
                    {form.model === model && <Check size={12} color="#0E0F0F" weight="bold" />}
                    <Text style={{ color: form.model === model ? '#0E0F0F' : '#FFF', fontSize: 12 }}>{model}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            {models && models.length === 0 && <Text style={{ color: COLORS.muted }} className="text-sm">{t('settings.custom_providers.no_models')}</Text>}
            <Input value={form.model} onChangeText={(model) => update({ model })} placeholder={t('settings.custom_providers.model_placeholder')} mono />
          </View>

          <TouchableOpacity onPress={() => persist(true)} disabled={saving} className="flex items-center justify-center rounded-lg" style={{ backgroundColor: '#FFF', paddingVertical: 14, opacity: saving ? 0.6 : 1 }}>
            {saving ? <ActivityIndicator color="#0E0F0F" /> : <Text style={{ color: '#0E0F0F' }} className="text-lg font-medium">{t('settings.custom_providers.save_and_use')}</Text>}
          </TouchableOpacity>
          <TouchableOpacity onPress={() => persist(false)} disabled={saving} className="flex items-center justify-center rounded-lg" style={{ backgroundColor: 'rgba(255,255,255,0.1)', paddingVertical: 14 }}>
            <Text className="text-white text-lg font-medium">{t('common.save')}</Text>
          </TouchableOpacity>
          {form.editingId && (
            <TouchableOpacity onPress={() => { const p = providers?.find((x) => x.id === form.editingId); if (p) remove(p); }} className="flex flex-row items-center justify-center rounded-lg" style={{ backgroundColor: 'rgba(122,39,26,0.2)', paddingVertical: 14, gap: 8 }}>
              <Trash size={18} color={COLORS.danger} />
              <Text style={{ color: COLORS.danger }} className="text-lg font-medium">{t('common.delete')}</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: insets.bottom + 20, gap: 16 }}>
          <Text style={{ color: COLORS.muted }} className="text-sm">{t('settings.custom_providers.description')}</Text>
          {providers === null ? <ActivityIndicator color="#FFF" /> : providers.length > 0 && (
            <View className="rounded-lg" style={{ backgroundColor: COLORS.card, paddingHorizontal: 14, paddingVertical: 4 }}>
              {providers.map((provider, index) => {
                const active = llmPreferences.provider === providerValueFor(provider.id);
                return (
                  <TouchableOpacity key={provider.id} onPress={() => openEditor(provider)} className="flex flex-row items-center" style={{ gap: 12, paddingVertical: 12, borderBottomWidth: index === providers.length - 1 ? 0 : 1, borderColor: 'rgba(255,255,255,0.06)' }}>
                    <Image source={LOGO} style={{ width: 32, height: 32, borderRadius: 8 }} />
                    <View className="flex-1" style={{ gap: 2 }}>
                      <Text className="text-white text-base" numberOfLines={1}>{provider.name}</Text>
                      <Text style={{ color: COLORS.muted, fontFamily: 'monospace' }} className="text-xs" numberOfLines={1}>{`${providerValueFor(provider.id)} · ${provider.baseUrl.replace(/^https?:\/\//, '')}`}</Text>
                    </View>
                    {active && <Text style={{ color: COLORS.success }} className="text-xs font-medium">{t('settings.custom_providers.in_use')}</Text>}
                    <CaretRight size={18} color={COLORS.muted} />
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
          <TouchableOpacity onPress={() => openEditor()} className="flex flex-row items-center justify-center rounded-lg" style={{ backgroundColor: '#FFF', paddingVertical: 14, gap: 8 }}>
            <Plus size={20} color="#0E0F0F" weight="bold" />
            <Text style={{ color: '#0E0F0F' }} className="text-lg font-medium">{t('settings.custom_providers.add')}</Text>
          </TouchableOpacity>
        </ScrollView>
      )}
    </SafeView>
  );
}

function Input({ label, help, mono, editable = true, ...props }: React.ComponentProps<typeof TextInput> & { label?: string; help?: string; mono?: boolean }) {
  return (
    <View style={{ gap: 6 }}>
      {!!label && <Text style={{ color: COLORS.muted }} className="text-sm">{label}</Text>}
      <TextInput
        placeholderTextColor="#6B6B6E"
        autoCapitalize="none"
        autoCorrect={false}
        editable={editable}
        {...props}
        style={{ backgroundColor: COLORS.row, color: editable ? '#FFF' : COLORS.muted, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, fontFamily: mono ? 'monospace' : undefined }}
      />
      {!!help && <Text style={{ color: COLORS.muted }} className="text-xs">{help}</Text>}
    </View>
  );
}
