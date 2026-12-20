export interface AuthEnv {
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET?: string;
  ENCRYPTION_KEY?: string;
  SESSION_SECRET?: string;
  ALLOWED_ORIGINS: string;
}

export interface SessionUser {
  sub?: string;
  name: string;
  email: string;
  picture?: string;
}

interface StoredSessionPayload {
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
 * Reads the encrypted session: HttpOnly cookie FIRST, then `X-Jimmy-Session` header
 * (for browsers that block third-party cookies on askjimmy.me -> *.workers.dev).
 */
async function readSession(
  request: Request,
  secret: string
): Promise<{ session: StoredSessionPayload | null; mode: 'cookie' | 'header' | 'none'; hadCredential: boolean }> {
  const cookies = parseCookies(request.headers.get('Cookie'));
  const cookieBlob = cookies[SESSION_COOKIE_NAME];
  const headerBlob = (request.headers.get(SESSION_HEADER_NAME) || '').trim();

  if (cookieBlob) {
    const fromCookie = await decryptCookieValue<StoredSessionPayload>(cookieBlob, secret);
    if (fromCookie?.refreshToken) return { session: fromCookie, mode: 'cookie', hadCredential: true };
  }
  if (headerBlob) {
    const fromHeader = await decryptCookieValue<StoredSessionPayload>(headerBlob, secret);
    if (fromHeader?.refreshToken) return { session: fromHeader, mode: 'header', hadCredential: true };
  }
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

  // POST /auth/logout — clears cookie and best-effort revokes the Google grant
  if (url.pathname === '/auth/logout' && request.method === 'POST') {
    if (cookieSecret) {
      const { session } = await readSession(request, cookieSecret);
      if (session?.refreshToken) {
        await fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: session.refreshToken }),
        }).catch(() => undefined);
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

  // GET /auth/login
  if (url.pathname === '/auth/login' && request.method === 'GET') {
    const returnTo = resolveSafeReturnTo(url.searchParams.get('return_to'), allowedOrigins);
    const reconsent = url.searchParams.get('reconsent') === '1';
    const { session: existing } = await readSession(request, cookieSecret);
    // Only force the consent screen when explicitly asked or when we hold no refresh token yet
    const forceConsent = reconsent || !existing?.refreshToken;

    const state = randomBase64Url(16);
    const codeVerifier = randomBase64Url(32);
    const codeChallenge = await computePkceChallenge(codeVerifier);
    const encryptedTmp = await encryptCookieValue(
      { state, codeVerifier, returnTo, createdAt: Date.now(), forcedConsent: forceConsent } satisfies OAuthTempPayload,
      cookieSecret
    );

    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID.trim());
    authUrl.searchParams.set('redirect_uri', `${url.origin}/auth/callback`);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', OAUTH_SCOPES);
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('include_granted_scopes', 'true');
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('state', state);
    if (forceConsent) {
      authUrl.searchParams.set('prompt', 'select_account consent');
    }

    return redirectResponse(authUrl.toString(), [buildTempCookie(encryptedTmp, OAUTH_TMP_MAX_AGE_SEC)]);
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

    // Preserve an existing valid refresh token if Google omits it on a re-login
    const { session: existing } = await readSession(request, cookieSecret);
    const refreshToken = tokenData.refresh_token || existing?.refreshToken || '';

    if (!refreshToken) {
      if (tmp.forcedConsent) {
        // Consent was already forced and Google still issued no refresh token — stop, don't loop
        return failTo('no_refresh_token');
      }
      const retryUrl = new URL(`${url.origin}/auth/login`);
      retryUrl.searchParams.set('reconsent', '1');
      retryUrl.searchParams.set('return_to', returnTo);
      return redirectResponse(retryUrl.toString(), [buildTempCookie('', 0)]);
    }

    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = userRes.ok
      ? ((await userRes.json()) as { sub?: string; name?: string; email?: string; picture?: string })
      : {};

    const encryptedSession = await encryptCookieValue(
      {
        refreshToken,
        user: {
          sub: profile.sub,
          name: profile.name || profile.email || 'Google User',
          email: (profile.email || '').toLowerCase().trim(),
          picture: profile.picture,
        },
        updatedAt: Date.now(),
      } satisfies StoredSessionPayload,
      cookieSecret
    );

    // Deliver the opaque ciphertext BOTH as HttpOnly cookie AND as a URL fragment
    // (fragments are never sent to servers; the client strips it immediately on boot).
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

    const { session, mode, hadCredential } = await readSession(request, cookieSecret);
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

    // Handle (rare) refresh-token rotation by re-issuing the encrypted session
    let rotatedSession: string | undefined;
    const setCookies: string[] = [];
    if (refreshed.refresh_token && refreshed.refresh_token !== session.refreshToken) {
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
