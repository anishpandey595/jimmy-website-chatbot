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
  type UserProfile,
  type WorkerMeResponse,
} from '../types';
import { loadChatsFromDB, loadFoldersFromDB, saveChatsToDB, saveFoldersToDB } from '../services/db';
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
  fetchServerAuthStatus,
  getSavedDriveToken,
  getStoredEncryptedSession,
  getTokenExpiresAt,
  GoogleSessionExpiredError,
  logoutServerSession,
  mergeDriveBackups,
  refreshViaServerCookie,
  restoreBackupFromDrive,
  setLastSyncedHash,
  signInWithGoogle,
  startServerGoogleLogin,
  syncBackupToDrive,
} from '../services/googleDrive';
import {
  fetchUserKaggleStatus,
  fetchWorkerMe,
} from '../services/workerApi';
import {
  type UserKaggleStatusResponse,
} from '../types';

const BYOK_SETTINGS_KEY = 'jimmy_byok_settings_v2';
const USER_PROFILE_KEY = 'jimmy_user_profile_v1';
const LAST_SYNC_KEY = 'jimmy_last_drive_sync';
const DELETED_CHATS_KEY = 'jimmy_deleted_chats_v1';
const DELETED_FOLDERS_KEY = 'jimmy_deleted_folders_v1';
const SYNC_DEBOUNCE_MS = 800;

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export function useAppState() {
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

  const [byokSettings, setByokSettings] = useState<ByokSettings>(() => {
    try {
      const raw = localStorage.getItem(BYOK_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ByokSettings>;
        return {
          ...DEFAULT_BYOK_SETTINGS,
          ...parsed,
          keys: { ...DEFAULT_BYOK_SETTINGS.keys, ...(parsed.keys || {}) },
          kaggleModels: Array.isArray(parsed.kaggleModels) ? parsed.kaggleModels : [],
        };
      }
    } catch {
      // Ignore
    }
    return DEFAULT_BYOK_SETTINGS;
  });

  const [userProfile, setUserProfile] = useState<UserProfile>(() => {
    try {
      const raw = localStorage.getItem(USER_PROFILE_KEY);
      if (raw) return JSON.parse(raw) as UserProfile;
    } catch {
      // Ignore
    }
    return { mode: 'guest', name: 'Guest' };
  });

  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncRevision, setSyncRevision] = useState(0);
  const [deletedChatIds, setDeletedChatIds] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(DELETED_CHATS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  });
  const [deletedFolderIds, setDeletedFolderIds] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(DELETED_FOLDERS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  });
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem(LAST_SYNC_KEY);
      return raw ? Number(raw) : null;
    } catch {
      return null;
    }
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
    if (isApplyingCloudStateRef.current) return;
    setSyncRevision((r) => r + 1);
  }, []);

  const recordSyncSuccess = useCallback((ts: number) => {
    setLastSyncedAt(ts);
    setSyncStatus('synced');
    setSyncError(null);
    setSessionExpired(false);
    try {
      localStorage.setItem(LAST_SYNC_KEY, String(ts));
    } catch {
      // Ignore
    }
  }, []);

  const recordSyncFailure = useCallback((err: unknown, fallback: string) => {
    if (err instanceof GoogleSessionExpiredError) {
      setSessionExpired(true);
    }
    setSyncStatus('error');
    setSyncError(err instanceof Error ? err.message : fallback);
  }, []);

  // Persist tombstones to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(DELETED_CHATS_KEY, JSON.stringify(deletedChatIds));
    } catch {
      // Ignore
    }
  }, [deletedChatIds]);

  useEffect(() => {
    try {
      localStorage.setItem(DELETED_FOLDERS_KEY, JSON.stringify(deletedFolderIds));
    } catch {
      // Ignore
    }
  }, [deletedFolderIds]);

  // Load chats & folders from IndexedDB on mount
  useEffect(() => {
    let active = true;
    Promise.all([loadChatsFromDB(), loadFoldersFromDB()]).then(([dbChats, dbFolders]) => {
      if (!active) return;
      isApplyingCloudStateRef.current = true;
      setChats(dbChats);
      setFolders(dbFolders);
      setDbLoaded(true);
      queueMicrotask(() => {
        isApplyingCloudStateRef.current = false;
      });
    });
    return () => {
      active = false;
    };
  }, []);

  // Persist chats & folders to IndexedDB
  useEffect(() => {
    if (!dbLoaded) return;
    void saveChatsToDB(chats);
  }, [chats, dbLoaded]);

  useEffect(() => {
    if (!dbLoaded) return;
    void saveFoldersToDB(folders);
  }, [folders, dbLoaded]);

  useEffect(() => {
    try {
      localStorage.setItem(BYOK_SETTINGS_KEY, JSON.stringify(byokSettings));
    } catch {
      // Ignore
    }
  }, [byokSettings]);

  useEffect(() => {
    try {
      localStorage.setItem(USER_PROFILE_KEY, JSON.stringify(userProfile));
    } catch {
      // Ignore
    }
  }, [userProfile]);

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
      // Preserve previously hydrated workerUser (and admin role) on transient network blips;
      // only explicit sign-out or missing token clears workerUser.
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
      // NEVER drop into Reconnect Google during or after an intentional Sign Out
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
      new Set([
        ...(userKaggleStatus.activeModel ? [userKaggleStatus.activeModel] : []),
        ...(Array.isArray(userKaggleStatus.models) ? userKaggleStatus.models : []),
      ].filter(Boolean))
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

    // In BYOK mode, only show models for providers where the user has entered a key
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
        { id: generateId(), name: trimmed, color, icon, collapsed: false, createdAt: now, updatedAt: now },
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

  const buildCurrentPayload = useCallback((): DriveBackupPayload => {
    const snapshot = latestStateRef.current;
    return {
      version: 2,
      exportedAt: Date.now(),
      chats: snapshot.chats,
      folders: snapshot.folders,
      byokSettings: snapshot.byokSettings,
      deletedChatIds: snapshot.deletedChatIds,
      deletedFolderIds: snapshot.deletedFolderIds,
    };
  }, []);

  const fetchAndMergeFromDrive = useCallback(
    async (interactive = false) => {
      const epoch = authEpochRef.current;
      setSyncStatus('syncing');
      setSyncError(null);
      try {
        const localPayload = buildCurrentPayload();
        const remote = await restoreBackupFromDrive(GOOGLE_CLIENT_ID, localPayload, { interactive });
        if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
        const { merged, needsUpload } = mergeDriveBackups(localPayload, remote);

        isApplyingCloudStateRef.current = true;
        setChats(merged.chats);
        setFolders(merged.folders);
        setByokSettings(merged.byokSettings);
        setDeletedChatIds(merged.deletedChatIds || {});
        setDeletedFolderIds(merged.deletedFolderIds || {});
        queueMicrotask(() => {
          isApplyingCloudStateRef.current = false;
        });

        hasHydratedCloudRef.current = true;

        let ts: number;
        if (needsUpload) {
          ts = await syncBackupToDrive(GOOGLE_CLIENT_ID, merged, { interactive, force: true });
        } else {
          setLastSyncedHash(computePayloadContentHash(merged));
          ts = Date.now();
        }
        if (!isAuthEpochCurrent(epoch, authEpochRef.current, isSigningOutRef.current)) return;
        recordSyncSuccess(ts);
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
      const payload = buildCurrentPayload();
      const isLocalEmpty =
        payload.chats.length === 0 &&
        payload.folders.length === 0 &&
        Object.keys(payload.deletedChatIds || {}).length === 0 &&
        Object.keys(payload.deletedFolderIds || {}).length === 0;

      // Never allow empty local state to overwrite non-empty cloud backups before initial cloud fetch
      if (!hasHydratedCloudRef.current && isLocalEmpty) {
        await fetchAndMergeFromDrive(options?.interactive ?? false);
        return;
      }

      setSyncStatus('syncing');
      setSyncError(null);
      try {
        const ts = await syncBackupToDrive(GOOGLE_CLIENT_ID, payload, options);
        recordSyncSuccess(ts);
      } catch (err) {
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
            setServerAuthEnabled(true);
            setGoogleToken(refreshed.access_token);
            setTokenExpiresInSec(refreshed.expires_in);
            setUserProfile(refreshed.user);
            setSessionExpired(false);
            setSyncError(null);
            setIsInitializingAuth(false);
            await Promise.all([
              refreshWorkerUser(refreshed.access_token),
              fetchAndMergeFromDrive(false),
            ]);
            return;
          }
        }

        // Fallback: if user already had a valid in-session GIS token
        const saved = getSavedDriveToken();
        if (saved && userProfile.mode === 'google') {
          setGoogleToken(saved);
          setSessionExpired(false);
          setIsInitializingAuth(false);
          await fetchAndMergeFromDrive(false);
          return;
        }

        if (userProfile.mode === 'google' && !saved) {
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
    if (!hasHydratedCloudRef.current) {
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
      if (!hasPendingSyncRef.current || !hasHydratedCloudRef.current) return;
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
    setUserProfile({ mode: 'guest', name: 'Guest' });
  }, []);

  const handleSignInGoogle = useCallback(async (options?: { reconsent?: boolean }) => {
    setSyncError(null);
    // Always fetch fresh status so a stale initial `false` can NEVER launch the GIS popup
    const srvEnabled = await fetchServerAuthStatus(true);
    setServerAuthEnabled(srvEnabled);
    if (srvEnabled) {
      startServerGoogleLogin(Boolean(options?.reconsent));
      return;
    }

    setSyncStatus('syncing');
    try {
      const { token, profile } = await signInWithGoogle(GOOGLE_CLIENT_ID);
      setGoogleToken(token);
      setSessionExpired(false);
      setUserProfile(profile);
      startupSyncAttemptedRef.current = true;
      await Promise.all([refreshWorkerUser(token), fetchAndMergeFromDrive(false)]);
    } catch (err) {
      recordSyncFailure(err, 'Google Sign-In failed.');
    }
  }, [fetchAndMergeFromDrive, recordSyncFailure, refreshWorkerUser]);

  const handleReconnectGoogle = useCallback(async () => {
    await handleSignInGoogle({ reconsent: false });
  }, [handleSignInGoogle]);

  const handleSignOut = useCallback(async () => {
    // 1. Immediately bump auth epoch so ANY in-flight /auth/refresh, /api/me, or Drive sync is ignored
    authEpochRef.current += 1;
    isSigningOutRef.current = true;

    // 2. Cancel any pending debounced Drive sync timer
    if (pendingSyncTimerRef.current !== null) {
      window.clearTimeout(pendingSyncTimerRef.current);
      pendingSyncTimerRef.current = null;
    }
    hasPendingSyncRef.current = false;
    hasHydratedCloudRef.current = false;
    // CRITICAL: Keep startupSyncAttemptedRef TRUE so switching userProfile.mode never re-runs bootstrap
    startupSyncAttemptedRef.current = true;

    // 3. Immediately clear all in-memory user, auth, reconnect, and private chat/folder state
    clearDriveToken(false);
    setLastSyncedHash(null);
    setGuestModePersisted(false);
    setGuestOptIn(false);
    setGoogleToken(null);
    setSessionExpired(false);
    setWorkerUser(null);
    setUserKaggleStatus(null);
    setUserProfile({ mode: 'guest', name: 'Guest' });
    setSyncStatus('idle');
    setSyncError(null);
    setLastSyncedAt(null);
    setActiveChatId(null);

    isApplyingCloudStateRef.current = true;
    setChats([]);
    setFolders([]);
    setDeletedChatIds({});
    setDeletedFolderIds({});
    queueMicrotask(() => {
      isApplyingCloudStateRef.current = false;
    });

    // Clear cached localStorage/IndexedDB workspace so Account A never lingers or bleeds into Account B
    // (Account A's chats are safely backed up in Account A's Google Drive)
    try {
      localStorage.removeItem(USER_PROFILE_KEY);
      localStorage.removeItem(LAST_SYNC_KEY);
      localStorage.removeItem(DELETED_CHATS_KEY);
      localStorage.removeItem(DELETED_FOLDERS_KEY);
    } catch {
      // Ignore storage errors
    }
    void Promise.all([saveChatsToDB([]), saveFoldersToDB([])]).catch(() => undefined);

    // 4. Await server logout (deletes oauth_session:<id> + clears HttpOnly cookie, NEVER revokes Google grant)
    try {
      await logoutServerSession();
    } finally {
      isSigningOutRef.current = false;
    }
  }, []);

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
    exportLocalBackupPayload,
    importLocalBackupPayload,
    refreshWorkerUser,
    generateId,
  };
}
