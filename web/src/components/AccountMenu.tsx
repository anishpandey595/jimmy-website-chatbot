import { useEffect, useState } from 'react';
import { User } from 'lucide-react';
import { getAuthSyncBadge } from '../services/authSyncState';
import { getUserInitial, resolveAvatarUrl } from '../services/uiHelpers';
import type { AuthSyncStatus, UserProfile } from '../types';

interface AccountMenuProps {
  profile: UserProfile;
  authSyncStatus: AuthSyncStatus;
  onOpenProfileHub: () => void;
}

const DOT_CLASS_BY_STATUS: Record<AuthSyncStatus, string> = {
  initializing: 'bg-slate-400 animate-pulse',
  unauthenticated: 'bg-slate-400',
  guest: 'bg-slate-400',
  authenticated_syncing: 'bg-amber-400 animate-pulse',
  authenticated_synced: 'bg-emerald-500',
  reauth_required: 'bg-rose-500',
  sync_error: 'bg-rose-500',
};

export function AccountMenu({
  profile,
  authSyncStatus,
  onOpenProfileHub,
}: AccountMenuProps) {
  const [imgError, setImgError] = useState(false);
  const avatarUrl = resolveAvatarUrl(profile.picture);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const isGoogle = profile.mode === 'google';
  const badge = getAuthSyncBadge(authSyncStatus);
  const dotClass = DOT_CLASS_BY_STATUS[authSyncStatus];

  return (
    <button
      type="button"
      onClick={onOpenProfileHub}
      title={
        isGoogle
          ? `${profile.name} (${profile.email || 'Google'}) • ${badge.label}`
          : 'Account & Settings'
      }
      aria-label="Open profile and settings"
      className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] transition-all duration-150 hover:scale-[1.04] hover:border-[var(--border-strong)] hover:shadow-[0_0_0_3px_var(--accent-soft)] active:scale-[0.96] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
    >
      <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full">
        {isGoogle && avatarUrl && !imgError ? (
          <img
            src={avatarUrl}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            alt={profile.name}
            className="h-full w-full object-cover"
          />
        ) : isGoogle ? (
          <span className="text-xs font-semibold text-[var(--accent-text)]">
            {getUserInitial(profile.name, profile.email)}
          </span>
        ) : (
          <User className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
        )}
      </span>
      <span
        aria-hidden="true"
        className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--bg-canvas)] ${dotClass}`}
      />
    </button>
  );
}
