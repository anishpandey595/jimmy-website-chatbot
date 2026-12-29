import type { ChatSession, Folder } from '../types';
import {
  getActiveWorkspaceOwner,
  LEGACY_UNSCOPED_DB_NAME,
  normalizeAccountScope,
  scopedDbName,
} from './accountStorage';

function resolveDefaultScope(scope?: string): string {
  if (scope && scope.trim()) return scope.trim();
  const activeOwner = getActiveWorkspaceOwner();
  return normalizeAccountScope(activeOwner === 'guest' ? null : activeOwner);
}

const DB_VERSION = 2;
const STORE_CHATS = 'chats';
const STORE_FOLDERS = 'folders';
const STORE_MEDIA = 'media_blobs';

export interface StoredMediaBlob {
  id: string;
  dataUrl: string;
  mimeType: string;
  size: number;
  createdAt: number;
}

export interface StorageStats {
  chatCount: number;
  folderCount: number;
  mediaCount: number;
  approxBytes: number;
}

function openDBForName(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CHATS)) {
        db.createObjectStore(STORE_CHATS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_FOLDERS)) {
        db.createObjectStore(STORE_FOLDERS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        db.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function openDB(scope?: string): Promise<IDBDatabase> {
  return openDBForName(scopedDbName(resolveDefaultScope(scope)));
}

async function withDB<T>(scope: string | undefined, fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await openDB(scope);
  try {
    return await fn(db);
  } finally {
    try {
      db.close();
    } catch {
      // Ignore close errors
    }
  }
}

async function getAllFromStore<T>(storeName: string, scope?: string): Promise<T[]> {
  return withDB(scope, (db) => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as T[]) || []);
      req.onerror = () => reject(req.error);
    });
  });
}

async function replaceStore<T>(storeName: string, items: T[], scope?: string): Promise<void> {
  return withDB(scope, (db) => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.clear();
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  });
}

export async function loadChatsFromDB(scope?: string): Promise<ChatSession[]> {
  try {
    return await getAllFromStore<ChatSession>(STORE_CHATS, scope);
  } catch {
    return [];
  }
}

export async function saveChatsToDB(chats: ChatSession[], scope?: string): Promise<void> {
  try {
    await replaceStore(STORE_CHATS, chats, scope);
  } catch {
    // Fallback ignored if IndexedDB is restricted
  }
}

export async function loadFoldersFromDB(scope?: string): Promise<Folder[]> {
  try {
    return await getAllFromStore<Folder>(STORE_FOLDERS, scope);
  } catch {
    return [];
  }
}

export async function saveFoldersToDB(folders: Folder[], scope?: string): Promise<void> {
  try {
    await replaceStore(STORE_FOLDERS, folders, scope);
  } catch {
    // Fallback ignored
  }
}

export async function saveMediaBlob(
  id: string,
  dataUrl: string,
  mimeType: string,
  scope?: string
): Promise<void> {
  try {
    await withDB(scope, (db) => {
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MEDIA, 'readwrite');
        const store = tx.objectStore(STORE_MEDIA);
        const record: StoredMediaBlob = {
          id,
          dataUrl,
          mimeType,
          size: dataUrl.length,
          createdAt: Date.now(),
        };
        store.put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    });
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadMediaBlob(
  id: string,
  scope?: string
): Promise<StoredMediaBlob | null> {
  try {
    return await withDB(scope, (db) => {
      return new Promise<StoredMediaBlob | null>((resolve, reject) => {
        const tx = db.transaction(STORE_MEDIA, 'readonly');
        const store = tx.objectStore(STORE_MEDIA);
        const req = store.get(id);
        req.onsuccess = () => resolve((req.result as StoredMediaBlob) || null);
        req.onerror = () => reject(req.error);
      });
    });
  } catch {
    return null;
  }
}

export async function deleteMediaBlob(id: string, scope?: string): Promise<void> {
  try {
    await withDB(scope, (db) => {
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MEDIA, 'readwrite');
        tx.objectStore(STORE_MEDIA).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    });
  } catch {
    // Ignore
  }
}

/**
 * Completely wipes chats, folders, and media blobs for a single account scope.
 * Never touches any other account's IndexedDB database.
 */
export async function clearScopeDB(scope: string): Promise<void> {
  try {
    await withDB(scope, (db) => {
      return new Promise<void>((resolve, reject) => {
        const storeNames = [STORE_CHATS, STORE_FOLDERS, STORE_MEDIA].filter((name) =>
          db.objectStoreNames.contains(name)
        );
        if (storeNames.length === 0) {
          resolve();
          return;
        }
        const tx = db.transaction(storeNames, 'readwrite');
        for (const name of storeNames) {
          tx.objectStore(name).clear();
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    });
  } catch {
    // Ignore if IndexedDB is unavailable
  }
}

/**
 * Clears and deletes the legacy unscoped `jimmy_ai_db` database so old pre-isolation
 * chats from Account A can NEVER resurface or bleed into Account B.
 */
export async function clearLegacyUnscopedDB(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(LEGACY_UNSCOPED_DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function getStorageStats(scope?: string): Promise<StorageStats> {
  try {
    const [chats, folders, media] = await Promise.all([
      loadChatsFromDB(scope),
      loadFoldersFromDB(scope),
      getAllFromStore<StoredMediaBlob>(STORE_MEDIA, scope).catch(() => [] as StoredMediaBlob[]),
    ]);
    const approxBytes =
      JSON.stringify(chats).length +
      JSON.stringify(folders).length +
      media.reduce((sum, m) => sum + (m.size || 0), 0);
    return {
      chatCount: chats.length,
      folderCount: folders.length,
      mediaCount: media.length,
      approxBytes,
    };
  } catch {
    return { chatCount: 0, folderCount: 0, mediaCount: 0, approxBytes: 0 };
  }
}
