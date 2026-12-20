import {
  DEFAULT_BYOK_SETTINGS,
  GOOGLE_CLIENT_ID,
  WORKER_URL,
  type ByokSettings,
  type DriveBackupPayload,
  type Message,
  type MessageArtifact,
  type UserProfile,
} from '../types';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file openid profile email';
const BACKUP_FOLDER_NAME = 'Jimmy_AI_Backups';
const BACKUP_FILE_NAME = 'jimmy_ai_backup.json';
const TOKEN_STORAGE_KEY = 'jimmy_gdrive_token';
const ENCRYPTED_SESSION_KEY = 'jimmy_encrypted_session_v1';
const LAST_SYNCED_HASH_KEY = 'jimmy_drive_last_synced_hash_v1';
const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const REFRESH_BUFFER_SEC = 180; // Refresh 3 minutes before expiry

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface GisClient {
  requestAccessToken: (opts?: { prompt?: string }) => void;
}

interface StoredTokenRecord {
  token: string;
  tokenExpiresAt: number;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: GisTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GisClient;
          revoke: (token: string, cb?: () => void) => void;
        };
      };
    };
  }
}

export class GoogleSessionExpiredError extends Error {
  requiresInteraction = true;
  constructor(message = 'Google session expired. Please reconnect Google.') {
    super(message);
    this.name = 'GoogleSessionExpiredError';
  }
}

let gisScriptPromise: Promise<void> | null = null;
let inflightRefreshPromise: Promise<string> | null = null;
let inflightFolderPromise: Promise<string> | null = null;
let inflightSyncPromise: Promise<number> | null = null;
let cachedServerAuthEnabled: boolean | null = null;
let inflightAuthStatusPromise: Promise<boolean> | null = null;

export { ENCRYPTED_SESSION_KEY };

export function getStoredEncryptedSession(): string | null {
  try {
    const val = localStorage.getItem(ENCRYPTED_SESSION_KEY);
    return val && val.startsWith('v1.') ? val : null;
  } catch {
    return null;
  }
}

