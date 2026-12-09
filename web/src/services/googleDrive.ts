import type { DriveBackupPayload, UserProfile } from '../types';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file openid profile email';
const BACKUP_FOLDER_NAME = 'Jimmy_AI_Backups';
const BACKUP_FILE_NAME = 'jimmy_ai_backup.json';
const TOKEN_STORAGE_KEY = 'jimmy_gdrive_token';

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}

interface GisClient {
  requestAccessToken: (opts?: { prompt?: string }) => void;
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
          }) => GisClient;
          revoke: (token: string, cb?: () => void) => void;
        };
      };
    };
  }
}

let gisScriptPromise: Promise<void> | null = null;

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

export function getSavedDriveToken(): string | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token: string; expiresAt: number };
    if (Date.now() < parsed.expiresAt - 30_000) {
      return parsed.token;
    }
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

function saveDriveToken(token: string, expiresInSec = 3500) {
  try {
    sessionStorage.setItem(
      TOKEN_STORAGE_KEY,
      JSON.stringify({ token, expiresAt: Date.now() + expiresInSec * 1000 })
    );
  } catch {
    // Ignore
  }
}

export function clearDriveToken() {
  const token = getSavedDriveToken();
  if (token && window.google?.accounts?.oauth2) {
    window.google.accounts.oauth2.revoke(token);
  }
  try {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export async function authorizeGoogleDrive(clientId: string, interactive = true): Promise<string> {
  if (!clientId.trim()) {
    throw new Error(
      'Google OAuth Client ID is not configured. Add it in User Settings or Admin Panel.'
    );
  }

  const existing = getSavedDriveToken();
  if (existing) return existing;

  await loadGisScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google OAuth2 client unavailable.');
  }

  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId.trim(),
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error || 'Google Drive authorization was cancelled.'));
          return;
        }
        saveDriveToken(resp.access_token, resp.expires_in);
        resolve(resp.access_token);
      },
    });
    client.requestAccessToken({ prompt: interactive ? 'consent' : '' });
  });
}

export async function signInWithGoogle(
  clientId: string
): Promise<{ token: string; profile: UserProfile }> {
  const token = await authorizeGoogleDrive(clientId, true);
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

async function driveFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    clearDriveToken();
    throw new Error('Google Drive session expired. Please click Sync again to re-authorize.');
  }
  return res;
}

async function ensureBackupFolder(token: string): Promise<string> {
  const q = encodeURIComponent(
    `name='${BACKUP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const listRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`,
    token
  );
  if (!listRes.ok) {
    throw new Error(`Drive folder lookup failed (${listRes.status})`);
  }
  const data = (await listRes.json()) as { files?: Array<{ id: string }> };
  if (data.files && data.files.length > 0) {
    return data.files[0].id;
  }

  const createRes = await driveFetch('https://www.googleapis.com/drive/v3/files', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: BACKUP_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Could not create ${BACKUP_FOLDER_NAME} folder (${createRes.status})`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

async function findBackupFileId(token: string, folderId: string): Promise<string | null> {
  const q = encodeURIComponent(
    `name='${BACKUP_FILE_NAME}' and '${folderId}' in parents and trashed=false`
  );
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,modifiedTime)`,
    token
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { files?: Array<{ id: string }> };
  return data.files?.[0]?.id || null;
}

export async function syncBackupToDrive(
  clientId: string,
  payload: DriveBackupPayload
): Promise<number> {
  const token = await authorizeGoogleDrive(clientId, true);
  const folderId = await ensureBackupFolder(token);
  const existingFileId = await findBackupFileId(token, folderId);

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

  const res = await driveFetch(uploadUrl, token, {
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

export async function restoreBackupFromDrive(clientId: string): Promise<DriveBackupPayload> {
  const token = await authorizeGoogleDrive(clientId, true);
  const folderId = await ensureBackupFolder(token);
  const fileId = await findBackupFileId(token, folderId);

  if (!fileId) {
    throw new Error(`No backup found in "${BACKUP_FOLDER_NAME}" on your Google Drive.`);
  }

  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
    token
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
