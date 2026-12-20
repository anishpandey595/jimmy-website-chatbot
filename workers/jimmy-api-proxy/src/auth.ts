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
}

const SESSION_COOKIE_NAME = 'jimmy_session';
const OAUTH_TMP_COOKIE_NAME = 'jimmy_oauth_tmp';
const SESSION_MAX_AGE_SEC = 15552000; // 180 days
const OAUTH_TMP_MAX_AGE_SEC = 600; // 10 minutes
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
  const buf = crypto.getRandomValues(new Uint8Array(byteLength));
  return bytesToBase64Url(buf);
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

async function decryptCookieValue<T>(value: string | undefined, secret: string): Promise<T | null> {
  if (!value || !value.startsWith('v1.') || !secret) return null;
  try {
    const bytes = base64UrlToBytes(value.slice(3));
    if (bytes.length <= 12) return null;
    const iv = bytes.slice(0, 12);
    const data = bytes.slice(12);
    const key = await importAesKey(secret);
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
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

export async function handleAuthRoute(
  request: Request,
  url: URL,
  origin: string | null,
  env: AuthEnv,
  allowedOrigins: string[],
  secHeaders: Record<string, string>
): Promise<Response | null> {
  if (!url.pathname.startsWith('/auth/')) return null;

  const json = (data: unknown, status: number, extraHeaders?: HeadersInit) => {
    const headers = new Headers({
      'Content-Type': 'application/json',
      ...secHeaders,
    });
    if (extraHeaders) {
      new Headers(extraHeaders).forEach((v, k) => headers.append(k, v));
    }
    return new Response(JSON.stringify(data), { status, headers });
  };

  // GET /auth/status
  if (url.pathname === '/auth/status' && request.method === 'GET') {
    return json(
      {
        serverAuthEnabled: isServerAuthEnabled(env),
      },
      200
    );
  }

  // POST /auth/logout
  if (url.pathname === '/auth/logout' && request.method === 'POST') {
    const headers = new Headers({
      'Content-Type': 'application/json',
      ...secHeaders,
    });
    headers.append('Set-Cookie', buildSessionCookie('', 0));
    headers.append('Set-Cookie', buildTempCookie('', 0));
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  }

  const clientSecret = (env.GOOGLE_CLIENT_SECRET || '').trim();
  const cookieSecret = getCookieSecret(env);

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
    const cookies = parseCookies(request.headers.get('Cookie'));
    const existingSession = await decryptCookieValue<StoredSessionPayload>(
      cookies[SESSION_COOKIE_NAME],
      cookieSecret
    );

    const state = randomBase64Url(16);
    const codeVerifier = randomBase64Url(32);
    const codeChallenge = await computePkceChallenge(codeVerifier);

    const tmpPayload: OAuthTempPayload = {
      state,
      codeVerifier,
      returnTo,
      createdAt: Date.now(),
    };
    const encryptedTmp = await encryptCookieValue(tmpPayload, cookieSecret);

    const redirectUri = `${url.origin}/auth/callback`;
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID.trim());
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', OAUTH_SCOPES);
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('include_granted_scopes', 'true');
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('state', state);

    // Only force consent when explicitly requested or no valid refresh cookie exists yet
    if (reconsent || !existingSession?.refreshToken) {
      authUrl.searchParams.set('prompt', 'select_account consent');
    }

    const headers = new Headers({
      Location: authUrl.toString(),
      'Cache-Control': 'no-store',
    });
    headers.append('Set-Cookie', buildTempCookie(encryptedTmp, OAUTH_TMP_MAX_AGE_SEC));
    return new Response(null, { status: 302, headers });
  }

  // GET /auth/callback
  if (url.pathname === '/auth/callback' && request.method === 'GET') {
    const cookies = parseCookies(request.headers.get('Cookie'));
    const tmp = await decryptCookieValue<OAuthTempPayload>(
      cookies[OAUTH_TMP_COOKIE_NAME],
      cookieSecret
    );

    const fallbackReturn = allowedOrigins[0] || 'https://askjimmy.me';
    const returnTo = tmp ? resolveSafeReturnTo(tmp.returnTo, allowedOrigins) : fallbackReturn;

    const oauthError = url.searchParams.get('error');
    if (oauthError) {
      const headers = new Headers({
        Location: `${returnTo}#auth_error=${encodeURIComponent(oauthError)}`,
        'Cache-Control': 'no-store',
      });
      headers.append('Set-Cookie', buildTempCookie('', 0));
      return new Response(null, { status: 302, headers });
    }

    const code = url.searchParams.get('code') || '';
    const state = url.searchParams.get('state') || '';
    if (
      !tmp ||
      !code ||
      !state ||
      tmp.state !== state ||
      Date.now() - tmp.createdAt > OAUTH_TMP_MAX_AGE_SEC * 1000
    ) {
      const headers = new Headers({
        Location: `${returnTo}#auth_error=invalid_oauth_state`,
        'Cache-Control': 'no-store',
      });
      headers.append('Set-Cookie', buildTempCookie('', 0));
      return new Response(null, { status: 302, headers });
    }

    const redirectUri = `${url.origin}/auth/callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID.trim(),
        client_secret: clientSecret,
        code,
        code_verifier: tmp.codeVerifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      }),
    });

    if (!tokenRes.ok) {
      const headers = new Headers({
        Location: `${returnTo}#auth_error=token_exchange_failed`,
        'Cache-Control': 'no-store',
      });
      headers.append('Set-Cookie', buildTempCookie('', 0));
      return new Response(null, { status: 302, headers });
    }

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };

    if (!tokenData.access_token) {
      const headers = new Headers({
        Location: `${returnTo}#auth_error=missing_access_token`,
        'Cache-Control': 'no-store',
      });
      headers.append('Set-Cookie', buildTempCookie('', 0));
      return new Response(null, { status: 302, headers });
    }

    const existingSession = await decryptCookieValue<StoredSessionPayload>(
      cookies[SESSION_COOKIE_NAME],
      cookieSecret
    );
    const refreshToken = tokenData.refresh_token || existingSession?.refreshToken || '';

    if (!refreshToken) {
      // Force reconsent if Google didn't issue a refresh token and we don't have one
      const retryUrl = new URL(`${url.origin}/auth/login`);
      retryUrl.searchParams.set('reconsent', '1');
      retryUrl.searchParams.set('return_to', returnTo);
      const headers = new Headers({
        Location: retryUrl.toString(),
        'Cache-Control': 'no-store',
      });
      headers.append('Set-Cookie', buildTempCookie('', 0));
      return new Response(null, { status: 302, headers });
    }

    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = userRes.ok
      ? ((await userRes.json()) as {
          sub?: string;
          name?: string;
          email?: string;
          picture?: string;
        })
      : {};

    const sessionUser: SessionUser = {
      sub: profile.sub,
      name: profile.name || profile.email || 'Google User',
      email: (profile.email || '').toLowerCase().trim(),
      picture: profile.picture,
    };

    const sessionPayload: StoredSessionPayload = {
      refreshToken,
      user: sessionUser,
      updatedAt: Date.now(),
    };

    const encryptedSession = await encryptCookieValue(sessionPayload, cookieSecret);

    const headers = new Headers({
      Location: returnTo,
      'Cache-Control': 'no-store',
    });
    headers.append('Set-Cookie', buildSessionCookie(encryptedSession, SESSION_MAX_AGE_SEC));
    headers.append('Set-Cookie', buildTempCookie('', 0));
    return new Response(null, { status: 302, headers });
  }

  // POST /auth/refresh
  if (url.pathname === '/auth/refresh' && request.method === 'POST') {
    if (origin && !allowedOrigins.includes(origin)) {
      return json({ error: 'Origin not allowed.' }, 403);
    }

    const cookies = parseCookies(request.headers.get('Cookie'));
    const session = await decryptCookieValue<StoredSessionPayload>(
      cookies[SESSION_COOKIE_NAME],
      cookieSecret
    );

    if (!session?.refreshToken) {
      return json({ code: 'no_session', error: 'No active session.' }, 401);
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
      const headers = new Headers({
        'Content-Type': 'application/json',
        ...secHeaders,
      });
      if (refreshRes.status === 400 || refreshRes.status === 401) {
        headers.append('Set-Cookie', buildSessionCookie('', 0));
        return new Response(
          JSON.stringify({
            code: 'refresh_revoked',
            error: 'Google session revoked or expired. Please sign in again.',
          }),
          { status: 401, headers }
        );
      }
      return new Response(
        JSON.stringify({
          code: 'refresh_transient_error',
          error: `Google token refresh failed (${refreshRes.status}).`,
        }),
        { status: 502, headers }
      );
    }

    const refreshed = (await refreshRes.json()) as {
      access_token?: string;
      expires_in?: number;
    };

    if (!refreshed.access_token) {
      return json({ code: 'refresh_revoked', error: 'Missing access token from Google.' }, 401);
    }

    return json(
      {
        access_token: refreshed.access_token,
        expires_in: Number(refreshed.expires_in || 3600),
        user: session.user,
      },
      200
    );
  }

  return json({ error: 'Auth endpoint not found.' }, 404);
}
