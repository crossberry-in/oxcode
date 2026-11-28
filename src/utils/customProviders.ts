import uiStore from '@/store/UIStore';
import { CUSTOM_PROVIDER_PREFIX, setCustomProviderDefinitions } from '@/utils/llmproviders';

/**
 * User-created OpenAI-compatible providers ("Custom providers" in settings). Each has a display
 * name, a unique id (the provider value is `custom:<id>`) and a base URL. Credentials and the
 * chosen model are saved per provider like every other provider (`provider_config_cache` /
 * `llmPreference`), so switching between several custom providers keeps each one's key and model.
 */

export type CustomProvider = {
    /** Lowercase slug, unique - part of the provider value so it never changes after creation */
    id: string;
    name: string;
    /** OpenAI-compatible API root, eg: https://api.groq.com/openai/v1 */
    baseUrl: string;
    createdAt: number;
};

const STORAGE_KEY = 'custom_providers' as const;
export const CUSTOM_PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

let cache: CustomProvider[] | null = null;

function publish(list: CustomProvider[]) {
    cache = list;
    setCustomProviderDefinitions(list);
}

/** Load from storage into the provider registry. Safe to call repeatedly. */
export async function loadCustomProviders(): Promise<CustomProvider[]> {
    const stored = await uiStore.getFromStorage<CustomProvider[]>(STORAGE_KEY, []);
    const list = Array.isArray(stored) ? stored.filter((item) => item && CUSTOM_PROVIDER_ID_PATTERN.test(item.id) && item.name) : [];
    publish(list);
    return list;
}

export async function listCustomProviders(): Promise<CustomProvider[]> {
    return cache ?? loadCustomProviders();
}

/** "My Groq Server!" -> "my-groq-server" */
export function slugifyProviderId(name: string): string {
    return name
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
        .replace(/-+$/, '');
}

export function providerValueFor(id: string): string {
    return `${CUSTOM_PROVIDER_PREFIX}${id}`;
}

export type CustomProviderInput = { id: string; name: string; baseUrl: string };

/** Returns a translation key describing the first problem, or null when the input is valid */
export function validateCustomProvider(input: CustomProviderInput, existing: CustomProvider[], editingId?: string | null): string | null {
    if (!input.name.trim()) return 'settings.custom_providers.errors.name_required';
    if (!CUSTOM_PROVIDER_ID_PATTERN.test(input.id)) return 'settings.custom_providers.errors.id_invalid';
    if (input.id !== editingId && existing.some((provider) => provider.id === input.id)) return 'settings.custom_providers.errors.id_taken';
    if (!/^https?:\/\/[^\s/]+/i.test(input.baseUrl.trim())) return 'settings.custom_providers.errors.base_url_invalid';
    return null;
}

/** Create, or update the one with `editingId` (its id cannot change) */
export async function saveCustomProvider(input: CustomProviderInput, editingId?: string | null): Promise<CustomProvider> {
    const list = [...(await listCustomProviders())];
    const error = validateCustomProvider(input, list, editingId);
    if (error) throw new Error(error);
    const cleaned = { name: input.name.trim(), baseUrl: input.baseUrl.trim().replace(/\/+$/, '') };
    let saved: CustomProvider;
    const index = editingId ? list.findIndex((provider) => provider.id === editingId) : -1;
    if (index >= 0) {
        saved = { ...list[index], ...cleaned };
        list[index] = saved;
    } else {
        saved = { id: input.id, ...cleaned, createdAt: Date.now() };
        list.push(saved);
    }
    await uiStore.setToStorage(STORAGE_KEY, list);
    publish(list);
    return saved;
}

/** Remove a provider and its saved credentials */
export async function deleteCustomProvider(id: string): Promise<void> {
    const list = (await listCustomProviders()).filter((provider) => provider.id !== id);
    await uiStore.setToStorage(STORAGE_KEY, list);
    const configCache = await uiStore.getFromStorage<Record<string, unknown>>('provider_config_cache', {});
    if (configCache[providerValueFor(id)]) {
        delete configCache[providerValueFor(id)];
        await uiStore.setToStorage('provider_config_cache', configCache);
    }
    publish(list);
}

/** Test hook */
export function __resetCustomProvidersCache() {
    cache = null;
}
