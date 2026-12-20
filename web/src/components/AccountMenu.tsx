import { useEffect, useState } from 'react';
import { User } from 'lucide-react';
import { getAuthSyncBadge } from '../services/authSyncState';
import type { AuthSyncStatus, UserProfile } from '../types';

interface AccountMenuProps {
  profile: UserProfile;
  authSyncStatus: AuthSyncStatus;
  onOpenProfileHub: () => void;
}

export function AccountMenu({
  profile,
  authSyncStatus,
  onOpenProfileHub,
}: AccountMenuProps) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [profile.picture]);

  const isGoogle = profile.mode === 'google';
  const badge = getAuthSyncBadge(authSyncStatus);

  return (
    <button
      type="button"
      onClick={onOpenProfileHub}
      title={
        isGoogle
          ? `${profile.name} (${profile.email || 'Google'}) — ${badge.label}`
          : 'Account & Workspace Settings'
      }
      aria-label="Open profile and settings"
      className={`flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-[#F0F4F9] text-[#1F1F1F] transition-transform hover:scale-105 dark:bg-[#1E1F20] dark:text-[#E3E3E3] ${badge.ringClass}`}
    >
      {isGoogle && profile.picture && !imgError ? (
        <img
          src={profile.picture}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          alt={profile.name}
          className="h-full w-full object-cover"
        />
      ) : isGoogle ? (
        <span className="text-xs font-semibold text-[#0B57D0] dark:text-[#A8C7FA]">
          {profile.name.charAt(0).toUpperCase()}
        </span>
      ) : (
        <User className="h-4 w-4" />
      )}
    </button>
  );
}
