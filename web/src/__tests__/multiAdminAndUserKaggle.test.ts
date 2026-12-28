import { describe, expect, it } from 'vitest';
import {
  DIRECTORY_REFRESH_INTERVAL_MS,
  MAX_DELEGATED_ADMINS,
  resolveUserRole,
  shouldUpdateDirectoryEntry,
  upsertDirectoryEntry,
  validateDelegatedAdminChange,
  type DirectoryUserRecord,
} from '../../../workers/jimmy-api-proxy/src/accessControl';
import {
  generateUserKaggleAutoConnectCell,
  generateUserPairingToken,
  isValidUserPairingTokenFormat,
  resolveUserKaggleModelConfig,
  USER_KAGGLE_HEADER,
  validateUserKaggleTunnelUrl,
} from '../../../workers/jimmy-api-proxy/src/userKaggle';
import {
  groupModelsForSelector,
  resolveFallbackModelId,
  resolvePersonalKaggleBaseUrl,
} from '../services/modelGrouping';
import type { ModelDefinition } from '../types';

const SUPER_ADMIN = 'anishpandey595@gmail.com';

describe('Multi-Admin Role Resolution & Delegation Guards', () => {
  it.each([
    {
      label: 'matches Super Admin exactly',
      email: 'anishpandey595@gmail.com',
      delegated: [],
      expected: 'super_admin',
    },
    {
      label: 'matches Super Admin case-insensitively with whitespace',
      email: '  AnishPandey595@GMAIL.COM  ',
      delegated: ['other@example.com'],
      expected: 'super_admin',
    },
    {
      label: 'matches delegated admin case-insensitively',
      email: 'Friend@Example.com',
      delegated: ['friend@example.com'],
      expected: 'admin',
    },
    {
      label: 'returns user for regular signed-in Google account',
      email: 'guest@example.com',
      delegated: ['friend@example.com'],
      expected: 'user',
    },
    {
      label: 'returns user for empty email',
      email: '',
      delegated: ['friend@example.com'],
      expected: 'user',
    },
    {
      label: 'returns user for malformed email',
      email: 'not-an-email',
      delegated: ['not-an-email'],
      expected: 'user',
    },
    {
      label: 'returns user for null/undefined email',
      email: undefined,
      delegated: ['friend@example.com'],
      expected: 'user',
    },
  ])('resolveUserRole: $label', ({ email, delegated, expected }) => {
    expect(resolveUserRole(email, SUPER_ADMIN, delegated)).toBe(expected);
  });

  it.each([
    {
      label: 'Super Admin grants new delegated admin',
      input: {
        action: 'grant' as const,
        actorRole: 'super_admin' as const,
        targetEmail: '  NewAdmin@Example.com ',
        superAdminEmail: SUPER_ADMIN,
        currentDelegated: ['alpha@example.com'],
      },
      expectOk: true,
      expectedChanged: true,
      expectedNext: ['alpha@example.com', 'newadmin@example.com'],
    },
    {
      label: 'Super Admin duplicate grant is idempotent',
      input: {
        action: 'grant' as const,
        actorRole: 'super_admin' as const,
        targetEmail: 'alpha@example.com',
        superAdminEmail: SUPER_ADMIN,
        currentDelegated: ['alpha@example.com'],
      },
      expectOk: true,
      expectedChanged: false,
      expectedNext: ['alpha@example.com'],
    },
    {
      label: 'Super Admin granting self is idempotent no-op',
      input: {
        action: 'grant' as const,
        actorRole: 'super_admin' as const,
        targetEmail: SUPER_ADMIN,
        superAdminEmail: SUPER_ADMIN,
        currentDelegated: ['alpha@example.com'],
      },
      expectOk: true,
      expectedChanged: false,
      expectedNext: ['alpha@example.com'],
    },
    {
      label: 'Super Admin revokes existing delegated admin',
      input: {
        action: 'revoke' as const,
        actorRole: 'super_admin' as const,
        targetEmail: 'ALPHA@example.com',
        superAdminEmail: SUPER_ADMIN,
        currentDelegated: ['alpha@example.com', 'beta@example.com'],
      },
      expectOk: true,
      expectedChanged: true,
      expectedNext: ['beta@example.com'],
    },
    {
      label: 'Super Admin revoking absent email is idempotent',
      input: {
        action: 'revoke' as const,
        actorRole: 'super_admin' as const,
        targetEmail: 'ghost@example.com',
        superAdminEmail: SUPER_ADMIN,
        currentDelegated: ['alpha@example.com'],
      },
      expectOk: true,
      expectedChanged: false,
      expectedNext: ['alpha@example.com'],
    },
    {
      label: 'Delegated admin trying to grant receives 403',
      input: {
        action: 'grant' as const,
        actorRole: 'admin' as const,
        targetEmail: 'evil@example.com',
        superAdminEmail: SUPER_ADMIN,
        currentDelegated: [],
      },
      expectOk: false,
      expectedStatus: 403,
    },
    {
      label: 'Delegated admin trying to revoke receives 403',
      input: {
        action: 'revoke' as const,
        actorRole: 'admin' as const,
        targetEmail: 'alpha@example.com',
        superAdminEmail: SUPER_ADMIN,
        currentDelegated: ['alpha@example.com'],
      },
      expectOk: false,
      expectedStatus: 403,
    },
    {
      label: 'Regular user trying to grant receives 403',
      input: {
        action: 'grant' as const,
        actorRole: 'user' as const,
        targetEmail: 'evil@example.com',
        superAdminEmail: SUPER_ADMIN,
        currentDelegated: [],
      },
      expectOk: false,
      expectedStatus: 403,
    },
    {
      label: 'Refuses revoking immutable Super Admin owner (400)',
      input: {
        action: 'revoke' as const,
        actorRole: 'super_admin' as const,
        targetEmail: SUPER_ADMIN,
        superAdminEmail: SUPER_ADMIN,
        currentDelegated: ['alpha@example.com'],
      },
      expectOk: false,
      expectedStatus: 400,
    },
    {
      label: 'Rejects invalid email on grant (400)',
      input: {
        action: 'grant' as const,
        actorRole: 'super_admin' as const,
        targetEmail: 'bad-email',
        superAdminEmail: SUPER_ADMIN,
        currentDelegated: [],
      },
      expectOk: false,
      expectedStatus: 400,
    },
  ])('validateDelegatedAdminChange: $label', ({ input, expectOk, expectedChanged, expectedNext, expectedStatus }) => {
    const res = validateDelegatedAdminChange(input);
    expect(res.ok).toBe(expectOk);
    if (res.ok) {
      expect(res.changed).toBe(expectedChanged);
      expect(res.nextDelegated).toEqual(expectedNext);
    } else {
      expect(res.status).toBe(expectedStatus);
    }
  });

  it('enforces MAX_DELEGATED_ADMINS cap', () => {
    const full = Array.from({ length: MAX_DELEGATED_ADMINS }, (_, i) => `adm${i}@example.com`);
    const res = validateDelegatedAdminChange({
      action: 'grant',
      actorRole: 'super_admin',
      targetEmail: 'overflow@example.com',
      superAdminEmail: SUPER_ADMIN,
      currentDelegated: full,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(400);
    }
  });
});

describe('KV-Budget-Safe User Directory Throttling', () => {
  const NOW = 1_750_000_000_000;
  const existing: DirectoryUserRecord = {
    email: 'dev@example.com',
    name: 'Dev User',
    picture: 'https://lh3.googleusercontent.com/a/photo',
    firstSeenAt: NOW - 10_000_000,
    lastSeenAt: NOW - 60_000,
  };

  it('writes when user is brand new', () => {
    expect(shouldUpdateDirectoryEntry(undefined, { name: 'New' }, NOW)).toBe(true);
  });

  it('skips KV write when lastSeenAt is within 24h and metadata unchanged', () => {
    expect(shouldUpdateDirectoryEntry(existing, { name: 'Dev User', picture: existing.picture }, NOW)).toBe(false);
  });

  it('skips KV write at exact 24h boundary', () => {
    const atBoundary = { ...existing, lastSeenAt: NOW - DIRECTORY_REFRESH_INTERVAL_MS };
    expect(shouldUpdateDirectoryEntry(atBoundary, { name: 'Dev User', picture: existing.picture }, NOW)).toBe(false);
  });

  it('writes when lastSeenAt is > 24h stale', () => {
    const stale = { ...existing, lastSeenAt: NOW - DIRECTORY_REFRESH_INTERVAL_MS - 1 };
    expect(shouldUpdateDirectoryEntry(stale, { name: 'Dev User', picture: existing.picture }, NOW)).toBe(true);
  });

  it('writes when profile picture was previously missing', () => {
    const noPic = { ...existing, picture: undefined };
    expect(shouldUpdateDirectoryEntry(noPic, { picture: 'https://lh3.googleusercontent.com/a/new' }, NOW)).toBe(true);
  });

  it('upsertDirectoryEntry preserves firstSeenAt and skips write when throttled', () => {
    const dir = { 'dev@example.com': existing };
    const noOp = upsertDirectoryEntry(dir, { email: 'dev@example.com', name: 'Dev User', picture: existing.picture }, NOW);
    expect(noOp.changed).toBe(false);

    const stale = { 'dev@example.com': { ...existing, lastSeenAt: NOW - DIRECTORY_REFRESH_INTERVAL_MS - 5000 } };
    const updated = upsertDirectoryEntry(stale, { email: 'DEV@example.com', name: 'Dev User' }, NOW);
    expect(updated.changed).toBe(true);
    expect(updated.next['dev@example.com'].firstSeenAt).toBe(existing.firstSeenAt);
    expect(updated.next['dev@example.com'].lastSeenAt).toBe(NOW);
  });
});

describe('Strict Per-User Kaggle Tunnel URL Validator (SSRF & api.trycloudflare.com Guard)', () => {
  it.each([
    {
      raw: 'https://quiet-river-meadow-alpha.trycloudflare.com/v1',
      expected: 'https://quiet-river-meadow-alpha.trycloudflare.com/v1',
    },
    {
      raw: 'https://fast-cobalt-123.trycloudflare.com/',
      expected: 'https://fast-cobalt-123.trycloudflare.com',
    },
    {
      raw: 'https://my-gpu-node.ngrok-free.app/v1',
      expected: 'https://my-gpu-node.ngrok-free.app/v1',
    },
    {
      raw: 'https://demo-tunnel.ngrok-free.dev/v1',
      expected: 'https://demo-tunnel.ngrok-free.dev/v1',
    },
    {
      raw: 'https://demo-tunnel.ngrok.io/v1',
      expected: 'https://demo-tunnel.ngrok.io/v1',
    },
  ])('accepts valid HTTPS tunnel URL: $raw', ({ raw, expected }) => {
    expect(validateUserKaggleTunnelUrl(raw)).toBe(expected);
  });

  it.each([
    'http://quiet-river-meadow.trycloudflare.com/v1',
    'https://api.trycloudflare.com/tunnel',
    'https://singlelabel.trycloudflare.com/v1',
    'https://localhost:11434/v1',
    'https://127.0.0.1:11434/v1',
    'https://10.0.0.1/v1',
    'https://192.168.1.50/v1',
    'https://172.16.0.1/v1',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/v1',
    'https://evil.example.com/v1',
    'https://user:pass@quiet-river-meadow.trycloudflare.com/v1',
    'https://quiet-river.trycloudflare.com.evil.com/v1',
    '',
    'not-a-url',
  ])('rejects unsafe/invalid tunnel URL: %s', (badUrl) => {
    expect(() => validateUserKaggleTunnelUrl(badUrl)).toThrow();
  });
});

describe('Per-User Kaggle Pairing Token & Zero-Heartbeat Auto-Connect Cell', () => {
  it('generates cryptographically prefixed jk_usr_ tokens passing validation', () => {
    const t1 = generateUserPairingToken();
    const t2 = generateUserPairingToken();
    expect(t1).toMatch(/^jk_usr_/);
    expect(isValidUserPairingTokenFormat(t1)).toBe(true);
    expect(t1).not.toBe(t2);
    expect(isValidUserPairingTokenFormat('bad_token')).toBe(false);
    expect(isValidUserPairingTokenFormat('jk_usr_short')).toBe(false);
  });

  it.each([
    {
      presetId: 'qwen38-27b',
      expectedModel: 'huihui_ai/Qwen3.8-abliterated:27b',
      expectedCtx: '32768',
      expectedDual: true,
    },
    {
      presetId: 'qwen3-coder-30b',
      expectedModel: 'huihui_ai/qwen3-coder-abliterated:30b',
      expectedCtx: '32768',
      expectedDual: true,
    },
    {
      presetId: 'fast-14b',
      expectedModel: 'hf.co/mradermacher/Qwen2.5-14B-Instruct-abliterated-v2-GGUF:Q4_K_M',
      expectedCtx: '16384',
      expectedDual: false,
    },
    {
      customModelId: 'huihui_ai/custom-model-27b:q4',
      expectedModel: 'huihui_ai/custom-model-27b:q4',
      expectedCtx: '32768',
      expectedDual: true,
    },
    {
      customModelId: 'qwen2.5:7b',
      expectedModel: 'qwen2.5:7b',
      expectedCtx: '16384',
      expectedDual: false,
    },
  ])('resolves preset/custom config ($presetId $customModelId)', ({ presetId, customModelId, expectedModel, expectedCtx, expectedDual }) => {
    const cfg = resolveUserKaggleModelConfig({ presetId, customModelId });
    expect(cfg.modelId).toBe(expectedModel);
    expect(cfg.contextLength).toBe(expectedCtx);
    expect(cfg.requireDualT4).toBe(expectedDual);
  });

  it('rejects shell-injection custom model IDs', () => {
    expect(() => resolveUserKaggleModelConfig({ customModelId: 'foo; rm -rf /' })).toThrow();
  });

  it('generates hardened personal cell with ZERO admin secrets and ZERO heartbeat loops', () => {
    const tok = generateUserPairingToken();
    const cell = generateUserKaggleAutoConnectCell({
      webhookBaseUrl: 'https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev',
      pairingToken: tok,
      modelId: 'huihui_ai/Qwen3.8-abliterated:27b',
      contextLength: '32768',
      requireDualT4: true,
    });

    expect(cell).toContain('/api/user/kaggle/register');
    expect(cell).toContain('/api/user/kaggle/unregister');
    expect(cell).toContain(USER_KAGGLE_HEADER);
    expect(cell).toContain(tok);
    expect(cell).toContain('"OLLAMA_CONTEXT_LENGTH": CONTEXT_LENGTH');
    expect(cell).toContain('CONTEXT_LENGTH = "32768"');
    expect(cell).toContain('REQUIRE_DUAL_T4 = True');
    expect(cell).toContain('nvidia-smi');
    expect(cell).toContain('TPU v5e-8');
    expect(cell).toContain('(?!api\\.)');
    expect(cell).toContain('--protocol');
    expect(cell).toContain('https://ollama.com/install.sh');

    // STRICT: Never leak admin secrets or add periodic KV heartbeat polling
    expect(cell).not.toContain('KAGGLE_REGISTER_TOKEN');
    expect(cell).not.toContain('KAGGLE_WEBHOOK_SECRET');
    expect(cell).not.toContain('/api/internal/kaggle-heartbeat');
    expect(cell).not.toContain('/api/internal/kaggle-stage');
    expect(cell).not.toContain('X-Kaggle-Secret');

    // Public DNS readiness gate & explicit registration response checking
    expect(cell).toContain('def wait_for_public_tunnel(');
    expect(cell).toContain('timeout_seconds=45');
    expect(cell).toContain('poll_interval=2.0');
    expect(cell).toContain('isinstance(payload.get("data"), list)');
    expect(cell).toContain('def start_tunnel(max_attempts: int = 2)');
    expect(cell).toContain('reg_res.get("ok") is not True');
    expect(cell).toContain('reg_res.get("connected") is not True');
    expect(cell).toContain('reg_res.get("ignored") is True');
  });

  it('generates 14B personal cell with 16384 ctx and REQUIRE_DUAL_T4 = False', () => {
    const tok = generateUserPairingToken();
    const cell = generateUserKaggleAutoConnectCell({
      webhookBaseUrl: 'https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev',
      pairingToken: tok,
      modelId: 'hf.co/mradermacher/Qwen2.5-14B-Instruct-abliterated-v2-GGUF:Q4_K_M',
      contextLength: '16384',
      requireDualT4: false,
    });
    expect(cell).toContain('CONTEXT_LENGTH = "16384"');
    expect(cell).toContain('REQUIRE_DUAL_T4 = False');
  });
});

describe('Model Selector Grouping & Personal Kaggle Offline Fallback', () => {
  const models: ModelDefinition[] = [
    { id: 'gemini-3.5-flash-lite', name: 'Gemini', provider: 'gemini', badges: ['Fast'], enabled: true, source: 'admin' },
    { id: 'huihui_ai/Qwen3.8-abliterated:27b', name: 'Qwen 3.8 (My GPU)', provider: 'kaggle', badges: ['Code'], enabled: true, source: 'user_kaggle' },
    { id: 'shared-30b', name: 'Shared 30B', provider: 'kaggle', badges: ['Code'], enabled: true, source: 'admin' },
    { id: 'disabled-m', name: 'Off', provider: 'groq', badges: ['Fast'], enabled: false, source: 'admin' },
  ];

  it('groups My Kaggle GPU (Personal) separately from shared Admin Kaggle GPU', () => {
    const groups = groupModelsForSelector(models);
    expect(groups.map((g) => g.label)).toEqual([
      'My Kaggle GPU (Personal)',
      'Google Gemini',
      'Kaggle GPU (Shared)',
    ]);
    expect(groups[0].isPersonalKaggle).toBe(true);
    expect(groups[0].items.map((m) => m.id)).toEqual(['huihui_ai/Qwen3.8-abliterated:27b']);
    expect(groups[2].items.map((m) => m.id)).toEqual(['shared-30b']);
  });

  it('prefers registered tunnel URL over manual fallback and rejects http://', () => {
    expect(
      resolvePersonalKaggleBaseUrl('https://auto-node.trycloudflare.com/v1/', 'https://manual.trycloudflare.com/v1')
    ).toBe('https://auto-node.trycloudflare.com/v1');
    expect(
      resolvePersonalKaggleBaseUrl('', 'https://manual.trycloudflare.com/v1/')
    ).toBe('https://manual.trycloudflare.com/v1');
    expect(resolvePersonalKaggleBaseUrl('http://insecure.local', '')).toBeNull();
  });

  it('falls back to default or first enabled model when personal GPU disconnects', () => {
    const hostedOnly = models.filter((m) => m.source !== 'user_kaggle');
    expect(
      resolveFallbackModelId('huihui_ai/Qwen3.8-abliterated:27b', hostedOnly, 'gemini-3.5-flash-lite')
    ).toBe('gemini-3.5-flash-lite');
    expect(resolveFallbackModelId('shared-30b', hostedOnly, 'gemini-3.5-flash-lite')).toBe('shared-30b');
    expect(resolveFallbackModelId('missing', hostedOnly)).toBe('gemini-3.5-flash-lite');
  });
});