export function setStoredEncryptedSession(blob: string | null): void {
  try {
    if (blob && blob.startsWith('v1.')) {
      localStorage.setItem(ENCRYPTED_SESSION_KEY, blob);
    } else {
      localStorage.removeItem(ENCRYPTED_SESSION_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Extracts `#jimmy_auth=<encrypted_blob>` or `#auth_error=<code>` from window.location.hash
 * on boot, persists the opaque Worker-encrypted blob in localStorage, and immediately strips
 * the auth fragment from the address bar via history.replaceState while keeping other hashes (e.g. #/admin).
 */
export function consumeAuthHashFromUrl(): { sessionBlob: string | null; authError: string | null } {
  if (typeof window === 'undefined') {
    return { sessionBlob: null, authError: null };
  }
  const rawHash = window.location.hash || '';
  if (!rawHash || rawHash === '#') {
    return { sessionBlob: null, authError: null };
  }

  const fragment = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  const hasAuthParam =
    fragment.includes('jimmy_auth=') || fragment.includes('auth_error=');
  if (!hasAuthParam) {
    return { sessionBlob: null, authError: null };
  }

  let sessionBlob: string | null = null;
  let authError: string | null = null;

  const parts = fragment.split('&');
  const kept: string[] = [];
  for (const part of parts) {
    if (part.startsWith('jimmy_auth=')) {
      try {
        const decoded = decodeURIComponent(part.slice('jimmy_auth='.length));
        if (decoded.startsWith('v1.')) {
          sessionBlob = decoded;
          setStoredEncryptedSession(decoded);
        }
      } catch {
        // Ignore malformed fragment
      }
    } else if (part.startsWith('auth_error=')) {
      try {
        authError = decodeURIComponent(part.slice('auth_error='.length)) || 'oauth_error';
      } catch {
        authError = 'oauth_error';
      }
    } else if (part) {
      kept.push(part);
    }
  }

  const nextHash = kept.length > 0 ? `#${kept.join('&')}` : '';
  try {
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${nextHash}`
    );
  } catch {
    // Ignore history API restrictions
  }

  return { sessionBlob, authError };
}

export function resetServerAuthCache(): void {
  cachedServerAuthEnabled = null;
  inflightAuthStatusPromise = null;
}

export async function fetchServerAuthStatus(forceRefresh = false): Promise<boolean> {
  if (!forceRefresh && cachedServerAuthEnabled === true) return true;
  if (!WORKER_URL) {
    cachedServerAuthEnabled = false;
    return false;
  }
  if (!forceRefresh && inflightAuthStatusPromise) {
    return inflightAuthStatusPromise;
  }

  const run = async (): Promise<boolean> => {
    try {
      const res = await fetch(`${WORKER_URL}/auth/status`, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) {
        return false;
      }
      const data = (await res.json()) as { serverAuthEnabled?: boolean };
      const enabled = Boolean(data.serverAuthEnabled);
      if (enabled) {
        cachedServerAuthEnabled = true;
      } else {
        cachedServerAuthEnabled = false;
      }
      return enabled;
    } catch {
      // Do NOT permanently negative-cache network glitches
      return false;
    } finally {
      inflightAuthStatusPromise = null;
    }
  };

  inflightAuthStatusPromise = run();
  return inflightAuthStatusPromise;
}

export async function refreshViaServerCookie(): Promise<{
  access_token: string;
  expires_in: number;
  user: UserProfile;
  sessionMode: 'cookie' | 'header';
} | null> {
  if (!WORKER_URL) return null;
  const storedSession = getStoredEncryptedSession();
  const headers: Record<string, string> = {};
  if (storedSession) {
    headers['X-Jimmy-Session'] = storedSession;
  }

  const res = await fetch(`${WORKER_URL}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers,
  });

  if (res.status === 401) {
    const err = (await res.json().catch(() => ({}))) as {
      code?: string;
      error?: string;
      clearStoredSession?: boolean;
    };
    if (err.code === 'refresh_revoked' || err.clearStoredSession) {
      setStoredEncryptedSession(null);
      clearDriveToken(false);
    }
    if (err.code === 'refresh_revoked') {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('jimmy:google-session-expired'));
      }
      throw new GoogleSessionExpiredError(
        err.error || 'Google session revoked or expired. Please reconnect Google.'
      );
    }
    return null;
  }

  if (!res.ok) {
    return null;
  }

  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    user?: { name?: string; email?: string; picture?: string };
    sessionMode?: 'cookie' | 'header';
    session?: string;
  };
  if (!data.access_token) return null;

  if (data.session) {
    setStoredEncryptedSession(data.session);
  }
  saveDriveToken(data.access_token, data.expires_in || 3600);
  const profile: UserProfile = {
    mode: 'google',
    name: data.user?.name || data.user?.email || 'Google User',
    email: data.user?.email,
    picture: data.user?.picture,
  };
  return {
    access_token: data.access_token,
    expires_in: Number(data.expires_in || 3600),
    user: profile,
    sessionMode: data.sessionMode === 'header' ? 'header' : 'cookie',
  };
}

export const refreshServerSession = refreshViaServerCookie;

export function buildServerLoginUrl(reconsent = false): string {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://askjimmy.me';
  const url = new URL(`${WORKER_URL}/auth/login`);
  url.searchParams.set('return_to', origin);
  if (reconsent) {
    url.searchParams.set('reconsent', '1');
  }
  return url.toString();
}

export function startServerGoogleLogin(reconsent = false): void {
  if (!WORKER_URL || typeof window === 'undefined') return;
  window.location.href = buildServerLoginUrl(reconsent);
}

export async function logoutServerSession(timeoutMs = 4000): Promise<void> {
  const storedSession = getStoredEncryptedSession();
  setStoredEncryptedSession(null);
  clearDriveToken(false);
  if (!WORKER_URL) return;

  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    await fetch(`${WORKER_URL}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: storedSession ? { 'X-Jimmy-Session': storedSession } : undefined,
      signal: controller?.signal,
    });
  } catch {
    // Ignore network/timeout errors on logout — local session is already wiped
  } finally {
    if (timer !== null && typeof window !== 'undefined') {
      window.clearTimeout(timer);
    }
  }
}

function loadGisScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisScriptPromise) return gisScriptPromise;

  gisScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Identity Services.'));
    document.head.appendChild(script);
  });
  return gisScriptPromise;
}

function readStoredTokenRecord(): StoredTokenRecord | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      token?: string;
      tokenExpiresAt?: number;
      expiresAt?: number;
    };
    if (!parsed.token) return null;
    const expiresAt = Number(parsed.tokenExpiresAt ?? parsed.expiresAt ?? 0);
    return { token: parsed.token, tokenExpiresAt: expiresAt };
  } catch {
    return null;
  }
}

export function getTokenExpiresAt(): number | null {
  return readStoredTokenRecord()?.tokenExpiresAt ?? null;
}

export function getSavedDriveToken(): string | null {
  const rec = readStoredTokenRecord();
  if (!rec) return null;
  if (Date.now() < rec.tokenExpiresAt) {
    return rec.token;
  }
  return null;
}

function saveDriveToken(token: string, expiresInSec?: number | string): number {
  const ttlSec = Math.max(60, Number(expiresInSec || 3600));
  const tokenExpiresAt = Date.now() + Math.max(30, ttlSec - REFRESH_BUFFER_SEC) * 1000;
  try {
    sessionStorage.setItem(
      TOKEN_STORAGE_KEY,
      JSON.stringify({ token, tokenExpiresAt })
    );
  } catch {
    // Ignore storage quota errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('jimmy:google-token-refreshed', { detail: { token, tokenExpiresAt } })
    );
  }
  return tokenExpiresAt;
}

export function clearDriveToken(revokeRemote = false) {
  const rec = readStoredTokenRecord();
  if (revokeRemote && rec?.token && window.google?.accounts?.oauth2) {
    try {
      window.google.accounts.oauth2.revoke(rec.token);
    } catch {
      // Ignore revoke errors
    }
  }
  try {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

async function requestGisToken(clientId: string, prompt: '' | 'consent'): Promise<string> {
  await loadGisScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google OAuth2 client unavailable.');
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(
        new GoogleSessionExpiredError('Session expired — please reconnect Google.')
      );
    }, 10_000);

    const finishError = (msg: string, isSilent: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      if (isSilent) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('jimmy:google-session-expired'));
        }
        reject(new GoogleSessionExpiredError(msg));
      } else {
        reject(new Error(msg));
      }
    };

    const client = oauth2.initTokenClient({
      client_id: clientId.trim(),
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        if (resp.error || !resp.access_token) {
          const msg =
            resp.error_description ||
            resp.error ||
            'Google authorization requires interaction.';
          if (prompt === '') {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('jimmy:google-session-expired'));
            }
            reject(new GoogleSessionExpiredError(msg));
          } else {
            reject(new Error(msg));
          }
          return;
        }
        saveDriveToken(resp.access_token, resp.expires_in);
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        finishError(err?.message || 'Google OAuth popup error.', prompt === '');
      },
    });

    client.requestAccessToken({ prompt });
  });
}

/**
 * Ensures a valid Google OAuth token is available with ZERO popups.
 * Uses cached token first, then silently refreshes via Worker HttpOnly cookie (`/auth/refresh`).
 * NEVER invokes GIS `requestAccessToken` outside a direct user click.
 */
export async function ensureValidGoogleToken(
  clientId = GOOGLE_CLIENT_ID,
  forceRefresh = false
): Promise<string> {
  const cid = clientId.trim();
  if (!cid) {
    throw new Error(
      'Google OAuth Client ID is not configured. Add it in User Settings or Admin Panel.'
    );
  }

  if (!forceRefresh) {
    const valid = getSavedDriveToken();
    if (valid) return valid;
  }

  if (inflightRefreshPromise) {
    return inflightRefreshPromise;
  }

  inflightRefreshPromise = (async () => {
    const hasHeaderSession = Boolean(getStoredEncryptedSession());
    const serverEnabled = hasHeaderSession || (await fetchServerAuthStatus());
    if (serverEnabled) {
      const refreshed = await refreshViaServerCookie();
      if (refreshed?.access_token) {
        return refreshed.access_token;
      }
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jimmy:google-session-expired'));
    }
    throw new GoogleSessionExpiredError('Session expired — please reconnect Google.');
  })().finally(() => {
    inflightRefreshPromise = null;
  });
  return inflightRefreshPromise;
}

export async function authorizeGoogleDrive(clientId: string, interactive = true): Promise<string> {
  if (!clientId.trim()) {
    throw new Error(
      'Google OAuth Client ID is not configured. Add it in User Settings or Admin Panel.'
    );
  }

  const existing = getSavedDriveToken();
  if (existing) return existing;

  if (!interactive) {
    return ensureValidGoogleToken(clientId, true);
  }

  // Try silent refresh first if user previously had a token or encrypted session
  const hadPrevious = Boolean(readStoredTokenRecord() || getStoredEncryptedSession());
  if (hadPrevious) {
    try {
      return await ensureValidGoogleToken(clientId, true);
    } catch {
      // Fall through to interactive auth check below
    }
  }

  // NEVER open a floating GIS popup when Worker server OAuth is enabled
  const serverEnabled = await fetchServerAuthStatus(true);
  if (serverEnabled) {
    startServerGoogleLogin(false);
    throw new GoogleSessionExpiredError('Redirecting to Google sign-in...');
  }

  return requestGisToken(clientId.trim(), 'consent');
}

export async function signInWithGoogle(
  clientId: string
): Promise<{ token: string; profile: UserProfile }> {
  const token = await requestGisToken(clientId.trim(), 'consent');
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const info = (await res.json()) as {
        name?: string;
        email?: string;
        picture?: string;
      };
      return {
        token,
        profile: {
          mode: 'google',
          name: info.name || info.email || 'Google User',
          email: info.email,
          picture: info.picture,
        },
      };
    }
  } catch {
    // Fallback if userinfo fails
  }
  return {
    token,
    profile: { mode: 'google', name: 'Google User' },
  };
}

async function driveFetch(
  url: string,
  token: string,
  clientId: string,
  init?: RequestInit,
  retried = false
): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401 && !retried) {
    clearDriveToken(false);
    const refreshed = await ensureValidGoogleToken(clientId, true);
    return driveFetch(url, refreshed, clientId, init, true);
  }
  if (res.status === 401) {
    clearDriveToken(false);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jimmy:google-session-expired'));
    }
    throw new GoogleSessionExpiredError('Google Drive session expired. Please reconnect Google.');
  }
  return res;
}

async function extractDriveErrorMessage(res: Response, fallback: string): Promise<string> {
  const raw = await res.text().catch(() => '');
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        error?: { message?: string; errors?: Array<{ message?: string; reason?: string }> };
      };
      const apiMsg =
        parsed?.error?.message ||
        parsed?.error?.errors?.[0]?.message ||
        parsed?.error?.errors?.[0]?.reason;
      if (apiMsg) {
        return `${fallback} (${res.status}): ${apiMsg}`;
      }
    } catch {
      // Not JSON; fall back to raw text
    }
    return `${fallback} (${res.status}): ${raw.trim().slice(0, 220)}`;
  }
  return `${fallback} (${res.status})`;
}

async function getDriveAccessToken(clientId: string, interactive: boolean): Promise<string> {
  try {
    return await ensureValidGoogleToken(clientId);
  } catch (err) {
    if (interactive && err instanceof GoogleSessionExpiredError) {
      return authorizeGoogleDrive(clientId, true);
    }
    throw err;
  }
}

async function ensureBackupFolder(token: string, clientId: string): Promise<string> {
  if (inflightFolderPromise) {
    return inflightFolderPromise;
  }

  inflightFolderPromise = (async () => {
    const q = encodeURIComponent(
      `name='${BACKUP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
    );
    const listRes = await driveFetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&orderBy=createdTime&fields=files(id,name,createdTime)&pageSize=10`,
      token,
      clientId
    );
    if (!listRes.ok) {
      throw new Error(await extractDriveErrorMessage(listRes, 'Drive folder lookup failed'));
    }
    const data = (await listRes.json()) as { files?: Array<{ id: string }> };
    if (data.files && data.files.length > 0) {
      return data.files[0].id;
    }

    const createRes = await driveFetch(
      'https://www.googleapis.com/drive/v3/files',
      token,
      clientId,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: BACKUP_FOLDER_NAME,
          mimeType: 'application/vnd.google-apps.folder',
        }),
      }
    );
    if (!createRes.ok) {
      throw new Error(
        await extractDriveErrorMessage(createRes, `Could not create ${BACKUP_FOLDER_NAME} folder`)
      );
    }
    const created = (await createRes.json()) as { id: string };
    return created.id;
  })().finally(() => {
    inflightFolderPromise = null;
  });

  return inflightFolderPromise;
}

async function findBackupFileId(
  token: string,
  clientId: string,
  folderId: string
): Promise<string | null> {
  const q = encodeURIComponent(
    `name='${BACKUP_FILE_NAME}' and '${folderId}' in parents and trashed=false`
  );
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&orderBy=modifiedTime desc&fields=files(id,modifiedTime)&pageSize=10`,
    token,
    clientId
  );
  if (!res.ok) {
    throw new Error(await extractDriveErrorMessage(res, 'Drive backup file lookup failed'));
  }
  const data = (await res.json()) as { files?: Array<{ id: string }> };
  return data.files?.[0]?.id || null;
}

