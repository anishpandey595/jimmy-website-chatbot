import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Cpu } from 'lucide-react';
import type { CapabilityBadge, ModelDefinition, ProviderId } from '../types';

interface ModelSelectorProps {
  models: ModelDefinition[];
  selectedModelId: string;
  onSelectModel: (modelId: string) => void;
  customProviderLabel?: string;
}

const PROVIDER_LABELS: Record<ProviderId, string> = {
  gemini: 'Google Gemini',
  groq: 'Groq (Fast)',
  nvidia: 'NVIDIA NIM',
  grok: 'xAI Grok',
  kaggle: 'Kaggle Uncensored GPU',
  openrouter: 'OpenRouter',
  custom: 'Custom Endpoint',
};

const BADGE_LABELS: Record<CapabilityBadge, string> = {
  Vision: 'Reads Vision',
  Reasoning: 'Reasoning',
  Fast: 'Fast',
  Audio: 'Reads Audio',
  PDF: 'Reads PDF',
  Code: 'Code',
  Uncensored: 'Uncensored',
};

const BADGE_STYLES: Record<CapabilityBadge, string> = {
  Vision: 'bg-blue-500/15 text-blue-600 dark:text-[#8AB4F8]',
  Reasoning: 'bg-purple-500/15 text-purple-600 dark:text-[#C58AF9]',
  Fast: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  Audio: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
  PDF: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  Code: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-300',
  Uncensored: 'bg-orange-500/15 text-orange-600 dark:text-orange-300',
};

export function ModelSelector({
  models,
  selectedModelId,
  onSelectModel,
  customProviderLabel,
}: ModelSelectorProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const enabledModels = models.filter((m) => m.enabled);
  const activeModel =
    enabledModels.find((m) => m.id === selectedModelId) ||
    enabledModels[0] ||
    models[0];

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const providerOrder: ProviderId[] = [
    'gemini',
    'groq',
    'nvidia',
    'grok',
    'kaggle',
    'openrouter',
    'custom',
  ];
  const grouped = providerOrder
    .map((pid) => ({
      provider: pid,
      label: pid === 'custom' && customProviderLabel ? customProviderLabel : PROVIDER_LABELS[pid],
      items: enabledModels.filter((m) => m.provider === pid),
    }))
    .filter((g) => g.items.length > 0);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 rounded-full border border-[#E3E3E3] bg-[#F0F4F9] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] transition-colors hover:bg-[#E8F0FE] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#E3E3E3] dark:hover:bg-[#282A2C]"
      >
        <Cpu className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
        <span className="max-w-[135px] truncate sm:max-w-[200px]">
          {activeModel?.name || 'Select Model'}
        </span>
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="jimmy-scroll absolute left-0 z-40 mt-2 max-h-[70dvh] w-[300px] overflow-y-auto rounded-2xl border border-[#E3E3E3] bg-white p-2 shadow-2xl dark:border-[#3C4043] dark:bg-[#1E1F20] sm:w-[340px]">
          {grouped.map((group) => (
            <div key={group.provider} className="mb-2 last:mb-0">
              <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-[#5F6368] uppercase dark:text-[#9AA0A6]">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((model) => {
                  const isSelected = model.id === activeModel?.id;
                  return (
                    <button
                      key={model.id}
                      type="button"
                      onClick={() => {
                        onSelectModel(model.id);
                        setOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                        isSelected
                          ? 'bg-[#E8F0FE] text-[#0B57D0] dark:bg-[#282A2C] dark:text-[#A8C7FA]'
                          : 'text-[#1F1F1F] hover:bg-black/5 dark:text-[#E3E3E3] dark:hover:bg-white/5'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium">{model.name}</span>
                        </div>
                        {model.badges.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {model.badges.map((badge) => (
                              <span
                                key={badge}
                                className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${BADGE_STYLES[badge]}`}
                              >
                                {BADGE_LABELS[badge] || badge}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      {isSelected && <Check className="h-4 w-4 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="mt-2 border-t border-[#E3E3E3] px-2.5 pt-2 pb-1 text-[11px] text-[#5F6368] dark:border-[#3C4043] dark:text-[#9AA0A6]">
            Create Image, PDF &amp; Audio tools work with any model.
          </div>
        </div>
      )}
    </div>
  );
}
