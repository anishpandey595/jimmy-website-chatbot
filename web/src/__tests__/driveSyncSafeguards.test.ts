import { beforeEach, describe, expect, it } from 'vitest';
import {
  computePayloadContentHash,
  getLastSyncedHash,
  mergeDriveBackups,
  sanitizeBackupPayload,
  sanitizeByokSettingsForBackup,
  setLastSyncedHash,
} from '../services/googleDrive';
import {
  DEFAULT_BYOK_SETTINGS,
  type ChatSession,
  type DriveBackupPayload,
  type Folder,
} from '../types';

function makeChat(overrides: Partial<ChatSession> = {}): ChatSession {
  return {
    id: overrides.id || 'chat-1',
    title: overrides.title || 'Hello',
    folderId: overrides.folderId ?? null,
    messages: overrides.messages || [
      { id: 'm1', role: 'user', content: 'Hi', createdAt: 1000 },
    ],
    createdAt: overrides.createdAt ?? 1000,
    updatedAt: overrides.updatedAt ?? 2000,
    ...(overrides.pinned ? { pinned: true } : {}),
  };
}

function makeFolder(overrides: Partial<Folder> = {}): Folder {
  return {
    id: overrides.id || 'folder-1',
    name: overrides.name || 'Work',
    color: overrides.color || 'blue',
    icon: overrides.icon || 'folder',
    collapsed: overrides.collapsed ?? false,
    createdAt: overrides.createdAt ?? 1000,
    updatedAt: overrides.updatedAt ?? 2000,
  };
}

function makePayload(overrides: Partial<DriveBackupPayload> = {}): DriveBackupPayload {
  return {
    version: 2,
    exportedAt: Date.now(),
    chats: overrides.chats ?? [],
    folders: overrides.folders ?? [],
    byokSettings: overrides.byokSettings ?? { ...DEFAULT_BYOK_SETTINGS },
    deletedChatIds: overrides.deletedChatIds ?? {},
    deletedFolderIds: overrides.deletedFolderIds ?? {},
  };
}

