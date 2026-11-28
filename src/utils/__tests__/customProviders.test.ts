jest.mock('@/store/UIStore', () => {
    const store: Record<string, any> = {};
    return {
        __esModule: true,
        default: {
            __store: store,
            getFromStorage: async (key: string, fallback: any) => (key in store ? JSON.parse(JSON.stringify(store[key])) : fallback),
            setToStorage: async (key: string, value: any) => { store[key] = JSON.parse(JSON.stringify(value)); },
        },
    };
});
jest.mock('@/i18n', () => ({ __esModule: true, default: { t: (key: string) => key }, tKey: (key: string) => key }));

import uiStore from '@/store/UIStore';
import {
    __resetCustomProvidersCache,
    deleteCustomProvider,
    loadCustomProviders,
    saveCustomProvider,
    slugifyProviderId,
    validateCustomProvider,
} from '@/utils/customProviders';
import { findProviderDefinition, getAllProviders, groupProvidersForPicker, providerDisplayName, validateProviderConnection } from '@/utils/llmproviders';

const store = (uiStore as any).__store as Record<string, any>;

beforeEach(() => {
    for (const key of Object.keys(store)) delete store[key];
    __resetCustomProvidersCache();
});

describe('custom providers', () => {
    test('slugify', () => {
        expect(slugifyProviderId('My Groq Server!')).toBe('my-groq-server');
        expect(slugifyProviderId('  Café  Local ')).toBe('cafe-local');
        expect(slugifyProviderId('---')).toBe('');
    });

    test('validation', () => {
        const existing = [{ id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', createdAt: 1 }];
        expect(validateCustomProvider({ id: 'x', name: '', baseUrl: 'https://a' }, existing)).toBe('settings.custom_providers.errors.name_required');
        expect(validateCustomProvider({ id: 'Bad Id', name: 'A', baseUrl: 'https://a' }, existing)).toBe('settings.custom_providers.errors.id_invalid');
        expect(validateCustomProvider({ id: 'groq', name: 'A', baseUrl: 'https://a' }, existing)).toBe('settings.custom_providers.errors.id_taken');
        expect(validateCustomProvider({ id: 'groq', name: 'A', baseUrl: 'https://a' }, existing, 'groq')).toBeNull();
        expect(validateCustomProvider({ id: 'new', name: 'A', baseUrl: 'ftp://a' }, existing)).toBe('settings.custom_providers.errors.base_url_invalid');
    });

    test('create several, edit, delete - registry follows', async () => {
        await saveCustomProvider({ id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1/' });
        await saveCustomProvider({ id: 'home-vllm', name: 'Home vLLM', baseUrl: 'http://192.168.1.20:8000/v1' });

        expect(store.custom_providers.map((p: any) => p.id)).toEqual(['groq', 'home-vllm']);
        expect(store.custom_providers[0].baseUrl).toBe('https://api.groq.com/openai/v1');
        expect(getAllProviders().filter((p) => p.category === 'custom').map((p) => p.value)).toEqual(['custom:groq', 'custom:home-vllm']);
        expect(providerDisplayName('custom:home-vllm')).toBe('Home vLLM');
        expect(groupProvidersForPicker()[0]).toMatchObject({ title: 'providers.sections.custom' });
        expect(findProviderDefinition('custom:groq')?.defaultConfig.baseUrl).toBe('https://api.groq.com/openai/v1');
        expect(validateProviderConnection('custom:groq', { baseUrl: '' })).toBe('providers.validation.base_url_required');
        expect(validateProviderConnection('custom:groq', { baseUrl: 'https://api.groq.com/openai/v1' })).toBeNull();

        await saveCustomProvider({ id: 'ignored', name: 'Groq Cloud', baseUrl: 'https://api.groq.com/openai/v1' }, 'groq');
        expect(providerDisplayName('custom:groq')).toBe('Groq Cloud');
        await expect(saveCustomProvider({ id: 'groq', name: 'Dup', baseUrl: 'https://x' })).rejects.toThrow('id_taken');

        store.provider_config_cache = { 'custom:groq': { apiKey: 'gsk_x', baseUrl: 'https://api.groq.com/openai/v1' } };
        await deleteCustomProvider('groq');
        expect(store.provider_config_cache).toEqual({});
        expect(getAllProviders().filter((p) => p.category === 'custom').map((p) => p.value)).toEqual(['custom:home-vllm']);

        __resetCustomProvidersCache();
        expect((await loadCustomProviders()).map((p) => p.name)).toEqual(['Home vLLM']);
    });

    test('unknown custom provider still resolves (headless runs before the registry loads)', () => {
        expect(findProviderDefinition('custom:not-loaded')).toMatchObject({ value: 'custom:not-loaded', fields: { baseUrl: true } });
        expect(findProviderDefinition('nope')).toBeUndefined();
    });
});
