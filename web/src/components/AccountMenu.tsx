import { useEffect, useRef, useState } from 'react';
import { Cloud, CloudDownload, LogOut, RefreshCw, Settings, User } from 'lucide-react';
import type { SyncStatus } from '../hooks/useAppState';
import type { UserProfile } from '../types';

interface AccountMenuProps {
  profile: UserProfile;
  syncStatus: SyncStatus;
  syncError: string | null;
  lastSyncedAt: number | null;
  hasDriveClientId: boolean;
  onSignInGoogle: () => void;
  onSignOut: () => void;
  onSyncDrive: () => void;
  onRestoreDrive: () => void;
  onOpenSettings: () => void;
}

export function AccountMenu({
  profile,
  syncStatus,
  syncError,
  lastSyncedAt,
  hasDriveClientId,
  onSignInGoogle,
  onSignOut,
  onSyncDrive,
  onRestoreDrive,
  onOpenSettings,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const isGoogle = profile.mode === 'google';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title={isGoogle ? `${profile.name} (${profile.email || 'Google'})` : 'Account & Google Sync'}
        aria-label="Account menu"
        className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-[#E3E3E3] bg-[#F0F4F9] text-[#1F1F1F] transition-transform hover:scale-105 dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#E3E3E3]"
      >
        {isGoogle && profile.picture ? (
          <img src={profile.picture} referrerPolicy="no-referrer" alt={profile.name} className="h-full w-full object-cover" />
        ) : isGoogle ? (
          <span className="text-xs font-semibold text-[#0B57D0] dark:text-[#A8C7FA]">
            {profile.name.charAt(0).toUpperCase()}
          </span>
        ) : (
          <User className="h-4 w-4" />
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[280px] rounded-2xl border border-[#E3E3E3] bg-white p-3.5 text-sm shadow-2xl dark:border-[#3C4043] dark:bg-[#1E1F20]">
          {/* Header */}
          <div className="mb-3 flex items-center gap-3 border-b border-[#E3E3E3] pb-3 dark:border-[#3C4043]">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#E8F0FE] text-[#0B57D0] dark:bg-[#282A2C] dark:text-[#A8C7FA]">
              {isGoogle && profile.picture ? (
                <img src={profile.picture} referrerPolicy="no-referrer" alt={profile.name} className="h-full w-full object-cover" />
              ) : (
                <User className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                {isGoogle ? profile.name : 'Guest Mode'}
              </div>
              <div className="truncate text-xs text-[#5F6368] dark:text-[#9AA0A6]">
                {isGoogle ? profile.email || 'Connected to Google Drive' : 'Local browser storage'}
              </div>
            </div>
          </div>

          {!isGoogle ? (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  onSignInGoogle();
                  if (!hasDriveClientId) {
                    setOpen(false);
                    onOpenSettings();
                  }
                }}
                disabled={syncStatus === 'syncing'}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0B57D0] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#0842A0] disabled:opacity-60 dark:bg-[#A8C7FA] dark:text-[#062E6F] dark:hover:bg-[#8AB4F8]"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
                  />
                </svg>
                <span>{syncStatus === 'syncing' ? 'Connecting...' : 'Sign in with Google'}</span>
              </button>
              <p className="text-center text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
                Syncs your chats &amp; folders to <code>Jimmy_AI_Backups</code> in your own Google Drive.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={onSyncDrive}
                disabled={syncStatus === 'syncing'}
                className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs hover:bg-black/5 dark:hover:bg-white/5"
              >
                <span className="flex items-center gap-2">
                  <Cloud className="h-4 w-4 text-emerald-500" />
                  <span>{syncStatus === 'syncing' ? 'Syncing...' : 'Sync to Google Drive'}</span>
                </span>
                <RefreshCw className={`h-3.5 w-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={onRestoreDrive}
                disabled={syncStatus === 'syncing'}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs hover:bg-black/5 dark:hover:bg-white/5"
              >
                <CloudDownload className="h-4 w-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
                <span>Restore from Drive</span>
              </button>

              {lastSyncedAt && (
                <div className="px-3 py-1 text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">
                  Last synced: {new Date(lastSyncedAt).toLocaleString()}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  onSignOut();
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
              >
                <LogOut className="h-4 w-4" />
                <span>Sign out (Switch to Guest)</span>
              </button>
            </div>
          )}

          {syncError && (
            <p className="mt-2 rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-500">
              {syncError}
            </p>
          )}

          <div className="mt-2 border-t border-[#E3E3E3] pt-2 dark:border-[#3C4043]">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-xs text-[#5F6368] hover:bg-black/5 dark:text-[#9AA0A6] dark:hover:bg-white/5"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>User Settings &amp; OAuth ID</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
