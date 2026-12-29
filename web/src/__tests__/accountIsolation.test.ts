import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACTIVE_WORKSPACE_OWNER_KEY,
  canConfirmDriveReset,
  canMergeLocalWithCloud,
  canUploadWorkspaceToDrive,
  getActiveWorkspaceOwner,
  hasLegacyUnscopedStorageKeys,
  isAccountSwitch,
  LEGACY_UNSCOPED_STORAGE_KEYS,
  normalizeAccountEmail,
  normalizeAccountScope,
  quarantineLegacyUnscopedStorage,
  readScopedItem,
  readScopedJson,
  SCOPED_KEY_NAMES,
  scopedDbName,
  scopedStorageKey,
  setActiveWorkspaceOwner,
  wipeScopeLocalStorage,
  writeScopedItem,
  writeScopedJson,
} from '../services/accountStorage';
import {
  clearDriveAccountCache,
  clearDriveToken,
  CrossAccountBlockedError,
  getCachedDriveFileId,
  getCachedDriveFolderId,
  getLastSyncedHash,
  resetDriveBackupForAccount,
  resetDriveSyncRuntimeState,
  restoreBackupFromDrive,
  sanitizeBackupPayload,
  setCachedDriveFileId,
  setCachedDriveFolderId,
  setLastSyncedHash,
  syncBackupToDrive,
} from '../services/googleDrive';
import { DEFAULT_BYOK_SETTINGS, type ChatSession, type DriveBackupPayload } from '../types';

const ACCOUNT_A = 'anishpandey595@gmail.com';
const ACCOUNT_B = 'anishpandey0415@gmail.com';

function makeChat(id: string, title: string): ChatSession {
  return {
    id,
    title,
    folderId: null,
    messages: [{ id: `m-${id}`, role: 'user', content: `Secret from ${title}`, createdAt: 1000 }],
    createdAt: 1000,
    updatedAt: 2000,
  };
}

function makePayload(ownerEmail: string | undefined, chats: ChatSession[]): DriveBackupPayload {
  return {
    version: 2,
    exportedAt: 2000,
    ...(ownerEmail ? { ownerEmail } : {}),
    chats,
    folders: [],
    byokSettings: { ...DEFAULT_BYOK_SETTINGS },
    deletedChatIds: {},
    deletedFolderIds: {},
  };
}

function seedValidSessionToken(token = 'ya29.valid_test_token'): void {
  sessionStorage.setItem(
    'jimmy_gdrive_token',
    JSON.stringify({ token, tokenExpiresAt: Date.now() + 30 * 60 * 1000 })
  );
}

