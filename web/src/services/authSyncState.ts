import type { AuthSyncStatus } from '../types';

export const GUEST_MODE_STORAGE_KEY = 'jimmy_guest_mode_selected_v1';

export interface AuthSyncInputs {
  isInitializing: boolean;
  isGoogleMode: boolean;
  hasGuestOptIn: boolean;
  hasValidToken: boolean;
  sessionExpired: boolean;
  syncState: 'idle' | 'syncing' | 'synced' | 'error';
}

export interface AuthSyncBadgeModel {
  status: AuthSyncStatus;
  label: string;
  tone: 'neutral' | 'info' | 'success' | 'warning' | 'error';
  showReconnect: boolean;
  showDriveSynced: boolean;
  showSpinner: boolean;
  ringClass: string;
}

/**
 * Single source of truth for auth & Drive sync status.
 * Guarantees mutually exclusive states so "Session expired" and "Drive Synced" can NEVER coexist.
 */
export function deriveAuthSyncStatus(input: AuthSyncInputs): AuthSyncStatus {
  if (input.isInitializing) {
    return 'initializing';
  }
  if (!input.isGoogleMode) {
    return input.hasGuestOptIn ? 'guest' : 'unauthenticated';
  }
  if (input.sessionExpired || !input.hasValidToken) {
    return 'reauth_required';
  }
  if (input.syncState === 'syncing') {
    return 'authenticated_syncing';
  }
  if (input.syncState === 'error') {
    return 'sync_error';
  }
  return 'authenticated_synced';
}

export function getAuthSyncBadge(status: AuthSyncStatus): AuthSyncBadgeModel {
  switch (status) {
    case 'initializing':
      return {
        status,
        label: 'Checking session...',
        tone: 'neutral',
        showReconnect: false,
        showDriveSynced: false,
        showSpinner: true,
        ringClass: 'ring-2 ring-slate-400/50',
      };
    case 'unauthenticated':
      return {
        status,
        label: 'Sign in',
        tone: 'neutral',
        showReconnect: false,
        showDriveSynced: false,
        showSpinner: false,
        ringClass: 'ring-1 ring-[#E3E3E3] dark:ring-[#3C4043]',
      };
    case 'guest':
      return {
        status,
        label: 'Local Only',
        tone: 'neutral',
        showReconnect: false,
        showDriveSynced: false,
        showSpinner: false,
        ringClass: 'ring-1 ring-[#E3E3E3] dark:ring-[#3C4043]',
      };
    case 'authenticated_syncing':
      return {
        status,
        label: 'Syncing...',
        tone: 'info',
        showReconnect: false,
        showDriveSynced: false,
        showSpinner: true,
        ringClass: 'ring-2 ring-[#0B57D0] dark:ring-[#A8C7FA]',
      };
    case 'authenticated_synced':
      return {
        status,
        label: 'Drive Synced',
        tone: 'success',
        showReconnect: false,
        showDriveSynced: true,
        showSpinner: false,
        ringClass: 'ring-2 ring-emerald-500',
      };
    case 'reauth_required':
      return {
        status,
        label: 'Reconnect Google',
        tone: 'warning',
        showReconnect: true,
        showDriveSynced: false,
        showSpinner: false,
        ringClass: 'ring-2 ring-amber-500',
      };
    case 'sync_error':
      return {
        status,
        label: 'Sync Error',
        tone: 'error',
        showReconnect: false,
        showDriveSynced: false,
        showSpinner: false,
        ringClass: 'ring-2 ring-rose-500',
      };
  }
}

export function shouldShowLoginGate(status: AuthSyncStatus): boolean {
  return status === 'unauthenticated';
}

/**
 * Auth-epoch guard ensuring late in-flight `/auth/refresh`, `/api/me`, or Drive sync
 * callbacks completing after an intentional Sign Out are strictly ignored.
 */
export function isAuthEpochCurrent(
  capturedEpoch: number,
  currentEpoch: number,
  isSigningOut = false
): boolean {
  if (isSigningOut) return false;
  return capturedEpoch === currentEpoch;
}

/**
 * Proactive silent refresh scheduled at (expires_in - 300s), clamped to at least 15s.
 */
export function computeProactiveRefreshDelayMs(expiresInSec: number): number {
  const safeExpiresIn = Number.isFinite(expiresInSec) ? Math.max(0, expiresInSec) : 3600;
  const targetSec = Math.max(15, safeExpiresIn - 300);
  return targetSec * 1000;
}

export function isGuestModePersisted(): boolean {
  try {
    return localStorage.getItem(GUEST_MODE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setGuestModePersisted(enabled: boolean): void {
  try {
    if (enabled) {
      localStorage.setItem(GUEST_MODE_STORAGE_KEY, '1');
    } else {
      localStorage.removeItem(GUEST_MODE_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}
