/**
 * Pure UI helper utilities for avatar sanitization, telemetry warning thresholds,
 * header connection badges, admin visibility, popover containment, and Artifact Drawer layout.
 */

export const SIDEBAR_AUTO_COLLAPSE_BREAKPOINT_PX = 1440;
export const CONTEXT_WARNING_THRESHOLD_PCT = 75;
export const QUOTA_WARNING_THRESHOLD_PCT = 15;

/**
 * Validates and normalizes a Google/external avatar URL.
 * Upgrades http:// Googleusercontent URLs to https:// and rejects unsafe or malformed strings.
 */
export function resolveAvatarUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('//')) {
    trimmed = `https:${trimmed}`;
  }

  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'http:' &&
      parsed.hostname.toLowerCase().endsWith('googleusercontent.com')
    ) {
      parsed.protocol = 'https:';
    }
    if (parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Computes clean single-character fallback initial for user avatars.
 */
export function getUserInitial(name?: string | null, email?: string | null): string {
  const candidate = name?.trim() || email?.trim() || '';
  if (!candidate) return '?';
  return candidate.charAt(0).toUpperCase();
}

export interface TelemetryWarningInput {
  contextTokens: number;
  contextLimitTokens?: number;
  remainingReqs?: number;
  limitReqs?: number;
}

export interface TelemetryWarningResult {
  show: boolean;
  reason: 'context' | 'quota' | null;
  contextPct: number;
  quotaRemainingPct: number;
  message: string;
}

/**
 * Surfaces an inline telemetry warning pill ONLY when context usage > 75%
 * or remaining provider quota < 15%. Stays hidden under normal load.
 */
export function shouldShowTelemetryWarning(
  input: TelemetryWarningInput
): TelemetryWarningResult {
  const ctxLimit =
    typeof input.contextLimitTokens === 'number' && input.contextLimitTokens > 0
      ? input.contextLimitTokens
      : 32768;
  const safeCtx = Math.max(0, Number.isFinite(input.contextTokens) ? input.contextTokens : 0);
  const contextPct = Math.min(100, Math.round((safeCtx / ctxLimit) * 100));

  const hasQuota =
    typeof input.remainingReqs === 'number' &&
    typeof input.limitReqs === 'number' &&
    input.limitReqs > 0;
  const quotaRemainingPct = hasQuota
    ? Math.max(0, Math.min(100, Math.round((input.remainingReqs! / input.limitReqs!) * 100)))
    : 100;

  if (hasQuota && quotaRemainingPct < QUOTA_WARNING_THRESHOLD_PCT) {
    return {
      show: true,
      reason: 'quota',
      contextPct,
      quotaRemainingPct,
      message: `Low quota: ${quotaRemainingPct}% remaining (${Math.max(0, input.remainingReqs!)} left)`,
    };
  }

  if (contextPct > CONTEXT_WARNING_THRESHOLD_PCT) {
    return {
      show: true,
      reason: 'context',
      contextPct,
      quotaRemainingPct,
      message: `Context ${contextPct}% full — consider starting a new chat`,
    };
  }

  return {
    show: false,
    reason: null,
    contextPct,
    quotaRemainingPct,
    message: '',
  };
}

/**
 * Returns true only when the given artifact is actively previewed in the right-side drawer.
 */
export function isArtifactOpenInDrawer(
  artifactId: string,
  activeArtifactId?: string | null
): boolean {
  if (!artifactId || !activeArtifactId) return false;
  return artifactId === activeArtifactId;
}

/**
 * Auto-collapses the left sidebar on viewports narrower than 1440px when the Artifact Drawer opens
 * so the main chat stream remains comfortable to read.
 */
export function shouldAutoCollapseSidebarForDrawer(viewportWidth: number): boolean {
  if (!Number.isFinite(viewportWidth)) return false;
  return viewportWidth < SIDEBAR_AUTO_COLLAPSE_BREAKPOINT_PX;
}

/**
 * Safely resolves UI admin visibility flags from `/api/me` response
 * (supports both Update 1 `role: 'admin'` and Update 2 `role: 'super_admin'` + explicit booleans).
 * NOTE: Server-side Worker strictly enforces authorization on every `/api/admin/*` route.
 */
export function resolveAdminVisibility(workerUser?: {
  role?: string;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
} | null): { isAdmin: boolean; isSuperAdmin: boolean } {
  if (!workerUser) return { isAdmin: false, isSuperAdmin: false };
  const isSuperAdmin = Boolean(
    workerUser.isSuperAdmin || workerUser.role === 'super_admin'
  );
  const isAdmin = Boolean(
    workerUser.isAdmin ||
      isSuperAdmin ||
      workerUser.role === 'admin'
  );
  return { isAdmin, isSuperAdmin };
}

/**
 * Returns true if an event target is contained within ANY provided container element.
 * Prevents the desktop/mobile dual-mount ref overwrite bug that caused popover buttons
 * to unmount on mousedown before onClick could fire.
 */
export function isTargetInsideAnyContainer(
  target: EventTarget | null,
  containers: Array<{ contains: (node: Node) => boolean } | null | undefined>
): boolean {
  if (!target) return false;
  for (const el of containers) {
    if (el && el.contains(target as Node)) {
      return true;
    }
  }
  return false;
}

export type HeaderConnectionAction = 'admin_gpu' | 'user_kaggle' | 'keys' | 'none';

export interface HeaderConnectionBadgeInput {
  isOnline: boolean;
  isAdmin: boolean;
  adminKaggleState?: 'offline' | 'starting' | 'online' | 'stopping' | null;
  adminKaggleGpuTier?: string | null;
  adminKaggleActiveModel?: string | null;
  adminKaggleStage?: string | null;
  userKaggleConnected: boolean;
  activeModelSource?: 'admin' | 'byok' | 'user_kaggle';
  activeModelProvider?: string;
  isByokMode: boolean;
  isHostedConnected: boolean;
}

export interface HeaderConnectionBadge {
  label: string;
  shortLabel: string;
  dotClass: string;
  title: string;
  action: HeaderConnectionAction;
  showStopButton: boolean;
}

/**
 * Deterministic top-header connection badge showing the exact live backend
 * (Offline / Admin Shared GPU / My Kaggle GPU / BYOK / Hosted / Local).
 */
export function resolveHeaderConnectionBadge(
  input: HeaderConnectionBadgeInput
): HeaderConnectionBadge {
  if (!input.isOnline) {
    return {
      label: 'Offline',
      shortLabel: 'Offline',
      dotClass: 'bg-amber-400',
      title: 'No network connection detected',
      action: 'none',
      showStopButton: false,
    };
  }

  if (input.isAdmin && input.adminKaggleState && input.adminKaggleState !== 'offline') {
    const isDual =
      input.adminKaggleGpuTier === 'dual-t4' ||
      /(?:27b|30b|32b|qwen3\.8|qwen3-coder)/i.test(input.adminKaggleActiveModel || '');
    if (input.adminKaggleState === 'online') {
      return {
        label: isDual ? 'GPU Online • Dual-T4' : 'GPU Online • 14B',
        shortLabel: isDual ? 'Dual-T4' : '14B GPU',
        dotClass: 'bg-emerald-500',
        title: `Shared Kaggle GPU online (${input.adminKaggleActiveModel || 'active'}) — click to manage`,
        action: 'admin_gpu',
        showStopButton: true,
      };
    }
    if (input.adminKaggleState === 'starting') {
      return {
        label: input.adminKaggleStage || 'GPU Starting...',
        shortLabel: 'Starting',
        dotClass: 'bg-amber-400 animate-pulse',
        title: 'Shared Kaggle GPU is starting — click to inspect',
        action: 'admin_gpu',
        showStopButton: true,
      };
    }
    return {
      label: 'GPU Stopping...',
      shortLabel: 'Stopping',
      dotClass: 'bg-rose-500 animate-pulse',
      title: 'Shared Kaggle GPU is shutting down',
      action: 'admin_gpu',
      showStopButton: false,
    };
  }

  if (
    input.activeModelSource === 'user_kaggle' ||
    (input.userKaggleConnected && input.activeModelProvider === 'kaggle')
  ) {
    return {
      label: 'My Kaggle GPU',
      shortLabel: 'My GPU',
      dotClass: 'bg-emerald-500',
      title: 'Connected to your personal Kaggle GPU tunnel — click to manage',
      action: 'user_kaggle',
      showStopButton: false,
    };
  }

  if (input.isByokMode) {
    return {
      label: 'BYOK',
      shortLabel: 'BYOK',
      dotClass: 'bg-indigo-400',
      title: 'Using your personal API keys (BYOK) — click to configure',
      action: 'keys',
      showStopButton: false,
    };
  }

  if (input.isHostedConnected) {
    return {
      label: 'Hosted',
      shortLabel: 'Hosted',
      dotClass: 'bg-emerald-500',
      title: 'Connected to AskJimmy Hosted Cloudflare Worker proxy — click for API Keys & Mode',
      action: 'keys',
      showStopButton: false,
    };
  }

  return {
    label: 'Local',
    shortLabel: 'Local',
    dotClass: 'bg-slate-400',
    title: 'Local Guest mode — click to configure API keys or sign in',
    action: 'keys',
    showStopButton: false,
  };
}