describe('accountStorage: email normalization, scope & key collision resistance', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetDriveSyncRuntimeState();
    vi.restoreAllMocks();
  });

  it.each<[string | null | undefined, string | null, string]>([
    [ACCOUNT_A, ACCOUNT_A, `acct:${ACCOUNT_A}`],
    [ACCOUNT_B, ACCOUNT_B, `acct:${ACCOUNT_B}`],
    ['  ANISHPANDEY595@GMAIL.COM  ', ACCOUNT_A, `acct:${ACCOUNT_A}`],
    ['AnishPandey0415@Gmail.Com', ACCOUNT_B, `acct:${ACCOUNT_B}`],
    ['user+work@gmail.com', 'user+work@gmail.com', 'acct:user+work@gmail.com'],
    ['user+personal@gmail.com', 'user+personal@gmail.com', 'acct:user+personal@gmail.com'],
    ['User.Name+Tag@Sub.Domain.Co.IN', 'user.name+tag@sub.domain.co.in', 'acct:user.name+tag@sub.domain.co.in'],
    ['üser@exämple.de', 'üser@exämple.de', 'acct:üser@exämple.de'],
    ['guest', null, 'guest'],
    ['GUEST', null, 'guest'],
    ['', null, 'guest'],
    ['   ', null, 'guest'],
    [null, null, 'guest'],
    [undefined, null, 'guest'],
    ['no-at-sign', null, 'guest'],
  ])(
    'normalizeAccountEmail(%j) -> %j and normalizeAccountScope -> %s',
    (input, expectedEmail, expectedScope) => {
      expect(normalizeAccountEmail(input)).toBe(expectedEmail);
      expect(normalizeAccountScope(input)).toBe(expectedScope);
    }
  );

  const DISTINCT_EMAIL_PAIRS: Array<[string, string]> = [
    [ACCOUNT_A, ACCOUNT_B],
    ['alice@gmail.com', 'bob@gmail.com'],
    ['alice+1@gmail.com', 'alice+2@gmail.com'],
    ['alice@gmail.com', 'alice+1@gmail.com'],
    ['a.b@gmail.com', 'ab@gmail.com'],
    ['user@example.com', 'user@example.org'],
    ['admin@askjimmy.me', 'user@askjimmy.me'],
    ['test_1@domain.io', 'test-1@domain.io'],
    ['foo:bar@x.com', 'foo%3Abar@x.com'],
    ['a@b.co', 'a@b.com'],
    ['dev+staging@corp.ai', 'dev+prod@corp.ai'],
    ['nish@gmail.com', 'anish@gmail.com'],
    ['595@gmail.com', '0415@gmail.com'],
    ['guest@gmail.com', 'guest'],
    ['null@gmail.com', ''],
    ['one@uni.edu', 'two@uni.edu'],
    ['first.last@company.com', 'last.first@company.com'],
    ['team-a@org.net', 'team-b@org.net'],
    ['alpha@beta.dev', 'gamma@beta.dev'],
    ['user1@mail.jp', 'user2@mail.jp'],
  ];

  it.each(DISTINCT_EMAIL_PAIRS)(
    'collision resistance: scopedStorageKey & scopedDbName never collide for (%s vs %s)',
    (email1, email2) => {
      const s1 = normalizeAccountScope(email1);
      const s2 = normalizeAccountScope(email2);
      expect(s1).not.toBe(s2);
      expect(scopedDbName(s1)).not.toBe(scopedDbName(s2));
      for (const keyName of Object.values(SCOPED_KEY_NAMES)) {
        expect(scopedStorageKey(s1, keyName)).not.toBe(scopedStorageKey(s2, keyName));
      }
    }
  );
});

