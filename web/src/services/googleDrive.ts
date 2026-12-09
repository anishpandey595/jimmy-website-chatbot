import {
  DEFAULT_BYOK_SETTINGS,
  GOOGLE_CLIENT_ID,
  type DriveBackupPayload,
  type UserProfile,
} from '../types';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file openid profile email';
const BACKUP_FOLDER_NAME = 'Jimmy_AI_Backups';
const BACKUP_FILE_NAME = 'jimmy_ai_backup.json';
const TOKEN_STORAGE_KEY = 'jimmy_gdrive_token';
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

export function clearDriveToken(revokeRemote = true) {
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
 * Ensures a valid Google OAuth token is available.
 * Silently refreshes via GIS `tokenClient.requestAccessToken({ prompt: "" })`
 * 3 minutes before expiry (or when `forceRefresh` is true).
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

  inflightRefreshPromise = requestGisToken(cid, '').finally(() => {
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

  // Try silent refresh first if user previously had a token, otherwise interactive consent
  const hadPrevious = Boolean(readStoredTokenRecord());
  if (hadPrevious) {
    try {
      return await ensureValidGoogleToken(clientId, true);
    } catch {
      // Fall through to interactive consent
    }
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

async function ensureBackupFolder(token: string, clientId: string): Promise<string> {
  const q = encodeURIComponent(
    `name='${BACKUP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const listRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`,
    token,
    clientId
  );
  if (!listRes.ok) {
    throw new Error(`Drive folder lookup failed (${listRes.status})`);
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
    throw new Error(`Could not create ${BACKUP_FOLDER_NAME} folder (${createRes.status})`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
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
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,modifiedTime)`,
    token,
    clientId
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { files?: Array<{ id: string }> };
  return data.files?.[0]?.id || null;
}

export async function syncBackupToDrive(
  clientId: string,
  payload: DriveBackupPayload
): Promise<number> {
  const token = await ensureValidGoogleToken(clientId).catch(() =>
    authorizeGoogleDrive(clientId, true)
  );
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
    JSON.stringify(payload),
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
    const errText = await res.text().catch(() => '');
    throw new Error(`Drive backup failed (${res.status}): ${errText.slice(0, 140)}`);
  }

  return Date.now();
}

export async function restoreBackupFromDrive(
  clientId: string,
  initialPayload?: DriveBackupPayload
): Promise<DriveBackupPayload> {
  const token = await ensureValidGoogleToken(clientId).catch(() =>
    authorizeGoogleDrive(clientId, true)
  );
  const folderId = await ensureBackupFolder(token, clientId);
  const fileId = await findBackupFileId(token, clientId, folderId);

  // Auto-create initial backup cleanly without red error when Drive folder is empty
  if (!fileId) {
    const starter: DriveBackupPayload = initialPayload || {
      version: 2,
      exportedAt: Date.now(),
      chats: [],
      folders: [],
      byokSettings: DEFAULT_BYOK_SETTINGS,
    };
    await syncBackupToDrive(clientId, starter);
    return starter;
  }

  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
    token,
    clientId
  );
  if (!res.ok) {
    throw new Error(`Failed to download backup (${res.status})`);
  }

  const parsed = (await res.json()) as DriveBackupPayload;
  if (!parsed || !Array.isArray(parsed.chats) || !Array.isArray(parsed.folders)) {
    throw new Error('Backup file format is invalid.');
  }
  return parsed;
}
