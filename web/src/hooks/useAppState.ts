import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_BYOK_MODELS,
  DEFAULT_BYOK_SETTINGS,
  GOOGLE_CLIENT_ID,
  type AuthSyncStatus,
  type ByokSettings,
  type ChatSession,
  type DriveBackupPayload,
  type Folder,
  type FolderColor,
  type FolderIcon,
  type Message,
  type ModelDefinition,
  type UserKaggleStatusResponse,
  type UserProfile,
  type WorkerMeResponse,
} from '../types';
import {
  canMergeLocalWithCloud,
  canUploadWorkspaceToDrive,
  getActiveWorkspaceOwner,
  hasLegacyUnscopedStorageKeys,
  isAccountSwitch,
  normalizeAccountEmail,
  normalizeAccountScope,
  quarantineLegacyUnscopedStorage,
  readScopedItem,
  readScopedJson,
  SCOPED_KEY_NAMES,
  setActiveWorkspaceOwner,
  wipeScopeLocalStorage,
  writeScopedItem,
  writeScopedJson,
} from '../services/accountStorage';
import {
  clearLegacyUnscopedDB,
  clearScopeDB,
  loadChatsFromDB,
  loadFoldersFromDB,
  saveChatsToDB,
  saveFoldersToDB,
} from '../services/db';
import {
  computeProactiveRefreshDelayMs,
  deriveAuthSyncStatus,
  isAuthEpochCurrent,
  isGuestModePersisted,
  setGuestModePersisted,
} from '../services/authSyncState';
import {
  clearDriveToken,
  computePayloadContentHash,
  consumeAuthHashFromUrl,
  CrossAccountBlockedError,
  fetchServerAuthStatus,
  getSavedDriveToken,
  getStoredEncryptedSession,
  getTokenExpiresAt,
  GoogleSessionExpiredError,
  logoutServerSession,
  mergeDriveBackups,
  refreshViaServerCookie,
  resetDriveBackupForAccount,
  resetDriveSyncRuntimeState,
  restoreBackupFromDrive,
  setLastSyncedHash,
  signInWithGoogle,
  startServerGoogleLogin,
  syncBackupToDrive,
} from '../services/googleDrive';
import { fetchUserKaggleStatus, fetchWorkerMe } from '../services/workerApi';

const SYNC_DEBOUNCE_MS = 800;

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function loadScopedByokSettings(scope: string): ByokSettings {
  const parsed = readScopedJson<Partial<ByokSettings> | null>(
    scope,
    SCOPED_KEY_NAMES.byokSettings,
    null
  );
  if (!parsed) return { ...DEFAULT_BYOK_SETTINGS, keys: { ...DEFAULT_BYOK_SETTINGS.keys }, kaggleModels: [] };
  return {
    ...DEFAULT_BYOK_SETTINGS,
    ...parsed,
    keys: { ...DEFAULT_BYOK_SETTINGS.keys, ...(parsed.keys || {}) },
    kaggleModels: Array.isArray(parsed.kaggleModels) ? parsed.kaggleModels : [],
  };
}