describe('accountStorage: hard owner-mismatch merge & upload firewalls', () => {
  it.each<{
    label: string;
    localOwner: string | null | undefined;
    targetOwner: string | null | undefined;
    hasLegacy?: boolean;
    expected: boolean;
  }>([
    { label: 'exact match Account A', localOwner: ACCOUNT_A, targetOwner: ACCOUNT_A, expected: true },
    { label: 'case-insensitive match Account B', localOwner: 'ANISHPANDEY0415@GMAIL.COM', targetOwner: ACCOUNT_B, expected: true },
    { label: 'whitespace-padded match', localOwner: `  ${ACCOUNT_A} `, targetOwner: ACCOUNT_A, expected: true },
    { label: 'cross-account A -> B blocked', localOwner: ACCOUNT_A, targetOwner: ACCOUNT_B, expected: false },
    { label: 'cross-account B -> A blocked', localOwner: ACCOUNT_B, targetOwner: ACCOUNT_A, expected: false },
    { label: 'guest -> Account B blocked', localOwner: 'guest', targetOwner: ACCOUNT_B, expected: false },
    { label: 'null local -> Account B blocked', localOwner: null, targetOwner: ACCOUNT_B, expected: false },
    { label: 'undefined local -> Account A blocked', localOwner: undefined, targetOwner: ACCOUNT_A, expected: false },
    { label: 'empty local -> Account A blocked', localOwner: '', targetOwner: ACCOUNT_A, expected: false },
    { label: 'Account A -> guest blocked', localOwner: ACCOUNT_A, targetOwner: 'guest', expected: false },
    { label: 'Account A -> null target blocked', localOwner: ACCOUNT_A, targetOwner: null, expected: false },
    { label: 'guest -> guest blocked', localOwner: 'guest', targetOwner: 'guest', expected: false },
    { label: 'legacy unscoped data blocks even same-owner merge', localOwner: ACCOUNT_A, targetOwner: ACCOUNT_A, hasLegacy: true, expected: false },
    { label: 'legacy unscoped data blocks cross-account merge', localOwner: ACCOUNT_A, targetOwner: ACCOUNT_B, hasLegacy: true, expected: false },
    { label: 'plus-alias mismatch blocked', localOwner: 'anish+1@gmail.com', targetOwner: 'anish+2@gmail.com', expected: false },
  ])('canMergeLocalWithCloud: $label -> $expected', ({ localOwner, targetOwner, hasLegacy, expected }) => {
    expect(
      canMergeLocalWithCloud({
        localOwner,
        targetOwner,
        hasLegacyUnscopedData: hasLegacy,
      })
    ).toBe(expected);
  });

  it.each<{
    label: string;
    workspaceOwner: string | null | undefined;
    authenticatedEmail: string | null | undefined;
    authEpoch: number;
    activeEpoch: number;
    isSigningOut?: boolean;
    expected: boolean;
  }>([
    { label: 'matching owner & epoch allowed', workspaceOwner: ACCOUNT_A, authenticatedEmail: ACCOUNT_A, authEpoch: 1, activeEpoch: 1, expected: true },
    { label: 'matching owner case-insensitive allowed', workspaceOwner: 'AnishPandey0415@GMAIL.com', authenticatedEmail: ACCOUNT_B, authEpoch: 5, activeEpoch: 5, expected: true },
    { label: 'cross-account A workspace -> B auth blocked', workspaceOwner: ACCOUNT_A, authenticatedEmail: ACCOUNT_B, authEpoch: 1, activeEpoch: 1, expected: false },
    { label: 'cross-account B workspace -> A auth blocked', workspaceOwner: ACCOUNT_B, authenticatedEmail: ACCOUNT_A, authEpoch: 2, activeEpoch: 2, expected: false },
    { label: 'stale authEpoch < activeEpoch blocked', workspaceOwner: ACCOUNT_A, authenticatedEmail: ACCOUNT_A, authEpoch: 1, activeEpoch: 2, expected: false },
    { label: 'future authEpoch > activeEpoch blocked', workspaceOwner: ACCOUNT_A, authenticatedEmail: ACCOUNT_A, authEpoch: 3, activeEpoch: 2, expected: false },
    { label: 'signingOut=true blocks upload even with matching owner/epoch', workspaceOwner: ACCOUNT_A, authenticatedEmail: ACCOUNT_A, authEpoch: 1, activeEpoch: 1, isSigningOut: true, expected: false },
    { label: 'guest workspace -> Google auth blocked', workspaceOwner: 'guest', authenticatedEmail: ACCOUNT_B, authEpoch: 1, activeEpoch: 1, expected: false },
    { label: 'null workspace -> Google auth blocked', workspaceOwner: null, authenticatedEmail: ACCOUNT_B, authEpoch: 1, activeEpoch: 1, expected: false },
    { label: 'Google workspace -> null auth blocked', workspaceOwner: ACCOUNT_A, authenticatedEmail: null, authEpoch: 1, activeEpoch: 1, expected: false },
    { label: 'NaN epoch blocked', workspaceOwner: ACCOUNT_A, authenticatedEmail: ACCOUNT_A, authEpoch: Number.NaN, activeEpoch: 1, expected: false },
    { label: 'Infinity epoch blocked', workspaceOwner: ACCOUNT_A, authenticatedEmail: ACCOUNT_A, authEpoch: Infinity, activeEpoch: Infinity, expected: false },
  ])(
    'canUploadWorkspaceToDrive: $label -> $expected',
    ({ workspaceOwner, authenticatedEmail, authEpoch, activeEpoch, isSigningOut, expected }) => {
      expect(
        canUploadWorkspaceToDrive({
          workspaceOwner,
          authenticatedEmail,
          authEpoch,
          activeEpoch,
          isSigningOut,
        })
      ).toBe(expected);
    }
  );

  it.each<[string | null | undefined, string | null | undefined, boolean]>([
    [ACCOUNT_A, ACCOUNT_B, true],
    [ACCOUNT_B, ACCOUNT_A, true],
    ['guest', ACCOUNT_B, true],
    ['guest', ACCOUNT_A, true],
    [ACCOUNT_A, ACCOUNT_A, false],
    ['  ANISHPANDEY595@GMAIL.COM ', ACCOUNT_A, false],
    [null, ACCOUNT_B, false],
    [undefined, ACCOUNT_B, false],
    ['', ACCOUNT_B, false],
    [ACCOUNT_A, null, false],
    [ACCOUNT_A, 'guest', false],
  ])('isAccountSwitch(%j, %j) === %s', (prev, next, expected) => {
    expect(isAccountSwitch(prev, next)).toBe(expected);
  });
});

