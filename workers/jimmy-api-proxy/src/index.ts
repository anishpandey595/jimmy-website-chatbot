import {
  CODING_DUAL_32B_MODEL,
  DEFAULT_DUAL_32B_MODEL,
  DEFAULT_DUAL_32B_SLUG,
  DEFAULT_FAST_14B_MODEL,
  DEFAULT_FAST_14B_SLUG,
  DEFAULT_KAGGLE_NOTEBOOK_CONFIG,
  evaluateKaggleHeartbeat,
  evaluateKaggleRegister,
  evaluateKaggleUnregister,
  formatKaggleUpstreamError,
  generateKaggle32bAutoConnectCell,
  generateKaggleGpuScript,
  isDowngradedModelFor32b,
  isDualT4ModelId,
  isRetryableKaggleStatus,
  isSameTunnelUrl,
  migrateDual32bModelId,
  normalizeKaggleSlug,
  resolveKaggleTierConfig,
  sanitizeKaggleModelId,
  type KaggleAcceleratorTier,
  type KaggleNotebookConfig,
  type KaggleTierId,
} from './kaggleScript';
import { handleAuthRoute } from './auth';
import { handleTtsRequest } from './tts';
import { handleGenerateImageRequest } from './media';
import {
  DELEGATED_ADMINS_KV_KEY,
  isAdminRole,
  normalizeEmail,
  resolveUserRole,
  upsertDirectoryEntry,
  USERS_DIRECTORY_KV_KEY,
  validateDelegatedAdminChange,
  type DirectoryUserRecord,
  type UserRole,
} from './accessControl';
import {
  generateUserKaggleAutoConnectCell,
  generateUserPairingToken,
  isValidUserPairingTokenFormat,
  resolveUserKaggleModelConfig,
  USER_KAGGLE_HEADER,
  USER_KAGGLE_PRESETS,
  USER_KAGGLE_SESSION_TTL_SEC,
  validateUserKaggleTunnelUrl,
  type UserKaggleConnectionRecord,
} from './userKaggle';

export interface Env {
  JIMMY_KV: KVNamespace;
  ADMIN_EMAIL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  ALLOWED_ORIGINS: string;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  NVIDIA_API_KEY?: string;
  XAI_API_KEY?: string;
  ENCRYPTION_KEY?: string;
  KAGGLE_USERNAME?: string;
  KAGGLE_KEY?: string;
  KAGGLE_WEBHOOK_SECRET?: string;
  KAGGLE_REGISTER_TOKEN?: string;
}

type ProviderId = 'gemini' | 'groq' | 'nvidia' | 'grok' | 'kaggle';

interface ModelInfo {
  id: string;
  name: string;
  provider: ProviderId;
  badges: string[];
  enabled: boolean;
}

interface ApprovedUserRule {
  email: string;
  allowedModels: string[];
  dailyLimit: number;
  allowKaggle?: boolean;
  note?: string;
}

type KaggleRuntimeState = 'offline' | 'starting' | 'online' | 'stopping';

interface KaggleRuntimeInfo {
  state: KaggleRuntimeState;
  tier?: KaggleTierId;
  acceleratorTier?: KaggleAcceleratorTier;
  gpuTier?: KaggleAcceleratorTier;
  notebookSlug?: string;
  activeModelId: string;
  activeModels?: string[];
  tunnelUrl: string;
  idleTimeoutMinutes: number;
  startedAt?: number;
  registeredAt?: number;
  lastHeartbeat?: number;
  lastActivity?: number;
  stopRequested: boolean;
  error?: string;
  kernelSlug?: string;
  stage?: string;
  kaggleKernelStatus?: string;
  activeRunToken?: string;
  supersededRunTokens?: string[];
}

interface ProviderCapConfig {
  dailyRequests: number;
  weeklyRequests: number;
  monthlyRequests: number;
  dailyTokens: number;
  weeklyTokens: number;
  monthlyTokens: number;
}

interface UsageBucket {
  requests: number;
  tokens: number;
}

interface LiveRateLimitSnapshot {
  source: 'live' | 'tracked';
  limitRequests?: number;
  remainingRequests?: number;
  resetRequests?: string;
  limitTokens?: number;
  remainingTokens?: number;
  resetTokens?: string;
  updatedAt: number;
}

interface StoredAdminState {
  defaultModelId: string;
  globalSystemPrompt: string;
  kaggleBaseUrl: string;
  kaggleApiKeyEnc?: string;
  kaggleConfig?: KaggleNotebookConfig;
  encryptedKeys: Partial<Record<'gemini' | 'groq' | 'nvidia' | 'grok', string>>;
  models: ModelInfo[];
  approvedUsers: Record<string, ApprovedUserRule>;
  providerCaps: Record<ProviderId, ProviderCapConfig>;
}

interface VerifiedUser {
  email: string;
  name: string;
  picture?: string;
  exp: number;
}

const ADMIN_STATE_KV_KEY = 'admin:state:v2';
const KAGGLE_RUNTIME_KV_KEY = 'kaggle:runtime:v1';
const KAGGLE_HEARTBEAT_TTL_MS = 120_000;

const DEFAULT_PROVIDER_CAPS: Record<ProviderId, ProviderCapConfig> = {
  gemini: {
    dailyRequests: 1500,
    weeklyRequests: 10000,
    monthlyRequests: 40000,
    dailyTokens: 1000000,
    weeklyTokens: 7000000,
    monthlyTokens: 25000000,
  },
  groq: {
    dailyRequests: 14400,
    weeklyRequests: 100000,
    monthlyRequests: 400000,
    dailyTokens: 500000,
    weeklyTokens: 3500000,
    monthlyTokens: 15000000,
  },
  nvidia: {
    dailyRequests: 1000,
    weeklyRequests: 5000,
    monthlyRequests: 20000,
    dailyTokens: 1000000,
    weeklyTokens: 5000000,
    monthlyTokens: 20000000,
  },
  grok: {
    dailyRequests: 1000,
    weeklyRequests: 5000,
    monthlyRequests: 20000,
    dailyTokens: 1000000,
    weeklyTokens: 5000000,
    monthlyTokens: 20000000,
  },
  kaggle: {
    dailyRequests: 5000,
    weeklyRequests: 35000,
    monthlyRequests: 150000,
    dailyTokens: 5000000,
    weeklyTokens: 35000000,
    monthlyTokens: 150000000,
  },
};

const DEFAULT_MODELS: ModelInfo[] = [
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', provider: 'gemini', badges: ['Fast', 'Vision', 'Audio', 'PDF'], enabled: true },
  { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B', provider: 'groq', badges: ['Reasoning', 'Code'], enabled: true },
  { id: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B', provider: 'groq', badges: ['Fast', 'Code'], enabled: true },
  { id: 'qwen/qwen3.8-27b', name: 'Qwen 3.8 27B', provider: 'groq', badges: ['Reasoning', 'Code'], enabled: true },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b', name: 'Nemotron 3 Ultra 550B', provider: 'nvidia', badges: ['Reasoning', 'Code'], enabled: true },
  { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', name: 'Nemotron 3.5 Super VL', provider: 'nvidia', badges: ['Vision', 'Reasoning'], enabled: true },
];

const DEFAULT_ADMIN_STATE: StoredAdminState = {
  defaultModelId: 'gemini-3.5-flash-lite',
  globalSystemPrompt:
    'You are Jimmy, a helpful, accurate, and concise AI assistant. Use clean Markdown, LaTeX math ($...$ / $$...$$), and fenced code blocks when helpful.',
  kaggleBaseUrl: '',
  kaggleConfig: DEFAULT_KAGGLE_NOTEBOOK_CONFIG,
  encryptedKeys: {},
  models: DEFAULT_MODELS,
  approvedUsers: {},
  providerCaps: DEFAULT_PROVIDER_CAPS,
};

// ---------------- Security Helpers ----------------

const DEFAULT_ALLOWED_ORIGINS =
  'https://askjimmy.me,https://www.askjimmy.me,https://anishpandey595.github.io,http://localhost:5173';

function getAllowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGINS)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function securityHeaders(origin: string | null, env: Env): Record<string, string> {
  const allowed = getAllowedOrigins(env);

  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Vary': 'Origin',
  };

  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Byok-Gemini-Key, X-Jimmy-Session';
    headers['Access-Control-Max-Age'] = '86400';
  }

  return headers;
}

function getClientIp(request: Request): string {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

async function checkIpRateLimit(
  env: Env,
  bucket: string,
  request: Request,
  maxPerMin: number
): Promise<{ allowed: boolean; remaining: number }> {
  const ip = getClientIp(request);
  const minuteKey = Math.floor(Date.now() / 60_000);
  const kvKey = `rl:${bucket}:${ip}:${minuteKey}`;
  const current = Number((await env.JIMMY_KV.get(kvKey)) || '0');
  if (current >= maxPerMin) {
    return { allowed: false, remaining: 0 };
  }
  await env.JIMMY_KV.put(kvKey, String(current + 1), { expirationTtl: 120 });
  return { allowed: true, remaining: Math.max(0, maxPerMin - current - 1) };
}

function jsonResponse(data: unknown, status: number, origin: string | null, env: Env): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...securityHeaders(origin, env),
    },
  });
}

function isOriginAllowed(origin: string | null, env: Env): boolean {
  if (!origin) return true;
  return getAllowedOrigins(env).includes(origin);
}

export function validateExternalHttpsUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Tunnel URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '[::1]' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^fc00:|^fd00:|^fe80:/i.test(host)
  ) {
    throw new Error('Blocked private/loopback/metadata host (SSRF protection).');
  }
  return rawUrl.trim().replace(/\/+$/, '');
}

export function validateKaggleTunnelUrl(rawUrl: string): string {
  const safe = validateExternalHttpsUrl(rawUrl);
  const parsed = new URL(safe);
  const host = parsed.hostname.toLowerCase();
  const isTryCloudflare = host.endsWith('.trycloudflare.com') && host !== 'api.trycloudflare.com';
  const isNgrok = host.endsWith('.ngrok-free.app');
  if (!isTryCloudflare && !isNgrok) {
    throw new Error('Kaggle tunnel URL must be HTTPS *.trycloudflare.com or *.ngrok-free.app.');
  }
  return safe;
}