describe('driveSyncSafeguards', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it.each([
    ['gemini', 'AIzaSySecret123'],
    ['groq', 'gsk_secret456'],
    ['nvidia', 'nvapi-secret789'],
    ['grok', 'xai-secret000'],
    ['openrouter', 'sk-or-secret999'],
  ] as const)('sanitizeByokSettingsForBackup strips %s API key completely', (provider, secret) => {
    const sanitized = sanitizeByokSettingsForBackup({
      ...DEFAULT_BYOK_SETTINGS,
      keys: { ...DEFAULT_BYOK_SETTINGS.keys, [provider]: secret },
      kaggleTunnelApiKey: 'my-secret-tunnel-token',
    });
    expect(sanitized.keys[provider]).toBe('');
    expect(sanitized.kaggleTunnelApiKey).toBe('');
  });

  it('sanitizeByokSettingsForBackup preserves non-secret preferences & kaggleModels', () => {
    const sanitized = sanitizeByokSettingsForBackup({
      ...DEFAULT_BYOK_SETTINGS,
      useByokMode: true,
      selectedModelId: 'openai/gpt-oss-120b',
      sendOnEnter: false,
      kaggleModels: [
        {
          id: 'kaggle/qwen',
          name: 'Qwen Kaggle',
          provider: 'kaggle',
          badges: ['Code'],
          enabled: true,
        },
      ],
    });
    expect(sanitized.useByokMode).toBe(true);
    expect(sanitized.selectedModelId).toBe('openai/gpt-oss-120b');
    expect(sanitized.sendOnEnter).toBe(false);
    expect(sanitized.kaggleModels).toHaveLength(1);
  });

  it('computePayloadContentHash is deterministic regardless of chat/folder/tombstone order', () => {
    const c1 = makeChat({ id: 'a', title: 'Alpha' });
    const c2 = makeChat({ id: 'b', title: 'Beta' });
    const f1 = makeFolder({ id: 'f1', name: 'One' });
    const f2 = makeFolder({ id: 'f2', name: 'Two' });
    const now = Date.now();

    const p1 = makePayload({
      exportedAt: 11111,
      chats: [c1, c2],
      folders: [f1, f2],
      deletedChatIds: { z: now, y: now - 100 },
    });
    const p2 = makePayload({
      exportedAt: 99999,
      chats: [c2, c1],
      folders: [f2, f1],
      deletedChatIds: { y: now - 100, z: now },
    });

    expect(computePayloadContentHash(p1)).toBe(computePayloadContentHash(p2));
  });

  it.each([
    ['chat title change', (p: DriveBackupPayload) => ({ ...p, chats: [makeChat({ title: 'Changed' })] })],
    ['message content change', (p: DriveBackupPayload) => ({ ...p, chats: [makeChat({ messages: [{ id: 'm1', role: 'user', content: 'Updated', createdAt: 1000 }] })] })],
    ['folder added', (p: DriveBackupPayload) => ({ ...p, folders: [makeFolder({ id: 'f-new' })] })],
    ['tombstone added', (p: DriveBackupPayload) => ({ ...p, deletedChatIds: { 'deleted-1': Date.now() } })],
    ['selectedModelId change', (p: DriveBackupPayload) => ({ ...p, byokSettings: { ...p.byokSettings, selectedModelId: 'other-model' } })],
  ])('computePayloadContentHash detects mutation: %s', (_label, mutate) => {
    const base = makePayload({ chats: [makeChat()] });
    const mutated = mutate(base);
    expect(computePayloadContentHash(base)).not.toBe(computePayloadContentHash(mutated));
  });

  it('lastSyncedHash persists and clears in localStorage', () => {
    expect(getLastSyncedHash()).toBeNull();
    setLastSyncedHash('abc123:42');
    expect(getLastSyncedHash()).toBe('abc123:42');
    setLastSyncedHash(null);
    expect(getLastSyncedHash()).toBeNull();
  });

  it('empty local state never wipes non-empty cloud backup during merge', () => {
    const local = makePayload({ chats: [], folders: [] });
    const remote = makePayload({
      chats: [makeChat({ id: 'remote-1', title: 'Cloud Chat' })],
      folders: [makeFolder({ id: 'rf-1', name: 'Cloud Folder' })],
      byokSettings: { ...DEFAULT_BYOK_SETTINGS, selectedModelId: 'openai/gpt-oss-120b' },
    });

    const { merged } = mergeDriveBackups(local, remote);
    expect(merged.chats).toHaveLength(1);
    expect(merged.chats[0].title).toBe('Cloud Chat');
    expect(merged.folders).toHaveLength(1);
    expect(merged.byokSettings.selectedModelId).toBe('openai/gpt-oss-120b');
  });

  it('mergeDriveBackups preserves local BYOK keys while stripping remote secrets and flagging upload', () => {
    const local = makePayload({
      byokSettings: {
        ...DEFAULT_BYOK_SETTINGS,
        keys: { ...DEFAULT_BYOK_SETTINGS.keys, gemini: 'AIza-local-only' },
      },
    });
    const remote = makePayload({
      byokSettings: {
        ...DEFAULT_BYOK_SETTINGS,
        keys: { ...DEFAULT_BYOK_SETTINGS.keys, groq: 'gsk_leaked_in_old_backup' },
      },
    });

    const { merged, needsUpload } = mergeDriveBackups(local, remote);
    expect(merged.byokSettings.keys.gemini).toBe('AIza-local-only');
    expect(merged.byokSettings.keys.groq).toBe('');
    expect(needsUpload).toBe(true);
  });

  it('30-day deletion tombstones suppress older chats and folders', () => {
    const now = Date.now();
    const local = makePayload({
      deletedChatIds: { 'chat-del': now },
      deletedFolderIds: { 'folder-del': now },
    });
    const remote = makePayload({
      chats: [makeChat({ id: 'chat-del', updatedAt: now - 5000 })],
      folders: [makeFolder({ id: 'folder-del', updatedAt: now - 5000 })],
    });

    const { merged } = mergeDriveBackups(local, remote);
    expect(merged.chats).toHaveLength(0);
    expect(merged.folders).toHaveLength(0);
  });

  it('newer chat updatedAt resurrects item over older tombstone', () => {
    const now = Date.now();
    const local = makePayload({
      chats: [makeChat({ id: 'c-resurrect', updatedAt: now })],
    });
    const remote = makePayload({
      deletedChatIds: { 'c-resurrect': now - 10_000 },
    });

    const { merged } = mergeDriveBackups(local, remote);
    expect(merged.chats).toHaveLength(1);
    expect(merged.chats[0].id).toBe('c-resurrect');
  });

  it('tombstones older than 30 days are pruned cleanly', () => {
    const oldTs = Date.now() - 31 * 24 * 60 * 60 * 1000;
    const recentTs = Date.now() - 1000;
    const clean = sanitizeBackupPayload(
      makePayload({
        deletedChatIds: { old: oldTs, recent: recentTs, invalid: -5 },
      })
    );
    expect(clean.deletedChatIds).toEqual({ recent: recentTs });
  });

  it('concurrent chat merge picks newer updatedAt', () => {
    const local = makePayload({
      chats: [makeChat({ id: 'c1', title: 'Local Newer', updatedAt: 5000 })],
    });
    const remote = makePayload({
      chats: [makeChat({ id: 'c1', title: 'Remote Older', updatedAt: 3000 })],
    });
    const { merged } = mergeDriveBackups(local, remote);
    expect(merged.chats[0].title).toBe('Local Newer');
  });

  it('concurrent chat merge tie-breaks equal updatedAt by longer message history', () => {
    const local = makePayload({
      chats: [
        makeChat({
          id: 'c1',
          updatedAt: 5000,
          messages: [
            { id: '1', role: 'user', content: 'a', createdAt: 1 },
            { id: '2', role: 'assistant', content: 'b', createdAt: 2 },
          ],
        }),
      ],
    });
    const remote = makePayload({
      chats: [
        makeChat({
          id: 'c1',
          updatedAt: 5000,
          messages: [{ id: '1', role: 'user', content: 'a', createdAt: 1 }],
        }),
      ],
    });
    const { merged } = mergeDriveBackups(local, remote);
    expect(merged.chats[0].messages).toHaveLength(2);
  });

  it('resets orphaned chat folderId to null when folder is deleted', () => {
    const now = Date.now();
    const local = makePayload({
      chats: [makeChat({ id: 'c1', folderId: 'f-deleted', updatedAt: now })],
      deletedFolderIds: { 'f-deleted': now },
    });
    const remote = makePayload({
      folders: [makeFolder({ id: 'f-deleted', updatedAt: now - 1000 })],
    });
    const { merged } = mergeDriveBackups(local, remote);
    expect(merged.chats[0].folderId).toBeNull();
  });

  it('strips raw base64 data: and blob: URLs from message artifacts before Drive upload', () => {
    const payload = makePayload({
      chats: [
        makeChat({
          messages: [
            {
              id: 'm1',
              role: 'assistant',
              content: 'Here is your image and audio',
              createdAt: 1000,
              artifacts: [
                {
                  id: 'a1',
                  type: 'image',
                  title: 'NIM Image',
                  url: 'data:image/jpeg;base64,' + 'A'.repeat(5000),
                  blobKey: 'a1',
                  createdAt: 1000,
                },
                {
                  id: 'a2',
                  type: 'audio',
                  title: 'Audio Clip',
                  url: 'blob:https://askjimmy.me/1234',
                  blobKey: 'a2',
                  createdAt: 1000,
                },
                {
                  id: 'a3',
                  type: 'image',
                  title: 'Pollinations URL',
                  url: 'https://image.pollinations.ai/prompt/sunset?width=768&height=768&nologo=true',
                  createdAt: 1000,
                },
              ],
            },
          ],
        }),
      ],
    });

    const clean = sanitizeBackupPayload(payload);
    const arts = clean.chats[0].messages[0].artifacts!;
    expect(arts[0].url).toBeUndefined();
    expect(arts[0].blobKey).toBe('a1');
    expect(arts[1].url).toBeUndefined();
    expect(arts[1].blobKey).toBe('a2');
    expect(arts[2].url).toContain('https://image.pollinations.ai/');
  });

  it('strips oversized attachment dataUrls (>128KB) while keeping small thumbnails', () => {
    const payload = makePayload({
      chats: [
        makeChat({
          messages: [
            {
              id: 'm1',
              role: 'user',
              content: 'check files',
              createdAt: 1000,
              attachments: [
                { id: 'small', name: 'small.png', type: 'image/png', size: 100, dataUrl: 'data:image/png;base64,abc' },
                { id: 'big', name: 'big.png', type: 'image/png', size: 200000, dataUrl: 'data:image/png;base64,' + 'X'.repeat(150_000) },
              ],
            },
          ],
        }),
      ],
    });
    const clean = sanitizeBackupPayload(payload);
    expect(clean.chats[0].messages[0].attachments![0].dataUrl).toBe('data:image/png;base64,abc');
    expect(clean.chats[0].messages[0].attachments![1].dataUrl).toBe('');
  });

  it('handles malformed/partial Drive payload gracefully without throwing', () => {
    const malformed = {
      version: 0,
      exportedAt: 0,
      chats: null,
      folders: undefined,
      byokSettings: undefined,
      deletedChatIds: { bad: Number.NaN },
    } as unknown as DriveBackupPayload;

    const clean = sanitizeBackupPayload(malformed);
    expect(clean.version).toBe(2);
    expect(clean.chats).toEqual([]);
    expect(clean.folders).toEqual([]);
    expect(clean.deletedChatIds).toEqual({});
  });

  it('does not trigger upload when local and remote are already identical', () => {
    const shared = makePayload({
      chats: [makeChat({ id: 'c1', updatedAt: 2000 })],
      folders: [makeFolder({ id: 'f1', updatedAt: 2000 })],
    });
    const { needsUpload } = mergeDriveBackups(shared, shared);
    expect(needsUpload).toBe(false);
  });

  it('merges distinct local and remote folders without dropping either', () => {
    const local = makePayload({ folders: [makeFolder({ id: 'f-local', name: 'Local' })] });
    const remote = makePayload({ folders: [makeFolder({ id: 'f-remote', name: 'Remote' })] });
    const { merged, needsUpload } = mergeDriveBackups(local, remote);
    expect(merged.folders.map((f) => f.id).sort()).toEqual(['f-local', 'f-remote']);
    expect(needsUpload).toBe(true);
  });

  it('merges distinct kaggleModels from local and remote without duplicates', () => {
    const local = makePayload({
      byokSettings: {
        ...DEFAULT_BYOK_SETTINGS,
        kaggleModels: [
          { id: 'k1', name: 'K1', provider: 'kaggle', badges: ['Code'], enabled: true },
        ],
      },
    });
    const remote = makePayload({
      byokSettings: {
        ...DEFAULT_BYOK_SETTINGS,
        kaggleModels: [
          { id: 'k1', name: 'K1 Old', provider: 'kaggle', badges: ['Code'], enabled: true },
          { id: 'k2', name: 'K2', provider: 'kaggle', badges: ['Reasoning'], enabled: true },
        ],
      },
    });
    const { merged } = mergeDriveBackups(local, remote);
    expect(merged.byokSettings.kaggleModels.map((m) => m.id).sort()).toEqual(['k1', 'k2']);
    expect(merged.byokSettings.kaggleModels.find((m) => m.id === 'k1')?.name).toBe('K1');
  });

  it('sorts merged chats by updatedAt descending', () => {
    const local = makePayload({
      chats: [makeChat({ id: 'old', updatedAt: 1000 }), makeChat({ id: 'newest', updatedAt: 9000 })],
    });
    const remote = makePayload({
      chats: [makeChat({ id: 'mid', updatedAt: 5000 })],
    });
    const { merged } = mergeDriveBackups(local, remote);
    expect(merged.chats.map((c) => c.id)).toEqual(['newest', 'mid', 'old']);
  });

  it('preserves pinned flag on chats through sanitizeBackupPayload', () => {
    const clean = sanitizeBackupPayload(
      makePayload({ chats: [makeChat({ id: 'p1', pinned: true })] })
    );
    expect(clean.chats[0].pinned).toBe(true);
  });

  it('keeps remote tombstones when merging with empty local tombstones', () => {
    const ts = Date.now() - 5000;
    const local = makePayload({ deletedChatIds: {} });
    const remote = makePayload({ deletedChatIds: { 'gone-1': ts } });
    const { merged } = mergeDriveBackups(local, remote);
    expect(merged.deletedChatIds?.['gone-1']).toBe(ts);
  });
});
