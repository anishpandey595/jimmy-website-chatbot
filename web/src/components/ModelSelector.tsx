import { useEffect, useRef, useState } from 'react';
import { Activity, Check, ChevronDown, Clock, Gauge } from 'lucide-react';
import { groupModelsForSelector } from '../services/modelGrouping';
import { SlidingHighlight, useSlidingHighlight } from './SlidingHighlight';
import type {
  CapabilityBadge,
  ModelDefinition,
  ProviderId,
  ProviderUsageSnapshot,
} from '../types';

interface ModelSelectorProps {
  models: ModelDefinition[];
  selectedModelId: string;
  onSelectModel: (modelId: string) => void;
  customProviderLabel?: string;
  usageSnapshot?: ProviderUsageSnapshot | null;
  contextTokens?: number;
  lastTurnTokens?: number;
  isByokMode?: boolean;
}

const PROVIDER_DOT: Record<ProviderId, string> = {
  gemini: 'bg-indigo-400',
  groq: 'bg-amber-400',
  nvidia: 'bg-emerald-400',
  grok: 'bg-slate-400',
  kaggle: 'bg-violet-400',
  openrouter: 'bg-sky-400',
  custom: 'bg-slate-400',
};

const BADGE_LABELS: Record<CapabilityBadge, string> = {
  Vision: 'Vision',
  Reasoning: 'Reasoning',
  Fast: 'Fast',
  Audio: 'Audio',
  PDF: 'PDF',
  Code: 'Code',
  Uncensored: 'Uncensored',
};

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatReset(iso?: string): string {
  if (!iso) return '—';
  const diffMs = new Date(iso).getTime() - Date.now();
  if (diffMs <= 0) return 'Soon';
  const mins = Math.floor(diffMs / 60000);
  const hrs = Math.floor(mins / 60);
  const days = Math.floor(hrs / 24);
  if (days > 0) return `${days}d ${hrs % 24}h`;
  if (hrs > 0) return `${hrs}h ${mins % 60}m`;
  return `${mins}m`;
}

export function ModelSelector({
  models,
  selectedModelId,
  onSelectModel,
  customProviderLabel,
  usageSnapshot,
  contextTokens = 0,
  lastTurnTokens,
  isByokMode = false,
}: ModelSelectorProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownListRef = useRef<HTMLDivElement>(null);
  const highlight = useSlidingHighlight(dropdownListRef);

  const enabledModels = models.filter((m) => m.enabled);
  const activeModel =
    enabledModels.find((m) => m.id === selectedModelId) ||
    enabledModels[0] ||
    models[0];

  useEffect(() => {
    if (!open) {
      highlight.clearHighlight();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const grouped = groupModelsForSelector(enabledModels, customProviderLabel);

  const isLive = usageSnapshot?.liveHeaders?.source === 'live';
  const limitReqs =
    usageSnapshot?.liveHeaders?.limitRequests || usageSnapshot?.caps.dailyRequests || 1000;
  const remainingReqs = usageSnapshot
    ? typeof usageSnapshot.liveHeaders?.remainingRequests === 'number'
      ? Math.max(0, usageSnapshot.liveHeaders.remainingRequests)
      : Math.max(0, limitReqs - usageSnapshot.providerTotal.day.requests)
    : 0;
  const pctRemaining = usageSnapshot
    ? Math.max(0, Math.min(100, Math.round((remainingReqs / limitReqs) * 100)))
    : 100;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-8 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
      >
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            activeModel ? PROVIDER_DOT[activeModel.provider] : 'bg-slate-400'
          }`}
        />
        <span className="max-w-[130px] truncate sm:max-w-[200px]">
          {activeModel?.name || 'Select Model'}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-[var(--text-muted)] transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          ref={dropdownListRef}
          onMouseLeave={highlight.clearHighlight}
          className="jimmy-scroll liquid-glass-panel liquid-glass-enter absolute left-0 z-40 mt-2 max-h-[72dvh] w-[300px] overflow-y-auto rounded-2xl p-2 sm:w-[340px]"
        >
          <SlidingHighlight style={highlight.pillStyle} variant="menu" className="rounded-xl" />
          {grouped.map((group) => (
            <div key={group.key} className="relative z-10 mb-2 last:mb-0">
              <div
                onMouseEnter={highlight.clearHighlight}
                className="flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    group.isPersonalKaggle ? 'bg-emerald-400' : PROVIDER_DOT[group.provider]
                  }`}
                />
                <span>{group.label}</span>
              </div>
              <div className="space-y-0.5">
                {group.items.map((model) => {
                  const isSelected = model.id === activeModel?.id;
                  return (
                    <button
                      key={`${group.key}:${model.id}`}
                      type="button"
                      {...highlight.bindItem}
                      onClick={() => {
                        onSelectModel(model.id);
                        setOpen(false);
                      }}
                      className={`relative z-10 flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                        isSelected
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium">{model.name}</div>
                        {model.badges.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {model.badges.map((badge) => (
                              <span
                                key={badge}
                                className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]"
                              >
                                {BADGE_LABELS[badge] || badge}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Integrated Quota & Context Telemetry (replaces cluttered HUD above composer) */}
          <div
            onMouseEnter={highlight.clearHighlight}
            className="relative z-10 mt-2 border-t border-[var(--border-subtle)] px-2.5 pt-2.5 pb-1 text-[11px] text-[var(--text-secondary)]"
          >
            {isByokMode ? (
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <Gauge className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                  BYOK Direct
                </span>
                <span className="text-[var(--text-muted)]">~{formatCompact(contextTokens)} ctx</span>
              </div>
            ) : usageSnapshot ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                    <Activity className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                    <span>{isLive ? 'Live Quota' : 'Tracked Quota'}</span>
                  </span>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">
                    {formatCompact(remainingReqs)} / {formatCompact(limitReqs)} left
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    className={`h-full rounded-full transition-all ${
                      pctRemaining < 15
                        ? 'bg-rose-500'
                        : pctRemaining < 35
                          ? 'bg-amber-500'
                          : 'bg-[var(--accent)]'
                    }`}
                    style={{ width: `${pctRemaining}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                  <span>~{formatCompact(contextTokens)} ctx tokens</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-2.5 w-2.5" />
                    Resets {formatReset(usageSnapshot.resets.dayResetIso)}
                  </span>
                </div>
                {typeof lastTurnTokens === 'number' && lastTurnTokens > 0 && (
                  <div className="text-[10px] text-[var(--text-muted)]">
                    Last turn: {lastTurnTokens.toLocaleString()} tokens
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                <span>Context memory</span>
                <span>~{formatCompact(contextTokens)} tokens</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
