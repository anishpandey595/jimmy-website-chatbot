import type { ModelDefinition, ProviderId } from '../types';

export interface SelectorModelGroup {
  key: string;
  label: string;
  provider: ProviderId;
  isPersonalKaggle?: boolean;
  items: ModelDefinition[];
}

const PROVIDER_LABELS: Record<ProviderId, string> = {
  gemini: 'Google Gemini',
  groq: 'Groq',
  nvidia: 'NVIDIA NIM',
  grok: 'xAI Grok',
  kaggle: 'Kaggle GPU (Shared)',
  openrouter: 'OpenRouter',
  custom: 'Custom Endpoint',
};

const PROVIDER_ORDER: ProviderId[] = [
  'gemini',
  'groq',
  'nvidia',
  'grok',
  'kaggle',
  'openrouter',
  'custom',
];

/**
 * Groups enabled models cleanly so a user's personal Auto-Connect Kaggle GPU models
 * ALWAYS appear under a dedicated "My Kaggle GPU (Personal)" section separate from
 * shared Admin Kaggle GPUs and Hosted Cloud models.
 */
export function groupModelsForSelector(
  models: ModelDefinition[],
  customProviderLabel?: string
): SelectorModelGroup[] {
  const enabled = models.filter((m) => m.enabled);
  const groups: SelectorModelGroup[] = [];

  const personalKaggle = enabled.filter(
    (m) => m.provider === 'kaggle' && m.source === 'user_kaggle'
  );
  if (personalKaggle.length > 0) {
    groups.push({
      key: 'user_kaggle',
      label: 'My Kaggle GPU (Personal)',
      provider: 'kaggle',
      isPersonalKaggle: true,
      items: personalKaggle,
    });
  }

  for (const pid of PROVIDER_ORDER) {
    const items = enabled.filter(
      (m) => m.provider === pid && !(pid === 'kaggle' && m.source === 'user_kaggle')
    );
    if (items.length === 0) continue;
    groups.push({
      key: pid,
      label: pid === 'custom' && customProviderLabel ? customProviderLabel : PROVIDER_LABELS[pid],
      provider: pid,
      items,
    });
  }

  return groups;
}

/**
 * Resolves the direct inference tunnel URL for a personal Kaggle model,
 * returning null if offline/unconfigured so the UI can show a clear offline prompt.
 */
export function resolvePersonalKaggleBaseUrl(
  registeredTunnelUrl?: string | null,
  manualTunnelUrl?: string | null
): string | null {
  const reg = (registeredTunnelUrl || '').trim().replace(/\/+$/, '');
  if (reg.startsWith('https://')) return reg;
  const man = (manualTunnelUrl || '').trim().replace(/\/+$/, '');
  if (man.startsWith('https://')) return man;
  return null;
}

/**
 * Picks the safest active model when a personal Kaggle session goes offline.
 */
export function resolveFallbackModelId(
  selectedModelId: string,
  availableModels: ModelDefinition[],
  defaultModelId?: string
): string {
  if (availableModels.some((m) => m.id === selectedModelId && m.enabled)) {
    return selectedModelId;
  }
  if (defaultModelId && availableModels.some((m) => m.id === defaultModelId && m.enabled)) {
    return defaultModelId;
  }
  return availableModels.find((m) => m.enabled)?.id || '';
}