describe('accountStorage: scoped localStorage isolation, sign-out wipe & legacy quarantine', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetDriveSyncRuntimeState();
  });

  it('Account A writes metadata/tombstones/Drive IDs -> Sign Out wipe -> Account B sees ZERO Account A data', () => {
    const scopeA = normalizeAccountScope(ACCOUNT_A);
    const scopeB = normalizeAccountScope(ACCOUNT_B);

    setActiveWorkspaceOwner(ACCOUNT_A);
    writeScopedJson(scopeA, SCOPED_KEY_NAMES.deletedChats, { 'chat-a-1': 12345 });
    writeScopedJson(scopeA, SCOPED_KEY_NAMES.deletedFolders, { 'folder-a-1': 12345 });
    writeScopedItem(scopeA, SCOPED_KEY_NAMES.lastSyncAt, '99999');
    setLastSyncedHash('hash-account-a', scopeA);
    setCachedDriveFolderId(scopeA, 'drive-folder-a');
    setCachedDriveFileId(scopeA, 'drive-file-a');

    // Simulate Sign Out wipe for Account A
    wipeScopeLocalStorage(scopeA);
    resetDriveSyncRuntimeState(scopeA);
    setActiveWorkspaceOwner(null);

    // Account A's local cache must be completely empty
    expect(readScopedJson(scopeA, SCOPED_KEY_NAMES.deletedChats, {})).toEqual({});
    expect(readScopedJson(scopeA, SCOPED_KEY_NAMES.deletedFolders, {})).toEqual({});
    expect(readScopedItem(scopeA, SCOPED_KEY_NAMES.lastSyncAt)).toBeNull();
    expect(getLastSyncedHash(scopeA)).toBeNull();
    expect(getCachedDriveFolderId(scopeA)).toBeNull();
    expect(getCachedDriveFileId(scopeA)).toBeNull();

    // Account B logs in: must see ZERO data from Account A
    setActiveWorkspaceOwner(ACCOUNT_B);
    expect(getActiveWorkspaceOwner()).toBe(ACCOUNT_B);
    expect(readScopedJson(scopeB, SCOPED_KEY_NAMES.deletedChats, {})).toEqual({});
    expect(readScopedJson(scopeB, SCOPED_KEY_NAMES.deletedFolders, {})).toEqual({});
    expect(getLastSyncedHash(scopeB)).toBeNull();
    expect(getCachedDriveFolderId(scopeB)).toBeNull();
    expect(getCachedDriveFileId(scopeB)).toBeNull();
  });

  it('concurrently stored scoped keys for Account A, Account B, and Guest never bleed into each other', () => {
    const scopeA = normalizeAccountScope(ACCOUNT_A);
    const scopeB = normalizeAccountScope(ACCOUNT_B);
    const scopeG = normalizeAccountScope(null);

    setLastSyncedHash('hash-A', scopeA);
    setLastSyncedHash('hash-B', scopeB);
    setCachedDriveFolderId(scopeA, 'folder-A');
    setCachedDriveFolderId(scopeB, 'folder-B');
    setCachedDriveFileId(scopeA, 'file-A');
    setCachedDriveFileId(scopeB, 'file-B');
    writeScopedJson(scopeG, SCOPED_KEY_NAMES.deletedChats, { 'guest-del': 1 });

    expect(getLastSyncedHash(scopeA)).toBe('hash-A');
    expect(getLastSyncedHash(scopeB)).toBe('hash-B');
    expect(getLastSyncedHash(scopeG)).toBeNull();
    expect(getCachedDriveFolderId(scopeA)).toBe('folder-A');
    expect(getCachedDriveFolderId(scopeB)).toBe('folder-B');
    expect(getCachedDriveFolderId(scopeG)).toBeNull();
    expect(getCachedDriveFileId(scopeA)).toBe('file-A');
    expect(getCachedDriveFileId(scopeB)).toBe('file-B');
    expect(readScopedJson(scopeA, SCOPED_KEY_NAMES.deletedChats, {})).toEqual({});
    expect(readScopedJson(scopeB, SCOPED_KEY_NAMES.deletedChats, {})).toEqual({});

    // Wiping Account A does NOT affect Account B or Guest
    wipeScopeLocalStorage(scopeA);
    expect(getLastSyncedHash(scopeA)).toBeNull();
    expect(getLastSyncedHash(scopeB)).toBe('hash-B');
    expect(readScopedJson(scopeG, SCOPED_KEY_NAMES.deletedChats, {})).toEqual({ 'guest-del': 1 });
  });

  it.each(LEGACY_UNSCOPED_STORAGE_KEYS)(
    'legacy unscoped key %s is detected and quarantined without affecting scoped keys',
    (legacyKey) => {
      const scopeB = normalizeAccountScope(ACCOUNT_B);
      setLastSyncedHash('keep-b-hash', scopeB);

      localStorage.setItem(legacyKey, '{"leaked":true}');
      expect(hasLegacyUnscopedStorageKeys()).toBe(true);

      quarantineLegacyUnscopedStorage();
      expect(localStorage.getItem(legacyKey)).toBeNull();
      expect(hasLegacyUnscopedStorageKeys()).toBe(false);
      expect(getLastSyncedHash(scopeB)).toBe('keep-b-hash');
    }
  );

  it('setActiveWorkspaceOwner normalizes email and removes key when set to null', () => {
    setActiveWorkspaceOwner('  ANISHPANDEY0415@GMAIL.COM ');
    expect(localStorage.getItem(ACTIVE_WORKSPACE_OWNER_KEY)).toBe(ACCOUNT_B);
    expect(getActiveWorkspaceOwner()).toBe(ACCOUNT_B);

    setActiveWorkspaceOwner(null);
    expect(localStorage.getItem(ACTIVE_WORKSPACE_OWNER_KEY)).toBeNull();
    expect(getActiveWorkspaceOwner()).toBeNull();
  });
});

