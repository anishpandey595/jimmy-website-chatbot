import { describe, expect, it } from 'vitest';
import {
  buildGoogleAuthUrl,
  buildUserRefreshTokenKey,
  handleAuthRoute,
  OAUTH_USER_RT_PREFIX,
  resolveCallbackRefreshToken,
} from '../../../workers/jimmy-api-proxy/src/auth';
import {
  deriveAuthSyncStatus,
  isAuthEpochCurrent,
  shouldShowLoginGate,
} from '../services/authSyncState';

describe('buildGoogleAuthUrl (Non-Repeating Smart Consent)', () => {
  const base = {
    clientId: '123456.apps.googleusercontent.com',
    redirectUri: 'https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev/auth/callback',
    codeChallenge: 'pkce-challenge-abc',
    state: 'state-xyz',
  };

  it('uses prompt=select_account by default (NO consent!)', () => {
    const u = new URL(buildGoogleAuthUrl(base));
    expect(u.origin).toBe('https://accounts.google.com');
    expect(u.pathname).toBe('/o/oauth2/v2/auth');
    expect(u.searchParams.get('prompt')).toBe('select_account');
    expect(u.searchParams.get('prompt')).not.toContain('consent');
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('include_granted_scopes')).toBe('true');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('code_challenge')).toBe('pkce-challenge-abc');
    expect(u.searchParams.get('state')).toBe('state-xyz');
  });

  it('explicitly passes prompt=select_account consent ONLY when forceConsent is true', () => {
    const u = new URL(buildGoogleAuthUrl({ ...base, forceConsent: true }));
    expect(u.searchParams.get('prompt')).toBe('select_account consent');
  });

  it.each([false, undefined])('never includes consent when forceConsent=%s', (fc) => {
    const u = new URL(buildGoogleAuthUrl({ ...base, forceConsent: fc }));
    expect(u.searchParams.get('prompt')).toBe('select_account');
  });
});

describe('buildUserRefreshTokenKey (User-Scoped KV Key)', () => {
  it.each([
    { sub: '10987654321', email: 'anish@gmail.com', expected: `${OAUTH_USER_RT_PREFIX}sub:10987654321` },
    { sub: '  sub-abc  ', email: 'a@b.com', expected: `${OAUTH_USER_RT_PREFIX}sub:sub-abc` },
    { sub: '', email: 'Anish@Gmail.COM', expected: `${OAUTH_USER_RT_PREFIX}email:anish@gmail.com` },
    { sub: undefined, email: '  user@example.com ', expected: `${OAUTH_USER_RT_PREFIX}email:user@example.com` },
    { sub: '', email: '', expected: null },
    { sub: null, email: null, expected: null },
  ])('sub="$sub", email="$email" -> $expected', ({ sub, email, expected }) => {
    expect(buildUserRefreshTokenKey(sub, email)).toBe(expected);
  });
});

describe('resolveCallbackRefreshToken (Zero Unnecessary Re-Consent)', () => {
  it.each([
    {
      label: 'prefers fresh callback refresh_token over KV and session',
      input: {
        callbackRefreshToken: 'rt-fresh',
        storedUserRefreshToken: 'rt-kv',
        existingSessionRefreshToken: 'rt-session',
        alreadyForcedConsent: false,
      },
      expected: { refreshToken: 'rt-fresh', source: 'callback', action: 'proceed' },
    },
    {
      label: 'reuses stored KV refresh_token on returning user / account switch (NO consent!)',
      input: {
        callbackRefreshToken: '',
        storedUserRefreshToken: 'rt-kv-saved',
        existingSessionRefreshToken: '',
        alreadyForcedConsent: false,
      },
      expected: { refreshToken: 'rt-kv-saved', source: 'kv', action: 'proceed' },
    },
    {
      label: 'reuses existing session refresh_token when KV entry absent',
      input: {
        callbackRefreshToken: undefined,
        storedUserRefreshToken: undefined,
        existingSessionRefreshToken: 'rt-session-only',
        alreadyForcedConsent: false,
      },
      expected: { refreshToken: 'rt-session-only', source: 'session', action: 'proceed' },
    },
    {
      label: 'triggers ONE loop-guarded force_consent retry when no refresh token exists anywhere',
      input: {
        callbackRefreshToken: '',
        storedUserRefreshToken: '',
        existingSessionRefreshToken: '',
        alreadyForcedConsent: false,
      },
      expected: { refreshToken: '', source: 'none', action: 'retry_consent' },
    },
    {
      label: 'halts with fail_no_refresh_token when consent was already forced (prevents infinite loop)',
      input: {
        callbackRefreshToken: '',
        storedUserRefreshToken: '',
        existingSessionRefreshToken: '',
        alreadyForcedConsent: true,
      },
      expected: { refreshToken: '', source: 'none', action: 'fail_no_refresh_token' },
    },
    {
      label: 'treats whitespace-only tokens as missing',
      input: {
        callbackRefreshToken: '   ',
        storedUserRefreshToken: '  ',
        existingSessionRefreshToken: '',
        alreadyForcedConsent: false,
      },
      expected: { refreshToken: '', source: 'none', action: 'retry_consent' },
    },
  ])('$label', ({ input, expected }) => {
    expect(resolveCallbackRefreshToken(input)).toEqual(expected);
  });
});