function sanitizeTombstones(
  map?: Record<string, number>,
  now = Date.now()
): Record<string, number> {
  if (!map || typeof map !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [id, ts] of Object.entries(map)) {
    const num = Number(ts);
    if (id && Number.isFinite(num) && num > 0 && now - num <= TOMBSTONE_TTL_MS) {
      out[id] = num;
    }
  }
  return out;
}

export function sanitizeByokSettingsForBackup(
  byok?: Partial<ByokSettings>
): ByokSettings {
  return {
    ...DEFAULT_BYOK_SETTINGS,
    ...(byok || {}),
    keys: { ...DEFAULT_BYOK_SETTINGS.keys },
    kaggleTunnelApiKey: '',
    kaggleModels: Array.isArray(byok?.kaggleModels) ? byok.kaggleModels : [],
  };
}

const MAX_DRIVE_ATTACHMENT_DATAURL_LEN = 131_072; // 128 KB cap for Drive JSON compactness

function sanitizeArtifactForBackup(art: MessageArtifact): MessageArtifact {
  const isLocalBinaryUrl =
    typeof art.url === 'string' &&
    (art.url.startsWith('data:') || art.url.startsWith('blob:'));
  return {
    ...art,
    // Never store raw base64 images/audio inside jimmy_ai_backup.json
    url: isLocalBinaryUrl ? undefined : art.url,
  };
}

