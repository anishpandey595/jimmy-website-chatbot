import type { ChatSession, Folder } from '../types';

const DB_NAME = 'jimmy_ai_db';
const DB_VERSION = 1;
const STORE_CHATS = 'chats';
const STORE_FOLDERS = 'folders';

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