describe('googleDrive: hard cross-account upload/restore firewalls & race fuzzing', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetDriveSyncRuntimeState();
    clearDriveToken(false);
    vi.restoreAllMocks();
  });

  it('syncBackupToDrive blocks cross-account upload (Account A workspace -> Account B auth) with ZERO fetch calls', async () => {
    seedValidSessionToken();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const payloadA = makePayload(ACCOUNT_A, [makeChat('c-a1', 'Account A Private Chat')]);
    await expect(
      syncBackupToDrive('test-cid', payloadA, {
        interactive: false,
        force: true,
        expectedOwnerEmail: ACCOUNT_B,
        workspaceOwner: ACCOUNT_A,
        authEpoch: 1,
        getCurrentAuthEpoch: () => 1,
      })
    ).rejects.toBeInstanceOf(CrossAccountBlockedError);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('syncBackupToDrive blocks stale debounced upload after authEpoch bump (Sign Out / Account Switch race)', async () => {
    seedValidSessionToken();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    let currentEpoch = 1;
    const payloadA = makePayload(ACCOUNT_A, [makeChat('c-a1', 'Stale Upload')]);
    // Simulate Sign Out / Account Switch bumping epoch to 2 before timer fires
    currentEpoch = 2;

    await expect(
      syncBackupToDrive('test-cid', payloadA, {
        interactive: false,
        force: true,
        expectedOwnerEmail: ACCOUNT_A,
        workspaceOwner: ACCOUNT_A,
        authEpoch: 1,
        getCurrentAuthEpoch: () => currentEpoch,
      })
    ).rejects.toBeInstanceOf(CrossAccountBlockedError);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('syncBackupToDrive aborts mid-flight before PATCH/POST if authEpoch changes while looking up Drive folder', async () => {
    seedValidSessionToken();
    let currentEpoch = 1;

    const fetchSpy = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('mimeType')) {
        // Account switch happens while Drive folder lookup is in flight!
        currentEpoch = 2;
        return {
          ok: true,
          status: 200,
          json: async () => ({ files: [{ id: 'folder-a' }] }),
        };
      }
      if (url.includes('jimmy_ai_backup.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ files: [{ id: 'file-a' }] }),
        };
      }
      throw new Error(`Unexpected upload call: ${url}`);
    });
    vi.stubGlobal('fetch', fetchSpy);

    const payloadA = makePayload(ACCOUNT_A, [makeChat('c-a1', 'Mid-flight Race')]);
    await expect(
      syncBackupToDrive('test-cid', payloadA, {
        interactive: false,
        force: true,
        expectedOwnerEmail: ACCOUNT_A,
        workspaceOwner: ACCOUNT_A,
        authEpoch: 1,
        getCurrentAuthEpoch: () => currentEpoch,
      })
    ).rejects.toBeInstanceOf(CrossAccountBlockedError);

    // Must NOT have called upload endpoint
    const uploadCalls = fetchSpy.mock.calls.filter(([u]) => String(u).includes('/upload/drive/'));
    expect(uploadCalls).toHaveLength(0);
  });

  it('restoreBackupFromDrive NEVER seeds Account B new Drive from Account A local payload when allowSeedFromLocal=false', async () => {
    seedValidSessionToken();
    const uploadedBodies: string[] = [];

    const fetchSpy = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('mimeType')) {
        return { ok: true, status: 200, json: async () => ({ files: [{ id: 'folder-b' }] }) };
      }
      if (url.includes('jimmy_ai_backup.json') && !url.includes('/upload/')) {
        // Account B has NO backup file yet
        return { ok: true, status: 200, json: async () => ({ files: [] }) };
      }
      if (url.includes('/upload/drive/v3/files')) {
        uploadedBodies.push(String(init?.body || ''));
        return { ok: true, status: 200, json: async () => ({ id: 'file-b-new' }) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchSpy);

    const accountALocalPayload = makePayload(ACCOUNT_A, [
      makeChat('a-secret-1', 'Account A Private Chat 1'),
      makeChat('a-secret-2', 'Account A Private Chat 2'),
    ]);

    const restored = await restoreBackupFromDrive('test-cid', accountALocalPayload, {
      interactive: false,
      expectedOwnerEmail: ACCOUNT_B,
      localOwnerEmail: ACCOUNT_A,
      allowSeedFromLocal: false,
      authEpoch: 1,
      getCurrentAuthEpoch: () => 1,
    });

    expect(restored.chats).toEqual([]);
    expect(restored.folders).toEqual([]);
    expect(restored.ownerEmail).toBe(ACCOUNT_B);
    expect(uploadedBodies).toHaveLength(1);
    expect(uploadedBodies[0]).not.toContain('Account A Private Chat');
    expect(uploadedBodies[0]).toContain(ACCOUNT_B);
  });

  it('restoreBackupFromDrive blocks seeding even if allowSeedFromLocal=true when localOwnerEmail !== expectedOwnerEmail', async () => {
    seedValidSessionToken();
    const uploadedBodies: string[] = [];

    const fetchSpy = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('mimeType')) {
        return { ok: true, status: 200, json: async () => ({ files: [{ id: 'folder-b' }] }) };
      }
      if (url.includes('jimmy_ai_backup.json') && !url.includes('/upload/')) {
        return { ok: true, status: 200, json: async () => ({ files: [] }) };
      }
      if (url.includes('/upload/drive/v3/files')) {
        uploadedBodies.push(String(init?.body || ''));
        return { ok: true, status: 200, json: async () => ({ id: 'file-b-new' }) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchSpy);

    const restored = await restoreBackupFromDrive(
      'test-cid',
      makePayload(ACCOUNT_A, [makeChat('leak', 'Should Never Seed')]),
      {
        interactive: false,
        expectedOwnerEmail: ACCOUNT_B,
        localOwnerEmail: ACCOUNT_A,
        allowSeedFromLocal: true,
      }
    );

    expect(restored.chats).toEqual([]);
    expect(uploadedBodies[0]).not.toContain('Should Never Seed');
  });

  it('cached Drive folderId/fileId isolation: switching accounts invalidates Account A IDs so Account B never patches file-A', async () => {
    seedValidSessionToken();
    const scopeA = normalizeAccountScope(ACCOUNT_A);
    const scopeB = normalizeAccountScope(ACCOUNT_B);

    setCachedDriveFolderId(scopeA, 'folder-A-secret');
    setCachedDriveFileId(scopeA, 'file-A-secret');
    expect(getCachedDriveFolderId(scopeA)).toBe('folder-A-secret');
    expect(getCachedDriveFolderId(scopeB)).toBeNull();

    // Switch to Account B and reset Account A cache
    resetDriveSyncRuntimeState(scopeA);
    expect(getCachedDriveFolderId(scopeA)).toBeNull();
    expect(getCachedDriveFileId(scopeA)).toBeNull();

    const calledUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        calledUrls.push(url);
        if (url.includes('mimeType')) {
          return { ok: true, status: 200, json: async () => ({ files: [{ id: 'folder-B-clean' }] }) };
        }
        if (url.includes('jimmy_ai_backup.json') && !url.includes('/upload/')) {
          return { ok: true, status: 200, json: async () => ({ files: [{ id: 'file-B-clean' }] }) };
        }
        return { ok: true, status: 200, json: async () => ({ id: 'file-B-clean' }) };
      })
    );

    await syncBackupToDrive('test-cid', makePayload(ACCOUNT_B, [makeChat('b1', 'B Chat')]), {
      interactive: false,
      force: true,
      expectedOwnerEmail: ACCOUNT_B,
      workspaceOwner: ACCOUNT_B,
      authEpoch: 1,
      getCurrentAuthEpoch: () => 1,
    });

    expect(calledUrls.some((u) => u.includes('folder-A-secret') || u.includes('file-A-secret'))).toBe(false);
    expect(calledUrls.some((u) => u.includes('file-B-clean'))).toBe(true);
    expect(getCachedDriveFolderId(scopeB)).toBe('folder-B-clean');
    expect(getCachedDriveFileId(scopeB)).toBe('file-B-clean');

    clearDriveAccountCache(scopeB);
    expect(getCachedDriveFolderId(scopeB)).toBeNull();
    expect(getCachedDriveFileId(scopeB)).toBeNull();
  });

  it('resetDriveBackupForAccount overwrites ONLY authenticated email Drive backup with clean empty payload', async () => {
    seedValidSessionToken();
    const uploadedBodies: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('mimeType')) {
          return { ok: true, status: 200, json: async () => ({ files: [{ id: 'folder-0415' }] }) };
        }
        if (url.includes('jimmy_ai_backup.json') && !url.includes('/upload/')) {
          return { ok: true, status: 200, json: async () => ({ files: [{ id: 'file-0415' }] }) };
        }
        if (url.includes('/upload/drive/v3/files/file-0415')) {
          uploadedBodies.push(String(init?.body || ''));
          return { ok: true, status: 200, json: async () => ({ id: 'file-0415' }) };
        }
        throw new Error(`Unexpected URL: ${url}`);
      })
    );

    const ts = await resetDriveBackupForAccount('test-cid', ACCOUNT_B, {
      interactive: false,
      authEpoch: 3,
      getCurrentAuthEpoch: () => 3,
    });
    expect(ts).toBeGreaterThan(0);
    expect(uploadedBodies).toHaveLength(1);
    expect(uploadedBodies[0]).toContain(`"ownerEmail":"${ACCOUNT_B}"`);
    expect(uploadedBodies[0]).toContain('"chats":[]');
    expect(uploadedBodies[0]).toContain('"folders":[]');
  });

  it('resetDriveBackupForAccount rejects empty or guest email with CrossAccountBlockedError', async () => {
    await expect(resetDriveBackupForAccount('test-cid', '')).rejects.toBeInstanceOf(
      CrossAccountBlockedError
    );
    await expect(resetDriveBackupForAccount('test-cid', 'guest')).rejects.toBeInstanceOf(
      CrossAccountBlockedError
    );
  });

  it('sanitizeBackupPayload normalizes and preserves ownerEmail', () => {
    const clean = sanitizeBackupPayload(makePayload('  ANISHPANDEY0415@GMAIL.COM ', []));
    expect(clean.ownerEmail).toBe(ACCOUNT_B);
  });
});