function sanitizeMessageForBackup(msg: Message): Message {
  const cleanAttachments = Array.isArray(msg.attachments)
    ? msg.attachments.map((att) => ({
        ...att,
        dataUrl:
          typeof att.dataUrl === 'string' && att.dataUrl.length > MAX_DRIVE_ATTACHMENT_DATAURL_LEN
            ? ''
            : att.dataUrl,
      }))
    : undefined;

  const cleanArtifacts = Array.isArray(msg.artifacts)
    ? msg.artifacts.map(sanitizeArtifactForBackup)
    : undefined;

  return {
    ...msg,
    ...(cleanAttachments ? { attachments: cleanAttachments } : {}),
    ...(cleanArtifacts ? { artifacts: cleanArtifacts } : {}),
  };
}

export function sanitizeBackupPayload(payload: DriveBackupPayload): DriveBackupPayload {
  const now = Date.now();
  return {
    version: payload.version || 2,
    exportedAt: payload.exportedAt || now,
    chats: Array.isArray(payload.chats)
      ? payload.chats.map((c) => ({
          id: c.id,
          title: c.title || 'New chat',
          folderId: c.folderId ?? null,
          messages: Array.isArray(c.messages) ? c.messages.map(sanitizeMessageForBackup) : [],
          createdAt: c.createdAt || now,
          updatedAt: c.updatedAt || c.createdAt || now,
          ...(c.pinned ? { pinned: true } : {}),
        }))
      : [],
    folders: Array.isArray(payload.folders)
      ? payload.folders.map((f) => ({
          id: f.id,
          name: f.name,
          color: f.color,
          icon: f.icon,
          collapsed: Boolean(f.collapsed),
          createdAt: f.createdAt || now,
          ...(f.updatedAt ? { updatedAt: f.updatedAt } : {}),
        }))
      : [],
    byokSettings: sanitizeByokSettingsForBackup(payload.byokSettings),
    deletedChatIds: sanitizeTombstones(payload.deletedChatIds, now),
    deletedFolderIds: sanitizeTombstones(payload.deletedFolderIds, now),
  };
}

