/**
 * Strict per-account local storage isolation and cross-account merge/upload firewalls.
 *
 * Every local storage bucket (IndexedDB database, localStorage sync metadata,
 * deletion tombstones, active chat selection, cached Drive IDs) is strictly
 * namespaced by normalized account scope (`acct:<normalized_email>` or `guest`).
 */

export const ACTIVE_WORKSPACE_OWNER_KEY = 'jimmy_active_workspace_owner_v1';
export const LEGACY_UNSCOPED_DB_NAME = 'jimmy_ai_db';

export const LEGACY_UNSCOPED_STORAGE_KEYS = [
  'jimmy_byok_settings_v2',
  'jimmy_user_profile_v1',
  'jimmy_last_drive_sync',
  'jimmy_deleted_chats_v1',
  'jimmy_deleted_folders_v1',
  'jimmy_drive_last_synced_hash_v1',
] as const;

export const SCOPED_KEY_NAMES = {
  byokSettings: 'byok_settings_v2',
  userProfile: 'user_profile_v1',
  lastSyncAt: 'last_drive_sync_v1',
  deletedChats: 'deleted_chats_v1',
  deletedFolders: 'deleted_folders_v1',
  lastSyncedHash: 'drive_last_synced_hash_v1',
  activeChatId: 'active_chat_id_v1',
  driveFolderId: 'drive_folder_id_v1',
  driveFileId: 'drive_file_id_v1',
} as const;

export type ScopedKeyName = (typeof SCOPED_KEY_NAMES)[keyof typeof SCOPED_KEY_NAMES];

/**
 * Normalizes an email address to lowercase trimmed form.
 * Returns null if empty, whitespace-only, or not a valid non-guest email string.
 */
export function normalizeAccountEmail(email?: string | null): string | null {
  if (typeof email !== 'string') return null;
  const trimmed = email.trim().toLowerCase();
  if (!trimmed || trimmed === 'guest' || !trimmed.includes('@')) {
    return null;
  }
  return trimmed;
}

/**
 * Maps an email (or null/undefined/guest) to a canonical account scope identifier:
 * - Authenticated Google user: `acct:<normalized_email>`
 * - Guest / unauthenticated: `guest`
 */
export function normalizeAccountScope(email?: string | null): string {
  const normalized = normalizeAccountEmail(email);
  return normalized ? `acct:${normalized}` : 'guest';
}

/**
 * Produces a collision-resistant namespaced localStorage key for a given scope and key.
 */
export function scopedStorageKey(scope: string, key: string): string {
  const safeScope = (scope || 'guest').trim() || 'guest';
  const safeKey = (key || '').trim();
  return `jimmy:scope:${encodeURIComponent(safeScope)}:${encodeURIComponent(safeKey)}`;
}

/**
 * Produces an injective per-account IndexedDB database name so Account A, Account B,
 * and Guest mode NEVER share object stores.
 */
export function scopedDbName(scope: string): string {
  const safeScope = (scope || 'guest').trim() || 'guest';
  return `jimmy_ai_db_v3_${encodeURIComponent(safeScope)}`;
}

export interface MergeFirewallInput {
  localOwner: string | null | undefined;
  targetOwner: string | null | undefined;
  hasLegacyUnscopedData?: boolean;
}

/**
 * HARD Owner-Mismatch Firewall before merging local state with Google Drive.
 * Strictly returns true ONLY when:
 * - `hasLegacyUnscopedData` is NOT true
 * - `targetOwner` is a valid authenticated email
 * - `localOwner` is a valid authenticated email matching `targetOwner`
 *
 * Blocks cross-account merges, guest-to-account merges, and legacy unscoped merges.
 */
export function canMergeLocalWithCloud(input: MergeFirewallInput): boolean {
  if (input.hasLegacyUnscopedData) return false;
  const target = normalizeAccountEmail(input.targetOwner);
  const local = normalizeAccountEmail(input.localOwner);
  if (!target || !local) return false;
  return local === target;
}

export interface UploadFirewallInput {
  workspaceOwner: string | null | undefined;
  authenticatedEmail: string | null | undefined;
  authEpoch: number;
  activeEpoch: number;
  isSigningOut?: boolean;
}

/**
 * HARD Upload Firewall before writing ANY workspace state to Google Drive.
 * Re-asserts workspace owner === authenticated user AND authEpoch === activeEpoch.
 */
