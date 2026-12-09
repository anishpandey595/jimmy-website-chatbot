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
let inflightFolderPromise: Promise<string> | null = null;
let inflightSyncPromise: Promise<number> | null = null;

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

function sanitizeBackupPayload(payload: DriveBackupPayload): DriveBackupPayload {
  return {
    version: payload.version || 2,
    exportedAt: payload.exportedAt || Date.now(),
    chats: Array.isArray(payload.chats)
      ? payload.chats.map((c) => ({
          id: c.id,
          title: c.title || 'New chat',
          folderId: c.folderId ?? null,
          messages: Array.isArray(c.messages) ? c.messages : [],
          createdAt: c.createdAt || Date.now(),
          updatedAt: c.updatedAt || c.createdAt || Date.now(),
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
          createdAt: f.createdAt || Date.now(),
          ...(f.updatedAt ? { updatedAt: f.updatedAt } : {}),
        }))
      : [],
    byokSettings: payload.byokSettings || DEFAULT_BYOK_SETTINGS,
  };
}

export async function syncBackupToDrive(
  clientId: string,
  payload: DriveBackupPayload,
  options?: { interactive?: boolean }
): Promise<number> {
  // Serialize concurrent uploads so we never race and create duplicate backup files
  if (inflightSyncPromise) {
    await inflightSyncPromise.catch(() => undefined);
  }

  const run = async (): Promise<number> => {
    const token = await getDriveAccessToken(clientId, options?.interactive ?? false);
    const folderId = await ensureBackupFolder(token, clientId);
    const existingFileId = await findBackupFileId(token, clientId, folderId);
    const cleanPayload = sanitizeBackupPayload(payload);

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
  let needsUpload = false;

  const folderMap = new Map(remote.folders.map((f) => [f.id, f]));
  for (const lf of local.folders) {
    const rf = folderMap.get(lf.id);
    if (!rf) {
      folderMap.set(lf.id, lf);
      needsUpload = true;
    } else {
      const localTs = lf.updatedAt ?? lf.createdAt ?? 0;
      const remoteTs = rf.updatedAt ?? rf.createdAt ?? 0;
      if (localTs > remoteTs) {
        folderMap.set(lf.id, lf);
        needsUpload = true;
      }
    }
  }
  const mergedFolders = Array.from(folderMap.values());
  const validFolderIds = new Set(mergedFolders.map((f) => f.id));

  const chatMap = new Map(remote.chats.map((c) => [c.id, c]));
  for (const lc of local.chats) {
    const rc = chatMap.get(lc.id);
    if (!rc) {
      chatMap.set(lc.id, lc);
      needsUpload = true;
    } else {
      const localTs = lc.updatedAt ?? lc.createdAt ?? 0;
      const remoteTs = rc.updatedAt ?? rc.createdAt ?? 0;
      if (
        localTs > remoteTs ||
        (localTs === remoteTs && lc.messages.length > rc.messages.length)
      ) {
        chatMap.set(lc.id, lc);
        needsUpload = true;
      }
    }
  }

  const mergedChats = Array.from(chatMap.values())
    .map((c) => ({
      ...c,
      folderId: c.folderId && validFolderIds.has(c.folderId) ? c.folderId : null,
    }))
    .sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0));

  const remoteKeys = remote.byokSettings?.keys;
  const localKeys = local.byokSettings.keys;
  const mergedKeys = {
    gemini: localKeys.gemini || remoteKeys?.gemini || '',
    groq: localKeys.groq || remoteKeys?.groq || '',
    nvidia: localKeys.nvidia || remoteKeys?.nvidia || '',
    grok: localKeys.grok || remoteKeys?.grok || '',
    openrouter: localKeys.openrouter || remoteKeys?.openrouter || '',
  };

  const kaggleMap = new Map(
    (remote.byokSettings?.kaggleModels || []).map((m) => [m.id, m])
  );
  for (const km of local.byokSettings.kaggleModels || []) {
    kaggleMap.set(km.id, km);
  }

  const preferRemotePrefs = local.chats.length === 0 && Boolean(remote.byokSettings);
  const basePrefs = preferRemotePrefs
    ? { ...DEFAULT_BYOK_SETTINGS, ...remote.byokSettings }
    : { ...DEFAULT_BYOK_SETTINGS, ...remote.byokSettings, ...local.byokSettings };

  const mergedByok = {
    ...basePrefs,
    keys: mergedKeys,
    kaggleModels: Array.from(kaggleMap.values()),
  };

  return {
    merged: {
      version: Math.max(local.version || 2, remote.version || 2),
      exportedAt: Date.now(),
      chats: mergedChats,
      folders: mergedFolders,
      byokSettings: mergedByok,
    },
    needsUpload,
  };
}