export function getLastSyncedHash(): string | null {
  try {
    return localStorage.getItem(LAST_SYNCED_HASH_KEY);
  } catch {
    return null;
  }
}

export function setLastSyncedHash(hash: string | null): void {
  try {
    if (hash === null) {
      localStorage.removeItem(LAST_SYNCED_HASH_KEY);
    } else {
      localStorage.setItem(LAST_SYNCED_HASH_KEY, hash);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function computePayloadContentHash(payload: DriveBackupPayload): string {
  const clean = sanitizeBackupPayload(payload);
  const sortedChats = [...clean.chats].sort((a, b) => a.id.localeCompare(b.id));
  const sortedFolders = [...clean.folders].sort((a, b) => a.id.localeCompare(b.id));
  const sortedDeletedChats = Object.keys(clean.deletedChatIds || {})
    .sort()
    .reduce<Record<string, number>>((acc, k) => {
      acc[k] = clean.deletedChatIds![k];
      return acc;
    }, {});
  const sortedDeletedFolders = Object.keys(clean.deletedFolderIds || {})
    .sort()
    .reduce<Record<string, number>>((acc, k) => {
      acc[k] = clean.deletedFolderIds![k];
      return acc;
    }, {});

  const canonical = JSON.stringify({
    version: clean.version,
    chats: sortedChats,
    folders: sortedFolders,
    byokSettings: clean.byokSettings,
    deletedChatIds: sortedDeletedChats,
    deletedFolderIds: sortedDeletedFolders,
  });

  // Dual 32-bit FNV-1a hash + length for deterministic, collision-resistant content fingerprinting
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    const c = canonical.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}:${canonical.length}`;
}

export async function syncBackupToDrive(
  clientId: string,
  payload: DriveBackupPayload,
  options?: { interactive?: boolean; force?: boolean }
): Promise<number> {
  const cleanPayload = sanitizeBackupPayload(payload);
  const contentHash = computePayloadContentHash(cleanPayload);

  if (!options?.force && contentHash === getLastSyncedHash()) {
    return Date.now();
  }

  // Serialize concurrent uploads so we never race and create duplicate backup files
  if (inflightSyncPromise) {
    await inflightSyncPromise.catch(() => undefined);
  }

  const run = async (): Promise<number> => {
    if (!options?.force && contentHash === getLastSyncedHash()) {
      return Date.now();
    }

    const token = await getDriveAccessToken(clientId, options?.interactive ?? false);
    const folderId = await ensureBackupFolder(token, clientId);
    const existingFileId = await findBackupFileId(token, clientId, folderId);

    const metadata = existingFileId
      ? { name: BACKUP_FILE_NAME }
      : { name: BACKUP_FILE_NAME, parents: [folderId] };

    const boundary = 'jimmy_drive_boundary_' + Date.now();
    const body = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(metadata),
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(cleanPayload),
      `--${boundary}--`,
    ].join('\r\n');

    const uploadUrl = existingFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=multipart`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

    const res = await driveFetch(uploadUrl, token, clientId, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });

    if (!res.ok) {
      throw new Error(await extractDriveErrorMessage(res, 'Drive backup failed'));
    }

    setLastSyncedHash(contentHash);
    return Date.now();
  };

  inflightSyncPromise = run().finally(() => {
    inflightSyncPromise = null;
  });

  return inflightSyncPromise;
}

