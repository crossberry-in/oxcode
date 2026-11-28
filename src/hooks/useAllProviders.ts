import { useEffect, useState } from 'react';
import { getAllProviders, onCustomProvidersChanged, type LLMProviderDefinition } from '@/utils/llmproviders';
import { loadCustomProviders } from '@/utils/customProviders';

/** Built-in + custom providers, re-rendering when the user adds, edits or removes a custom provider */
export default function useAllProviders(): LLMProviderDefinition[] {
  const [providers, setProviders] = useState<LLMProviderDefinition[]>(getAllProviders);
  useEffect(() => {
    const unsubscribe = onCustomProvidersChanged(() => setProviders(getAllProviders()));
    loadCustomProviders().catch(() => { });
    return () => { unsubscribe(); };
  }, []);
  return providers;
}
