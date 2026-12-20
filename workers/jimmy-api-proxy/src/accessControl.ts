export type UserRole = 'super_admin' | 'admin' | 'user';

export const MAX_DELEGATED_ADMINS = 50;
export const DIRECTORY_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const USERS_DIRECTORY_KV_KEY = 'users:directory';
export const DELEGATED_ADMINS_KV_KEY = 'admin:delegated_emails';

export interface DirectoryUserRecord {
  email: string;
  name: string;
  picture?: string;
  firstSeenAt: number;
  lastSeenAt: number;
}

export function normalizeEmail(raw?: string | null): string {
  return (raw || '').trim().toLowerCase();
}

export function isValidEmailFormat(email: string): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized || normalized.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);
}

/**
 * Resolves the authoritative role for an authenticated Google user.
 * `superAdminEmail` (ADMIN_EMAIL) is always immutable `super_admin`.
 */
export function resolveUserRole(
  email: string | undefined | null,
  superAdminEmail: string | undefined | null,
  delegatedAdmins: readonly string[] = []
): UserRole {
  const normalized = normalizeEmail(email);
  const superEmail = normalizeEmail(superAdminEmail || 'anishpandey595@gmail.com');
  if (!normalized || !isValidEmailFormat(normalized)) {
    return 'user';
  }
  if (normalized === superEmail) {
    return 'super_admin';
  }
  const hasDelegated = delegatedAdmins.some((e) => normalizeEmail(e) === normalized);
  return hasDelegated ? 'admin' : 'user';
}

export function isAdminRole(role: UserRole): boolean {
  return role === 'super_admin' || role === 'admin';
}

export interface DelegatedAdminChangeInput {
  action: 'grant' | 'revoke';
  actorRole: UserRole;
  targetEmail: string;
  superAdminEmail: string;
  currentDelegated: readonly string[];
}

export type DelegatedAdminChangeResult =
  | { ok: true; nextDelegated: string[]; changed: boolean; normalizedTarget: string }
  | { ok: false; status: 400 | 403; error: string };

/**
 * Strictly validates Super-Admin-only delegated admin mutations.
 * - Delegated admins & regular users receive HTTP 403.
 * - Super Admin can never be revoked (HTTP 400).
 * - Enforces MAX_DELEGATED_ADMINS cap.
 */
export function validateDelegatedAdminChange(
  input: DelegatedAdminChangeInput
): DelegatedAdminChangeResult {
  if (input.actorRole !== 'super_admin') {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: Only the Super Admin can grant or revoke admin roles.',
    };
  }

  const target = normalizeEmail(input.targetEmail);
  if (!isValidEmailFormat(target)) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid email address.',
    };
  }

  const superEmail = normalizeEmail(input.superAdminEmail || 'anishpandey595@gmail.com');
  const existing = Array.from(
    new Set(input.currentDelegated.map((e) => normalizeEmail(e)).filter(Boolean))
  ).filter((e) => e !== superEmail);

  if (input.action === 'revoke') {
    if (target === superEmail) {
      return {
        ok: false,
        status: 400,
        error: 'The Super Admin owner role cannot be revoked.',
      };
    }
    const next = existing.filter((e) => e !== target);
    return {
      ok: true,
      nextDelegated: next,
      changed: next.length !== existing.length,
      normalizedTarget: target,
    };
  }

  // grant
  if (target === superEmail) {
    return {
      ok: true,
      nextDelegated: existing,
      changed: false,
      normalizedTarget: target,
    };
  }
  if (existing.includes(target)) {
    return {
      ok: true,
      nextDelegated: existing,
      changed: false,
      normalizedTarget: target,
    };
  }
  if (existing.length >= MAX_DELEGATED_ADMINS) {
    return {
      ok: false,
      status: 400,
      error: `Delegated admin limit reached (max ${MAX_DELEGATED_ADMINS}).`,
    };
  }
  return {
    ok: true,
    nextDelegated: [...existing, target].sort(),
    changed: true,
    normalizedTarget: target,
  };
}

/**
 * KV write-throttling guard for `users:directory`.
 * Returns true ONLY if user is brand-new, lastSeenAt is > 24h stale,
 * or display metadata (name/picture) was previously missing.
 */
export function shouldUpdateDirectoryEntry(
  existing: DirectoryUserRecord | undefined | null,
  incoming: { name?: string; picture?: string },
  nowMs: number
): boolean {
  if (!existing) return true;
  if (!Number.isFinite(existing.lastSeenAt) || existing.lastSeenAt <= 0) return true;
  if (nowMs - existing.lastSeenAt > DIRECTORY_REFRESH_INTERVAL_MS) return true;
  if (!existing.picture && incoming.picture) return true;
  const emailPrefix = normalizeEmail(existing.email).split('@')[0];
  if (
    incoming.name &&
    incoming.name !== emailPrefix &&
    (!existing.name || existing.name === emailPrefix)
  ) {
    return true;
  }
  return false;
}

export function upsertDirectoryEntry(
  directory: Record<string, DirectoryUserRecord>,
  incoming: { email: string; name?: string; picture?: string },
  nowMs: number
): { next: Record<string, DirectoryUserRecord>; changed: boolean } {
  const email = normalizeEmail(incoming.email);
  if (!isValidEmailFormat(email)) {
    return { next: directory, changed: false };
  }
  const existing = directory[email];
  if (!shouldUpdateDirectoryEntry(existing, incoming, nowMs)) {
    return { next: directory, changed: false };
  }
  const record: DirectoryUserRecord = {
    email,
    name: (incoming.name || existing?.name || email.split('@')[0] || 'User').trim(),
    picture: incoming.picture || existing?.picture || undefined,
    firstSeenAt: existing?.firstSeenAt || nowMs,
    lastSeenAt: nowMs,
  };
  return {
    next: {
      ...directory,
      [email]: record,
    },
    changed: true,
  };
}
