import { useEffect, useRef, useState } from 'react';
import { Activity, ChevronUp, Clock, Gauge } from 'lucide-react';
import type { ProviderUsageSnapshot } from '../types';

interface UsageBarProps {
  snapshot?: ProviderUsageSnapshot | null;
  providerLabel: string;
  contextTokens: number;
  lastTurnTokens?: number;
  isByokMode: boolean;
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatCountdown(iso?: string): string {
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

export function UsageBar({
  snapshot,
  providerLabel,
  contextTokens,
  lastTurnTokens,
  isByokMode,
}: UsageBarProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  if (isByokMode) {
    return (
      <div className="mx-auto flex w-full max-w-3xl justify-center px-3 sm:px-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-[#E3E3E3]/80 bg-white/75 px-3 py-1 text-[11px] text-[#5F6368] backdrop-blur-md dark:border-[#3C4043]/80 dark:bg-[#1E1F20]/75 dark:text-[#9AA0A6]">
          <Gauge className="h-3 w-3 text-purple-500 dark:text-[#C58AF9]" />
          <span>BYOK Direct</span>
          <span>•</span>
          <span>~{formatCompact(contextTokens)} ctx tokens</span>
        </div>
      </div>
    );
  }

  if (!snapshot) return null;

  const isLive = snapshot.liveHeaders?.source === 'live';
  const liveRemReq = snapshot.liveHeaders?.remainingRequests;
  const liveLimReq = snapshot.liveHeaders?.limitRequests;

  const limitReqs = liveLimReq || snapshot.caps.dailyRequests || 1000;
  const remainingReqs =
    typeof liveRemReq === 'number'
      ? Math.max(0, liveRemReq)
      : Math.max(0, limitReqs - snapshot.providerTotal.day.requests);

  const pctRemaining = Math.max(0, Math.min(100, (remainingReqs / limitReqs) * 100));
  const barColor =
    pctRemaining > 50
      ? 'bg-emerald-500'
      : pctRemaining > 20
        ? 'bg-amber-500'
        : 'bg-rose-500';

  return (
    <div
      ref={containerRef}
      className="relative mx-auto flex w-full max-w-3xl justify-center px-3 sm:px-6"
    >
      {/* Expandable Breakdown Popover */}
      {open && (
        <div className="absolute bottom-9 z-40 w-[calc(100%-1.5rem)] max-w-md rounded-2xl border border-[#E3E3E3] bg-white/95 p-4 text-xs shadow-2xl backdrop-blur-md dark:border-[#3C4043] dark:bg-[#1E1F20]/95">
          <div className="mb-3 flex items-center justify-between border-b border-[#E3E3E3] pb-2 dark:border-[#3C4043]">
            <div className="flex items-center gap-2 font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              <Activity className="h-4 w-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
              <span>{providerLabel} Quota &amp; Usage</span>
            </div>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                isLive
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-blue-500/15 text-blue-600 dark:text-[#A8C7FA]'
              }`}
            >
              {isLive ? 'Live API Headers' : 'KV Tracked'}
            </span>
          </div>

          {/* Live Headers if available (Groq) */}
          {isLive && (
            <div className="mb-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-2.5">
              <div className="mb-1 text-[10px] font-semibold tracking-wider text-emerald-600 uppercase dark:text-emerald-400">
                Upstream Provider Headers
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">Requests Left</div>
                  <div className="font-semibold">
                    {snapshot.liveHeaders.remainingRequests?.toLocaleString() ?? '—'} /{' '}
                    {snapshot.liveHeaders.limitRequests?.toLocaleString() ?? '—'}
                  </div>
                  {snapshot.liveHeaders.resetRequests && (
                    <div className="text-[10px] text-[#5F6368]">
                      Reset: {snapshot.liveHeaders.resetRequests}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">Tokens Left</div>
                  <div className="font-semibold">
                    {snapshot.liveHeaders.remainingTokens?.toLocaleString() ?? '—'} /{' '}
                    {snapshot.liveHeaders.limitTokens?.toLocaleString() ?? '—'}
                  </div>
                  {snapshot.liveHeaders.resetTokens && (
                    <div className="text-[10px] text-[#5F6368]">
                      Reset: {snapshot.liveHeaders.resetTokens}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Today / Week / Month Table */}
          <div className="space-y-2">
            {(
              [
                {
                  label: 'Today',
                  bucket: snapshot.user.day,
                  capReq: snapshot.caps.dailyRequests,
                  capTok: snapshot.caps.dailyTokens,
                  reset: formatCountdown(snapshot.resets.dayResetIso),
                },
                {
                  label: 'This Week',
                  bucket: snapshot.user.week,
                  capReq: snapshot.caps.weeklyRequests,
                  capTok: snapshot.caps.weeklyTokens,
                  reset: formatCountdown(snapshot.resets.weekResetIso),
                },
                {
                  label: 'This Month',
                  bucket: snapshot.user.month,
                  capReq: snapshot.caps.monthlyRequests,
                  capTok: snapshot.caps.monthlyTokens,
                  reset: formatCountdown(snapshot.resets.monthResetIso),
                },
              ] as const
            ).map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between rounded-xl border border-[#E3E3E3]/70 bg-[#F8FAFD] px-3 py-2 dark:border-[#3C4043]/70 dark:bg-[#131314]"
              >
                <div>
                  <div className="font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">{row.label}</div>
                  <div className="flex items-center gap-1 text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">
                    <Clock className="h-3 w-3" />
                    <span>Resets in {row.reset}</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-medium">
                    {row.bucket.requests.toLocaleString()} / {formatCompact(row.capReq)} reqs
                  </div>
                  <div className="text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">
                    {formatCompact(row.bucket.tokens)} / {formatCompact(row.capTok)} tokens
                  </div>
                </div>
              </div>
            ))}
          </div>

          {typeof lastTurnTokens === 'number' && lastTurnTokens > 0 && (
            <div className="mt-2.5 text-center text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">
              Last reply used <strong>{lastTurnTokens.toLocaleString()}</strong> tokens
            </div>
          )}
        </div>
      )}

      {/* Compact Glassmorphic Pill */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 rounded-full border border-[#E3E3E3]/80 bg-white/75 px-3 py-1 text-[11px] text-[#444746] shadow-xs backdrop-blur-md transition-colors hover:bg-white dark:border-[#3C4043]/80 dark:bg-[#1E1F20]/75 dark:text-[#C4C7C5] dark:hover:bg-[#282A2C]"
      >
        <span
          className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
            isLive
              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
              : 'bg-blue-500/15 text-blue-600 dark:text-[#A8C7FA]'
          }`}
        >
          {isLive ? 'Live API' : 'Tracked'}
        </span>

        <span className="font-medium">
          {formatCompact(remainingReqs)} / {formatCompact(limitReqs)} left
        </span>

        {/* Subtle Progress Bar */}
        <span className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-black/10 dark:bg-white/10 sm:inline-block">
          <span
            className={`block h-full rounded-full transition-all ${barColor}`}
            style={{ width: `${pctRemaining}%` }}
          />
        </span>

        <span className="text-[#5F6368] dark:text-[#9AA0A6]">
          • ~{formatCompact(contextTokens)} ctx
        </span>

        <ChevronUp className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
    </div>
  );
}
