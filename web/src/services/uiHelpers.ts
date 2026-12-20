/**
 * Pure UI helper utilities for avatar sanitization, telemetry warning thresholds,
 * and Artifact Drawer layout coordination.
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
    if (parsed.protocol === 'http:' && parsed.hostname.toLowerCase().endsWith('googleusercontent.com')) {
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
