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

describe('cross-site OAuth cookie immunity & Worker redirect regressions', () => {
  const MOCK_WORKER_URL = 'https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev';

  async function loadDriveModuleWithWorkerUrl() {
    vi.resetModules();
    vi.stubEnv('VITE_WORKER_URL', MOCK_WORKER_URL);
    const mod = await import('../services/googleDrive');
    mod.resetServerAuthCache();
    return mod;
  }

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    window.history.replaceState(null, '', '/');
  });

  it('consumeAuthHashFromUrl captures #jimmy_auth blob, persists to localStorage, and strips URL hash immediately', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    const blob = 'v1.encryptedPayload_ABC-123';
    window.history.replaceState(null, '', `/?foo=1#jimmy_auth=${encodeURIComponent(blob)}`);

    const res = drive.consumeAuthHashFromUrl();
    expect(res).toEqual({ sessionBlob: blob, authError: null });
    expect(localStorage.getItem(drive.ENCRYPTED_SESSION_KEY)).toBe(blob);
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?foo=1');
  });

  it('consumeAuthHashFromUrl preserves URL-encoded base64url chars accurately', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    const blob = 'v1.abc+def/ghi=123';
    window.history.replaceState(null, '', `/#jimmy_auth=${encodeURIComponent(blob)}`);

    const res = drive.consumeAuthHashFromUrl();
    expect(res.sessionBlob).toBe(blob);
    expect(drive.getStoredEncryptedSession()).toBe(blob);
    expect(window.location.hash).toBe('');
  });

  it('consumeAuthHashFromUrl preserves unrelated hashes (e.g. #/admin) while stripping jimmy_auth', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    const blob = 'v1.testblob_xyz';
    window.history.replaceState(null, '', `/#/admin&jimmy_auth=${encodeURIComponent(blob)}`);

    const res = drive.consumeAuthHashFromUrl();
    expect(res.sessionBlob).toBe(blob);
    expect(window.location.hash).toBe('#/admin');
  });

  it('consumeAuthHashFromUrl captures #auth_error and strips hash', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    window.history.replaceState(null, '', '/#auth_error=access_denied');

    const res = drive.consumeAuthHashFromUrl();
    expect(res).toEqual({ sessionBlob: null, authError: 'access_denied' });
    expect(window.location.hash).toBe('');
  });

  it('consumeAuthHashFromUrl rejects malformed non-v1 session blobs without storing them', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    window.history.replaceState(null, '', '/#jimmy_auth=raw_google_token_not_v1');

    const res = drive.consumeAuthHashFromUrl();
    expect(res.sessionBlob).toBeNull();
    expect(localStorage.getItem(drive.ENCRYPTED_SESSION_KEY)).toBeNull();
    expect(window.location.hash).toBe('');
  });

  it('consumeAuthHashFromUrl leaves unrelated hashes untouched', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    window.history.replaceState(null, '', '/#/admin');

    const res = drive.consumeAuthHashFromUrl();
    expect(res).toEqual({ sessionBlob: null, authError: null });
    expect(window.location.hash).toBe('#/admin');
  });

  it('consumeAuthHashFromUrl handles empty hash cleanly', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    window.history.replaceState(null, '', '/');

    expect(drive.consumeAuthHashFromUrl()).toEqual({ sessionBlob: null, authError: null });
  });

  it('getStoredEncryptedSession / setStoredEncryptedSession enforce v1. prefix and clear on null', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    drive.setStoredEncryptedSession('not-v1');
    expect(drive.getStoredEncryptedSession()).toBeNull();

    drive.setStoredEncryptedSession('v1.opaque_cipher_blob');
    expect(drive.getStoredEncryptedSession()).toBe('v1.opaque_cipher_blob');

    drive.setStoredEncryptedSession(null);
    expect(drive.getStoredEncryptedSession()).toBeNull();
  });

  it('refreshViaServerCookie sends credentials:include AND X-Jimmy-Session header when stored', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    const blob = 'v1.header_fallback_cipher';
    drive.setStoredEncryptedSession(blob);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'ya29.fresh',
        expires_in: 3600,
        sessionMode: 'header',
        user: { name: 'Anish', email: 'anish@example.com', picture: 'https://lh3.googleusercontent.com/p.png' },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await drive.refreshViaServerCookie();
    expect(fetchMock).toHaveBeenCalledWith(
      `${MOCK_WORKER_URL}/auth/refresh`,
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Jimmy-Session': blob },
      })
    );
    expect(result?.access_token).toBe('ya29.fresh');
    expect(result?.sessionMode).toBe('header');
    expect(result?.user.email).toBe('anish@example.com');
  });

  it('refreshViaServerCookie persists rotated session ciphertext returned by Worker', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    drive.setStoredEncryptedSession('v1.old_cipher');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'ya29.rotated',
          expires_in: 3600,
          sessionMode: 'header',
          session: 'v1.rotated_cipher',
          user: { name: 'Anish', email: 'anish@example.com' },
        }),
      })
    );

    await drive.refreshViaServerCookie();
    expect(drive.getStoredEncryptedSession()).toBe('v1.rotated_cipher');
  });

  it('refreshViaServerCookie wipes stored session and throws GoogleSessionExpiredError on 401 refresh_revoked', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    drive.setStoredEncryptedSession('v1.revoked_cipher');
    const expiredSpy = vi.fn();
    window.addEventListener('jimmy:google-session-expired', expiredSpy);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({
          code: 'refresh_revoked',
          error: 'Token revoked',
          clearStoredSession: true,
        }),
      })
    );

    await expect(drive.refreshViaServerCookie()).rejects.toBeInstanceOf(
      drive.GoogleSessionExpiredError
    );
    expect(drive.getStoredEncryptedSession()).toBeNull();
    expect(expiredSpy).toHaveBeenCalledTimes(1);
    window.removeEventListener('jimmy:google-session-expired', expiredSpy);
  });

  it('refreshViaServerCookie wipes stored session on 401 no_session when clearStoredSession is true', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    drive.setStoredEncryptedSession('v1.corrupt_cipher');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({
          code: 'no_session',
          clearStoredSession: true,
        }),
      })
    );

    const res = await drive.refreshViaServerCookie();
    expect(res).toBeNull();
    expect(drive.getStoredEncryptedSession()).toBeNull();
  });

  it('logoutServerSession sends X-Jimmy-Session and clears localStorage even on network error', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    drive.setStoredEncryptedSession('v1.to_logout');
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);

    await drive.logoutServerSession();
    expect(fetchMock).toHaveBeenCalledWith(
      `${MOCK_WORKER_URL}/auth/logout`,
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Jimmy-Session': 'v1.to_logout' },
      })
    );
    expect(drive.getStoredEncryptedSession()).toBeNull();
  });

  it('fetchServerAuthStatus does not permanently negative-cache transient network failures', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('temporary glitch'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ serverAuthEnabled: true }),
      });
    vi.stubGlobal('fetch', fetchMock);

    expect(await drive.fetchServerAuthStatus()).toBe(false);
    expect(await drive.fetchServerAuthStatus()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fetchServerAuthStatus(true) bypasses cached value to prevent stale false races', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ serverAuthEnabled: false }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ serverAuthEnabled: true }),
      });
    vi.stubGlobal('fetch', fetchMock);

    expect(await drive.fetchServerAuthStatus()).toBe(false);
    expect(await drive.fetchServerAuthStatus(true)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('buildServerLoginUrl builds clean /auth/login URL without reconsent by default', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    const defaultUrl = new URL(drive.buildServerLoginUrl(false));
    expect(defaultUrl.origin + defaultUrl.pathname).toBe(`${MOCK_WORKER_URL}/auth/login`);
    expect(defaultUrl.searchParams.get('return_to')).toBe(window.location.origin);
    expect(defaultUrl.searchParams.get('reconsent')).toBeNull();

    const reconsentUrl = new URL(drive.buildServerLoginUrl(true));
    expect(reconsentUrl.searchParams.get('reconsent')).toBe('1');
  });

  it('authorizeGoogleDrive redirects to /auth/login and NEVER opens GIS popup when serverAuthEnabled=true', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    const requestAccessToken = vi.fn();
    (window as unknown as Record<string, unknown>).google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn(() => ({ requestAccessToken })),
          revoke: vi.fn(),
        },
      },
    };
    const origLocation = window.location;
    let navigatedTo = '';
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...origLocation,
        origin: 'https://askjimmy.me',
        get href() {
          return navigatedTo;
        },
        set href(val: string) {
          navigatedTo = val;
        },
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ serverAuthEnabled: true }),
      })
    );

    try {
      await expect(drive.authorizeGoogleDrive('test-client-id', true)).rejects.toBeInstanceOf(
        drive.GoogleSessionExpiredError
      );
      expect(requestAccessToken).not.toHaveBeenCalled();
      expect(navigatedTo).toBe(
        `${MOCK_WORKER_URL}/auth/login?return_to=${encodeURIComponent('https://askjimmy.me')}`
      );
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: origLocation });
    }
  });

  it('ensureValidGoogleToken refreshes via X-Jimmy-Session header even before /auth/status is queried', async () => {
    const drive = await loadDriveModuleWithWorkerUrl();
    drive.setStoredEncryptedSession('v1.stored_for_refresh');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'ya29.via_header',
        expires_in: 3600,
        sessionMode: 'header',
        user: { name: 'Anish', email: 'anish@example.com' },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const token = await drive.ensureValidGoogleToken('test-client-id', true);
    expect(token).toBe('ya29.via_header');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      `${MOCK_WORKER_URL}/auth/refresh`,
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Jimmy-Session': 'v1.stored_for_refresh' },
      })
    );
  });
});
