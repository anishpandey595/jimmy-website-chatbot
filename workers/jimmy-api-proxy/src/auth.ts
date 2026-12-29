export interface AuthKvStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface AuthEnv {
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET?: string;
  ENCRYPTION_KEY?: string;
  SESSION_SECRET?: string;
  ALLOWED_ORIGINS: string;
  JIMMY_KV?: AuthKvStore;
}

export interface SessionUser {
  sub?: string;
  name: string;
  email: string;
  picture?: string;
}

interface StoredSessionPayload {
  sessionId?: string;
  refreshToken: string;
  user: SessionUser;
  updatedAt: number;
}

interface OAuthTempPayload {
  state: string;
  codeVerifier: string;
  returnTo: string;
  createdAt: number;
  forcedConsent?: boolean;
}

export const SESSION_COOKIE_NAME = 'jimmy_session';
export const SESSION_HEADER_NAME = 'X-Jimmy-Session';
const OAUTH_TMP_COOKIE_NAME = 'jimmy_oauth_tmp';
const SESSION_MAX_AGE_SEC = 15552000; // 180 days
const OAUTH_TMP_MAX_AGE_SEC = 600; // 10 minutes
const MAX_SESSION_BLOB_LEN = 8192;
const OAUTH_SCOPES = 'openid email profile https://www.googleapis.com/auth/drive.file';
export const OAUTH_USER_RT_PREFIX = 'oauth_user_rt:';
export const OAUTH_SESSION_PREFIX = 'oauth_session:';

export function buildUserRefreshTokenKey(sub?: string | null, email?: string | null): string | null {
  const cleanSub = (sub || '').trim();
  if (cleanSub) return `${OAUTH_USER_RT_PREFIX}sub:${cleanSub}`;
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail) return `${OAUTH_USER_RT_PREFIX}email:${cleanEmail}`;
  return null;
}

export interface BuildGoogleAuthUrlInput {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  forceConsent?: boolean;
}

/**
 * Builds the Google OAuth 2.0 authorization URL.
 * - Default login uses `prompt=select_account` (NEVER `consent` by default) so returning users
 *   who already granted Drive permission log straight in without repeating the consent screen.
 * - `forceConsent: true` is reserved ONLY for explicit reconsent or the single loop-guarded
 *   fallback when neither Google's callback nor KV holds a refresh token.
 */
export function buildGoogleAuthUrl(input: BuildGoogleAuthUrlInput): string {
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', input.clientId.trim());
  authUrl.searchParams.set('redirect_uri', input.redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', OAUTH_SCOPES);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('code_challenge', input.codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('state', input.state);
  authUrl.searchParams.set('prompt', input.forceConsent ? 'select_account consent' : 'select_account');
  return authUrl.toString();
}

export interface ResolveCallbackRefreshTokenInput {
  callbackRefreshToken?: string | null;
  existingSessionRefreshToken?: string | null;
  storedUserRefreshToken?: string | null;
  alreadyForcedConsent?: boolean;
}

export type ResolveCallbackRefreshTokenResult =
  | { refreshToken: string; source: 'callback' | 'session' | 'kv'; action: 'proceed' }
  | { refreshToken: ''; source: 'none'; action: 'retry_consent' | 'fail_no_refresh_token' };

/**
 * Resolves the refresh token during `/auth/callback` without unnecessary consent prompts:
 * 1. Fresh `refresh_token` from Google callback (preferred — persist to `oauth_user_rt:<userKey>`).
 * 2. Stored user-scoped `refresh_token` from `oauth_user_rt:<userKey>` (returning user / account switch).
 * 3. Existing session `refresh_token` (same browser re-login).
 * 4. Otherwise trigger ONE loop-guarded `force_consent=1` retry; fail cleanly if already retried.
 */
export function resolveCallbackRefreshToken(
  input: ResolveCallbackRefreshTokenInput
): ResolveCallbackRefreshTokenResult {
  const fromCallback = (input.callbackRefreshToken || '').trim();
  if (fromCallback) {
    return { refreshToken: fromCallback, source: 'callback', action: 'proceed' };
  }
  const fromKv = (input.storedUserRefreshToken || '').trim();
  if (fromKv) {
    return { refreshToken: fromKv, source: 'kv', action: 'proceed' };
  }
  const fromSession = (input.existingSessionRefreshToken || '').trim();
  if (fromSession) {
    return { refreshToken: fromSession, source: 'session', action: 'proceed' };
  }
  if (input.alreadyForcedConsent) {
    return { refreshToken: '', source: 'none', action: 'fail_no_refresh_token' };
  }
  return { refreshToken: '', source: 'none', action: 'retry_consent' };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function randomBase64Url(byteLength: number): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

async function computePkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return bytesToBase64Url(new Uint8Array(digest));
}

function getCookieSecret(env: AuthEnv): string {
  return (env.SESSION_SECRET || env.ENCRYPTION_KEY || '').trim();
}

async function importAesKey(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptCookieValue(payload: unknown, secret: string): Promise<string> {
  const key = await importAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  const combined = new Uint8Array(iv.length + cipher.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipher), iv.length);
  return 'v1.' + bytesToBase64Url(combined);
}

async function decryptCookieValue<T>(value: string | undefined | null, secret: string): Promise<T | null> {
  if (!value || !value.startsWith('v1.') || !secret || value.length > MAX_SESSION_BLOB_LEN) return null;
  try {
    const bytes = base64UrlToBytes(value.slice(3));
    if (bytes.length <= 12) return null;
    const key = await importAesKey(secret);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12) },
      key,
      bytes.slice(12)
    );
    return JSON.parse(new TextDecoder().decode(decrypted)) as T;
  } catch {
    return null;
  }
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function resolveSafeReturnTo(raw: string | null, allowedOrigins: string[]): string {
  const fallback = allowedOrigins[0] || 'https://askjimmy.me';
  if (!raw) return fallback;
  try {
    const parsed = new URL(raw);
    if (allowedOrigins.includes(parsed.origin)) {
      parsed.hash = '';
      return parsed.toString();
    }
  } catch {
    // Fall through to default
  }
  return fallback;
}