describe('ProfileSettingsModal: Reset My Drive Backup confirmation guard', () => {
  it.each<{
    label: string;
    typedText: string;
    expectedEmail: string | null | undefined;
    authenticatedEmail: string | null | undefined;
    expected: boolean;
  }>([
    { label: 'exact DELETE + matching email allowed', typedText: 'DELETE', expectedEmail: ACCOUNT_B, authenticatedEmail: ACCOUNT_B, expected: true },
    { label: 'exact DELETE + trimmed whitespace allowed', typedText: '  DELETE  ', expectedEmail: ACCOUNT_B, authenticatedEmail: ACCOUNT_B, expected: true },
    { label: 'exact DELETE + case-insensitive email match allowed', typedText: 'DELETE', expectedEmail: 'ANISHPANDEY0415@GMAIL.COM', authenticatedEmail: ACCOUNT_B, expected: true },
    { label: 'lowercase delete rejected', typedText: 'delete', expectedEmail: ACCOUNT_B, authenticatedEmail: ACCOUNT_B, expected: false },
    { label: 'mixed case Delete rejected', typedText: 'Delete', expectedEmail: ACCOUNT_B, authenticatedEmail: ACCOUNT_B, expected: false },
    { label: 'empty text rejected', typedText: '', expectedEmail: ACCOUNT_B, authenticatedEmail: ACCOUNT_B, expected: false },
    { label: 'wrong word CONFIRM rejected', typedText: 'CONFIRM', expectedEmail: ACCOUNT_B, authenticatedEmail: ACCOUNT_B, expected: false },
    { label: 'partial DEL rejected', typedText: 'DEL', expectedEmail: ACCOUNT_B, authenticatedEmail: ACCOUNT_B, expected: false },
    { label: 'mismatched email A vs B rejected', typedText: 'DELETE', expectedEmail: ACCOUNT_A, authenticatedEmail: ACCOUNT_B, expected: false },
    { label: 'mismatched email B vs A rejected', typedText: 'DELETE', expectedEmail: ACCOUNT_B, authenticatedEmail: ACCOUNT_A, expected: false },
    { label: 'null authenticated email rejected', typedText: 'DELETE', expectedEmail: ACCOUNT_B, authenticatedEmail: null, expected: false },
    { label: 'guest email rejected', typedText: 'DELETE', expectedEmail: 'guest', authenticatedEmail: 'guest', expected: false },
  ])('canConfirmDriveReset: $label -> $expected', ({ typedText, expectedEmail, authenticatedEmail, expected }) => {
    expect(
      canConfirmDriveReset({
        typedText,
        expectedEmail,
        authenticatedEmail,
      })
    ).toBe(expected);
  });
});
