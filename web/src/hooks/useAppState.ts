import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_BYOK_MODELS,
  DEFAULT_BYOK_SETTINGS,
  GOOGLE_CLIENT_ID,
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
  clearDriveToken,
  ensureValidGoogleToken,
  getSavedDriveToken,
  getTokenExpiresAt,
  GoogleSessionExpiredError,
  mergeDriveBackups,
  restoreBackupFromDrive,
  signInWithGoogle,
  syncBackupToDrive,
} from '../services/googleDrive';
import { fetchWorkerMe } from '../services/workerApi';

const BYOK_SETTINGS_KEY = 'jimmy_byok_settings_v2';
const USER_PROFILE_KEY = 'jimmy_user_profile_v1';
const LAST_SYNC_KEY = 'jimmy_last_drive_sync';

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
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem(LAST_SYNC_KEY);
      return raw ? Number(raw) : null;
    } catch {
      return null;
    }
  });

  const latestStateRef = useRef({ chats, folders, byokSettings });
  latestStateRef.current = { chats, folders, byokSettings };

  const startupSyncAttemptedRef = useRef(false);

  const markDirty = useCallback(() => {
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

  // Load chats & folders from IndexedDB on mount
  useEffect(() => {
    let active = true;
    Promise.all([loadChatsFromDB(), loadFoldersFromDB()]).then(([dbChats, dbFolders]) => {
      if (!active) return;
      setChats(dbChats);
      setFolders(dbFolders);
      setDbLoaded(true);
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
    const tok = tokenOverride || getSavedDriveToken();
    if (!tok) {
      setWorkerUser(null);
      return null;
    }
    try {
      const me = await fetchWorkerMe(tok);
      setWorkerUser(me);
      setUserProfile({
        mode: 'google',
        name: me.name,
        email: me.email,
        picture: me.picture,
      });
      return me;
    } catch {
      setWorkerUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    const onRefreshed = (e: Event) => {
      const detail = (e as CustomEvent<{ token?: string }>).detail;
      if (detail?.token) {
        setGoogleToken(detail.token);
        setSessionExpired(false);
      }
    };
    const onExpired = () => {
      setSessionExpired(true);
    };
    window.addEventListener('jimmy:google-token-refreshed', onRefreshed);
    window.addEventListener('jimmy:google-session-expired', onExpired);
    return () => {
      window.removeEventListener('jimmy:google-token-refreshed', onRefreshed);
      window.removeEventListener('jimmy:google-session-expired', onExpired);
    };
  }, []);

  // Proactive silent refresh 3 minutes before token expiry
  useEffect(() => {
    if (!googleToken || !GOOGLE_CLIENT_ID) return;
    const checkAndRefresh = () => {
      const exp = getTokenExpiresAt();
      if (!exp || Date.now() >= exp) {
        void ensureValidGoogleToken(GOOGLE_CLIENT_ID, true).catch(() => {
          // Listener handles jimmy:google-session-expired if interaction is required
        });
      }
    };
    const timer = window.setInterval(checkAndRefresh, 45_000);
    return () => window.clearInterval(timer);
  }, [googleToken]);

  useEffect(() => {
    if (googleToken) {
      void refreshWorkerUser(googleToken);
    }
  }, [googleToken, refreshWorkerUser]);

  const activeChat = chats.find((c) => c.id === activeChatId) || null;

  const availableModels: ModelDefinition[] = useMemo(() => {
    const adminModels: ModelDefinition[] =
      workerUser?.approved && !byokSettings.useByokMode
        ? workerUser.models.map((m) => ({ ...m, source: 'admin' as const }))
        : [];

    if (adminModels.length > 0 && !byokSettings.useByokMode) {
      return [...adminModels, ...byokSettings.kaggleModels];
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

    return [...configuredByok, ...byokSettings.kaggleModels];
  }, [
    workerUser,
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
      setActiveChatId((curr) => (curr === chatId ? null : curr));
      markDirty();
    },
    [markDirty]
  );

  const clearAllChats = useCallback(() => {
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
      setChats((prev) =>
        prev.map((c) =>
          c.folderId === folderId ? { ...c, folderId: null, updatedAt: Date.now() } : c
        )
      );
      markDirty();
    },
    [markDirty]
  );

  const fetchAndMergeFromDrive = useCallback(
    async (interactive = false) => {
      setSyncStatus('syncing');
      setSyncError(null);
      try {
        const snapshot = latestStateRef.current;
        const localPayload: DriveBackupPayload = {
          version: 2,
          exportedAt: Date.now(),
          chats: snapshot.chats,
          folders: snapshot.folders,
          byokSettings: snapshot.byokSettings,
        };
        const remote = await restoreBackupFromDrive(GOOGLE_CLIENT_ID, localPayload, { interactive });
        const { merged, needsUpload } = mergeDriveBackups(localPayload, remote);
        setChats(merged.chats);
        setFolders(merged.folders);
        setByokSettings(merged.byokSettings);

        const ts = needsUpload
          ? await syncBackupToDrive(GOOGLE_CLIENT_ID, merged, { interactive })
          : Date.now();
        recordSyncSuccess(ts);
      } catch (err) {
        recordSyncFailure(err, 'Google Drive restore failed.');
      }
    },
    [recordSyncFailure, recordSyncSuccess]
  );

  // On page reload while signed in, silently renew token if needed and fetch-and-merge from Drive
  useEffect(() => {
    if (!dbLoaded || userProfile.mode !== 'google' || !GOOGLE_CLIENT_ID) return;
    if (startupSyncAttemptedRef.current) return;
    startupSyncAttemptedRef.current = true;

    void (async () => {
      try {
        const token = await ensureValidGoogleToken(GOOGLE_CLIENT_ID);
        setGoogleToken(token);
        setSessionExpired(false);
        await fetchAndMergeFromDrive(false);
      } catch (err) {
        recordSyncFailure(err, 'Google session expired — please reconnect Google.');
      }
    })();
  }, [dbLoaded, userProfile.mode, fetchAndMergeFromDrive, recordSyncFailure]);

  // Automatic debounced background sync on chat/folder mutations
  useEffect(() => {
    if (!dbLoaded || userProfile.mode !== 'google' || syncRevision === 0 || !GOOGLE_CLIENT_ID) {
      return;
    }
    const timer = window.setTimeout(() => {
      void (async () => {
        setSyncStatus('syncing');
        setSyncError(null);
        try {
          const snapshot = latestStateRef.current;
          const payload: DriveBackupPayload = {
            version: 2,
            exportedAt: Date.now(),
            chats: snapshot.chats,
            folders: snapshot.folders,
            byokSettings: snapshot.byokSettings,
          };
          const ts = await syncBackupToDrive(GOOGLE_CLIENT_ID, payload, { interactive: false });
          recordSyncSuccess(ts);
        } catch (err) {
          recordSyncFailure(err, 'Google Drive auto-sync failed.');
        }
      })();
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [dbLoaded, userProfile.mode, syncRevision, recordSyncFailure, recordSyncSuccess]);

  const handleSignInGoogle = useCallback(async () => {
    setSyncError(null);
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

  const handleSignOut = useCallback(() => {
    clearDriveToken();
    setGoogleToken(null);
    setSessionExpired(false);
    setWorkerUser(null);
    setUserProfile({ mode: 'guest', name: 'Guest' });
    setSyncStatus('idle');
    setSyncError(null);
    startupSyncAttemptedRef.current = false;
  }, []);

  const handleSyncToDrive = useCallback(async () => {
    setSyncStatus('syncing');
    setSyncError(null);
    try {
      const snapshot = latestStateRef.current;
      const payload: DriveBackupPayload = {
        version: 2,
        exportedAt: Date.now(),
        chats: snapshot.chats,
        folders: snapshot.folders,
        byokSettings: snapshot.byokSettings,
      };
      const ts = await syncBackupToDrive(GOOGLE_CLIENT_ID, payload, { interactive: true });
      recordSyncSuccess(ts);
    } catch (err) {
      recordSyncFailure(err, 'Google Drive sync failed.');
    }
  }, [recordSyncFailure, recordSyncSuccess]);

  const handleRestoreFromDrive = useCallback(async () => {
    await fetchAndMergeFromDrive(true);
  }, [fetchAndMergeFromDrive]);

  return {
    chats,
    folders,
    activeChat,
    activeChatId,
    setActiveChatId,
    googleToken,
    sessionExpired,
    workerUser,
    availableModels,
    byokSettings,
    setByokSettings,
    userProfile,
    syncStatus,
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
    handleSignInGoogle,
    handleSignOut,
    handleSyncToDrive,
    handleRestoreFromDrive,
    refreshWorkerUser,
    generateId,
  };
}