function hasIncomingAuthHash(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hash || '';
  return h.includes('jimmy_auth=');
}

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export function useAppState() {
  const initialIncomingAuthRef = useRef<boolean>(hasIncomingAuthHash());
  const initialOwner = useMemo(() => {
    // If returning from OAuth redirect, do NOT pre-hydrate previous account's workspace
    if (initialIncomingAuthRef.current) return null;
    const active = getActiveWorkspaceOwner();
    if (active) return active;
    return isGuestModePersisted() ? 'guest' : null;
  }, []);
  const initialScope = useMemo(
    () => (initialOwner ? normalizeAccountScope(initialOwner === 'guest' ? null : initialOwner) : 'guest'),
    [initialOwner]
  );

  const [chats, setChats] = useState<ChatSession[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [dbLoaded, setDbLoaded] = useState(false);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);

  const [googleToken, setGoogleToken] = useState<string | null>(() => getSavedDriveToken());
  const [sessionExpired, setSessionExpired] = useState(false);
  const [workerUser, setWorkerUser] = useState<WorkerMeResponse | null>(null);
  const [userKaggleStatus, setUserKaggleStatus] = useState<UserKaggleStatusResponse | null>(null);
  const lastUserKaggleCheckRef = useRef(0);
  const [isInitializingAuth, setIsInitializingAuth] = useState(true);
  const [serverAuthEnabled, setServerAuthEnabled] = useState(false);
  const [guestOptIn, setGuestOptIn] = useState<boolean>(() => isGuestModePersisted());
  const [tokenExpiresInSec, setTokenExpiresInSec] = useState<number>(3600);

  const [byokSettings, setByokSettings] = useState<ByokSettings>(() =>
    initialOwner ? loadScopedByokSettings(initialScope) : DEFAULT_BYOK_SETTINGS
  );

  const [userProfile, setUserProfile] = useState<UserProfile>(() => {
    if (initialOwner && initialOwner !== 'guest') {
      const stored = readScopedJson<UserProfile | null>(
        initialScope,
        SCOPED_KEY_NAMES.userProfile,
        null
      );
      if (stored && normalizeAccountEmail(stored.email) === initialOwner) {
        return stored;
      }
    }
    return { mode: 'guest', name: 'Guest' };
  });

  const activeScope = useMemo(
    () => normalizeAccountScope(userProfile.mode === 'google' ? userProfile.email : null),
    [userProfile.mode, userProfile.email]
  );

  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncRevision, setSyncRevision] = useState(0);
  const [deletedChatIds, setDeletedChatIds] = useState<Record<string, number>>(() =>
    initialOwner
      ? readScopedJson<Record<string, number>>(initialScope, SCOPED_KEY_NAMES.deletedChats, {})
      : {}
  );
  const [deletedFolderIds, setDeletedFolderIds] = useState<Record<string, number>>(() =>
    initialOwner
      ? readScopedJson<Record<string, number>>(initialScope, SCOPED_KEY_NAMES.deletedFolders, {})
      : {}
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(() => {
    if (!initialOwner) return null;
    const raw = readScopedItem(initialScope, SCOPED_KEY_NAMES.lastSyncAt);
    return raw ? Number(raw) : null;
  });

  const latestStateRef = useRef({
    chats,
    folders,
    byokSettings,
    deletedChatIds,
    deletedFolderIds,
  });
  latestStateRef.current = {
    chats,
    folders,
    byokSettings,
    deletedChatIds,
    deletedFolderIds,
  };

  const userProfileRef = useRef<UserProfile>(userProfile);
  userProfileRef.current = userProfile;

  // Normalized email of the currently loaded in-memory workspace, 'guest', or null
  const workspaceOwnerRef = useRef<string | null>(initialOwner);
  const isSwitchingAccountRef = useRef(false);

  const startupSyncAttemptedRef = useRef(false);
  const hashCapturedRef = useRef(false);
  const capturedHashSessionRef = useRef<string | null>(null);
  const capturedHashErrorRef = useRef<string | null>(null);
  const isApplyingCloudStateRef = useRef(false);
  const hasHydratedCloudRef = useRef(false);
  const pendingSyncTimerRef = useRef<number | null>(null);
  const hasPendingSyncRef = useRef(false);
  const authEpochRef = useRef(0);
  const isSigningOutRef = useRef(false);

  // Immediately strip `#jimmy_auth=...` or `#auth_error=...` from the URL bar on boot
  useEffect(() => {
    if (hashCapturedRef.current) return;
    hashCapturedRef.current = true;
    const { sessionBlob, authError } = consumeAuthHashFromUrl();
    if (sessionBlob) {
      capturedHashSessionRef.current = sessionBlob;
      setSessionExpired(false);
      setSyncError(null);
    }
    if (authError) {
      capturedHashErrorRef.current = authError;
      setSyncError(`Google sign-in error: ${authError}`);
    }
  }, []);

  const markDirty = useCallback(() => {
    if (isApplyingCloudStateRef.current || isSwitchingAccountRef.current) return;
    setSyncRevision((r) => r + 1);
  }, []);

  const recordSyncSuccess = useCallback((ts: number, scopeOverride?: string) => {
    const scope =
      scopeOverride ||
      normalizeAccountScope(
        userProfileRef.current.mode === 'google' ? userProfileRef.current.email : null
      );
    setLastSyncedAt(ts);
    setSyncStatus('synced');
    setSyncError(null);
    setSessionExpired(false);
    writeScopedItem(scope, SCOPED_KEY_NAMES.lastSyncAt, String(ts));
  }, []);

  const recordSyncFailure = useCallback((err: unknown, fallback: string) => {
    if (err instanceof CrossAccountBlockedError) {
      // Hard firewall blocked a stale/cross-account upload; do not surface as Drive error
      return;
    }
    if (err instanceof GoogleSessionExpiredError) {
      setSessionExpired(true);
    }
    setSyncStatus('error');
    setSyncError(err instanceof Error ? err.message : fallback);
  }, []);

  // Persist tombstones strictly to the active account's scoped localStorage
  useEffect(() => {
    if (!dbLoaded || isSwitchingAccountRef.current || isSigningOutRef.current) return;
    if (!workspaceOwnerRef.current) return;
    writeScopedJson(activeScope, SCOPED_KEY_NAMES.deletedChats, deletedChatIds);
  }, [deletedChatIds, activeScope, dbLoaded]);

  useEffect(() => {
    if (!dbLoaded || isSwitchingAccountRef.current || isSigningOutRef.current) return;
    if (!workspaceOwnerRef.current) return;
    writeScopedJson(activeScope, SCOPED_KEY_NAMES.deletedFolders, deletedFolderIds);
  }, [deletedFolderIds, activeScope, dbLoaded]);

  // Load chats & folders strictly from the initial scope's IndexedDB on mount
  useEffect(() => {
    let active = true;
    // If returning from OAuth redirect, skip pre-loading previous account's DB;
    // startup bootstrap will authenticate first, purge any mismatch, and hydrate cleanly.
    if (initialIncomingAuthRef.current || !initialOwner) {
      setDbLoaded(true);
      return () => {
        active = false;
      };
    }

    Promise.all([loadChatsFromDB(initialScope), loadFoldersFromDB(initialScope)]).then(
      ([dbChats, dbFolders]) => {
        if (!active) return;
        isApplyingCloudStateRef.current = true;
        setChats(dbChats);
        setFolders(dbFolders);
        latestStateRef.current = {
          ...latestStateRef.current,
          chats: dbChats,
          folders: dbFolders,
        };
        setDbLoaded(true);
        queueMicrotask(() => {
          isApplyingCloudStateRef.current = false;
        });
      }
    );
    return () => {
      active = false;
    };
  }, [initialOwner, initialScope]);

  // Persist chats & folders strictly to the active account's scoped IndexedDB
  useEffect(() => {
    if (!dbLoaded || isSwitchingAccountRef.current || isSigningOutRef.current) return;
    if (!workspaceOwnerRef.current) return;
    const expectedScope = normalizeAccountScope(
      workspaceOwnerRef.current === 'guest' ? null : workspaceOwnerRef.current
    );
    if (expectedScope !== activeScope) return;
    void saveChatsToDB(chats, activeScope);
  }, [chats, dbLoaded, activeScope]);

  useEffect(() => {
    if (!dbLoaded || isSwitchingAccountRef.current || isSigningOutRef.current) return;
    if (!workspaceOwnerRef.current) return;
    const expectedScope = normalizeAccountScope(
      workspaceOwnerRef.current === 'guest' ? null : workspaceOwnerRef.current
    );
    if (expectedScope !== activeScope) return;
    void saveFoldersToDB(folders, activeScope);
  }, [folders, dbLoaded, activeScope]);

  useEffect(() => {
    if (!dbLoaded || isSwitchingAccountRef.current || isSigningOutRef.current) return;
    if (!workspaceOwnerRef.current) return;
    writeScopedJson(activeScope, SCOPED_KEY_NAMES.byokSettings, byokSettings);
  }, [byokSettings, activeScope, dbLoaded]);

  useEffect(() => {
    if (isSwitchingAccountRef.current || isSigningOutRef.current) return;
    if (userProfile.mode === 'google' && normalizeAccountEmail(userProfile.email)) {
      const scope = normalizeAccountScope(userProfile.email);
      writeScopedJson(scope, SCOPED_KEY_NAMES.userProfile, userProfile);
    }
  }, [userProfile]);

  /**
   * Transitions the local workspace to `nextEmail` (Google account) with strict isolation:
   * - Detects direct account switch (`prevOwner !== nextEmail`)
   * - Cancels pending sync timers and resets Drive runtime caches
   * - Purges in-memory workspace + previous account's local IndexedDB/localStorage cache
   * - Quarantines any legacy unscoped storage keys/DB so they can NEVER bleed into Account B
   * - Loads ONLY `nextEmail`'s own scoped local cache (if any)
   */
  const prepareAuthenticatedWorkspace = useCallback(
    async (nextEmailRaw: string): Promise<{ email: string; localMatchesOwner: boolean }> => {
      const nextEmail = normalizeAccountEmail(nextEmailRaw);
      if (!nextEmail) {
        return { email: '', localMatchesOwner: false };
      }

      const nextScope = normalizeAccountScope(nextEmail);
      const prevOwner = workspaceOwnerRef.current || getActiveWorkspaceOwner();
      const hadLegacyKeys = hasLegacyUnscopedStorageKeys();
      const switched = isAccountSwitch(prevOwner, nextEmail) || prevOwner !== nextEmail;

      isSwitchingAccountRef.current = true;
      try {
        if (pendingSyncTimerRef.current !== null) {
          window.clearTimeout(pendingSyncTimerRef.current);
          pendingSyncTimerRef.current = null;
        }
        hasPendingSyncRef.current = false;

        if (switched || hadLegacyKeys) {
          hasHydratedCloudRef.current = false;
          setSyncRevision(0);

          const prevScope =
            prevOwner && prevOwner !== 'guest'
              ? normalizeAccountScope(prevOwner)
              : undefined;
          resetDriveSyncRuntimeState(prevScope);

          // Immediately wipe in-memory workspace so Account A never flashes or merges into Account B
          isApplyingCloudStateRef.current = true;
          setChats([]);
          setFolders([]);
          setActiveChatId(null);
          setDeletedChatIds({});
          setDeletedFolderIds({});
          setLastSyncedAt(null);
          const nextByok = loadScopedByokSettings(nextScope);
          setByokSettings(nextByok);
          latestStateRef.current = {
            chats: [],
            folders: [],
            byokSettings: nextByok,
            deletedChatIds: {},
            deletedFolderIds: {},
          };

          // Wipe previous Google account's local cache (its Drive backup remains intact)
          if (prevOwner && prevOwner !== 'guest' && prevOwner !== nextEmail) {
            const oldScope = normalizeAccountScope(prevOwner);
            wipeScopeLocalStorage(oldScope);
            await clearScopeDB(oldScope);
          }

          // Quarantine legacy unscoped keys & legacy `jimmy_ai_db` so pre-isolation data NEVER leaks
          quarantineLegacyUnscopedStorage();
          await clearLegacyUnscopedDB();

          // Load ONLY nextEmail's own scoped local cache (empty on fresh login/switch)
          const [scopedChats, scopedFolders] = await Promise.all([
            loadChatsFromDB(nextScope),
            loadFoldersFromDB(nextScope),
          ]);
          const scopedDeletedChats = readScopedJson<Record<string, number>>(
            nextScope,
            SCOPED_KEY_NAMES.deletedChats,
            {}
          );
          const scopedDeletedFolders = readScopedJson<Record<string, number>>(
            nextScope,
            SCOPED_KEY_NAMES.deletedFolders,
            {}
          );
          const scopedLastSyncRaw = readScopedItem(nextScope, SCOPED_KEY_NAMES.lastSyncAt);

          setChats(scopedChats);
          setFolders(scopedFolders);
          setDeletedChatIds(scopedDeletedChats);
          setDeletedFolderIds(scopedDeletedFolders);
          setLastSyncedAt(scopedLastSyncRaw ? Number(scopedLastSyncRaw) : null);
          latestStateRef.current = {
            chats: scopedChats,
            folders: scopedFolders,
            byokSettings: nextByok,
            deletedChatIds: scopedDeletedChats,
            deletedFolderIds: scopedDeletedFolders,
          };

          workspaceOwnerRef.current = nextEmail;
          setActiveWorkspaceOwner(nextEmail);
          queueMicrotask(() => {
            isApplyingCloudStateRef.current = false;
          });

          // Only allow local merge if this exact account already had its own scoped data
          // and we did NOT just switch from a different account/guest
          const localMatchesOwner =
            !switched &&
            !hadLegacyKeys &&
            canMergeLocalWithCloud({ localOwner: nextEmail, targetOwner: nextEmail });
          return { email: nextEmail, localMatchesOwner };
        }

        workspaceOwnerRef.current = nextEmail;
        setActiveWorkspaceOwner(nextEmail);
        return {
          email: nextEmail,
          localMatchesOwner: canMergeLocalWithCloud({
            localOwner: prevOwner,
            targetOwner: nextEmail,
            hasLegacyUnscopedData: hadLegacyKeys,
          }),
        };
      } finally {
        isSwitchingAccountRef.current = false;
      }
    },
    []
  );

  const refreshWorkerUser = useCallback(async (tokenOverride?: string) => {
    const epoch = authEpochRef.current;
    const tok = tokenOverride || getSavedDriveToken();
    if (!tok) {
      if (isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) {
        setWorkerUser(null);
      }
      return null;
    }
    try {
      const me = await fetchWorkerMe(tok);
      if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) {
        return null;
      }
      setWorkerUser(me);
      setUserProfile((prev) => ({
        mode: 'google',
        name:
          prev.mode === 'google' &&
          prev.name &&
          prev.name !== prev.email?.split('@')[0] &&
          me.name === me.email?.split('@')[0]
            ? prev.name
            : me.name || prev.name,
        email: me.email || prev.email,
        picture: me.picture || (prev.mode === 'google' ? prev.picture : undefined),
      }));
      return me;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    const onRefreshed = (e: Event) => {
      if (isSigningOutRef.current) return;
      const detail = (e as CustomEvent<{ token?: string }>).detail;
      if (detail?.token) {
        setGoogleToken(detail.token);
        setSessionExpired(false);
      }
    };
    const onExpired = () => {
      if (isSigningOutRef.current || !getSavedDriveToken()) return;
      setSessionExpired(true);
    };
    window.addEventListener('jimmy:google-token-refreshed', onRefreshed);
    window.addEventListener('jimmy:google-session-expired', onExpired);
    return () => {
      window.removeEventListener('jimmy:google-token-refreshed', onRefreshed);
      window.removeEventListener('jimmy:google-session-expired', onExpired);
    };
  }, []);

  // Proactive silent refresh at (expires_in - 300s) and on tab wake (visibilitychange)
  useEffect(() => {
    const hasHeaderSession = Boolean(getStoredEncryptedSession());
    if (!googleToken || !GOOGLE_CLIENT_ID || (!serverAuthEnabled && !hasHeaderSession)) return;
    const epoch = authEpochRef.current;

    const triggerSilentRefresh = () => {
      if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
      void refreshViaServerCookie()
        .then((res) => {
          if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
          if (res?.access_token) {
            const refreshedEmail = normalizeAccountEmail(res.user?.email);
            const currentEmail = normalizeAccountEmail(userProfileRef.current.email);
            // If silent refresh returned a different user (e.g. another tab switched accounts),
            // do NOT silently apply their token onto Account A's in-memory workspace!
            if (refreshedEmail && currentEmail && refreshedEmail !== currentEmail) {
              setSessionExpired(true);
              return;
            }
            setGoogleToken(res.access_token);
            setTokenExpiresInSec(res.expires_in);
            setSessionExpired(false);
          }
        })
        .catch(() => {
          // Handled by jimmy:google-session-expired event if revoked
        });
    };

    const delayMs = computeProactiveRefreshDelayMs(tokenExpiresInSec);
    const timer = window.setTimeout(triggerSilentRefresh, delayMs);

    const onWake = () => {
      if (document.visibilityState !== 'visible') return;
      const exp = getTokenExpiresAt();
      if (!exp || Date.now() >= exp - 120_000) {
        triggerSilentRefresh();
      }
    };
    document.addEventListener('visibilitychange', onWake);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [googleToken, serverAuthEnabled, tokenExpiresInSec]);

  const refreshUserKaggleStatus = useCallback(async (tokenOverride?: string, force = false) => {
    const epoch = authEpochRef.current;
    const tok = tokenOverride || getSavedDriveToken();
    if (!tok) {
      if (isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) {
        setUserKaggleStatus(null);
      }
      return null;
    }
    const now = Date.now();
    if (!force && now - lastUserKaggleCheckRef.current < 15_000) {
      return null;
    }
    lastUserKaggleCheckRef.current = now;
    try {
      const st = await fetchUserKaggleStatus(tok);
      if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) {
        return null;
      }
      setUserKaggleStatus(st);
      return st;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (googleToken) {
      void refreshWorkerUser(googleToken);
      void refreshUserKaggleStatus(googleToken, true);
    } else {
      setUserKaggleStatus(null);
    }
  }, [googleToken, refreshWorkerUser, refreshUserKaggleStatus]);

  // Read-only throttled refresh when returning to the tab (ZERO KV writes)
  useEffect(() => {
    if (!googleToken) return;
    const onWake = () => {
      if (document.visibilityState === 'visible') {
        void refreshUserKaggleStatus(googleToken, false);
      }
    };
    document.addEventListener('visibilitychange', onWake);
    return () => document.removeEventListener('visibilitychange', onWake);
  }, [googleToken, refreshUserKaggleStatus]);

  const activeChat = chats.find((c) => c.id === activeChatId) || null;

  const personalKaggleModels: ModelDefinition[] = useMemo(() => {
    if (!userKaggleStatus?.connected || !userKaggleStatus.tunnelUrl) return [];
    const ids = Array.from(
      new Set(
        [
          ...(userKaggleStatus.activeModel ? [userKaggleStatus.activeModel] : []),
          ...(Array.isArray(userKaggleStatus.models) ? userKaggleStatus.models : []),
        ].filter(Boolean)
      )
    );
    return ids.map((id) => {
      const lower = id.toLowerCase();
      const isQwen38 = lower.includes('qwen3.8-abliterated');
      const isCoder30 = lower.includes('qwen3-coder-abliterated');
      const name = isQwen38
        ? 'Qwen 3.8 27B (My GPU)'
        : isCoder30
          ? 'Qwen3-Coder 30B (My GPU)'
          : `${id.split('/').pop() || id} (My GPU)`;
      const badges = isQwen38
        ? (['Reasoning', 'Code', 'Vision', 'Uncensored'] as const)
        : isCoder30
          ? (['Fast', 'Code', 'Uncensored'] as const)
          : (['Code', 'Uncensored'] as const);
      return {
        id,
        name,
        provider: 'kaggle' as const,
        badges: [...badges],
        enabled: true,
        source: 'user_kaggle' as const,
      };
    });
  }, [userKaggleStatus]);

  const availableModels: ModelDefinition[] = useMemo(() => {
    const adminModels: ModelDefinition[] =
      workerUser?.approved && !byokSettings.useByokMode
        ? workerUser.models.map((m) => ({ ...m, source: 'admin' as const }))
        : [];

    if (adminModels.length > 0 && !byokSettings.useByokMode) {
      return [...personalKaggleModels, ...adminModels, ...byokSettings.kaggleModels];
    }

    const configuredByok = DEFAULT_BYOK_MODELS.filter((m) => {
      if (m.provider === 'gemini') return Boolean(byokSettings.keys.gemini.trim());
      if (m.provider === 'groq') return Boolean(byokSettings.keys.groq.trim());
      if (m.provider === 'nvidia') return Boolean(byokSettings.keys.nvidia.trim());
      if (m.provider === 'grok') return Boolean(byokSettings.keys.grok.trim());
      if (m.provider === 'openrouter') return Boolean(byokSettings.keys.openrouter.trim());
      return false;
    });

    return [...personalKaggleModels, ...configuredByok, ...byokSettings.kaggleModels];
  }, [
    workerUser,
    personalKaggleModels,
    byokSettings.useByokMode,
    byokSettings.kaggleModels,
    byokSettings.keys,
  ]);

  const startNewChat = useCallback(
    (folderId: string | null = null) => {
      if (folderId) {
        const id = generateId();
        const now = Date.now();
        setChats((prev) => [
          { id, title: 'New chat', folderId, messages: [], createdAt: now, updatedAt: now },
          ...prev,
        ]);
        setActiveChatId(id);
        markDirty();
      } else {
        setActiveChatId(null);
      }
    },
    [markDirty]
  );

  const ensureChatAndAddMessage = useCallback(
    (message: Message, targetChatId?: string | null): string => {
      const id = targetChatId || generateId();
      setChats((prev) => {
        const existing = prev.find((c) => c.id === id);
        if (existing) {
          const isFirstUser = existing.messages.length === 0 && message.role === 'user';
          const newTitle = isFirstUser
            ? message.content.trim().slice(0, 44) || 'New chat'
            : existing.title;
          return prev.map((c) =>
            c.id === id
              ? { ...c, title: newTitle, messages: [...c.messages, message], updatedAt: Date.now() }
              : c
          );
        }
        const now = Date.now();
        return [
          {
            id,
            title:
              message.role === 'user'
                ? message.content.trim().slice(0, 44) || 'New chat'
                : 'New chat',
            folderId: null,
            messages: [message],
            createdAt: now,
            updatedAt: now,
          },
          ...prev,
        ];
      });
      setActiveChatId(id);
      markDirty();
      return id;
    },
    [markDirty]
  );

  const updateMessage = useCallback(
    (chatId: string, messageId: string, updater: (msg: Message) => Message) => {
      setChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? {
                ...c,
                messages: c.messages.map((m) => (m.id === messageId ? updater(m) : m)),
                updatedAt: Date.now(),
              }
            : c
        )
      );
      markDirty();
    },
    [markDirty]
  );

  const replaceMessagesFrom = useCallback(
    (chatId: string, fromMessageId: string, newMessages: Message[]) => {
      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId) return c;
          const idx = c.messages.findIndex((m) => m.id === fromMessageId);
          const prefix = idx === -1 ? c.messages : c.messages.slice(0, idx);
          return { ...c, messages: [...prefix, ...newMessages], updatedAt: Date.now() };
        })
      );
      markDirty();
    },
    [markDirty]
  );

  const renameChat = useCallback(
    (chatId: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      setChats((prev) =>
        prev.map((c) => (c.id === chatId ? { ...c, title: trimmed, updatedAt: Date.now() } : c))
      );
      markDirty();
    },
    [markDirty]
  );

  const moveChatToFolder = useCallback(
    (chatId: string, folderId: string | null) => {
      setChats((prev) =>
        prev.map((c) => (c.id === chatId ? { ...c, folderId, updatedAt: Date.now() } : c))
      );
      markDirty();
    },
    [markDirty]
  );

  const togglePinChat = useCallback(
    (chatId: string) => {
      setChats((prev) =>
        prev.map((c) =>
          c.id === chatId ? { ...c, pinned: !c.pinned, updatedAt: Date.now() } : c
        )
      );
      markDirty();
    },
    [markDirty]
  );

  const deleteChat = useCallback(
    (chatId: string) => {
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      setDeletedChatIds((prev) => ({ ...prev, [chatId]: Date.now() }));
      setActiveChatId((curr) => (curr === chatId ? null : curr));
      markDirty();
    },
    [markDirty]
  );

  const clearAllChats = useCallback(() => {
    const now = Date.now();
    const snapshot = latestStateRef.current;
    if (snapshot.chats.length > 0) {
      setDeletedChatIds((prev) => {
        const next = { ...prev };
        for (const c of snapshot.chats) next[c.id] = now;
        return next;
      });
    }
    if (snapshot.folders.length > 0) {
      setDeletedFolderIds((prev) => {
        const next = { ...prev };
        for (const f of snapshot.folders) next[f.id] = now;
        return next;
      });
    }
    setChats([]);
    setFolders([]);
    setActiveChatId(null);
    markDirty();
  }, [markDirty]);

  const createFolder = useCallback(
    (name: string, color: FolderColor, icon: FolderIcon) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const now = Date.now();
      setFolders((prev) => [
        ...prev,
        {
          id: generateId(),
          name: trimmed,
          color,
          icon,
          collapsed: false,
          createdAt: now,
          updatedAt: now,
        },
      ]);
      markDirty();
    },
    [markDirty]
  );

  const renameFolder = useCallback(
    (folderId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      setFolders((prev) =>
        prev.map((f) => (f.id === folderId ? { ...f, name: trimmed, updatedAt: Date.now() } : f))
      );
      markDirty();
    },
    [markDirty]
  );

  const toggleFolderCollapsed = useCallback(
    (folderId: string) => {
      setFolders((prev) =>
        prev.map((f) =>
          f.id === folderId ? { ...f, collapsed: !f.collapsed, updatedAt: Date.now() } : f
        )
      );
      markDirty();
    },
    [markDirty]
  );

  const deleteFolder = useCallback(
    (folderId: string) => {
      setFolders((prev) => prev.filter((f) => f.id !== folderId));
      setDeletedFolderIds((prev) => ({ ...prev, [folderId]: Date.now() }));
      setChats((prev) =>
        prev.map((c) =>
          c.folderId === folderId ? { ...c, folderId: null, updatedAt: Date.now() } : c
        )
      );
      markDirty();
    },
    [markDirty]
  );

  const buildCurrentPayload = useCallback((ownerEmailOverride?: string | null): DriveBackupPayload => {
    const snapshot = latestStateRef.current;
    const owner = normalizeAccountEmail(
      ownerEmailOverride !== undefined ? ownerEmailOverride : userProfileRef.current.email
    );
    return {
      version: 2,
      exportedAt: Date.now(),
      ...(owner ? { ownerEmail: owner } : {}),
      chats: snapshot.chats,
      folders: snapshot.folders,
      byokSettings: snapshot.byokSettings,
      deletedChatIds: snapshot.deletedChatIds,
      deletedFolderIds: snapshot.deletedFolderIds,
    };
  }, []);

  const fetchAndMergeFromDrive = useCallback(
    async (
      interactive = false,
      options?: { targetEmail?: string | null; forceCloudOnly?: boolean }
    ) => {
      const epoch = authEpochRef.current;
      const authenticatedEmail = normalizeAccountEmail(
        options?.targetEmail || userProfileRef.current.email
      );
      if (!authenticatedEmail) {
        return;
      }
      const targetScope = normalizeAccountScope(authenticatedEmail);

      setSyncStatus('syncing');
      setSyncError(null);
      try {
        // HARD Owner-Mismatch Firewall before merging local data with cloud data
        const allowLocalMerge =
          !options?.forceCloudOnly &&
          canMergeLocalWithCloud({
            localOwner: workspaceOwnerRef.current,
            targetOwner: authenticatedEmail,
            hasLegacyUnscopedData: hasLegacyUnscopedStorageKeys(),
          });

        const cleanEmptyLocal: DriveBackupPayload = {
          version: 2,
          exportedAt: Date.now(),
          ownerEmail: authenticatedEmail,
          chats: [],
          folders: [],
          byokSettings: loadScopedByokSettings(targetScope),
          deletedChatIds: {},
          deletedFolderIds: {},
        };

        if (!allowLocalMerge) {
          // ABORT merge of local data: clear in-memory chats/folders and switch exclusively to authenticatedEmail
          isApplyingCloudStateRef.current = true;
          setChats([]);
          setFolders([]);
          setActiveChatId(null);
          setDeletedChatIds({});
          setDeletedFolderIds({});
          latestStateRef.current = {
            ...latestStateRef.current,
            chats: [],
            folders: [],
            deletedChatIds: {},
            deletedFolderIds: {},
          };
          workspaceOwnerRef.current = authenticatedEmail;
          setActiveWorkspaceOwner(authenticatedEmail);
          queueMicrotask(() => {
            isApplyingCloudStateRef.current = false;
          });
        }

        const localPayload = allowLocalMerge
          ? buildCurrentPayload(authenticatedEmail)
          : cleanEmptyLocal;

        const remote = await restoreBackupFromDrive(
          GOOGLE_CLIENT_ID,
          allowLocalMerge ? localPayload : undefined,
          {
            interactive,
            expectedOwnerEmail: authenticatedEmail,
            localOwnerEmail: allowLocalMerge ? workspaceOwnerRef.current : null,
            allowSeedFromLocal: allowLocalMerge,
            authEpoch: epoch,
            getCurrentAuthEpoch: () => authEpochRef.current,
            isSigningOut: () => isSigningOutRef.current,
          }
        );

        if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
        if (
          userProfileRef.current.mode === 'google' &&
          userProfileRef.current.email &&
          normalizeAccountEmail(userProfileRef.current.email) !== authenticatedEmail
        ) {
          return;
        }

        const { merged, needsUpload } = mergeDriveBackups(localPayload, remote);
        const stampedMerged: DriveBackupPayload = {
          ...merged,
          ownerEmail: authenticatedEmail,
        };

        workspaceOwnerRef.current = authenticatedEmail;
        setActiveWorkspaceOwner(authenticatedEmail);

        isApplyingCloudStateRef.current = true;
        setChats(stampedMerged.chats);
        setFolders(stampedMerged.folders);
        setByokSettings(stampedMerged.byokSettings);
        setDeletedChatIds(stampedMerged.deletedChatIds || {});
        setDeletedFolderIds(stampedMerged.deletedFolderIds || {});
        latestStateRef.current = {
          chats: stampedMerged.chats,
          folders: stampedMerged.folders,
          byokSettings: stampedMerged.byokSettings,
          deletedChatIds: stampedMerged.deletedChatIds || {},
          deletedFolderIds: stampedMerged.deletedFolderIds || {},
        };
        queueMicrotask(() => {
          isApplyingCloudStateRef.current = false;
        });

        hasHydratedCloudRef.current = true;

        let ts: number;
        if (
          needsUpload &&
          canUploadWorkspaceToDrive({
            workspaceOwner: workspaceOwnerRef.current,
            authenticatedEmail,
            authEpoch: epoch,
            activeEpoch: authEpochRef.current,
            isSigningOut: isSigningOutRef.current,
          })
        ) {
          ts = await syncBackupToDrive(GOOGLE_CLIENT_ID, stampedMerged, {
            interactive,
            force: true,
            expectedOwnerEmail: authenticatedEmail,
            workspaceOwner: workspaceOwnerRef.current,
            authEpoch: epoch,
            getCurrentAuthEpoch: () => authEpochRef.current,
            isSigningOut: () => isSigningOutRef.current,
          });
        } else {
          setLastSyncedHash(computePayloadContentHash(stampedMerged), targetScope);
          ts = Date.now();
        }
        if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
        recordSyncSuccess(ts, targetScope);
      } catch (err) {
        isApplyingCloudStateRef.current = false;
        if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
        recordSyncFailure(err, 'Google Drive restore failed.');
      }
    },
    [buildCurrentPayload, recordSyncFailure, recordSyncSuccess]
  );

  const pushCurrentStateToDrive = useCallback(
    async (options?: { interactive?: boolean; force?: boolean }) => {
      const epoch = authEpochRef.current;
      const authenticatedEmail = normalizeAccountEmail(userProfileRef.current.email);
      if (
        !canUploadWorkspaceToDrive({
          workspaceOwner: workspaceOwnerRef.current,
          authenticatedEmail,
          authEpoch: epoch,
          activeEpoch: authEpochRef.current,
          isSigningOut: isSigningOutRef.current,
        })
      ) {
        return;
      }

      const payload = buildCurrentPayload(authenticatedEmail);
      const isLocalEmpty =
        payload.chats.length === 0 &&
        payload.folders.length === 0 &&
        Object.keys(payload.deletedChatIds || {}).length === 0 &&
        Object.keys(payload.deletedFolderIds || {}).length === 0;

      // Never allow empty local state to overwrite non-empty cloud backups before initial cloud fetch
      if (!hasHydratedCloudRef.current && isLocalEmpty) {
        await fetchAndMergeFromDrive(options?.interactive ?? false, {
          targetEmail: authenticatedEmail,
        });
        return;
      }

      const targetScope = normalizeAccountScope(authenticatedEmail);
      setSyncStatus('syncing');
      setSyncError(null);
      try {
        const ts = await syncBackupToDrive(GOOGLE_CLIENT_ID, payload, {
          ...options,
          expectedOwnerEmail: authenticatedEmail,
          workspaceOwner: workspaceOwnerRef.current,
          authEpoch: epoch,
          getCurrentAuthEpoch: () => authEpochRef.current,
          isSigningOut: () => isSigningOutRef.current,
        });
        if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
        recordSyncSuccess(ts, targetScope);
      } catch (err) {
        if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
        recordSyncFailure(err, 'Google Drive sync failed.');
      }
    },
    [buildCurrentPayload, fetchAndMergeFromDrive, recordSyncFailure, recordSyncSuccess]
  );

  // Startup session bootstrap: runs ONCE when dbLoaded becomes true.
  // NEVER re-runs when userProfile.mode changes (fixes 1st-click Sign Out race!).
  useEffect(() => {
    if (!dbLoaded) return;
    if (startupSyncAttemptedRef.current) return;
    startupSyncAttemptedRef.current = true;
    const epoch = authEpochRef.current;

    void (async () => {
      try {
        const hadHashSession = Boolean(capturedHashSessionRef.current);
        const hasStoredSession = Boolean(getStoredEncryptedSession());
        const srvEnabled = await fetchServerAuthStatus();
        if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
        setServerAuthEnabled(srvEnabled || hadHashSession || hasStoredSession);

        if (srvEnabled || hadHashSession || hasStoredSession) {
          const refreshed = await refreshViaServerCookie().catch((err) => {
            if (
              err instanceof GoogleSessionExpiredError &&
              isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)
            ) {
              setSessionExpired(true);
            }
            return null;
          });
          if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
          if (refreshed?.access_token) {
            const nextEmail = normalizeAccountEmail(refreshed.user?.email);
            const prep = nextEmail
              ? await prepareAuthenticatedWorkspace(nextEmail)
              : { email: '', localMatchesOwner: false };
            if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;

            setServerAuthEnabled(true);
            setGoogleToken(refreshed.access_token);
            setTokenExpiresInSec(refreshed.expires_in);
            setUserProfile(refreshed.user);
            userProfileRef.current = refreshed.user;
            setSessionExpired(false);
            setSyncError(null);
            setIsInitializingAuth(false);

            await Promise.all([
              refreshWorkerUser(refreshed.access_token),
              prep.email
                ? fetchAndMergeFromDrive(false, {
                    targetEmail: prep.email,
                    forceCloudOnly: !prep.localMatchesOwner,
                  })
                : Promise.resolve(),
            ]);
            return;
          }
        }

        // Fallback: if user already had a valid in-session GIS token
        const saved = getSavedDriveToken();
        if (saved && userProfileRef.current.mode === 'google' && userProfileRef.current.email) {
          const prep = await prepareAuthenticatedWorkspace(userProfileRef.current.email);
          if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
          setGoogleToken(saved);
          setSessionExpired(false);
          setIsInitializingAuth(false);
          await fetchAndMergeFromDrive(false, {
            targetEmail: prep.email,
            forceCloudOnly: !prep.localMatchesOwner,
          });
          return;
        }

        if (userProfileRef.current.mode === 'google' && !saved) {
          setSessionExpired(true);
        }
      } catch (err) {
        if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
        recordSyncFailure(err, 'Google session expired — please reconnect Google.');
      } finally {
        if (isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) {
          setIsInitializingAuth(false);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbLoaded]);

  // Automatic 800ms debounced background sync on chat/folder mutations
  useEffect(() => {
    if (!dbLoaded || userProfile.mode !== 'google' || syncRevision === 0 || !GOOGLE_CLIENT_ID) {
      return;
    }
    if (!hasHydratedCloudRef.current || isSwitchingAccountRef.current || isSigningOutRef.current) {
      return;
    }
    hasPendingSyncRef.current = true;
    const timer = window.setTimeout(() => {
      pendingSyncTimerRef.current = null;
      hasPendingSyncRef.current = false;
      void pushCurrentStateToDrive({ interactive: false });
    }, SYNC_DEBOUNCE_MS);
    pendingSyncTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (pendingSyncTimerRef.current === timer) {
        pendingSyncTimerRef.current = null;
      }
    };
  }, [dbLoaded, userProfile.mode, syncRevision, pushCurrentStateToDrive]);

  // Flush pending debounced sync immediately on tab hide / page unload
  useEffect(() => {
    if (userProfile.mode !== 'google' || !GOOGLE_CLIENT_ID) return;
    const flushPending = () => {
      if (
        !hasPendingSyncRef.current ||
        !hasHydratedCloudRef.current ||
        isSwitchingAccountRef.current ||
        isSigningOutRef.current
      ) {
        return;
      }
      if (pendingSyncTimerRef.current !== null) {
        window.clearTimeout(pendingSyncTimerRef.current);
        pendingSyncTimerRef.current = null;
      }
      hasPendingSyncRef.current = false;
      void pushCurrentStateToDrive({ interactive: false });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPending();
      }
    };
    window.addEventListener('pagehide', flushPending);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushPending);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [userProfile.mode, pushCurrentStateToDrive]);

  const handleContinueAsGuest = useCallback(() => {
    setGuestModePersisted(true);
    setGuestOptIn(true);
    workspaceOwnerRef.current = 'guest';
    setActiveWorkspaceOwner('guest');
    setUserProfile({ mode: 'guest', name: 'Guest' });
    userProfileRef.current = { mode: 'guest', name: 'Guest' };
    // Load strictly Guest's own scoped IndexedDB
    void Promise.all([loadChatsFromDB('guest'), loadFoldersFromDB('guest')]).then(
      ([guestChats, guestFolders]) => {
        isApplyingCloudStateRef.current = true;
        setChats(guestChats);
        setFolders(guestFolders);
        setDeletedChatIds(readScopedJson<Record<string, number>>('guest', SCOPED_KEY_NAMES.deletedChats, {}));
        setDeletedFolderIds(readScopedJson<Record<string, number>>('guest', SCOPED_KEY_NAMES.deletedFolders, {}));
        setByokSettings(loadScopedByokSettings('guest'));
        latestStateRef.current = {
          ...latestStateRef.current,
          chats: guestChats,
          folders: guestFolders,
        };
        queueMicrotask(() => {
          isApplyingCloudStateRef.current = false;
        });
      }
    );
  }, []);

  const handleSignInGoogle = useCallback(
    async (options?: { reconsent?: boolean }) => {
      setSyncError(null);
      const srvEnabled = await fetchServerAuthStatus(true);
      setServerAuthEnabled(srvEnabled);
      if (srvEnabled) {
        startServerGoogleLogin(Boolean(options?.reconsent));
        return;
      }

      setSyncStatus('syncing');
      try {
        const { token, profile } = await signInWithGoogle(GOOGLE_CLIENT_ID);
        const prep = profile.email
          ? await prepareAuthenticatedWorkspace(profile.email)
          : { email: '', localMatchesOwner: false };
        setGoogleToken(token);
        setSessionExpired(false);
        setUserProfile(profile);
        userProfileRef.current = profile;
        startupSyncAttemptedRef.current = true;
        await Promise.all([
          refreshWorkerUser(token),
          prep.email
            ? fetchAndMergeFromDrive(false, {
                targetEmail: prep.email,
                forceCloudOnly: !prep.localMatchesOwner,
              })
            : Promise.resolve(),
        ]);
      } catch (err) {
        recordSyncFailure(err, 'Google Sign-In failed.');
      }
    },
    [fetchAndMergeFromDrive, prepareAuthenticatedWorkspace, recordSyncFailure, refreshWorkerUser]
  );

  const handleReconnectGoogle = useCallback(async () => {
    await handleSignInGoogle({ reconsent: false });
  }, [handleSignInGoogle]);

  const handleSignOut = useCallback(async () => {
    const signingOutEmail = normalizeAccountEmail(userProfileRef.current.email);
    const signingOutScope = normalizeAccountScope(signingOutEmail);

    // 0. Best-effort flush of any pending sync for Account A ONLY if token is valid & owner matches
    if (
      hasPendingSyncRef.current &&
      hasHydratedCloudRef.current &&
      signingOutEmail &&
      workspaceOwnerRef.current === signingOutEmail &&
      getSavedDriveToken()
    ) {
      if (pendingSyncTimerRef.current !== null) {
        window.clearTimeout(pendingSyncTimerRef.current);
        pendingSyncTimerRef.current = null;
      }
      hasPendingSyncRef.current = false;
      await Promise.race([
        pushCurrentStateToDrive({ interactive: false }).catch(() => undefined),
        new Promise<void>((resolve) => window.setTimeout(resolve, 2000)),
      ]);
    }

    // 1. Immediately bump auth epoch so ANY in-flight /auth/refresh, /api/me, or Drive sync is ignored
    authEpochRef.current += 1;
    isSigningOutRef.current = true;

    // 2. Cancel any pending debounced Drive sync timer and reset runtime Drive caches
    if (pendingSyncTimerRef.current !== null) {
      window.clearTimeout(pendingSyncTimerRef.current);
      pendingSyncTimerRef.current = null;
    }
    hasPendingSyncRef.current = false;
    hasHydratedCloudRef.current = false;
    setSyncRevision(0);
    startupSyncAttemptedRef.current = true;
    resetDriveSyncRuntimeState(signingOutScope);

    // 3. Immediately clear all in-memory user, auth, reconnect, and private chat/folder state
    clearDriveToken(false);
    setLastSyncedHash(null, signingOutScope);
    setLastSyncedHash(null);
    setGuestModePersisted(false);
    setGuestOptIn(false);
    setGoogleToken(null);
    setSessionExpired(false);
    setWorkerUser(null);
    setUserKaggleStatus(null);
    setUserProfile({ mode: 'guest', name: 'Guest' });
    userProfileRef.current = { mode: 'guest', name: 'Guest' };
    setSyncStatus('idle');
    setSyncError(null);
    setLastSyncedAt(null);
    setActiveChatId(null);

    const freshByok: ByokSettings = {
      ...DEFAULT_BYOK_SETTINGS,
      keys: { ...DEFAULT_BYOK_SETTINGS.keys },
      kaggleModels: [],
    };
    isApplyingCloudStateRef.current = true;
    setChats([]);
    setFolders([]);
    setDeletedChatIds({});
    setDeletedFolderIds({});
    setByokSettings(freshByok);
    latestStateRef.current = {
      chats: [],
      folders: [],
      byokSettings: freshByok,
      deletedChatIds: {},
      deletedFolderIds: {},
    };
    workspaceOwnerRef.current = null;
    setActiveWorkspaceOwner(null);
    queueMicrotask(() => {
      isApplyingCloudStateRef.current = false;
    });

    // 4. Guaranteed local privacy wipe: purge Account A's scoped localStorage + IndexedDB + legacy DB
    // (Account A's Google Drive backup remains completely intact)
    wipeScopeLocalStorage(signingOutScope);
    quarantineLegacyUnscopedStorage();
    await Promise.all([
      clearScopeDB(signingOutScope).catch(() => undefined),
      clearLegacyUnscopedDB().catch(() => undefined),
    ]);

    // 5. Await server logout (deletes oauth_session:<id> + clears HttpOnly cookie, NEVER revokes Google grant)
    try {
      await logoutServerSession();
    } finally {
      isSigningOutRef.current = false;
    }
  }, [pushCurrentStateToDrive]);

  const handleResetDriveBackup = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    const authenticatedEmail = normalizeAccountEmail(userProfileRef.current.email);
    if (!authenticatedEmail) {
      return { ok: false, message: 'Sign in with Google to reset your Drive backup.' };
    }
    const epoch = authEpochRef.current;
    const targetScope = normalizeAccountScope(authenticatedEmail);

    if (pendingSyncTimerRef.current !== null) {
      window.clearTimeout(pendingSyncTimerRef.current);
      pendingSyncTimerRef.current = null;
    }
    hasPendingSyncRef.current = false;

    setSyncStatus('syncing');
    setSyncError(null);
    try {
      // Wipe local in-memory + IndexedDB + tombstones for this account only
      isApplyingCloudStateRef.current = true;
      setChats([]);
      setFolders([]);
      setActiveChatId(null);
      setDeletedChatIds({});
      setDeletedFolderIds({});
      latestStateRef.current = {
        ...latestStateRef.current,
        chats: [],
        folders: [],
        deletedChatIds: {},
        deletedFolderIds: {},
      };
      queueMicrotask(() => {
        isApplyingCloudStateRef.current = false;
      });

      await clearScopeDB(targetScope);
      const ts = await resetDriveBackupForAccount(GOOGLE_CLIENT_ID, authenticatedEmail, {
        interactive: true,
        authEpoch: epoch,
        getCurrentAuthEpoch: () => authEpochRef.current,
        isSigningOut: () => isSigningOutRef.current,
      });

      if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) {
        return { ok: false, message: 'Session changed during reset.' };
      }
      hasHydratedCloudRef.current = true;
      setSyncRevision(0);
      recordSyncSuccess(ts, targetScope);
      return {
        ok: true,
        message: `Cleared all local chats and reset Google Drive backup for ${authenticatedEmail}.`,
      };
    } catch (err) {
      recordSyncFailure(err, 'Failed to reset Google Drive backup.');
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to reset Google Drive backup.',
      };
    }
  }, [recordSyncFailure, recordSyncSuccess]);

  const authSyncStatus: AuthSyncStatus = useMemo(
    () =>
      deriveAuthSyncStatus({
        isInitializing: !dbLoaded || isInitializingAuth,
        isGoogleMode: userProfile.mode === 'google',
        hasGuestOptIn: guestOptIn,
        hasValidToken: Boolean(googleToken),
        sessionExpired,
        syncState: syncStatus,
      }),
    [dbLoaded, isInitializingAuth, userProfile.mode, guestOptIn, googleToken, sessionExpired, syncStatus]
  );

  const handleSyncToDrive = useCallback(async () => {
    await pushCurrentStateToDrive({ interactive: true, force: true });
  }, [pushCurrentStateToDrive]);

  const handleRestoreFromDrive = useCallback(async () => {
    await fetchAndMergeFromDrive(true);
  }, [fetchAndMergeFromDrive]);

  const exportLocalBackupPayload = useCallback((): DriveBackupPayload => {
    return buildCurrentPayload();
  }, [buildCurrentPayload]);

  const importLocalBackupPayload = useCallback(
    (incoming: DriveBackupPayload) => {
      const localPayload = buildCurrentPayload();
      const { merged } = mergeDriveBackups(localPayload, incoming);
      setChats(merged.chats);
      setFolders(merged.folders);
      setByokSettings(merged.byokSettings);
      setDeletedChatIds(merged.deletedChatIds || {});
      setDeletedFolderIds(merged.deletedFolderIds || {});
      markDirty();
    },
    [buildCurrentPayload, markDirty]
  );

  return {
    chats,
    folders,
    activeChat,
    activeChatId,
    activeScope,
    setActiveChatId,
    googleToken,
    sessionExpired,
    workerUser,
    userKaggleStatus,
    refreshUserKaggleStatus,
    availableModels,
    byokSettings,
    setByokSettings,
    userProfile,
    syncStatus,
    authSyncStatus,
    serverAuthEnabled,
    syncError,
    lastSyncedAt,
    startNewChat,
    ensureChatAndAddMessage,
    updateMessage,
    replaceMessagesFrom,
    renameChat,
    moveChatToFolder,
    togglePinChat,
    deleteChat,
    clearAllChats,
    createFolder,
    renameFolder,
    toggleFolderCollapsed,
    deleteFolder,
    handleContinueAsGuest,
    handleSignInGoogle,
    handleReconnectGoogle,
    handleSignOut,
    handleSyncToDrive,
    handleRestoreFromDrive,
    handleResetDriveBackup,
    exportLocalBackupPayload,
    importLocalBackupPayload,
    refreshWorkerUser,
    generateId,
  };
}