export function canUploadWorkspaceToDrive(input: UploadFirewallInput): boolean {
  if (input.isSigningOut) return false;
  if (!Number.isFinite(input.authEpoch) || !Number.isFinite(input.activeEpoch)) return false;
  if (input.authEpoch !== input.activeEpoch) return false;
  const auth = normalizeAccountEmail(input.authenticatedEmail);
  const ws = normalizeAccountEmail(input.workspaceOwner);
  if (!auth || !ws) return false;
  return ws === auth;
}

/**
 * Returns true if switching from `previousOwner` to `nextEmail` represents
 * a different Google account or a transition from a different scope.
 */
export function isAccountSwitch(
  previousOwner: string | null | undefined,
  nextEmail: string | null | undefined
): boolean {
  const next = normalizeAccountEmail(nextEmail);
  if (!next) return false;
  if (!previousOwner || !previousOwner.trim()) return false;
  const prevTrimmed = previousOwner.trim().toLowerCase();
  if (prevTrimmed === 'guest') return true;
  const prev = normalizeAccountEmail(prevTrimmed);
  if (!prev) return true;
  return prev !== next;
}

export interface DriveResetConfirmationInput {
  typedText: string;
  expectedEmail: string | null | undefined;
  authenticatedEmail: string | null | undefined;
}

/**
 * Guard for the "Clear All Chats & Reset My Drive Backup" escape hatch.
 * Requires exact `DELETE` confirmation and exact email match for the active account.
 */
export function canConfirmDriveReset(input: DriveResetConfirmationInput): boolean {
  if ((input.typedText || '').trim() !== 'DELETE') return false;
  const expected = normalizeAccountEmail(input.expectedEmail);
  const auth = normalizeAccountEmail(input.authenticatedEmail);
  if (!expected || !auth) return false;
  return expected === auth;
}

export function getActiveWorkspaceOwner(): string | null {
  try {
    const raw = localStorage.getItem(ACTIVE_WORKSPACE_OWNER_KEY);
    if (!raw) return null;
    const trimmed = raw.trim().toLowerCase();
    return trimmed || null;
  } catch {
    return null;
  }
}

export function setActiveWorkspaceOwner(owner: string | null): void {
  try {
    if (!owner || !owner.trim()) {
      localStorage.removeItem(ACTIVE_WORKSPACE_OWNER_KEY);
    } else {
      localStorage.setItem(ACTIVE_WORKSPACE_OWNER_KEY, owner.trim().toLowerCase());
    }
  } catch {
    // Ignore storage errors
  }
}

export function readScopedItem(scope: string, key: string): string | null {
  try {
    return localStorage.getItem(scopedStorageKey(scope, key));
  } catch {
    return null;
  }
}

export function writeScopedItem(scope: string, key: string, value: string | null): void {
  try {
    const fullKey = scopedStorageKey(scope, key);
    if (value === null) {
      localStorage.removeItem(fullKey);
    } else {
      localStorage.setItem(fullKey, value);
    }
  } catch {
    // Ignore storage errors
  }
}

export function readScopedJson<T>(scope: string, key: string, fallback: T): T {
  try {
    const raw = readScopedItem(scope, key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeScopedJson(scope: string, key: string, value: unknown): void {
  try {
    writeScopedItem(scope, key, JSON.stringify(value));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Wipes all cached chat/sync/Drive metadata for a single account scope from localStorage.
 * Does NOT touch any other account's scoped keys.
 */
export function wipeScopeLocalStorage(scope: string): void {
  try {
    for (const keyName of Object.values(SCOPED_KEY_NAMES)) {
      localStorage.removeItem(scopedStorageKey(scope, keyName));
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Returns true if any legacy unscoped chat/sync/profile keys exist in localStorage.
 */
export function hasLegacyUnscopedStorageKeys(): boolean {
  try {
    return LEGACY_UNSCOPED_STORAGE_KEYS.some((k) => localStorage.getItem(k) !== null);
  } catch {
    return false;
  }
}

/**
 * Quarantines/removes legacy unscoped localStorage keys so they can NEVER bleed
 * into an authenticated Google account after upgrade or account switch.
 */
export function quarantineLegacyUnscopedStorage(): void {
  try {
    for (const key of LEGACY_UNSCOPED_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}