async function timingSafeEqualStr(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const va = new Uint8Array(ha);
  const vb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

async function loadKaggleRuntime(env: Env): Promise<KaggleRuntimeInfo> {
  const stored = await env.JIMMY_KV.get<KaggleRuntimeInfo>(KAGGLE_RUNTIME_KV_KEY, 'json');
  return (
    stored || {
      state: 'offline',
      activeModelId: '',
      tunnelUrl: '',
      idleTimeoutMinutes: 15,
      stopRequested: false,
    }
  );
}

async function saveKaggleRuntime(env: Env, info: KaggleRuntimeInfo): Promise<void> {
  await env.JIMMY_KV.put(KAGGLE_RUNTIME_KV_KEY, JSON.stringify(info));
}

function isKaggleOnlineAndFresh(runtime: KaggleRuntimeInfo, now = Date.now()): boolean {
  if (runtime.state !== 'online') return false;
  if (!runtime.tunnelUrl.trim()) return false;
  if (!runtime.lastHeartbeat) return false;
  return now - runtime.lastHeartbeat < KAGGLE_HEARTBEAT_TTL_MS;
}

function buildKaggleStatusPayload(runtime: KaggleRuntimeInfo, now = Date.now()) {
  let effectiveState: KaggleRuntimeState = runtime.state;
  let error = runtime.error;

  if (runtime.state === 'online' && !isKaggleOnlineAndFresh(runtime, now)) {
    effectiveState = 'offline';
    error = error || 'Kaggle heartbeat timed out (>120s).';
  } else if (runtime.state === 'starting' && runtime.startedAt && now - runtime.startedAt > 15 * 60_000) {
    effectiveState = 'offline';
    error = error || 'Kaggle startup timed out (>15m).';
  }

  const uptimeSeconds =
    effectiveState === 'online' || effectiveState === 'starting' || effectiveState === 'stopping'
      ? Math.max(0, Math.floor((now - (runtime.startedAt || runtime.registeredAt || now)) / 1000))
      : 0;

  const idleLimitSec = (runtime.idleTimeoutMinutes || 15) * 60;
  const idleElapsedSec =
    effectiveState === 'online'
      ? Math.max(0, Math.floor((now - (runtime.lastActivity || runtime.registeredAt || now)) / 1000))
      : 0;
  const idleCountdownSeconds =
    effectiveState === 'online' ? Math.max(0, idleLimitSec - idleElapsedSec) : 0;

  const resolvedTier: KaggleTierId =
    runtime.tier ||
    (runtime.gpuTier === 'dual-t4' || runtime.acceleratorTier === 'dual-t4'
      ? 'uncensored_32b'
      : 'fast_14b');

  return {
    state: effectiveState,
    status: effectiveState,
    tier: resolvedTier,
    acceleratorTier: runtime.acceleratorTier || runtime.gpuTier || 'single-t4',
    gpuTier: runtime.gpuTier || runtime.acceleratorTier || 'single-t4',
    notebookSlug: runtime.notebookSlug || runtime.kernelSlug || null,
    activeModel: runtime.activeModelId || '',
    uptimeSeconds,
    idleCountdownSeconds,
    idleTimeoutMinutes: runtime.idleTimeoutMinutes || 15,
    lastHeartbeat: runtime.lastHeartbeat || null,
    kernelSlug: runtime.kernelSlug || null,
    stage: runtime.stage || null,
    kaggleKernelStatus: runtime.kaggleKernelStatus || null,
    tunnelUrl: effectiveState === 'online' && runtime.tunnelUrl ? runtime.tunnelUrl : null,
    error: error || null,
  };
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function getAesKey(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptSecret(plain: string, env: Env): Promise<string> {
  if (!plain) return '';
  if (!env.ENCRYPTION_KEY) {
    throw new Error('ENCRYPTION_KEY secret is not configured on Worker.');
  }
  const key = await getAesKey(env.ENCRYPTION_KEY);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plain)
  );
  const combined = new Uint8Array(iv.length + encrypted.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(encrypted), iv.length);
  let bin = '';
  for (let i = 0; i < combined.length; i++) bin += String.fromCharCode(combined[i]);
  return 'aes1:' + btoa(bin);
}

async function decryptSecret(stored: string | undefined, env: Env): Promise<string> {
  if (!stored) return '';
  if (!stored.startsWith('aes1:') || !env.ENCRYPTION_KEY) return '';
  try {
    const bin = atob(stored.slice(5));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const iv = bytes.slice(0, 12);
    const data = bytes.slice(12);
    const key = await getAesKey(env.ENCRYPTION_KEY);
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return new TextDecoder().decode(decrypted);
  } catch {
    return '';
  }
}

function maskKey(plain: string): { configured: boolean; last4: string } {
  const trimmed = plain.trim();
  if (!trimmed) return { configured: false, last4: '' };
  return {
    configured: true,
    last4: trimmed.length >= 4 ? trimmed.slice(-4) : '****',
  };
}

// ---------------- Time & Usage Helpers ----------------

function getPeriodKeys(now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const month = now.toISOString().slice(0, 7);

  // ISO week YYYY-Www
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  const week = `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;

  // Reset timestamps (UTC)
  const dayReset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const daysToMonday = (8 - (now.getUTCDay() || 7)) % 7 || 7;
  const weekReset = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysToMonday)
  );
  const monthReset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

  return {
    day,
    week,
    month,
    resets: {
      dayResetIso: dayReset.toISOString(),
      weekResetIso: weekReset.toISOString(),
      monthResetIso: monthReset.toISOString(),
    },
  };
}

async function readBucket(env: Env, key: string): Promise<UsageBucket> {
  const data = await env.JIMMY_KV.get<UsageBucket>(key, 'json');
  return data || { requests: 0, tokens: 0 };
}

async function incrementBucket(
  env: Env,
  key: string,
  addRequests: number,
  addTokens: number,
  ttlSeconds: number
): Promise<UsageBucket> {
  const curr = await readBucket(env, key);
  const next: UsageBucket = {
    requests: curr.requests + addRequests,
    tokens: curr.tokens + addTokens,
  };
  await env.JIMMY_KV.put(key, JSON.stringify(next), { expirationTtl: ttlSeconds });
  return next;
}

async function recordUsageMetrics(
  env: Env,
  email: string,
  provider: ProviderId,
  addRequests: number,
  addTokens: number
) {
  const { day, week, month } = getPeriodKeys();
  await Promise.all([
    incrementBucket(env, `usage:user:${email}:day:${day}`, addRequests, addTokens, 172800),
    incrementBucket(env, `usage:user:${email}:week:${week}`, addRequests, addTokens, 864000),
    incrementBucket(env, `usage:user:${email}:month:${month}`, addRequests, addTokens, 3024000),
    incrementBucket(env, `usage:prov:${provider}:day:${day}`, addRequests, addTokens, 172800),
    incrementBucket(env, `usage:prov:${provider}:week:${week}`, addRequests, addTokens, 864000),
    incrementBucket(env, `usage:prov:${provider}:month:${month}`, addRequests, addTokens, 3024000),
  ]);
}

function parseRateLimitHeaders(
  headers: Headers,
  is429 = false
): LiveRateLimitSnapshot | null {
  const limitReq = headers.get('x-ratelimit-limit-requests');
  const remReq = headers.get('x-ratelimit-remaining-requests');
  const resetReq = headers.get('x-ratelimit-reset-requests');
  const limitTok = headers.get('x-ratelimit-limit-tokens');
  const remTok = headers.get('x-ratelimit-remaining-tokens');
  const resetTok = headers.get('x-ratelimit-reset-tokens');

  const hasAny = Boolean(limitReq || remReq || resetReq || limitTok || remTok || resetTok || is429);
  if (!hasAny) return null;

  return {
    source: limitReq || remReq || limitTok || remTok ? 'live' : 'tracked',
    limitRequests: limitReq ? Number(limitReq) : undefined,
    remainingRequests: is429 ? 0 : remReq !== null ? Number(remReq) : undefined,
    resetRequests: resetReq || undefined,
    limitTokens: limitTok ? Number(limitTok) : undefined,
    remainingTokens: is429 ? 0 : remTok !== null ? Number(remTok) : undefined,
    resetTokens: resetTok || undefined,
    updatedAt: Date.now(),
  };
}

// ---------------- Auth & State ----------------

async function verifyGoogleToken(request: Request, env: Env): Promise<VerifiedUser | null> {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;

  const cacheKey = `tok:${await sha256Hex(token)}`;
  const cached = await env.JIMMY_KV.get<VerifiedUser>(cacheKey, 'json');
  if (cached && cached.exp > Math.floor(Date.now() / 1000) && 'picture' in cached) {
    return cached;
  }

  const infoRes = await fetch(
    `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(token)}`
  );
  if (!infoRes.ok) return null;

  const info = (await infoRes.json()) as {
    aud?: string;
    azp?: string;
    email?: string;
    email_verified?: string | boolean;
    exp?: string;
  };

  const expectedClientId = (env.GOOGLE_CLIENT_ID || '').trim();
  if (expectedClientId && info.aud !== expectedClientId && info.azp !== expectedClientId) {
    return null;
  }

  let email = (info.email || '').toLowerCase().trim();
  let name = email.split('@')[0] || 'User';
  let picture: string | undefined;

  if (!email) {
    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!userRes.ok) return null;
    const profile = (await userRes.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
    if (!profile.email || profile.email_verified === false) return null;
    email = profile.email.toLowerCase().trim();
    name = profile.name || email;
    picture = profile.picture;
  } else {
    if (info.email_verified === 'false' || info.email_verified === false) {
      return null;
    }
    // Enrich with display name and Google avatar URL (tokeninfo omits `picture` & full `name`)
    try {
      const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (userRes.ok) {
        const profile = (await userRes.json()) as {
          email_verified?: boolean;
          name?: string;
          picture?: string;
        };
        if (profile.email_verified !== false) {
          if (profile.name) name = profile.name;
          picture = profile.picture || '';
        }
      }
    } catch {
      // Non-fatal fallback to tokeninfo email
    }
  }

  const exp = Number(info.exp || 0) || Math.floor(Date.now() / 1000) + 180;
  const user: VerifiedUser = { email, name, picture, exp };
  const ttl = Math.max(60, Math.min(180, exp - Math.floor(Date.now() / 1000)));
  await env.JIMMY_KV.put(cacheKey, JSON.stringify(user), { expirationTtl: ttl });
  return user;
}

async function loadAdminState(env: Env): Promise<StoredAdminState> {
  const stored = await env.JIMMY_KV.get<StoredAdminState>(ADMIN_STATE_KV_KEY, 'json');
  if (!stored) return structuredClone(DEFAULT_ADMIN_STATE);
  const rawKaggleCfg = {
    ...DEFAULT_KAGGLE_NOTEBOOK_CONFIG,
    ...(stored.kaggleConfig || {}),
  };
  return {
    ...DEFAULT_ADMIN_STATE,
    ...stored,
    kaggleConfig: {
      ...rawKaggleCfg,
      dual32bModelId: migrateDual32bModelId(rawKaggleCfg.dual32bModelId),
    },
    models: stored.models && stored.models.length > 0 ? stored.models : DEFAULT_MODELS,
    encryptedKeys: stored.encryptedKeys || {},
    approvedUsers: stored.approvedUsers || {},
    providerCaps: { ...DEFAULT_PROVIDER_CAPS, ...(stored.providerCaps || {}) },
  };
}

async function resolveProviderKey(
  provider: ProviderId,
  state: StoredAdminState,
  env: Env
): Promise<string> {
  if (provider === 'kaggle') {
    const dec = await decryptSecret(state.kaggleApiKeyEnc, env);
    return dec || 'ollama';
  }
  const kvEnc = state.encryptedKeys[provider];
  if (kvEnc) {
    const dec = await decryptSecret(kvEnc, env);
    if (dec) return dec;
  }
  if (provider === 'gemini') return (env.GEMINI_API_KEY || '').trim();
  if (provider === 'groq') return (env.GROQ_API_KEY || '').trim();
  if (provider === 'nvidia') return (env.NVIDIA_API_KEY || '').trim();
  if (provider === 'grok') return (env.XAI_API_KEY || '').trim();
  return '';
}

function getSuperAdminEmail(env: Env): string {
  return normalizeEmail(env.ADMIN_EMAIL || 'anishpandey595@gmail.com');
}

async function loadDelegatedAdmins(env: Env): Promise<string[]> {
  const stored = await env.JIMMY_KV.get<string[]>(DELEGATED_ADMINS_KV_KEY, 'json');
  if (!Array.isArray(stored)) return [];
  const superEmail = getSuperAdminEmail(env);
  return Array.from(
    new Set(stored.map((e) => normalizeEmail(e)).filter((e) => e && e !== superEmail))
  );
}

function isAdminUser(user: VerifiedUser, env: Env, delegatedAdmins: readonly string[] = []): boolean {
  return isAdminRole(resolveUserRole(user.email, getSuperAdminEmail(env), delegatedAdmins));
}

async function getUserOwnerKey(email: string): Promise<string> {
  return sha256Hex(`user_kaggle_owner:${normalizeEmail(email)}`);
}

async function getAllowedModelsForUser(
  user: VerifiedUser,
  state: StoredAdminState,
  env: Env,
  runtime?: KaggleRuntimeInfo,
  userRole?: UserRole
): Promise<{ approved: boolean; dailyLimit: number; models: ModelInfo[] }> {
  const [geminiKey, groqKey, nvidiaKey, grokKey] = await Promise.all([
    resolveProviderKey('gemini', state, env),
    resolveProviderKey('groq', state, env),
    resolveProviderKey('nvidia', state, env),
    resolveProviderKey('grok', state, env),
  ]);
  const configuredProviders = new Set<ProviderId>();
  if (geminiKey) configuredProviders.add('gemini');
  if (groqKey) configuredProviders.add('groq');
  if (nvidiaKey) configuredProviders.add('nvidia');
  if (grokKey) configuredProviders.add('grok');

  const kaggleLive = runtime ? isKaggleOnlineAndFresh(runtime) : false;
  if (kaggleLive) {
    configuredProviders.add('kaggle');
  }

  const baseModels = [...state.models];
  if (kaggleLive && runtime) {
    const kaggleIds = Array.from(
      new Set([
        ...(Array.isArray(runtime.activeModels) ? runtime.activeModels : []),
        ...(runtime.activeModelId ? [runtime.activeModelId] : []),
      ].filter(Boolean))
    );
    for (const kid of kaggleIds) {
      if (!baseModels.some((m) => m.id === kid)) {
        const lowerKid = kid.toLowerCase();
        const isDual =
          runtime.tier === 'uncensored_32b' ||
          runtime.gpuTier === 'dual-t4' ||
          isDualT4ModelId(kid);
        const isQwen38 =
          kid === DEFAULT_DUAL_32B_MODEL || lowerKid.includes('qwen3.8-abliterated');
        const isQwen3Coder =
          kid === CODING_DUAL_32B_MODEL || lowerKid.includes('qwen3-coder-abliterated');
        const displayName = isQwen38
          ? 'Qwen 3.8 27B Abliterated (Dual-T4 • 32K)'
          : isQwen3Coder
            ? 'Qwen3-Coder 30B-A3B Abliterated (Dual-T4 • 32K)'
            : `${kid.split('/').pop() || kid} (${isDual ? 'Kaggle Dual-T4' : 'Kaggle 14B'})`;
        const badges = isQwen38
          ? ['Reasoning', 'Code', 'Vision', 'Uncensored']
          : isQwen3Coder
            ? ['Fast', 'Code', 'Uncensored']
            : isDual
              ? ['Reasoning', 'Code', 'Uncensored']
              : ['Fast', 'Code'];
        baseModels.push({
          id: kid,
          name: displayName,
          provider: 'kaggle',
          badges,
          enabled: true,
        });
      }
    }
  }

  const enabledModels = baseModels.filter(
    (m) => m.enabled && configuredProviders.has(m.provider)
  );
  const effectiveIsAdmin = userRole ? isAdminRole(userRole) : isAdminUser(user, env);
  if (effectiveIsAdmin) {
    return { approved: true, dailyLimit: 10000, models: enabledModels };
  }
  const rule = state.approvedUsers[user.email.toLowerCase()];
  if (!rule) {
    return { approved: false, dailyLimit: 0, models: [] };
  }
  const allowed = enabledModels.filter((m) => {
    if (m.provider === 'kaggle' && !rule.allowKaggle) {
      return false;
    }
    return rule.allowedModels.length === 0 || rule.allowedModels.includes(m.id);
  });
  return {
    approved: true,
    dailyLimit: rule.dailyLimit || 100,
    models: allowed,
  };
}

async function buildUsageSnapshot(
  email: string,
  provider: ProviderId,
  state: StoredAdminState,
  env: Env
) {
  const { day, week, month, resets } = getPeriodKeys();
  const [userDay, userWeek, userMonth, provDay, provWeek, provMonth, live] = await Promise.all([
    readBucket(env, `usage:user:${email}:day:${day}`),
    readBucket(env, `usage:user:${email}:week:${week}`),
    readBucket(env, `usage:user:${email}:month:${month}`),
    readBucket(env, `usage:prov:${provider}:day:${day}`),
    readBucket(env, `usage:prov:${provider}:week:${week}`),
    readBucket(env, `usage:prov:${provider}:month:${month}`),
    env.JIMMY_KV.get<LiveRateLimitSnapshot>(`ratelimit:live:${provider}`, 'json'),
  ]);

  return {
    provider,
    caps: state.providerCaps[provider] || DEFAULT_PROVIDER_CAPS[provider],
    user: { day: userDay, week: userWeek, month: userMonth },
    providerTotal: { day: provDay, week: provWeek, month: provMonth },
    liveHeaders: live || { source: 'tracked' as const, updatedAt: Date.now() },
    resets,
  };
}

// ---------------- Request Handler ----------------

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');

    if (request.method === 'OPTIONS') {
      if (!isOriginAllowed(origin, env)) {
        return new Response('Forbidden origin', { status: 403 });
      }
      return new Response(null, { status: 204, headers: securityHeaders(origin, env) });
    }

    if (!isOriginAllowed(origin, env)) {
      return jsonResponse({ error: 'Origin not allowed by CORS policy.' }, 403, origin, env);
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse(
        { ok: true, service: 'jimmy-api-proxy', timestamp: Date.now() },
        200,
        origin,
        env
      );
    }

    // Permanent OAuth 2.0 HttpOnly refresh-token cookie routes (/auth/*)
    if (url.pathname.startsWith('/auth/')) {
      const authRes = await handleAuthRoute(
        request,
        url,
        origin,
        env,
        getAllowedOrigins(env),
        securityHeaders(origin, env)
      );
      if (authRes) return authRes;
    }

    // Natural Neural TTS endpoint (Gemini TTS v1beta -> Groq Orpheus -> Browser fallback)
    if (url.pathname === '/api/tts' && request.method === 'POST') {
      if (!origin || !getAllowedOrigins(env).includes(origin)) {
        return jsonResponse({ error: 'Strict Origin allowlist required for /api/tts.' }, 403, origin, env);
      }
      const rl = await checkIpRateLimit(env, 'tts', request, 25);
      if (!rl.allowed) {
        return jsonResponse({ fallbackToBrowser: true, reason: 'TTS rate limit reached (25 req/min).' }, 429, origin, env);
      }
      const state = await loadAdminState(env);
      const [geminiKey, groqKey] = await Promise.all([
        resolveProviderKey('gemini', state, env),
        resolveProviderKey('groq', state, env),
      ]);
      return handleTtsRequest(request, geminiKey, groqKey, securityHeaders(origin, env));
    }

    // Resilient Image Generation endpoint (NVIDIA NIM FLUX/SD3 -> Pollinations Classic fallback)
    if (url.pathname === '/api/generate-image' && request.method === 'POST') {
      if (!origin || !getAllowedOrigins(env).includes(origin)) {
        return jsonResponse({ error: 'Strict Origin allowlist required for /api/generate-image.' }, 403, origin, env);
      }
      const rl = await checkIpRateLimit(env, 'gen-img', request, 15);
      if (!rl.allowed) {
        return jsonResponse({ error: 'Image generation rate limit reached (15 req/min).' }, 429, origin, env);
      }
      const state = await loadAdminState(env);
      const nvidiaKey = await resolveProviderKey('nvidia', state, env);
      return handleGenerateImageRequest(request, nvidiaKey, securityHeaders(origin, env));
    }

    // Hardened stateless CORS proxy for BYOK NVIDIA NIM requests (strict Origin + nvapi- key + KV IP rate limit)
    if (url.pathname === '/proxy/nvidia' || url.pathname.startsWith('/proxy/nvidia/')) {
      if (request.method !== 'POST' && request.method !== 'GET') {
        return jsonResponse({ error: 'Method not allowed.' }, 405, origin, env);
      }
      if (!origin || !getAllowedOrigins(env).includes(origin)) {
        return jsonResponse({ error: 'Strict Origin allowlist required for /proxy/nvidia.' }, 403, origin, env);
      }
      const authHeader = request.headers.get('Authorization')?.trim() || '';
      if (!authHeader.startsWith('Bearer nvapi-') || authHeader.length < 20) {
        return jsonResponse(
          { error: 'Valid client Authorization: Bearer nvapi-... header is required.' },
          401,
          origin,
          env
        );
      }
      const rl = await checkIpRateLimit(env, 'nvidia-proxy', request, 30);
      if (!rl.allowed) {
        return jsonResponse(
          { error: 'NVIDIA proxy rate limit exceeded (30 req/min per IP).' },
          429,
          origin,
          env
        );
      }

      const subPath = url.pathname.slice('/proxy/nvidia'.length) || '/chat/completions';
      const targetUrl = `https://integrate.api.nvidia.com/v1${subPath}${url.search}`;

      let upstreamRes: Response;
      try {
        upstreamRes = await fetch(targetUrl, {
          method: request.method,
          headers: {
            Authorization: authHeader,
            Accept: request.headers.get('Accept') || 'text/event-stream, application/json',
            ...(request.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
          },
          body: request.method === 'POST' ? await request.text() : undefined,
        });
      } catch {
        return jsonResponse(
          { error: 'Unable to reach NVIDIA NIM upstream (integrate.api.nvidia.com).' },
          502,
          origin,
          env
        );
      }

      if (!upstreamRes.ok) {
        const errText = await upstreamRes.text().catch(() => '');
        const ct = upstreamRes.headers.get('Content-Type') || '';
        if (ct.includes('application/json') && errText) {
          return new Response(errText, {
            status: upstreamRes.status,
            headers: {
              'Content-Type': 'application/json',
              ...securityHeaders(origin, env),
            },
          });
        }
        return jsonResponse(
          { error: `NVIDIA NIM error (${upstreamRes.status}): ${errText.slice(0, 300) || upstreamRes.statusText}` },
          upstreamRes.status,
          origin,
          env
        );
      }

      const contentType = upstreamRes.headers.get('Content-Type') || 'application/json';
      const responseHeaders: Record<string, string> = {
        'Content-Type': contentType,
        ...securityHeaders(origin, env),
      };
      if (contentType.includes('text/event-stream')) {
        responseHeaders['Cache-Control'] = 'no-cache, no-transform';
        responseHeaders['X-Accel-Buffering'] = 'no';
      }

      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        headers: responseHeaders,
      });
    }

    // Internal Kaggle GPU webhook routes (constant-time X-Kaggle-Secret verified)
    if (url.pathname.startsWith('/api/internal/')) {
      const providedSecret = request.headers.get('X-Kaggle-Secret') || '';
      const expectedSecret = (env.KAGGLE_WEBHOOK_SECRET || '').trim();
      const providedRegToken = request.headers.get('X-Kaggle-Register-Token') || '';
      const expectedRegToken = (env.KAGGLE_REGISTER_TOKEN || '').trim();

      const validSecret = expectedSecret ? await timingSafeEqualStr(providedSecret, expectedSecret) : false;
      const validRegToken = expectedRegToken ? await timingSafeEqualStr(providedRegToken, expectedRegToken) : false;

      if (!validSecret && !validRegToken) {
        return jsonResponse({ error: 'Forbidden: Invalid webhook or register token.' }, 403, origin, env);
      }

      if (url.pathname === '/api/internal/kaggle-register' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          tunnelUrl?: string;
          modelId?: string;
          models?: string[];
          idleTimeoutMinutes?: number;
          runToken?: string;
          notebookSlug?: string;
          gpuTier?: KaggleAcceleratorTier;
          tier?: KaggleTierId;
          source?: string;
          isTunnelRestart?: boolean;
        };
        let validatedUrl = '';
        try {
          validatedUrl = validateKaggleTunnelUrl(body.tunnelUrl || '');
        } catch (err) {
          return jsonResponse(
            { error: err instanceof Error ? err.message : 'Invalid tunnel URL.' },
            400,
            origin,
            env
          );
        }

        const now = Date.now();
        const [runtime, state] = await Promise.all([
          loadKaggleRuntime(env),
          loadAdminState(env),
        ]);
        const incomingToken = typeof body.runToken === 'string' ? body.runToken.trim() : '';
        const isSupersededCandidate =
          Boolean(incomingToken) && (runtime.supersededRunTokens || []).includes(incomingToken);

        // Quick liveness probe only if a superseded token tries to register a brand-new tunnel URL
        let existingTunnelReachable: boolean | undefined;
        if (
          isSupersededCandidate &&
          !body.isTunnelRestart &&
          isKaggleOnlineAndFresh(runtime, now) &&
          !isSameTunnelUrl(runtime.tunnelUrl, validatedUrl)
        ) {
          try {
            const existingModelsUrl = runtime.tunnelUrl.endsWith('/v1')
              ? `${runtime.tunnelUrl}/models`
              : `${runtime.tunnelUrl}/v1/models`;
            const probeRes = await fetch(existingModelsUrl, {
              headers: {
                Authorization: 'Bearer ollama',
                'User-Agent': 'Jimmy-Worker-Probe/1.0',
              },
              signal: AbortSignal.timeout(4000),
            });
            existingTunnelReachable = probeRes.ok;
          } catch {
            existingTunnelReachable = false;
          }
        }

        const decision = evaluateKaggleRegister(runtime, {
          tunnelUrl: validatedUrl,
          runToken: incomingToken,
          source: typeof body.source === 'string' ? body.source.trim() : undefined,
          isTunnelRestart: Boolean(body.isTunnelRestart),
          existingTunnelReachable,
          now,
          heartbeatTtlMs: KAGGLE_HEARTBEAT_TTL_MS,
          newRunTokenFallback: crypto.randomUUID(),
        });

        if (!decision.accepted) {
          return jsonResponse(
            {
              ok: false,
              accepted: false,
              ignored: decision.ignored,
              action: decision.stop ? 'stop' : 'ignored',
              stop: decision.stop,
              reason: decision.reason || 'superseded',
            },
            200,
            origin,
            env
          );
        }

        const boundedSuperseded = decision.nextSupersededRunTokens;

        const activeModelId =
          (typeof body.modelId === 'string' && body.modelId.trim()) ||
          runtime.activeModelId ||
          (Array.isArray(body.models) && body.models[0]) ||
          '';

        let activeModels = Array.isArray(body.models)
          ? body.models.map((m) => String(m).trim()).filter(Boolean)
          : [];

        if (activeModels.length === 0) {
          try {
            const modelsEndpoint = validatedUrl.endsWith('/v1')
              ? `${validatedUrl}/models`
              : `${validatedUrl}/v1/models`;
            const mRes = await fetch(modelsEndpoint, {
              headers: {
                Authorization: 'Bearer ollama',
                'ngrok-skip-browser-warning': 'true',
              },
            });
            if (mRes.ok) {
              const mData = (await mRes.json()) as { data?: Array<{ id: string }> };
              activeModels = (mData.data || []).map((m) => m.id).filter(Boolean);
            }
          } catch {
            // Fallback to activeModelId below
          }
        }
        if (activeModelId && !activeModels.includes(activeModelId)) {
          activeModels.unshift(activeModelId);
        }

        const idleTimeoutMinutes =
          typeof body.idleTimeoutMinutes === 'number' && body.idleTimeoutMinutes >= 5
            ? Math.min(115, Math.floor(body.idleTimeoutMinutes))
            : runtime.idleTimeoutMinutes || 15;

        const savedCfg = state.kaggleConfig || DEFAULT_KAGGLE_NOTEBOOK_CONFIG;
        const notebookSlug =
          typeof body.notebookSlug === 'string' && body.notebookSlug.trim()
            ? body.notebookSlug.trim()
            : runtime.notebookSlug || savedCfg.fast14bSlug || DEFAULT_FAST_14B_SLUG;

        const isDual32b =
          body.tier === 'uncensored_32b' ||
          body.gpuTier === 'dual-t4' ||
          notebookSlug === savedCfg.dual32bSlug ||
          notebookSlug === DEFAULT_DUAL_32B_SLUG ||
          notebookSlug === 'notebookcb51bda80e' ||
          /32b/i.test(notebookSlug) ||
          isDualT4ModelId(activeModelId);

        const gpuTier: KaggleAcceleratorTier = isDual32b ? 'dual-t4' : 'single-t4';
        const tier: KaggleTierId = isDual32b ? 'uncensored_32b' : 'fast_14b';

        const updated: KaggleRuntimeInfo = {
          ...runtime,
          state: 'online',
          tier,
          acceleratorTier: gpuTier,
          gpuTier,
          notebookSlug,
          kernelSlug: notebookSlug.includes('/')
            ? notebookSlug
            : `${env.KAGGLE_USERNAME || 'anishpandey595'}/${notebookSlug}`,
          tunnelUrl: validatedUrl,
          activeModelId: activeModelId || activeModels[0] || '',
          activeModels,
          idleTimeoutMinutes,
          startedAt: decision.resetStartedAt ? now : runtime.startedAt || now,
          registeredAt: now,
          lastHeartbeat: now,
          lastActivity: now,
          stopRequested: false,
          activeRunToken: decision.effectiveRunToken,
          supersededRunTokens: boundedSuperseded,
          stage:
            gpuTier === 'dual-t4'
              ? 'Online (Dual-T4 32K)'
              : decision.effectiveRunToken
                ? 'Online (14B Fast)'
                : 'Online (Manual Run)',
          kaggleKernelStatus: 'running',
          error: undefined,
        };
        await saveKaggleRuntime(env, updated);

        // Also sync state.kaggleBaseUrl for admin panel visibility
        state.kaggleBaseUrl = validatedUrl;
        await env.JIMMY_KV.put(ADMIN_STATE_KV_KEY, JSON.stringify(state));

        return jsonResponse(
          {
            ok: true,
            accepted: true,
            status: 'online',
            state: 'online',
            tier,
            notebookSlug,
            gpuTier,
            tunnelUrl: validatedUrl,
            runToken: decision.effectiveRunToken,
            models: activeModels,
          },
          200,
          origin,
          env
        );
      }

      if (url.pathname === '/api/internal/kaggle-stage' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          stage?: string;
          detail?: string;
          runToken?: string;
          modelId?: string;
          notebookSlug?: string;
          gpuTier?: KaggleAcceleratorTier;
          tier?: KaggleTierId;
        };
        const runtime = await loadKaggleRuntime(env);
        const incomingToken = typeof body.runToken === 'string' ? body.runToken.trim() : '';
        if (incomingToken && (runtime.supersededRunTokens || []).includes(incomingToken)) {
          return jsonResponse({ ok: false, action: 'stop', stop: true }, 200, origin, env);
        }
        const rawStage = (body.stage || runtime.stage || 'Starting').trim().slice(0, 80);
        const isSameOrNewRun =
          !runtime.activeRunToken || !incomingToken || incomingToken === runtime.activeRunToken;
        // Never downgrade an already-online session from the same run back to starting
        if (runtime.state === 'online' && isSameOrNewRun && rawStage.toLowerCase() !== 'online') {
          return jsonResponse({ ok: true, state: 'online' }, 200, origin, env);
        }
        const nextTier: KaggleTierId | undefined =
          body.tier === 'uncensored_32b' || body.tier === 'fast_14b'
            ? body.tier
            : body.gpuTier === 'dual-t4'
              ? 'uncensored_32b'
              : runtime.tier;
        const nextGpuTier: KaggleAcceleratorTier | undefined =
          nextTier === 'uncensored_32b'
            ? 'dual-t4'
            : body.gpuTier === 'single-t4' || body.gpuTier === 'dual-t4'
              ? body.gpuTier
              : runtime.gpuTier;

        if (
          runtime.state === 'starting' ||
          runtime.state === 'offline' ||
          !isSameOrNewRun ||
          !incomingToken
        ) {
          const now = Date.now();
          const updated: KaggleRuntimeInfo = {
            ...runtime,
            state: rawStage.toLowerCase() === 'online' && runtime.tunnelUrl ? 'online' : 'starting',
            tier: nextTier,
            gpuTier: nextGpuTier,
            acceleratorTier: nextGpuTier,
            notebookSlug:
              typeof body.notebookSlug === 'string' && body.notebookSlug.trim()
                ? body.notebookSlug.trim()
                : runtime.notebookSlug,
            activeModelId:
              typeof body.modelId === 'string' && body.modelId.trim()
                ? body.modelId.trim()
                : runtime.activeModelId,
            activeRunToken: incomingToken || runtime.activeRunToken || '',
            stage: rawStage,
            startedAt: runtime.state === 'offline' ? now : runtime.startedAt || now,
            lastHeartbeat: now,
            kaggleKernelStatus: 'running',
            stopRequested: false,
            error: undefined,
          };
          await saveKaggleRuntime(env, updated);
        }
        return jsonResponse({ ok: true }, 200, origin, env);
      }

      if (url.pathname === '/api/internal/kaggle-heartbeat' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          runToken?: string;
          tunnelUrl?: string;
          modelId?: string;
          notebookSlug?: string;
          gpuTier?: KaggleAcceleratorTier;
          tier?: KaggleTierId;
        };
        const now = Date.now();
        const runtime = await loadKaggleRuntime(env);
        const incomingToken = typeof body.runToken === 'string' ? body.runToken.trim() : '';
        const hbDecision = evaluateKaggleHeartbeat(runtime, {
          runToken: incomingToken,
          tunnelUrl: typeof body.tunnelUrl === 'string' ? body.tunnelUrl : undefined,
        });
        if (!hbDecision.allowUpdate) {
          return jsonResponse(
            {
              status: 'stop',
              action: 'stop',
              stop: true,
              reason: hbDecision.reason || 'superseded',
              idleSeconds: 0,
              idleTimeoutSeconds: (runtime.idleTimeoutMinutes || 15) * 60,
            },
            200,
            origin,
            env
          );
        }

        if (typeof body.tunnelUrl === 'string' && body.tunnelUrl.trim()) {
          try {
            const validTunnel = validateKaggleTunnelUrl(body.tunnelUrl);
            if (!runtime.tunnelUrl || isSameTunnelUrl(runtime.tunnelUrl, validTunnel)) {
              runtime.tunnelUrl = validTunnel;
              if (!runtime.stopRequested && runtime.state !== 'stopping') {
                runtime.state = 'online';
                runtime.stage = runtime.stage || 'Online';
                runtime.registeredAt = runtime.registeredAt || now;
              }
            }
          } catch {
            // Ignore invalid tunnelUrl in heartbeat
          }
        }
        if (typeof body.modelId === 'string' && body.modelId.trim() && !runtime.activeModelId) {
          runtime.activeModelId = body.modelId.trim();
        }
        if (typeof body.notebookSlug === 'string' && body.notebookSlug.trim()) {
          runtime.notebookSlug = body.notebookSlug.trim();
        }
        if (body.tier === 'uncensored_32b' || body.tier === 'fast_14b') {
          runtime.tier = body.tier;
        }
        if (body.gpuTier === 'dual-t4' || body.gpuTier === 'single-t4') {
          runtime.gpuTier = body.gpuTier;
          runtime.acceleratorTier = body.gpuTier;
        }
        runtime.lastHeartbeat = now;
        await saveKaggleRuntime(env, runtime);

        const idleSeconds = Math.max(
          0,
          Math.floor((now - (runtime.lastActivity || runtime.registeredAt || now)) / 1000)
        );
        const idleTimeoutSeconds = (runtime.idleTimeoutMinutes || 15) * 60;
        const shouldStop = hbDecision.stop;

        return jsonResponse(
          {
            status: shouldStop ? 'stop' : 'ok',
            action: shouldStop ? 'stop' : 'ok',
            stop: shouldStop,
            idleSeconds,
            idleTimeoutSeconds,
          },
          200,
          origin,
          env
        );
      }

      if (url.pathname === '/api/internal/kaggle-unregister' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          reason?: string;
          runToken?: string;
          tunnelUrl?: string;
        };
        const runtime = await loadKaggleRuntime(env);
        const incomingToken = typeof body.runToken === 'string' ? body.runToken.trim() : '';
        const unregDecision = evaluateKaggleUnregister(runtime, {
          runToken: incomingToken,
          tunnelUrl: typeof body.tunnelUrl === 'string' ? body.tunnelUrl : undefined,
        });
        // Do not let a superseded or stale run's cleanup overwrite a newer active tunnel
        if (!unregDecision.shouldOffline) {
          return jsonResponse(
            { ok: true, ignored: true, reason: unregDecision.reason || 'stale' },
            200,
            origin,
            env
          );
        }

        const updated: KaggleRuntimeInfo = {
          ...runtime,
          state: 'offline',
          tunnelUrl: '',
          stopRequested: false,
          activeRunToken: '',
          stage: 'Offline',
          error:
            body.reason && /error|fatal|failed/i.test(body.reason) ? body.reason : undefined,
        };
        await saveKaggleRuntime(env, updated);
        return jsonResponse({ ok: true, state: 'offline' }, 200, origin, env);
      }

      return jsonResponse({ error: 'Internal endpoint not found.' }, 404, origin, env);
    }

    // Per-User Kaggle Auto-Connect registration endpoints (authenticated strictly by per-user X-User-Kaggle-Token)
    // ZERO periodic heartbeats — register ONCE on startup, unregister ONCE on exit (max 2 KV writes/session).
    if (
      (url.pathname === '/api/user/kaggle/register' ||
        url.pathname === '/api/user/kaggle/unregister') &&
      request.method === 'POST'
    ) {
      const pairingToken = (request.headers.get(USER_KAGGLE_HEADER) || '').trim();
      if (!isValidUserPairingTokenFormat(pairingToken)) {
        return jsonResponse(
          { error: 'Unauthorized: Valid X-User-Kaggle-Token header required.' },
          401,
          origin,
          env
        );
      }
      const tokenHash = await sha256Hex(pairingToken);
      const tokenRecord = await env.JIMMY_KV.get<{ ownerKey: string; email: string }>(
        `user_kaggle_token:${tokenHash}`,
        'json'
      );
      if (!tokenRecord?.ownerKey) {
        return jsonResponse(
          { error: 'Unauthorized: Invalid or revoked pairing token.' },
          401,
          origin,
          env
        );
      }

      if (url.pathname === '/api/user/kaggle/unregister') {
        await env.JIMMY_KV.delete(`user_kaggle:${tokenRecord.ownerKey}`);
        return jsonResponse({ ok: true, connected: false }, 200, origin, env);
      }

      const body = (await request.json().catch(() => ({}))) as {
        tunnelUrl?: string;
        activeModel?: string;
        models?: string[];
      };
      let safeTunnel = '';
      try {
        safeTunnel = validateUserKaggleTunnelUrl(body.tunnelUrl || '');
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Invalid tunnel URL.' },
          400,
          origin,
          env
        );
      }
      const rawModels = Array.isArray(body.models)
        ? body.models.map((m) => String(m).trim()).filter(Boolean).slice(0, 20)
        : [];
      const activeModel =
        (typeof body.activeModel === 'string' && body.activeModel.trim()) || rawModels[0] || '';
      const models =
        activeModel && !rawModels.includes(activeModel) ? [activeModel, ...rawModels] : rawModels;

      const record: UserKaggleConnectionRecord = {
        tunnelUrl: safeTunnel,
        models,
        activeModel,
        updatedAt: Date.now(),
      };
      await env.JIMMY_KV.put(`user_kaggle:${tokenRecord.ownerKey}`, JSON.stringify(record), {
        expirationTtl: USER_KAGGLE_SESSION_TTL_SEC,
      });
      return jsonResponse({ ok: true, connected: true, ...record }, 200, origin, env);
    }

    const user = await verifyGoogleToken(request, env);
    if (!user) {
      return jsonResponse({ error: 'Unauthorized: Valid Google Bearer token required.' }, 401, origin, env);
    }

    const [state, kaggleRuntime, delegatedAdmins] = await Promise.all([
      loadAdminState(env),
      loadKaggleRuntime(env),
      loadDelegatedAdmins(env),
    ]);
    const superAdminEmail = getSuperAdminEmail(env);
    const userRole = resolveUserRole(user.email, superAdminEmail, delegatedAdmins);
    const admin = isAdminRole(userRole);
    const isSuperAdmin = userRole === 'super_admin';

    // GET /api/me — Open auto-login for any valid Google user (KV-write-throttled directory)
    if (url.pathname === '/api/me' && request.method === 'GET') {
      const access = await getAllowedModelsForUser(user, state, env, kaggleRuntime, userRole);
      const { day } = getPeriodKeys();
      const userDay = await readBucket(env, `usage:user:${user.email}:day:${day}`);
      const resolvedDefault =
        access.models.find((m) => m.id === state.defaultModelId)?.id ||
        access.models[0]?.id ||
        '';

      // Lazily upsert into users:directory ONLY if brand-new, >24h stale, or missing name/picture
      ctx.waitUntil(
        (async () => {
          try {
            const existingDir =
              (await env.JIMMY_KV.get<Record<string, DirectoryUserRecord>>(
                USERS_DIRECTORY_KV_KEY,
                'json'
              )) || {};
            const { next, changed } = upsertDirectoryEntry(
              existingDir,
              { email: user.email, name: user.name, picture: user.picture || undefined },
              Date.now()
            );
            if (changed) {
              await env.JIMMY_KV.put(USERS_DIRECTORY_KV_KEY, JSON.stringify(next));
            }
          } catch {
            // Non-fatal directory update
          }
        })()
      );

      return jsonResponse(
        {
          email: user.email,
          name: user.name,
          picture: user.picture || undefined,
          role: userRole,
          isAdmin: admin,
          isSuperAdmin,
          approved: access.approved,
          dailyLimit: access.dailyLimit,
          usedToday: userDay.requests,
          models: access.models,
          defaultModelId: resolvedDefault,
          globalSystemPrompt: state.globalSystemPrompt,
        },
        200,
        origin,
        env
      );
    }

    // Per-User Personal Kaggle GPU Management (strictly isolated per authenticated Google user)
    if (url.pathname.startsWith('/api/user/kaggle/')) {
      const ownerKey = await getUserOwnerKey(user.email);
      const connKey = `user_kaggle:${ownerKey}`;
      const ownerTokKey = `user_kaggle_owner_tok:${ownerKey}`;

      if (url.pathname === '/api/user/kaggle/status' && request.method === 'GET') {
        const [conn, tokMeta] = await Promise.all([
          env.JIMMY_KV.get<UserKaggleConnectionRecord>(connKey, 'json'),
          env.JIMMY_KV.get<{ tokenHash: string; tokenEnc?: string; createdAt: number }>(
            ownerTokKey,
            'json'
          ),
        ]);
        return jsonResponse(
          {
            connected: Boolean(conn?.tunnelUrl),
            tunnelUrl: conn?.tunnelUrl || '',
            models: conn?.models || [],
            activeModel: conn?.activeModel || '',
            updatedAt: conn?.updatedAt || null,
            hasPairingToken: Boolean(tokMeta?.tokenHash),
            presets: USER_KAGGLE_PRESETS,
          },
          200,
          origin,
          env
        );
      }

      if (url.pathname === '/api/user/kaggle/connection' && request.method === 'DELETE') {
        await env.JIMMY_KV.delete(connKey);
        return jsonResponse({ ok: true, connected: false }, 200, origin, env);
      }

      if (url.pathname === '/api/user/kaggle/token/rotate' && request.method === 'POST') {
        const prevMeta = await env.JIMMY_KV.get<{ tokenHash: string }>(ownerTokKey, 'json');
        if (prevMeta?.tokenHash) {
          await env.JIMMY_KV.delete(`user_kaggle_token:${prevMeta.tokenHash}`);
        }
        await env.JIMMY_KV.delete(connKey);

        const nextToken = generateUserPairingToken();
        const nextHash = await sha256Hex(nextToken);
        const tokenEnc = env.ENCRYPTION_KEY ? await encryptSecret(nextToken, env) : undefined;
        await Promise.all([
          env.JIMMY_KV.put(
            `user_kaggle_token:${nextHash}`,
            JSON.stringify({ ownerKey, email: user.email, createdAt: Date.now() })
          ),
          env.JIMMY_KV.put(
            ownerTokKey,
            JSON.stringify({ tokenHash: nextHash, tokenEnc, createdAt: Date.now() })
          ),
        ]);
        return jsonResponse(
          {
            ok: true,
            rotated: true,
            connected: false,
            hasPairingToken: true,
            tokenHint: `${nextToken.slice(0, 11)}…${nextToken.slice(-4)}`,
          },
          200,
          origin,
          env
        );
      }

      if (url.pathname === '/api/user/kaggle/cell' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          presetId?: string;
          customModelId?: string;
          regenerateToken?: boolean;
        };
        let modelCfg;
        try {
          modelCfg = resolveUserKaggleModelConfig({
            presetId: body.presetId,
            customModelId: body.customModelId,
          });
        } catch (err) {
          return jsonResponse(
            { error: err instanceof Error ? err.message : 'Invalid model configuration.' },
            400,
            origin,
            env
          );
        }

        const prevMeta = await env.JIMMY_KV.get<{
          tokenHash: string;
          tokenEnc?: string;
          createdAt: number;
        }>(ownerTokKey, 'json');

        let pairingToken = '';
        let tokenRotated = false;
        if (!body.regenerateToken && prevMeta?.tokenEnc && env.ENCRYPTION_KEY) {
          pairingToken = await decryptSecret(prevMeta.tokenEnc, env);
        }
        if (!pairingToken) {
          if (prevMeta?.tokenHash) {
            await env.JIMMY_KV.delete(`user_kaggle_token:${prevMeta.tokenHash}`);
          }
          if (body.regenerateToken) {
            await env.JIMMY_KV.delete(connKey);
          }
          pairingToken = generateUserPairingToken();
          const tokenHash = await sha256Hex(pairingToken);
          const tokenEnc = env.ENCRYPTION_KEY ? await encryptSecret(pairingToken, env) : undefined;
          await Promise.all([
            env.JIMMY_KV.put(
              `user_kaggle_token:${tokenHash}`,
              JSON.stringify({ ownerKey, email: user.email, createdAt: Date.now() })
            ),
            env.JIMMY_KV.put(
              ownerTokKey,
              JSON.stringify({ tokenHash, tokenEnc, createdAt: Date.now() })
            ),
          ]);
          tokenRotated = true;
        }

        const script = generateUserKaggleAutoConnectCell({
          webhookBaseUrl: url.origin,
          pairingToken,
          modelId: modelCfg.modelId,
          contextLength: modelCfg.contextLength,
          requireDualT4: modelCfg.requireDualT4,
        });

        return jsonResponse(
          {
            ok: true,
            presetId: modelCfg.presetId,
            modelId: modelCfg.modelId,
            label: modelCfg.label,
            contextLength: modelCfg.contextLength,
            requireDualT4: modelCfg.requireDualT4,
            tokenRotated,
            tokenHint: `${pairingToken.slice(0, 11)}…${pairingToken.slice(-4)}`,
            script,
          },
          200,
          origin,
          env
        );
      }

      return jsonResponse({ error: 'User Kaggle endpoint not found.' }, 404, origin, env);
    }

    // GET /api/usage
    if (url.pathname === '/api/usage' && request.method === 'GET') {
      const access = await getAllowedModelsForUser(user, state, env, kaggleRuntime, userRole);
      const activeProviders = Array.from(new Set(access.models.map((m) => m.provider)));
      const snapshots = await Promise.all(
        activeProviders.map((p) => buildUsageSnapshot(user.email, p, state, env))
      );
      const providersMap: Record<string, unknown> = {};
      for (const s of snapshots) {
        providersMap[s.provider] = s;
      }
      return jsonResponse({ providers: providersMap }, 200, origin, env);
    }

    // Admin-only routes
    if (url.pathname.startsWith('/api/admin/')) {
      if (!admin) {
        return jsonResponse({ error: 'Forbidden: Admin access only.' }, 403, origin, env);
      }

      // Super-Admin-Only Role Delegation Endpoints (delegated admins receive HTTP 403)
      if (url.pathname === '/api/admin/users' && request.method === 'GET') {
        if (!isSuperAdmin) {
          return jsonResponse(
            { error: 'Forbidden: Only the Super Admin can manage admin roles.' },
            403,
            origin,
            env
          );
        }
        const directory =
          (await env.JIMMY_KV.get<Record<string, DirectoryUserRecord>>(
            USERS_DIRECTORY_KV_KEY,
            'json'
          )) || {};
        const allEmails = new Set<string>([
          superAdminEmail,
          ...delegatedAdmins,
          ...Object.keys(directory),
        ]);
        const users = Array.from(allEmails)
          .map((email) => {
            const entry = directory[email];
            const role = resolveUserRole(email, superAdminEmail, delegatedAdmins);
            return {
              email,
              name: entry?.name || email.split('@')[0] || email,
              picture: entry?.picture || undefined,
              role,
              firstSeenAt: entry?.firstSeenAt || null,
              lastSeenAt: entry?.lastSeenAt || null,
            };
          })
          .sort((a, b) => {
            const rank = (r: UserRole) => (r === 'super_admin' ? 0 : r === 'admin' ? 1 : 2);
            const rd = rank(a.role) - rank(b.role);
            if (rd !== 0) return rd;
            return (b.lastSeenAt || 0) - (a.lastSeenAt || 0);
          });

        return jsonResponse(
          {
            superAdminEmail,
            delegatedAdmins,
            users,
          },
          200,
          origin,
          env
        );
      }

      if (
        (url.pathname === '/api/admin/roles/grant' || url.pathname === '/api/admin/roles/revoke') &&
        request.method === 'POST'
      ) {
        const body = (await request.json().catch(() => ({}))) as { email?: string };
        const action = url.pathname.endsWith('/grant') ? 'grant' : 'revoke';
        const res = validateDelegatedAdminChange({
          action,
          actorRole: userRole,
          targetEmail: body.email || '',
          superAdminEmail,
          currentDelegated: delegatedAdmins,
        });
        if (!res.ok) {
          return jsonResponse({ error: res.error }, res.status, origin, env);
        }
        if (res.changed) {
          await env.JIMMY_KV.put(DELEGATED_ADMINS_KV_KEY, JSON.stringify(res.nextDelegated));
        }
        return jsonResponse(
          {
            ok: true,
            action,
            email: res.normalizedTarget,
            delegatedAdmins: res.nextDelegated,
            changed: res.changed,
          },
          200,
          origin,
          env
        );
      }

      if (url.pathname === '/api/admin/config' && request.method === 'GET') {
        const [gemini, groq, nvidia, grok, kaggleKey] = await Promise.all([
          resolveProviderKey('gemini', state, env),
          resolveProviderKey('groq', state, env),
          resolveProviderKey('nvidia', state, env),
          resolveProviderKey('grok', state, env),
          resolveProviderKey('kaggle', state, env),
        ]);
        return jsonResponse(
          {
            defaultModelId: state.defaultModelId,
            globalSystemPrompt: state.globalSystemPrompt,
            kaggleBaseUrl: state.kaggleBaseUrl,
            kaggleKeyConfigured: Boolean(kaggleKey),
            kaggleConfig: state.kaggleConfig || DEFAULT_KAGGLE_NOTEBOOK_CONFIG,
            providers: {
              gemini: maskKey(gemini),
              groq: maskKey(groq),
              nvidia: maskKey(nvidia),
              grok: maskKey(grok),
            },
            models: state.models,
            approvedUsers: Object.values(state.approvedUsers),
            providerCaps: state.providerCaps,
          },
          200,
          origin,
          env
        );
      }

      if (url.pathname === '/api/admin/config' && request.method === 'PUT') {
        const body = (await request.json()) as {
          defaultModelId?: string;
          globalSystemPrompt?: string;
          kaggleBaseUrl?: string;
          kaggleApiKey?: string;
          kaggleConfig?: Partial<KaggleNotebookConfig>;
          keys?: Partial<Record<'gemini' | 'groq' | 'nvidia' | 'grok', string>>;
          models?: ModelInfo[];
          approvedUsers?: ApprovedUserRule[];
          providerCaps?: Partial<Record<ProviderId, ProviderCapConfig>>;
        };

        if (typeof body.defaultModelId === 'string') state.defaultModelId = body.defaultModelId;
        if (typeof body.globalSystemPrompt === 'string') {
          state.globalSystemPrompt = body.globalSystemPrompt;
        }
        if (typeof body.kaggleBaseUrl === 'string') {
          state.kaggleBaseUrl = body.kaggleBaseUrl.trim()
            ? validateExternalHttpsUrl(body.kaggleBaseUrl)
            : '';
        }
        if (body.kaggleConfig) {
          const prev = state.kaggleConfig || DEFAULT_KAGGLE_NOTEBOOK_CONFIG;
          try {
            const fast14bSlug = normalizeKaggleSlug(
              body.kaggleConfig.fast14bSlug,
              prev.fast14bSlug || DEFAULT_FAST_14B_SLUG
            );
            const dual32bSlug = normalizeKaggleSlug(
              body.kaggleConfig.dual32bSlug,
              prev.dual32bSlug || DEFAULT_DUAL_32B_SLUG
            );
            if (fast14bSlug === dual32bSlug) {
              return jsonResponse(
                { error: 'Fast 14B and Uncensored 32B notebook slugs must be different.' },
                400,
                origin,
                env
              );
            }
            const fast14bModelId = sanitizeKaggleModelId(
              body.kaggleConfig.fast14bModelId || prev.fast14bModelId || DEFAULT_FAST_14B_MODEL
            );
            const dual32bModelId = sanitizeKaggleModelId(
              migrateDual32bModelId(
                body.kaggleConfig.dual32bModelId || prev.dual32bModelId || DEFAULT_DUAL_32B_MODEL
              )
            );
            if (isDowngradedModelFor32b(dual32bModelId)) {
              return jsonResponse(
                { error: 'The Dual-T4 notebook preset cannot be set to a 14B/smaller model.' },
                400,
                origin,
                env
              );
            }
            state.kaggleConfig = {
              fast14bSlug,
              dual32bSlug,
              fast14bModelId,
              dual32bModelId,
              idleTimeoutMinutes: Math.max(
                5,
                Math.min(115, Number(body.kaggleConfig.idleTimeoutMinutes) || prev.idleTimeoutMinutes || 15)
              ),
            };
          } catch (err) {
            return jsonResponse(
              { error: err instanceof Error ? err.message : 'Invalid kaggleConfig.' },
              400,
              origin,
              env
            );
          }
        }
        if (typeof body.kaggleApiKey === 'string' && body.kaggleApiKey.trim()) {
          state.kaggleApiKeyEnc = await encryptSecret(body.kaggleApiKey.trim(), env);
        }
        if (body.keys) {
          for (const p of ['gemini', 'groq', 'nvidia', 'grok'] as const) {
            const val = body.keys[p];
            if (typeof val === 'string' && val.trim()) {
              state.encryptedKeys[p] = await encryptSecret(val.trim(), env);
            }
          }
        }
        if (Array.isArray(body.models)) {
          state.models = body.models;
        }
        if (Array.isArray(body.approvedUsers)) {
          const map: Record<string, ApprovedUserRule> = {};
          for (const u of body.approvedUsers) {
            const email = u.email.toLowerCase().trim();
            if (!email) continue;
            map[email] = {
              email,
              allowedModels: Array.isArray(u.allowedModels) ? u.allowedModels : [],
              dailyLimit: Math.max(1, Math.min(10000, Number(u.dailyLimit) || 100)),
              allowKaggle: Boolean(u.allowKaggle),
              note: u.note,
            };
          }
          state.approvedUsers = map;
        }
        if (body.providerCaps) {
          for (const pid of ['gemini', 'groq', 'nvidia', 'grok', 'kaggle'] as const) {
            if (body.providerCaps[pid]) {
              state.providerCaps[pid] = {
                ...DEFAULT_PROVIDER_CAPS[pid],
                ...body.providerCaps[pid],
              };
            }
          }
        }

        await env.JIMMY_KV.put(ADMIN_STATE_KV_KEY, JSON.stringify(state));
        return jsonResponse({ ok: true }, 200, origin, env);
      }

      if (url.pathname === '/api/admin/kaggle-models' && request.method === 'POST') {
        const body = (await request.json()) as { baseUrl?: string; apiKey?: string };
        const safeBase = validateExternalHttpsUrl(body.baseUrl || state.kaggleBaseUrl);
        const key = body.apiKey?.trim() || (await resolveProviderKey('kaggle', state, env)) || 'ollama';
        const res = await fetch(`${safeBase}/models`, {
          headers: {
            Authorization: `Bearer ${key}`,
            'ngrok-skip-browser-warning': 'true',
          },
        });
        if (!res.ok) {
          return jsonResponse({ error: `Tunnel returned HTTP ${res.status}` }, 502, origin, env);
        }
        const data = (await res.json()) as { data?: Array<{ id: string }> };
        const discovered = (data.data || []).map((m) => m.id).filter(Boolean);
        return jsonResponse({ models: discovered }, 200, origin, env);
      }

      if (url.pathname === '/api/admin/test' && request.method === 'POST') {
        const body = (await request.json()) as { provider: ProviderId };
        const key = await resolveProviderKey(body.provider, state, env);
        if (!key && body.provider !== 'kaggle') {
          return jsonResponse({ ok: false, message: 'No API key configured.' }, 200, origin, env);
        }
        try {
          if (body.provider === 'gemini') {
            const res = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(key)}`
            );
            return jsonResponse(
              { ok: res.ok, message: res.ok ? 'Connected to Gemini API!' : `HTTP ${res.status}` },
              200,
              origin,
              env
            );
          }
          const base =
            body.provider === 'groq'
              ? 'https://api.groq.com/openai/v1'
              : body.provider === 'nvidia'
                ? 'https://integrate.api.nvidia.com/v1'
                : body.provider === 'grok'
                  ? 'https://api.x.ai/v1'
                  : validateExternalHttpsUrl(state.kaggleBaseUrl);
          const res = await fetch(`${base}/models`, {
            headers: {
              Authorization: `Bearer ${key}`,
              ...(body.provider === 'kaggle' ? { 'ngrok-skip-browser-warning': 'true' } : {}),
            },
          });
          return jsonResponse(
            { ok: res.ok, message: res.ok ? `Connected to ${body.provider}!` : `HTTP ${res.status}` },
            200,
            origin,
            env
          );
        } catch (err) {
          return jsonResponse(
            { ok: false, message: err instanceof Error ? err.message : 'Connection failed.' },
            200,
            origin,
            env
          );
        }
      }

      if (url.pathname === '/api/admin/kaggle/cell' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          tier?: KaggleTierId;
          acceleratorTier?: KaggleAcceleratorTier;
          modelId?: string;
          idleTimeoutMinutes?: number;
          notebookSlug?: string;
        };
        const webhookSecret = (env.KAGGLE_WEBHOOK_SECRET || '').trim();
        const registerToken = (env.KAGGLE_REGISTER_TOKEN || '').trim();
        if (!registerToken && !webhookSecret) {
          return jsonResponse(
            {
              error:
                'Neither KAGGLE_REGISTER_TOKEN nor KAGGLE_WEBHOOK_SECRET is configured on the Worker.',
            },
            500,
            origin,
            env
          );
        }

        let resolved;
        try {
          resolved = resolveKaggleTierConfig({
            tier: body.tier || 'uncensored_32b',
            acceleratorTier: body.acceleratorTier || 'dual-t4',
            modelId: body.modelId,
            notebookSlug: body.notebookSlug,
            config: state.kaggleConfig || DEFAULT_KAGGLE_NOTEBOOK_CONFIG,
          });
        } catch (err) {
          return jsonResponse(
            { error: err instanceof Error ? err.message : 'Invalid tier or model configuration.' },
            400,
            origin,
            env
          );
        }

        const idleTimeoutMinutes = Math.max(
          5,
          Math.min(
            115,
            Number(body.idleTimeoutMinutes) ||
              state.kaggleConfig?.idleTimeoutMinutes ||
              15
          )
        );
        const runToken = crypto.randomUUID();
        const authMode = registerToken ? 'register_token' : 'webhook_secret';
        const script =
          resolved.tierId === 'uncensored_32b'
            ? generateKaggle32bAutoConnectCell({
                modelId: resolved.modelId,
                idleTimeoutMinutes,
                webhookBaseUrl: url.origin,
                registerToken: registerToken || undefined,
                webhookSecret: registerToken ? undefined : webhookSecret,
                runToken,
                notebookSlug: resolved.notebookSlug,
              })
            : generateKaggleGpuScript({
                modelId: resolved.modelId,
                idleTimeoutMinutes,
                webhookBaseUrl: url.origin,
                registerToken: registerToken || undefined,
                webhookSecret: registerToken ? undefined : webhookSecret,
                runToken,
                gpuTier: resolved.acceleratorTier,
                tierId: resolved.tierId,
                notebookSlug: resolved.notebookSlug,
                requireDualT4: false,
                source: 'manual_cell',
              });

        return jsonResponse(
          {
            ok: true,
            tier: resolved.tierId,
            gpuTier: resolved.acceleratorTier,
            notebookSlug: resolved.notebookSlug,
            modelId: resolved.modelId,
            idleTimeoutMinutes,
            runToken,
            authMode,
            script,
          },
          200,
          origin,
          env
        );
      }

      if (url.pathname === '/api/admin/kaggle/start' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          modelId?: string;
          idleTimeoutMinutes?: number;
          acceleratorTier?: KaggleAcceleratorTier;
          tier?: KaggleTierId;
          notebookSlug?: string;
        };
        const kaggleUser = (env.KAGGLE_USERNAME || '').trim();
        const kaggleKey = (env.KAGGLE_KEY || '').trim();
        const webhookSecret = (env.KAGGLE_WEBHOOK_SECRET || '').trim();
        const registerToken = (env.KAGGLE_REGISTER_TOKEN || '').trim();

        if (!kaggleUser || !kaggleKey || (!webhookSecret && !registerToken)) {
          return jsonResponse(
            {
              error:
                'Kaggle Worker secrets (KAGGLE_USERNAME, KAGGLE_KEY, KAGGLE_WEBHOOK_SECRET / KAGGLE_REGISTER_TOKEN) are not configured.',
            },
            500,
            origin,
            env
          );
        }

        let resolved;
        try {
          resolved = resolveKaggleTierConfig({
            tier: body.tier,
            acceleratorTier: body.acceleratorTier,
            modelId: body.modelId,
            notebookSlug: body.notebookSlug,
            config: state.kaggleConfig || DEFAULT_KAGGLE_NOTEBOOK_CONFIG,
          });
        } catch (err) {
          return jsonResponse(
            { error: err instanceof Error ? err.message : 'Invalid model or tier.' },
            400,
            origin,
            env
          );
        }

        const safeModelId = resolved.modelId;
        const acceleratorTier = resolved.acceleratorTier;
        const notebookSlug = resolved.notebookSlug;

        // Verify Hugging Face GGUF repo exists (HTTP 200) before pushing to Kaggle
        if (safeModelId.startsWith('hf.co/')) {
          const repoSlug = safeModelId.slice(6).split(':')[0];
          try {
            const hfCheck = await fetch(`https://huggingface.co/${repoSlug}`, {
              method: 'HEAD',
              headers: { 'User-Agent': 'Jimmy-Worker/1.0' },
            });
            if (hfCheck.status === 401 || hfCheck.status === 404) {
              return jsonResponse(
                {
                  error: `Hugging Face repo "${repoSlug}" returned HTTP ${hfCheck.status}. Please select a verified public GGUF model.`,
                },
                400,
                origin,
                env
              );
            }
          } catch {
            // Allow if HF HEAD transiently times out
          }
        }

        const idleTimeoutMinutes = Math.max(
          5,
          Math.min(
            115,
            Number(body.idleTimeoutMinutes) || state.kaggleConfig?.idleTimeoutMinutes || 15
          )
        );
        const kernelSlug = `${kaggleUser}/${notebookSlug}`;
        const runToken = crypto.randomUUID();
        const superseded = [...(kaggleRuntime.supersededRunTokens || [])];
        if (kaggleRuntime.activeRunToken) {
          superseded.push(kaggleRuntime.activeRunToken);
        }
        const boundedSuperseded = superseded.slice(-20);

        const script = generateKaggleGpuScript({
          modelId: safeModelId,
          idleTimeoutMinutes,
          webhookBaseUrl: url.origin,
          webhookSecret: webhookSecret || undefined,
          registerToken: registerToken || undefined,
          runToken,
          gpuTier: acceleratorTier,
          tierId: resolved.tierId,
          notebookSlug,
          requireDualT4: resolved.tierId === 'uncensored_32b',
          source: 'api_push',
        });

        const machineShape = resolved.machineShape;

        const now = Date.now();
        const nextRuntime: KaggleRuntimeInfo = {
          state: 'starting',
          tier: resolved.tierId,
          acceleratorTier,
          gpuTier: acceleratorTier,
          notebookSlug,
          activeModelId: safeModelId,
          tunnelUrl: '',
          idleTimeoutMinutes,
          startedAt: now,
          lastActivity: now,
          stopRequested: false,
          kernelSlug,
          stage:
            resolved.tierId === 'uncensored_32b'
              ? 'Queued 32B Dual-T4 on Kaggle'
              : 'Queued on Kaggle',
          kaggleKernelStatus: 'queued',
          activeRunToken: runToken,
          supersededRunTokens: boundedSuperseded,
          error: undefined,
        };
        await saveKaggleRuntime(env, nextRuntime);

        const basicAuth = btoa(`${kaggleUser}:${kaggleKey}`);
        const pushRes = await fetch('https://www.kaggle.com/api/v1/kernels/push', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${basicAuth}`,
          },
          body: JSON.stringify({
            slug: kernelSlug,
            newTitle: notebookSlug,
            text: script,
            language: 'python',
            kernelType: 'script',
            isPrivate: true,
            enableGpu: true,
            enableInternet: true,
            accelerator: machineShape,
            machineShape,
            datasetDataSources: [],
            competitionDataSources: [],
            kernelDataSources: [],
            categoryIds: [],
          }),
        });

        if (!pushRes.ok) {
          const errText = await pushRes.text().catch(() => '');
          const failedMsg = `Kaggle push failed (HTTP ${pushRes.status}): ${errText.slice(0, 200)}`;
          await saveKaggleRuntime(env, {
            ...nextRuntime,
            state: 'offline',
            error: failedMsg,
          });
          return jsonResponse({ error: failedMsg }, 502, origin, env);
        }

        return jsonResponse(buildKaggleStatusPayload(nextRuntime, now), 200, origin, env);
      }

      if (url.pathname === '/api/admin/kaggle/stop' && request.method === 'POST') {
        const updated: KaggleRuntimeInfo = {
          ...kaggleRuntime,
          state: kaggleRuntime.state === 'offline' ? 'offline' : 'stopping',
          stopRequested: true,
        };
        await saveKaggleRuntime(env, updated);
        return jsonResponse(buildKaggleStatusPayload(updated), 200, origin, env);
      }

      if (url.pathname === '/api/admin/kaggle/status' && request.method === 'GET') {
        let current = kaggleRuntime;
        // Once status="online" is registered by either notebook, Kaggle's external "running" status
        // MUST NEVER overwrite it back to "Starting Container".
        if (current.state === 'online' && isKaggleOnlineAndFresh(current)) {
          return jsonResponse(buildKaggleStatusPayload(current), 200, origin, env);
        }
        if (
          (current.state === 'starting' || current.state === 'stopping') &&
          env.KAGGLE_USERNAME &&
          env.KAGGLE_KEY
        ) {
          try {
            const basicAuth = btoa(`${env.KAGGLE_USERNAME.trim()}:${env.KAGGLE_KEY.trim()}`);
            const pollSlug = normalizeKaggleSlug(
              current.notebookSlug || current.kernelSlug,
              state.kaggleConfig?.fast14bSlug || DEFAULT_FAST_14B_SLUG
            );
            const stRes = await fetch(
              `https://www.kaggle.com/api/v1/kernels/status?userName=${encodeURIComponent(
                env.KAGGLE_USERNAME.trim()
              )}&kernelSlug=${encodeURIComponent(pollSlug)}`,
              { headers: { Authorization: `Basic ${basicAuth}` } }
            );
            if (stRes.ok) {
              const kst = (await stRes.json()) as {
                status?: string;
                failureMessage?: string;
              };
              const kStatus = (kst.status || '').toLowerCase();
              const failure = (kst.failureMessage || '').trim();

              // Re-read KV after external fetch to avoid overwriting concurrent /kaggle-register
              const latest = await loadKaggleRuntime(env);
              if (latest.state === 'online' && !latest.stopRequested) {
                return jsonResponse(buildKaggleStatusPayload(latest), 200, origin, env);
              }
              current = latest;

              if (kStatus === 'error' || failure) {
                current = {
                  ...current,
                  state: 'offline',
                  tunnelUrl: '',
                  kaggleKernelStatus: kst.status || 'error',
                  stage: 'Failed',
                  error: failure || 'Kaggle kernel failed with an error.',
                };
                await saveKaggleRuntime(env, current);
              } else if (
                (kStatus === 'complete' || kStatus === 'cancelacknowledged') &&
                (current.state === 'starting' || current.state === 'stopping')
              ) {
                current = {
                  ...current,
                  state: 'offline',
                  tunnelUrl: '',
                  stopRequested: false,
                  kaggleKernelStatus: kst.status,
                  stage: current.state === 'stopping' ? 'Stopped' : 'Exited',
                  error:
                    current.state === 'starting'
                      ? 'Kaggle kernel exited before registering tunnel.'
                      : undefined,
                };
                await saveKaggleRuntime(env, current);
              } else if (kStatus && current.state === 'starting') {
                const stageLabel =
                  current.stage && current.stage !== 'Queued on Kaggle'
                    ? current.stage
                    : kStatus === 'queued'
                      ? 'Queued on Kaggle'
                      : kStatus === 'running'
                        ? 'Starting Container'
                        : current.stage;
                current = {
                  ...current,
                  kaggleKernelStatus: kst.status,
                  stage: stageLabel,
                };
                await saveKaggleRuntime(env, current);
              }
            }
          } catch {
            // Keep existing KV state if Kaggle status poll transiently fails
          }
        }
        return jsonResponse(buildKaggleStatusPayload(current), 200, origin, env);
      }

      if (url.pathname === '/api/admin/kaggle/manual' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          tunnelUrl?: string;
          modelId?: string;
          tier?: KaggleTierId;
          gpuTier?: KaggleAcceleratorTier;
          notebookSlug?: string;
        };
        let validatedUrl = '';
        try {
          validatedUrl = validateKaggleTunnelUrl(body.tunnelUrl || '');
        } catch (err) {
          return jsonResponse(
            { error: err instanceof Error ? err.message : 'Invalid tunnel URL.' },
            400,
            origin,
            env
          );
        }

        let safeModelId = migrateDual32bModelId(
          kaggleRuntime.activeModelId || DEFAULT_DUAL_32B_MODEL
        );
        try {
          if (typeof body.modelId === 'string' && body.modelId.trim()) {
            const candidate = body.tier === 'fast_14b'
              ? body.modelId
              : migrateDual32bModelId(body.modelId);
            safeModelId = sanitizeKaggleModelId(candidate);
          }
        } catch (err) {
          return jsonResponse(
            { error: err instanceof Error ? err.message : 'Invalid modelId.' },
            400,
            origin,
            env
          );
        }

        let discoveredModels: string[] = [];
        try {
          const modelsEndpoint = validatedUrl.endsWith('/v1')
            ? `${validatedUrl}/models`
            : `${validatedUrl}/v1/models`;
          const mRes = await fetch(modelsEndpoint, {
            headers: {
              Authorization: 'Bearer ollama',
              'ngrok-skip-browser-warning': 'true',
            },
          });
          if (mRes.ok) {
            const mData = (await mRes.json()) as { data?: Array<{ id: string }> };
            discoveredModels = (mData.data || []).map((m) => m.id).filter(Boolean);
          }
        } catch {
          // Fallback to safeModelId
        }
        if (safeModelId && !discoveredModels.includes(safeModelId)) {
          discoveredModels.unshift(safeModelId);
        }

        const isDual32b =
          body.tier === 'uncensored_32b' ||
          body.gpuTier === 'dual-t4' ||
          isDualT4ModelId(safeModelId) ||
          /32b/i.test(body.notebookSlug || '');
        const manualTier: KaggleTierId = isDual32b ? 'uncensored_32b' : 'fast_14b';
        const manualGpuTier: KaggleAcceleratorTier = isDual32b ? 'dual-t4' : 'single-t4';
        const manualSlug =
          typeof body.notebookSlug === 'string' && body.notebookSlug.trim()
            ? normalizeKaggleSlug(
                body.notebookSlug,
                isDual32b
                  ? state.kaggleConfig?.dual32bSlug || DEFAULT_DUAL_32B_SLUG
                  : state.kaggleConfig?.fast14bSlug || DEFAULT_FAST_14B_SLUG
              )
            : isDual32b
              ? state.kaggleConfig?.dual32bSlug || DEFAULT_DUAL_32B_SLUG
              : state.kaggleConfig?.fast14bSlug || DEFAULT_FAST_14B_SLUG;

        const now = Date.now();
        const updated: KaggleRuntimeInfo = {
          ...kaggleRuntime,
          state: 'online',
          tier: manualTier,
          gpuTier: manualGpuTier,
          acceleratorTier: manualGpuTier,
          notebookSlug: manualSlug,
          tunnelUrl: validatedUrl,
          activeModelId: safeModelId,
          activeModels: discoveredModels,
          registeredAt: now,
          lastHeartbeat: now,
          lastActivity: now,
          stopRequested: false,
          stage: isDual32b ? 'Online (Manual Dual-T4)' : 'Online (Manual)',
          error: undefined,
        };
        await saveKaggleRuntime(env, updated);
        state.kaggleBaseUrl = validatedUrl;
        await env.JIMMY_KV.put(ADMIN_STATE_KV_KEY, JSON.stringify(state));

        return jsonResponse(buildKaggleStatusPayload(updated, now), 200, origin, env);
      }

      return jsonResponse({ error: 'Admin endpoint not found.' }, 404, origin, env);
    }

    // POST /api/chat — Hardened Streaming Proxy with Live Usage & Rate-Limit Tracking
    if (url.pathname === '/api/chat' && request.method === 'POST') {
      const access = await getAllowedModelsForUser(user, state, env, kaggleRuntime, userRole);
      if (!access.approved) {
        return jsonResponse(
          { error: 'Your account is not on the approved list. Use "My API Keys (BYOK)" mode.' },
          403,
          origin,
          env
        );
      }

      const body = (await request.json()) as {
        modelId: string;
        systemPrompt?: string;
        geminiContents?: unknown[];
        messages?: unknown[];
      };

      const model = access.models.find((m) => m.id === body.modelId);
      if (!model) {
        return jsonResponse(
          { error: 'Model is not enabled or not permitted for your account.' },
          403,
          origin,
          env
        );
      }

      const { day } = getPeriodKeys();
      const userDay = await readBucket(env, `usage:user:${user.email}:day:${day}`);
      if (userDay.requests >= access.dailyLimit) {
        return jsonResponse(
          { error: `Daily quota reached (${access.dailyLimit} requests/day).` },
          429,
          origin,
          env
        );
      }

      const apiKey = await resolveProviderKey(model.provider, state, env);
      if (!apiKey && model.provider !== 'kaggle') {
        return jsonResponse(
          { error: `Server API key for ${model.provider} is not configured.` },
          500,
          origin,
          env
        );
      }

      let upstreamUrl = '';
      const upstreamHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      let upstreamBody = '';
      const isGemini = model.provider === 'gemini';

      if (isGemini) {
        upstreamUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model.id
        )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
        const sysPrompt = body.systemPrompt || state.globalSystemPrompt;
        const payload: Record<string, unknown> = { contents: body.geminiContents || [] };
        if (sysPrompt.trim()) {
          payload.systemInstruction = { parts: [{ text: sysPrompt.trim() }] };
        }
        upstreamBody = JSON.stringify(payload);
      } else {
        const base =
          model.provider === 'groq'
            ? 'https://api.groq.com/openai/v1'
            : model.provider === 'nvidia'
              ? 'https://integrate.api.nvidia.com/v1'
              : model.provider === 'grok'
                ? 'https://api.x.ai/v1'
                : validateKaggleTunnelUrl(kaggleRuntime.tunnelUrl || state.kaggleBaseUrl);

        if (model.provider === 'kaggle') {
          ctx.waitUntil(
            saveKaggleRuntime(env, {
              ...kaggleRuntime,
              lastActivity: Date.now(),
            })
          );
        }

        upstreamUrl = `${base}/chat/completions`;
        upstreamHeaders.Authorization = `Bearer ${apiKey}`;
        if (model.provider === 'kaggle') {
          upstreamHeaders['ngrok-skip-browser-warning'] = 'true';
        }
        upstreamBody = JSON.stringify({
          model: model.id,
          messages: body.messages || [],
          stream: true,
          stream_options: { include_usage: true },
        });
      }

      let upstreamRes = await fetch(upstreamUrl, {
        method: 'POST',
        headers: upstreamHeaders,
        body: upstreamBody,
      });

      const shouldRetry =
        model.provider === 'kaggle'
          ? isRetryableKaggleStatus(upstreamRes.status)
          : upstreamRes.status === 502 || upstreamRes.status === 503;

      if (shouldRetry) {
        const retryDelayMs = upstreamRes.status === 530 ? 1500 : 250;
        await upstreamRes.body?.cancel().catch(() => {});
        await new Promise((r) => setTimeout(r, retryDelayMs));
        upstreamRes = await fetch(upstreamUrl, {
          method: 'POST',
          headers: upstreamHeaders,
          body: upstreamBody,
        });
      }

      const liveSnapshot = parseRateLimitHeaders(upstreamRes.headers, upstreamRes.status === 429);
      if (liveSnapshot) {
        ctx.waitUntil(
          env.JIMMY_KV.put(`ratelimit:live:${model.provider}`, JSON.stringify(liveSnapshot), {
            expirationTtl: 86400,
          })
        );
      }

      if (!upstreamRes.ok) {
        const errText = await upstreamRes.text().catch(() => '');
        const errorMsg =
          model.provider === 'kaggle'
            ? formatKaggleUpstreamError(upstreamRes.status, errText)
            : `Upstream ${model.provider} error (${upstreamRes.status}): ${errText.slice(0, 200)}`;
        return jsonResponse({ error: errorMsg }, upstreamRes.status, origin, env);
      }

      if (!upstreamRes.body) {
        return jsonResponse({ error: 'Upstream returned empty stream.' }, 502, origin, env);
      }

      // Stream pass-through + usage parser + trailing jimmy_meta SSE event
      const { readable, writable } = new TransformStream();
      const writer = writable.getWriter();
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();

      ctx.waitUntil(
        (async () => {
          const reader = upstreamRes.body!.getReader();
          let buffer = '';
          let promptTokens = 0;
          let completionTokens = 0;
          let totalTokens = 0;

          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              await writer.write(value);

              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() || '';
              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith('data:')) continue;
                const rawJson = trimmed.slice(5).trim();
                if (!rawJson || rawJson === '[DONE]') continue;
                try {
                  const parsed = JSON.parse(rawJson);
                  if (isGemini && parsed?.usageMetadata) {
                    promptTokens = Number(parsed.usageMetadata.promptTokenCount || promptTokens);
                    completionTokens = Number(
                      parsed.usageMetadata.candidatesTokenCount || completionTokens
                    );
                    totalTokens = Number(
                      parsed.usageMetadata.totalTokenCount || promptTokens + completionTokens
                    );
                  } else if (!isGemini && parsed?.usage) {
                    promptTokens = Number(parsed.usage.prompt_tokens || promptTokens);
                    completionTokens = Number(parsed.usage.completion_tokens || completionTokens);
                    totalTokens = Number(
                      parsed.usage.total_tokens || promptTokens + completionTokens
                    );
                  }
                } catch {
                  // Ignore partial JSON
                }
              }
            }

            await recordUsageMetrics(env, user.email, model.provider, 1, totalTokens);
            const snapshot = await buildUsageSnapshot(user.email, model.provider, state, env);
            const metaPayload = {
              usage: { promptTokens, completionTokens, totalTokens },
              rateLimits: snapshot,
            };
            await writer.write(
              encoder.encode(`event: jimmy_meta\ndata: ${JSON.stringify(metaPayload)}\n\n`)
            );
          } catch {
            // Stream aborted or closed
          } finally {
            await writer.close().catch(() => {});
          }
        })()
      );

      return new Response(readable, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
          ...securityHeaders(origin, env),
        },
      });
    }

    return jsonResponse({ error: 'Not found.' }, 404, origin, env);
  },
};
