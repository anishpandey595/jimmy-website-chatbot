import type { ChatSession, Folder } from '../types';

const DB_NAME = 'jimmy_ai_db';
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

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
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

async function getAllFromStore<T>(storeName: string): Promise<T[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

async function replaceStore<T>(storeName: string, items: T[]): Promise<void> {
  const db = await openDB();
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
}

export async function loadChatsFromDB(): Promise<ChatSession[]> {
  try {
    return await getAllFromStore<ChatSession>(STORE_CHATS);
  } catch {
    return [];
  }
}

export async function saveChatsToDB(chats: ChatSession[]): Promise<void> {
  try {
    await replaceStore(STORE_CHATS, chats);
  } catch {
    // Fallback ignored if IndexedDB is restricted
  }
}

export async function loadFoldersFromDB(): Promise<Folder[]> {
  try {
    return await getAllFromStore<Folder>(STORE_FOLDERS);
  } catch {
    return [];
  }
}

export async function saveFoldersToDB(folders: Folder[]): Promise<void> {
  try {
    await replaceStore(STORE_FOLDERS, folders);
  } catch {
    // Fallback ignored
  }
}

export async function saveMediaBlob(
  id: string,
  dataUrl: string,
  mimeType: string
): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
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
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadMediaBlob(id: string): Promise<StoredMediaBlob | null> {
  try {
    const db = await openDB();
    return await new Promise<StoredMediaBlob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const store = tx.objectStore(STORE_MEDIA);
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as StoredMediaBlob) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteMediaBlob(id: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readwrite');
      tx.objectStore(STORE_MEDIA).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function getStorageStats(): Promise<StorageStats> {
  try {
    const [chats, folders, media] = await Promise.all([
      loadChatsFromDB(),
      loadFoldersFromDB(),
      getAllFromStore<StoredMediaBlob>(STORE_MEDIA).catch(() => [] as StoredMediaBlob[]),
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