describe('Worker /auth/login & /auth/logout Behavioral Guarantees', () => {
  const env = {
    GOOGLE_CLIENT_ID: '123456.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'secret-placeholder',
    ENCRYPTION_KEY: 'test-encryption-key-for-unit-tests-only',
    ALLOWED_ORIGINS: 'https://askjimmy.me',
  };

  it('GET /auth/login redirects with prompt=select_account and NEVER consent', async () => {
    const req = new Request('https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev/auth/login?return_to=https://askjimmy.me');
    const res = await handleAuthRoute(
      req,
      new URL(req.url),
      'https://askjimmy.me',
      env,
      ['https://askjimmy.me'],
      {}
    );
    expect(res).not.toBeNull();
    expect(res!.status).toBe(302);
    const location = new URL(res!.headers.get('Location')!);
    expect(location.searchParams.get('prompt')).toBe('select_account');
    expect(location.searchParams.get('prompt')).not.toContain('consent');
    expect(location.searchParams.get('access_type')).toBe('offline');
    expect(location.searchParams.get('include_granted_scopes')).toBe('true');
  });

  it('GET /auth/login?force_consent=1 adds consent only when explicitly requested', async () => {
    const req = new Request('https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev/auth/login?force_consent=1');
    const res = await handleAuthRoute(
      req,
      new URL(req.url),
      'https://askjimmy.me',
      env,
      ['https://askjimmy.me'],
      {}
    );
    expect(res!.status).toBe(302);
    const location = new URL(res!.headers.get('Location')!);
    expect(location.searchParams.get('prompt')).toBe('select_account consent');
  });

  it('GET /auth/login?reconsent=1 supports legacy reconsent flag cleanly', async () => {
    const req = new Request('https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev/auth/login?reconsent=1');
    const res = await handleAuthRoute(
      req,
      new URL(req.url),
      'https://askjimmy.me',
      env,
      ['https://askjimmy.me'],
      {}
    );
    expect(res!.status).toBe(302);
    const location = new URL(res!.headers.get('Location')!);
    expect(location.searchParams.get('prompt')).toBe('select_account consent');
  });

  it('GET /auth/login blocks untrusted return_to origins (open-redirect guard)', async () => {
    const req = new Request('https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev/auth/login?return_to=https://evil.example.com');
    const res = await handleAuthRoute(
      req,
      new URL(req.url),
      'https://askjimmy.me',
      env,
      ['https://askjimmy.me'],
      {}
    );
    expect(res!.status).toBe(302);
    expect(res!.headers.get('Set-Cookie')).toContain('jimmy_oauth_tmp=');
    expect(res!.headers.get('Location')).toContain('prompt=select_account');
    expect(res!.headers.get('Location')).not.toContain('consent');
  });

  it('GET /auth/status reports boolean diagnostics without exposing secrets', async () => {
    const req = new Request('https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev/auth/status');
    const res = await handleAuthRoute(
      req,
      new URL(req.url),
      'https://askjimmy.me',
      env,
      ['https://askjimmy.me'],
      {}
    );
    expect(res!.status).toBe(200);
    const raw = await res!.text();
    expect(raw).not.toContain('secret-placeholder');
    expect(raw).not.toContain('test-encryption-key');
    const json = JSON.parse(raw) as { serverAuthEnabled: boolean };
    expect(json.serverAuthEnabled).toBe(true);
  });

  it('POST /auth/logout clears HttpOnly cookies cleanly WITHOUT calling Google /revoke or deleting oauth_user_rt', async () => {
    const originalFetch = globalThis.fetch;
    const calledUrls: string[] = [];
    const kvStore = new Map<string, string>([
      ['oauth_user_rt:sub:123', 'encrypted-rt-keep-me'],
    ]);
    const fakeKv = {
      get: async (k: string) => kvStore.get(k) ?? null,
      put: async (k: string, v: string) => { kvStore.set(k, v); },
      delete: async (k: string) => { kvStore.delete(k); },
    };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calledUrls.push(String(input));
      return new Response('ok');
    }) as typeof fetch;

    try {
      const req = new Request('https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev/auth/logout', {
        method: 'POST',
      });
      const res = await handleAuthRoute(
        req,
        new URL(req.url),
        'https://askjimmy.me',
        { ...env, JIMMY_KV: fakeKv },
        ['https://askjimmy.me'],
        {}
      );
      expect(res!.status).toBe(200);
      const data = (await res!.json()) as { ok: boolean; clearStoredSession: boolean };
      expect(data.ok).toBe(true);
      expect(data.clearStoredSession).toBe(true);
      const setCookie = res!.headers.get('Set-Cookie') || '';
      expect(setCookie).toContain('jimmy_session=');
      expect(setCookie).toContain('Max-Age=0');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=None');
      // STRICT: Must NEVER call oauth2.googleapis.com/revoke on Sign Out!
      expect(calledUrls.some((u) => u.includes('revoke'))).toBe(false);
      // STRICT: Must NEVER delete oauth_user_rt:<userKey> on Sign Out!
      expect(kvStore.get('oauth_user_rt:sub:123')).toBe('encrypted-rt-keep-me');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('POST /auth/refresh returns 401 no_session when no cookie/header present', async () => {
    const req = new Request('https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev/auth/refresh', {
      method: 'POST',
    });
    const res = await handleAuthRoute(
      req,
      new URL(req.url),
      'https://askjimmy.me',
      env,
      ['https://askjimmy.me'],
      {}
    );
    expect(res!.status).toBe(401);
    const data = (await res!.json()) as { code: string };
    expect(data.code).toBe('no_session');
  });

  it.each([
    { state: 'initializing', expected: false },
    { state: 'guest', expected: false },
    { state: 'authenticated_synced', expected: false },
    { state: 'reauth_required', expected: false },
    { state: 'unauthenticated', expected: true },
  ] as const)('shouldShowLoginGate("$state") -> $expected', ({ state, expected }) => {
    expect(shouldShowLoginGate(state)).toBe(expected);
  });
});

describe('1-Click Clean Sign Out vs Unexpected Token Expiry State Machine', () => {
  it.each([
    {
      label: 'Explicit Sign Out click #1 transitions immediately to unauthenticated (Login Gate)',
      inputs: {
        isInitializing: false,
        isGoogleMode: false,
        hasGuestOptIn: false,
        hasValidToken: false,
        sessionExpired: false,
        syncState: 'idle' as const,
      },
      expectedStatus: 'unauthenticated',
      expectedLoginGate: true,
    },
    {
      label: 'Unexpected token expiry while still signed in shows reauth_required (Reconnect Google)',
      inputs: {
        isInitializing: false,
        isGoogleMode: true,
        hasGuestOptIn: false,
        hasValidToken: false,
        sessionExpired: true,
        syncState: 'error' as const,
      },
      expectedStatus: 'reauth_required',
      expectedLoginGate: false,
    },
    {
      label: 'Unexpected missing token while in Google mode shows reauth_required',
      inputs: {
        isInitializing: false,
        isGoogleMode: true,
        hasGuestOptIn: false,
        hasValidToken: false,
        sessionExpired: false,
        syncState: 'idle' as const,
      },
      expectedStatus: 'reauth_required',
      expectedLoginGate: false,
    },
    {
      label: 'Signed-in synced user shows authenticated_synced',
      inputs: {
        isInitializing: false,
        isGoogleMode: true,
        hasGuestOptIn: false,
        hasValidToken: true,
        sessionExpired: false,
        syncState: 'synced' as const,
      },
      expectedStatus: 'authenticated_synced',
      expectedLoginGate: false,
    },
    {
      label: 'Guest opt-in stays in guest mode (never reauth_required)',
      inputs: {
        isInitializing: false,
        isGoogleMode: false,
        hasGuestOptIn: true,
        hasValidToken: false,
        sessionExpired: false,
        syncState: 'idle' as const,
      },
      expectedStatus: 'guest',
      expectedLoginGate: false,
    },
  ])('$label', ({ inputs, expectedStatus, expectedLoginGate }) => {
    const status = deriveAuthSyncStatus(inputs);
    expect(status).toBe(expectedStatus);
    expect(shouldShowLoginGate(status)).toBe(expectedLoginGate);
  });

  it.each([
    { captured: 0, current: 0, signingOut: false, expected: true },
    { captured: 2, current: 2, signingOut: false, expected: true },
    { captured: 0, current: 1, signingOut: false, expected: false },
    { captured: 1, current: 1, signingOut: true, expected: false },
    { captured: 0, current: 2, signingOut: true, expected: false },
  ])('isAuthEpochCurrent(captured=$captured, current=$current, signingOut=$signingOut) -> $expected', ({ captured, current, signingOut, expected }) => {
    expect(isAuthEpochCurrent(captured, current, signingOut)).toBe(expected);
  });
});