export async function restoreBackupFromDrive(
  clientId: string,
  initialPayload?: DriveBackupPayload,
  options?: { interactive?: boolean }
): Promise<DriveBackupPayload> {
  const interactive = options?.interactive ?? false;
  const token = await getDriveAccessToken(clientId, interactive);
  const folderId = await ensureBackupFolder(token, clientId);
  const fileId = await findBackupFileId(token, clientId, folderId);

  // Auto-create initial backup cleanly without error when Drive folder is empty
  if (!fileId) {
    const starter: DriveBackupPayload = sanitizeBackupPayload(
      initialPayload || {
        version: 2,
        exportedAt: Date.now(),
        chats: [],
        folders: [],
        byokSettings: DEFAULT_BYOK_SETTINGS,
      }
    );
    await syncBackupToDrive(clientId, starter, { interactive });
    return starter;
  }

  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
    token,
    clientId
  );
  if (!res.ok) {
    throw new Error(await extractDriveErrorMessage(res, 'Failed to download backup'));
  }

  const parsed = (await res.json()) as DriveBackupPayload;
  if (!parsed || !Array.isArray(parsed.chats) || !Array.isArray(parsed.folders)) {
    throw new Error('Backup file format is invalid.');
  }
  return parsed;
}

export function mergeDriveBackups(
  local: DriveBackupPayload,
  remote: DriveBackupPayload
): { merged: DriveBackupPayload; needsUpload: boolean } {
  const now = Date.now();
  const cleanLocal = sanitizeBackupPayload(local);
  const cleanRemote = sanitizeBackupPayload(remote);

  // Merge deletion tombstones by keeping the latest deletion timestamp
  const deletedFolderIds: Record<string, number> = { ...(cleanRemote.deletedFolderIds || {}) };
  for (const [id, ts] of Object.entries(cleanLocal.deletedFolderIds || {})) {
    deletedFolderIds[id] = Math.max(deletedFolderIds[id] || 0, ts);
  }
  const deletedChatIds: Record<string, number> = { ...(cleanRemote.deletedChatIds || {}) };
  for (const [id, ts] of Object.entries(cleanLocal.deletedChatIds || {})) {
    deletedChatIds[id] = Math.max(deletedChatIds[id] || 0, ts);
  }

  const folderMap = new Map(cleanRemote.folders.map((f) => [f.id, f]));
  for (const lf of cleanLocal.folders) {
    const rf = folderMap.get(lf.id);
    if (!rf) {
      folderMap.set(lf.id, lf);
    } else {
      const localTs = lf.updatedAt ?? lf.createdAt ?? 0;
      const remoteTs = rf.updatedAt ?? rf.createdAt ?? 0;
      if (localTs > remoteTs) {
        folderMap.set(lf.id, lf);
      }
    }
  }
  const mergedFolders = Array.from(folderMap.values()).filter((f) => {
    const deletedAt = deletedFolderIds[f.id] || 0;
    const itemTs = f.updatedAt ?? f.createdAt ?? 0;
    return deletedAt < itemTs;
  });
  const validFolderIds = new Set(mergedFolders.map((f) => f.id));

  const chatMap = new Map(cleanRemote.chats.map((c) => [c.id, c]));
  for (const lc of cleanLocal.chats) {
    const rc = chatMap.get(lc.id);
    if (!rc) {
      chatMap.set(lc.id, lc);
    } else {
      const localTs = lc.updatedAt ?? lc.createdAt ?? 0;
      const remoteTs = rc.updatedAt ?? rc.createdAt ?? 0;
      if (
        localTs > remoteTs ||
        (localTs === remoteTs && lc.messages.length > rc.messages.length)
      ) {
        chatMap.set(lc.id, lc);
      }
    }
  }

  const mergedChats = Array.from(chatMap.values())
    .filter((c) => {
      const deletedAt = deletedChatIds[c.id] || 0;
      const itemTs = c.updatedAt ?? c.createdAt ?? 0;
      return deletedAt < itemTs;
    })
    .map((c) => ({
      ...c,
      folderId: c.folderId && validFolderIds.has(c.folderId) ? c.folderId : null,
    }))
    .sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0));

  // Never restore or upload API keys via Drive; preserve only local keys for in-app state.
  const localKeys = local.byokSettings?.keys;
  const mergedKeys = {
    gemini: localKeys?.gemini || '',
    groq: localKeys?.groq || '',
    nvidia: localKeys?.nvidia || '',
    grok: localKeys?.grok || '',
    openrouter: localKeys?.openrouter || '',
  };
  const localTunnelKey =
    local.byokSettings?.kaggleTunnelApiKey ?? DEFAULT_BYOK_SETTINGS.kaggleTunnelApiKey;

  const kaggleMap = new Map(
    (cleanRemote.byokSettings?.kaggleModels || []).map((m) => [m.id, m])
  );
  for (const km of cleanLocal.byokSettings.kaggleModels || []) {
    kaggleMap.set(km.id, km);
  }

  const preferRemotePrefs = cleanLocal.chats.length === 0 && Boolean(cleanRemote.byokSettings);
  const basePrefs = preferRemotePrefs
    ? { ...DEFAULT_BYOK_SETTINGS, ...cleanRemote.byokSettings }
    : { ...DEFAULT_BYOK_SETTINGS, ...cleanRemote.byokSettings, ...cleanLocal.byokSettings };

  const mergedByok: ByokSettings = {
    ...basePrefs,
    keys: mergedKeys,
    kaggleTunnelApiKey: localTunnelKey,
    kaggleModels: Array.from(kaggleMap.values()),
  };

  const merged: DriveBackupPayload = {
    version: Math.max(cleanLocal.version || 2, cleanRemote.version || 2),
    exportedAt: now,
    chats: mergedChats,
    folders: mergedFolders,
    byokSettings: mergedByok,
    deletedChatIds: sanitizeTombstones(deletedChatIds, now),
    deletedFolderIds: sanitizeTombstones(deletedFolderIds, now),
  };

  const remoteHadSecrets =
    Boolean(
      remote.byokSettings?.kaggleTunnelApiKey &&
        remote.byokSettings.kaggleTunnelApiKey !== 'ollama'
    ) ||
    Object.values(remote.byokSettings?.keys || {}).some((v) => Boolean(v && v.trim()));

  const needsUpload =
    remoteHadSecrets ||
    computePayloadContentHash(merged) !== computePayloadContentHash(cleanRemote);

  return { merged, needsUpload };
}
