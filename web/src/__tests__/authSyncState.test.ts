import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeProactiveRefreshDelayMs,
  deriveAuthSyncStatus,
  getAuthSyncBadge,
  isGuestModePersisted,
  setGuestModePersisted,
  shouldShowLoginGate,
  type AuthSyncInputs,
} from '../services/authSyncState';
import {
  clearDriveToken,
  ensureValidGoogleToken,
  fetchServerAuthStatus,
  GoogleSessionExpiredError,
  resetServerAuthCache,
} from '../services/googleDrive';
import type { AuthSyncStatus } from '../types';

const ALL_STATUSES: AuthSyncStatus[] = [
  'initializing',
  'unauthenticated',
  'guest',
  'authenticated_syncing',
  'authenticated_synced',
  'reauth_required',
  'sync_error',
];

describe('authSyncState unified state machine', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetServerAuthCache();
    vi.restoreAllMocks();
  });

  it.each(ALL_STATUSES)(
    'invariant: Session expired (showReconnect) and Drive Synced (showDriveSynced) NEVER coexist for status=%s',
    (status) => {
      const badge = getAuthSyncBadge(status);
      expect(badge.showReconnect && badge.showDriveSynced).toBe(false);
      expect(badge.label.length).toBeGreaterThan(0);
      expect(badge.ringClass.length).toBeGreaterThan(0);
    }
  );

  it.each<{ name: string; input: AuthSyncInputs; expected: AuthSyncStatus }>([
    {
      name: 'initializing overrides everything when true',
      input: {
        isInitializing: true,
        isGoogleMode: false,
        hasGuestOptIn: false,
        hasValidToken: false,
        sessionExpired: false,
        syncState: 'idle',
      },
      expected: 'initializing',
    },
    {
      name: 'initializing overrides authenticated synced',
      input: {
        isInitializing: true,
        isGoogleMode: true,
        hasGuestOptIn: false,
        hasValidToken: true,
        sessionExpired: false,
        syncState: 'synced',
      },
      expected: 'initializing',
    },
    {
      name: 'first visit without guest opt-in is unauthenticated',
      input: {
        isInitializing: false,
        isGoogleMode: false,
        hasGuestOptIn: false,
        hasValidToken: false,
        sessionExpired: false,
        syncState: 'idle',
      },
      expected: 'unauthenticated',
    },
    {
      name: 'guest opt-in transitions to guest',
      input: {
        isInitializing: false,
        isGoogleMode: false,
        hasGuestOptIn: true,
        hasValidToken: false,
        sessionExpired: false,
        syncState: 'idle',
      },
      expected: 'guest',
    },
    {
      name: 'google mode with expired session is reauth_required even if syncState=synced',
      input: {
        isInitializing: false,
        isGoogleMode: true,
        hasGuestOptIn: false,
        hasValidToken: true,
        sessionExpired: true,
        syncState: 'synced',
      },
      expected: 'reauth_required',
    },
    {
      name: 'google mode with missing token is reauth_required',
      input: {
        isInitializing: false,
        isGoogleMode: true,
        hasGuestOptIn: false,
        hasValidToken: false,
        sessionExpired: false,
        syncState: 'synced',
      },
      expected: 'reauth_required',
    },
    {
      name: 'google mode with valid token and syncing is authenticated_syncing',
      input: {
        isInitializing: false,
        isGoogleMode: true,
        hasGuestOptIn: false,
        hasValidToken: true,
        sessionExpired: false,
        syncState: 'syncing',
      },
      expected: 'authenticated_syncing',
    },
    {
      name: 'google mode with valid token and sync error is sync_error',
      input: {
        isInitializing: false,
        isGoogleMode: true,
        hasGuestOptIn: false,
        hasValidToken: true,
        sessionExpired: false,
        syncState: 'error',
      },
      expected: 'sync_error',
    },
    {
      name: 'google mode with valid token and synced is authenticated_synced',
      input: {
        isInitializing: false,
        isGoogleMode: true,
        hasGuestOptIn: false,
        hasValidToken: true,
        sessionExpired: false,
        syncState: 'synced',
      },
      expected: 'authenticated_synced',
    },
    {
      name: 'google mode with valid token and idle defaults to authenticated_synced',
      input: {
        isInitializing: false,
        isGoogleMode: true,
        hasGuestOptIn: false,
        hasValidToken: true,
        sessionExpired: false,
        syncState: 'idle',
      },
      expected: 'authenticated_synced',
    },
  ])('deriveAuthSyncStatus: $name', ({ input, expected }) => {
    expect(deriveAuthSyncStatus(input)).toBe(expected);
  });

  it.each<[AuthSyncStatus, boolean]>([
    ['unauthenticated', true],
    ['initializing', false],
    ['guest', false],
    ['authenticated_syncing', false],
    ['authenticated_synced', false],
    ['reauth_required', false],
    ['sync_error', false],
  ])('shouldShowLoginGate(%s) === %s', (status, expected) => {
    expect(shouldShowLoginGate(status)).toBe(expected);
  });

  it.each<[number, number]>([
    [3600, 3300_000],
    [1800, 1500_000],
    [600, 300_000],
    [315, 15_000],
    [300, 15_000],
    [100, 15_000],
    [0, 15_000],
    [-50, 15_000],
    [Number.NaN, 3300_000],
  ])('computeProactiveRefreshDelayMs(%s) === %s', (expiresInSec, expectedMs) => {
    expect(computeProactiveRefreshDelayMs(expiresInSec)).toBe(expectedMs);
  });

  it('persists and clears Guest Mode opt-in cleanly', () => {
    expect(isGuestModePersisted()).toBe(false);
    setGuestModePersisted(true);
    expect(isGuestModePersisted()).toBe(true);
    setGuestModePersisted(false);
    expect(isGuestModePersisted()).toBe(false);
  });

  it('reauth_required shows reconnect CTA and hides Drive Synced', () => {
    const badge = getAuthSyncBadge('reauth_required');
    expect(badge.showReconnect).toBe(true);
    expect(badge.showDriveSynced).toBe(false);
    expect(badge.tone).toBe('warning');
  });

  it('authenticated_synced shows Drive Synced and hides reconnect CTA', () => {
    const badge = getAuthSyncBadge('authenticated_synced');
    expect(badge.showDriveSynced).toBe(true);
    expect(badge.showReconnect).toBe(false);
    expect(badge.tone).toBe('success');
  });

  it('dual-mode fallback: fetchServerAuthStatus returns false gracefully on failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const enabled = await fetchServerAuthStatus();
    expect(enabled).toBe(false);
  });

  it('ensureValidGoogleToken never invokes GIS popup outside user click', async () => {
    clearDriveToken(false);
    const requestAccessToken = vi.fn();
    (window as unknown as Record<string, unknown>).google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn(() => ({ requestAccessToken })),
          revoke: vi.fn(),
        },
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ serverAuthEnabled: false }),
      })
    );

    await expect(ensureValidGoogleToken('test-client-id', true)).rejects.toBeInstanceOf(
      GoogleSessionExpiredError
    );
    expect(requestAccessToken).not.toHaveBeenCalled();
  });
});