function buildSessionCookie(value: string, maxAge: number): string {
  return `${SESSION_COOKIE_NAME}=${value}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${maxAge}`;
}

function buildTempCookie(value: string, maxAge: number): string {
  return `${OAUTH_TMP_COOKIE_NAME}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/auth; Max-Age=${maxAge}`;
}

export function isServerAuthEnabled(env: AuthEnv): boolean {
  return Boolean((env.GOOGLE_CLIENT_SECRET || '').trim() && getCookieSecret(env));
}

function redirectResponse(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

/**
 * Reads the encrypted session: HttpOnly cookie FIRST, then `X-Jimmy-Session` header.
 * If the session carries a `sessionId` and `JIMMY_KV` is bound, verifies the session was not logged out.
 */
async function readSession(
  request: Request,
  secret: string,
  kv?: AuthKvStore
): Promise<{ session: StoredSessionPayload | null; mode: 'cookie' | 'header' | 'none'; hadCredential: boolean }> {
  const cookies = parseCookies(request.headers.get('Cookie'));
  const cookieBlob = cookies[SESSION_COOKIE_NAME];
  const headerBlob = (request.headers.get(SESSION_HEADER_NAME) || '').trim();

  const tryValidate = async (blob: string | undefined, mode: 'cookie' | 'header') => {
    if (!blob) return null;
    const payload = await decryptCookieValue<StoredSessionPayload>(blob, secret);
    if (!payload?.refreshToken) return null;
    if (payload.sessionId && kv) {
      const alive = await kv.get(`${OAUTH_SESSION_PREFIX}${payload.sessionId}`);
      if (!alive) return null;
    }
    return { session: payload, mode, hadCredential: true as const };
  };

  const fromCookie = await tryValidate(cookieBlob, 'cookie');
  const fromHeader = await tryValidate(headerBlob, 'header');

  // If both cookie and X-Jimmy-Session header are valid, prefer the fresher session
  // (prevents a stale third-party cookie from Account A shadowing a fresh Account B header session).
  if (fromCookie && fromHeader) {
    return (fromHeader.session.updatedAt || 0) > (fromCookie.session.updatedAt || 0)
      ? fromHeader
      : fromCookie;
  }
  if (fromCookie) return fromCookie;
  if (fromHeader) return fromHeader;

  return { session: null, mode: 'none', hadCredential: Boolean(cookieBlob || headerBlob) };
}

export async function handleAuthRoute(
  request: Request,
  url: URL,
  origin: string | null,
  env: AuthEnv,
  allowedOrigins: string[],
  secHeaders: Record<string, string>
): Promise<Response | null> {
  if (!url.pathname.startsWith('/auth/')) return null;

  const json = (data: unknown, status: number, setCookies: string[] = []) => {
    const headers = new Headers({
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...secHeaders,
    });
    for (const c of setCookies) headers.append('Set-Cookie', c);
    return new Response(JSON.stringify(data), { status, headers });
  };

  const clientSecret = (env.GOOGLE_CLIENT_SECRET || '').trim();
  const cookieSecret = getCookieSecret(env);

  // GET /auth/status (boolean diagnostics only — never values)
  if (url.pathname === '/auth/status' && request.method === 'GET') {
    return json(
      {
        serverAuthEnabled: isServerAuthEnabled(env),
        diagnostics: {
          clientSecretConfigured: Boolean(clientSecret),
          encryptionKeyConfigured: Boolean(cookieSecret),
          clientIdConfigured: Boolean((env.GOOGLE_CLIENT_ID || '').trim()),
        },
      },
      200
    );
  }

  // POST /auth/logout — deletes ONLY the ephemeral browser session & clears HttpOnly cookies.
  // NEVER calls oauth2.googleapis.com/revoke and NEVER deletes oauth_user_rt:<userKey>
  // so returning users keep their saved Drive permission without repeated consent screens.
  if (url.pathname === '/auth/logout' && request.method === 'POST') {
    if (cookieSecret && env.JIMMY_KV) {
      const cookies = parseCookies(request.headers.get('Cookie'));
      const headerBlob = (request.headers.get(SESSION_HEADER_NAME) || '').trim();
      const candidates = [cookies[SESSION_COOKIE_NAME], headerBlob].filter(Boolean) as string[];
      for (const blob of candidates) {
        const parsed = await decryptCookieValue<StoredSessionPayload>(blob, cookieSecret);
        if (parsed?.sessionId) {
          await env.JIMMY_KV.delete(`${OAUTH_SESSION_PREFIX}${parsed.sessionId}`).catch(() => undefined);
        }
      }
    }
    return json({ ok: true, clearStoredSession: true }, 200, [
      buildSessionCookie('', 0),
      buildTempCookie('', 0),
    ]);
  }

  if (!clientSecret || !cookieSecret) {
    return json(
      {
        error: 'Server OAuth is not configured (missing GOOGLE_CLIENT_SECRET or ENCRYPTION_KEY).',
        serverAuthEnabled: false,
      },
      503
    );
  }

  // GET /auth/login — Default `prompt=select_account` (NO `consent` unless forced!)
  if (url.pathname === '/auth/login' && request.method === 'GET') {
    const returnTo = resolveSafeReturnTo(url.searchParams.get('return_to'), allowedOrigins);
    const forceConsent =
      url.searchParams.get('reconsent') === '1' ||
      url.searchParams.get('force_consent') === '1';

    const state = randomBase64Url(16);
    const codeVerifier = randomBase64Url(32);
    const codeChallenge = await computePkceChallenge(codeVerifier);
    const encryptedTmp = await encryptCookieValue(
      {
        state,
        codeVerifier,
        returnTo,
        createdAt: Date.now(),
        forcedConsent: forceConsent,
      } satisfies OAuthTempPayload,
      cookieSecret
    );

    const authUrl = buildGoogleAuthUrl({
      clientId: env.GOOGLE_CLIENT_ID,
      redirectUri: `${url.origin}/auth/callback`,
      codeChallenge,
      state,
      forceConsent,
    });

    return redirectResponse(authUrl, [buildTempCookie(encryptedTmp, OAUTH_TMP_MAX_AGE_SEC)]);
  }

  // GET /auth/callback
  if (url.pathname === '/auth/callback' && request.method === 'GET') {
    const cookies = parseCookies(request.headers.get('Cookie'));
    const tmp = await decryptCookieValue<OAuthTempPayload>(cookies[OAUTH_TMP_COOKIE_NAME], cookieSecret);
    const returnTo = tmp
      ? resolveSafeReturnTo(tmp.returnTo, allowedOrigins)
      : allowedOrigins[0] || 'https://askjimmy.me';
    const failTo = (code: string) =>
      redirectResponse(`${returnTo}#auth_error=${encodeURIComponent(code)}`, [buildTempCookie('', 0)]);

    const oauthError = url.searchParams.get('error');
    if (oauthError) return failTo(oauthError);

    const code = url.searchParams.get('code') || '';
    const state = url.searchParams.get('state') || '';
    if (
      !tmp ||
      !code ||
      !state ||
      tmp.state !== state ||
      Date.now() - tmp.createdAt > OAUTH_TMP_MAX_AGE_SEC * 1000
    ) {
      return failTo('invalid_oauth_state');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID.trim(),
        client_secret: clientSecret,
        code,
        code_verifier: tmp.codeVerifier,
        grant_type: 'authorization_code',
        redirect_uri: `${url.origin}/auth/callback`,
      }),
    });
    if (!tokenRes.ok) return failTo('token_exchange_failed');

    const tokenData = (await tokenRes.json()) as { access_token?: string; refresh_token?: string };
    if (!tokenData.access_token) return failTo('missing_access_token');

    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = userRes.ok
      ? ((await userRes.json()) as { sub?: string; name?: string; email?: string; picture?: string })
      : {};
    const normalizedEmail = (profile.email || '').toLowerCase().trim();
    const userRtKey = buildUserRefreshTokenKey(profile.sub, normalizedEmail);

    let storedUserRefreshToken = '';
    if (env.JIMMY_KV && userRtKey) {
      const encRt = await env.JIMMY_KV.get(userRtKey);
      if (encRt) {
        const dec = await decryptCookieValue<{ refreshToken?: string }>(encRt, cookieSecret);
        if (dec?.refreshToken) storedUserRefreshToken = dec.refreshToken;
      }
      // Fallback lookup by email if previously saved before sub was known
      if (!storedUserRefreshToken && profile.sub && normalizedEmail) {
        const emailRtKey = buildUserRefreshTokenKey(null, normalizedEmail);
        if (emailRtKey && emailRtKey !== userRtKey) {
          const encEmailRt = await env.JIMMY_KV.get(emailRtKey);
          if (encEmailRt) {
            const dec = await decryptCookieValue<{ refreshToken?: string }>(encEmailRt, cookieSecret);
            if (dec?.refreshToken) storedUserRefreshToken = dec.refreshToken;
          }
        }
      }
    }

    const { session: existing } = await readSession(request, cookieSecret, env.JIMMY_KV);
    // If switching directly from Account A to Account B without explicit Sign Out,
    // immediately revoke Account A's old ephemeral browser session in KV.
    if (
      existing?.sessionId &&
      env.JIMMY_KV &&
      normalizedEmail &&
      existing.user?.email?.toLowerCase() !== normalizedEmail
    ) {
      await env.JIMMY_KV.delete(`${OAUTH_SESSION_PREFIX}${existing.sessionId}`).catch(() => undefined);
    }
    const sameUserExistingRt =
      existing &&
      normalizedEmail &&
      existing.user?.email?.toLowerCase() === normalizedEmail
        ? existing.refreshToken
        : undefined;

    const resolvedRt = resolveCallbackRefreshToken({
      callbackRefreshToken: tokenData.refresh_token,
      existingSessionRefreshToken: sameUserExistingRt,
      storedUserRefreshToken,
      alreadyForcedConsent: Boolean(tmp.forcedConsent),
    });

    if (resolvedRt.action === 'fail_no_refresh_token') {
      return failTo('no_refresh_token');
    }
    if (resolvedRt.action === 'retry_consent') {
      const retryUrl = new URL(`${url.origin}/auth/login`);
      retryUrl.searchParams.set('force_consent', '1');
      retryUrl.searchParams.set('return_to', returnTo);
      return redirectResponse(retryUrl.toString(), [buildTempCookie('', 0)]);
    }

    // Persist freshly issued refresh_token per user (separate from ephemeral browser session)
    if (env.JIMMY_KV && userRtKey && resolvedRt.source === 'callback') {
      const encRt = await encryptCookieValue(
        { refreshToken: resolvedRt.refreshToken, updatedAt: Date.now() },
        cookieSecret
      );
      await env.JIMMY_KV.put(userRtKey, encRt);
    }

    const sessionId = randomBase64Url(18);
    if (env.JIMMY_KV) {
      await env.JIMMY_KV.put(
        `${OAUTH_SESSION_PREFIX}${sessionId}`,
        JSON.stringify({ email: normalizedEmail, createdAt: Date.now() }),
        { expirationTtl: SESSION_MAX_AGE_SEC }
      );
    }

    const encryptedSession = await encryptCookieValue(
      {
        sessionId,
        refreshToken: resolvedRt.refreshToken,
        user: {
          sub: profile.sub,
          name: profile.name || normalizedEmail || 'Google User',
          email: normalizedEmail,
          picture: profile.picture,
        },
        updatedAt: Date.now(),
      } satisfies StoredSessionPayload,
      cookieSecret
    );

    return redirectResponse(`${returnTo}#jimmy_auth=${encodeURIComponent(encryptedSession)}`, [
      buildSessionCookie(encryptedSession, SESSION_MAX_AGE_SEC),
      buildTempCookie('', 0),
    ]);
  }

  // POST /auth/refresh
  if (url.pathname === '/auth/refresh' && request.method === 'POST') {
    if (origin && !allowedOrigins.includes(origin)) {
      return json({ error: 'Origin not allowed.' }, 403);
    }

    const { session, mode, hadCredential } = await readSession(request, cookieSecret, env.JIMMY_KV);
    if (!session) {
      return json(
        {
          code: 'no_session',
          error: 'No active session.',
          clearStoredSession: hadCredential,
        },
        401,
        hadCredential ? [buildSessionCookie('', 0)] : []
      );
    }

    const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID.trim(),
        client_secret: clientSecret,
        refresh_token: session.refreshToken,
        grant_type: 'refresh_token',
      }),
    });

    if (!refreshRes.ok) {
      if (refreshRes.status === 400 || refreshRes.status === 401) {
        // User manually revoked app access in Google settings — clear stale stored refresh token
        if (env.JIMMY_KV) {
          const userRtKey = buildUserRefreshTokenKey(session.user?.sub, session.user?.email);
          if (userRtKey) {
            await env.JIMMY_KV.delete(userRtKey).catch(() => undefined);
          }
          if (session.sessionId) {
            await env.JIMMY_KV.delete(`${OAUTH_SESSION_PREFIX}${session.sessionId}`).catch(() => undefined);
          }
        }
        return json(
          {
            code: 'refresh_revoked',
            error: 'Google session revoked or expired. Please sign in again.',
            clearStoredSession: true,
          },
          401,
          [buildSessionCookie('', 0)]
        );
      }
      return json(
        { code: 'refresh_transient_error', error: `Google token refresh failed (${refreshRes.status}).` },
        502
      );
    }

    const refreshed = (await refreshRes.json()) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
    };
    if (!refreshed.access_token) {
      return json(
        { code: 'refresh_revoked', error: 'Missing access token from Google.', clearStoredSession: true },
        401,
        [buildSessionCookie('', 0)]
      );
    }

    // Handle refresh-token rotation by updating both session blob and user-scoped KV store
    let rotatedSession: string | undefined;
    const setCookies: string[] = [];
    if (refreshed.refresh_token && refreshed.refresh_token !== session.refreshToken) {
      if (env.JIMMY_KV) {
        const userRtKey = buildUserRefreshTokenKey(session.user?.sub, session.user?.email);
        if (userRtKey) {
          const encRt = await encryptCookieValue(
            { refreshToken: refreshed.refresh_token, updatedAt: Date.now() },
            cookieSecret
          );
          await env.JIMMY_KV.put(userRtKey, encRt);
        }
      }
      rotatedSession = await encryptCookieValue(
        { ...session, refreshToken: refreshed.refresh_token, updatedAt: Date.now() },
        cookieSecret
      );
      setCookies.push(buildSessionCookie(rotatedSession, SESSION_MAX_AGE_SEC));
    }

    return json(
      {
        access_token: refreshed.access_token,
        expires_in: Number(refreshed.expires_in || 3600),
        user: session.user,
        sessionMode: mode,
        ...(rotatedSession ? { session: rotatedSession } : {}),
      },
      200,
      setCookies
    );
  }

  return json({ error: 'Auth endpoint not found.' }, 404);
}
