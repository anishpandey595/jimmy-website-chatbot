export interface Env {
  JIMMY_KV: KVNamespace;
  ADMIN_EMAIL: string;
  GOOGLE_CLIENT_ID: string;
  ALLOWED_ORIGINS: string;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  NVIDIA_API_KEY?: string;
  XAI_API_KEY?: string;
  ENCRYPTION_KEY?: string;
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
  allowedModels: string[]; // empty = all enabled models, or explicit list of model IDs
  dailyLimit: number;
  note?: string;
}

interface StoredAdminState {
  defaultModelId: string;
  globalSystemPrompt: string;
  kaggleBaseUrl: string;
  kaggleApiKeyEnc?: string;
  encryptedKeys: Partial<Record<'gemini' | 'groq' | 'nvidia' | 'grok', string>>;
  models: ModelInfo[];
  approvedUsers: Record<string, ApprovedUserRule>;
}

interface VerifiedUser {
  email: string;
  name: string;
  picture?: string;
  exp: number;
}

const ADMIN_STATE_KV_KEY = 'admin:state:v2';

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
  encryptedKeys: {},
  models: DEFAULT_MODELS,
  approvedUsers: {},
};

// ---------------- Security Helpers ----------------

function securityHeaders(origin: string | null, env: Env): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS || 'https://anishpandey595.github.io,http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Vary': 'Origin',
  };

  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
    headers['Access-Control-Max-Age'] = '86400';
  }

  return headers;
}

function jsonResponse(
  data: unknown,
  status: number,
  origin: string | null,
  env: Env
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...securityHeaders(origin, env),
    },
  });
}

function isOriginAllowed(origin: string | null, env: Env): boolean {
  if (!origin) return true; // Non-browser curl/server calls
  const allowed = (env.ALLOWED_ORIGINS || 'https://anishpandey595.github.io,http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return allowed.includes(origin);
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

// ---------------- Auth & State ----------------

async function verifyGoogleToken(request: Request, env: Env): Promise<VerifiedUser | null> {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;

  const cacheKey = `tok:${await sha256Hex(token)}`;
  const cached = await env.JIMMY_KV.get<VerifiedUser>(cacheKey, 'json');
  if (cached && cached.exp > Math.floor(Date.now() / 1000)) {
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

  // Strict audience / client_id validation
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
  } else if (info.email_verified === 'false' || info.email_verified === false) {
    return null;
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
  return {
    ...DEFAULT_ADMIN_STATE,
    ...stored,
    models: stored.models && stored.models.length > 0 ? stored.models : DEFAULT_MODELS,
    encryptedKeys: stored.encryptedKeys || {},
    approvedUsers: stored.approvedUsers || {},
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

function isAdminUser(user: VerifiedUser, env: Env): boolean {
  const adminEmail = (env.ADMIN_EMAIL || 'anishpandey595@gmail.com').toLowerCase().trim();
  return user.email.toLowerCase() === adminEmail;
}

async function getAllowedModelsForUser(
  user: VerifiedUser,
  state: StoredAdminState,
  env: Env
): Promise<{ approved: boolean; dailyLimit: number; models: ModelInfo[] }> {
  // Only expose models whose provider is actually configured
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
  if (state.kaggleBaseUrl.trim()) configuredProviders.add('kaggle');

  const enabledModels = state.models.filter(
    (m) => m.enabled && configuredProviders.has(m.provider)
  );
  if (isAdminUser(user, env)) {
    return { approved: true, dailyLimit: 10000, models: enabledModels };
  }
  const rule = state.approvedUsers[user.email.toLowerCase()];
  if (!rule) {
    return { approved: false, dailyLimit: 0, models: [] };
  }
  const allowed =
    rule.allowedModels.length === 0
      ? enabledModels
      : enabledModels.filter((m) => rule.allowedModels.includes(m.id));
  return {
    approved: true,
    dailyLimit: rule.dailyLimit || 100,
    models: allowed,
  };
}

// ---------------- Request Handler ----------------

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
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

    // Public health endpoint
    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse(
        { ok: true, service: 'jimmy-api-proxy', timestamp: Date.now() },
        200,
        origin,
        env
      );
    }

    // All /api/* routes require cryptographic Google OAuth verification
    const user = await verifyGoogleToken(request, env);
    if (!user) {
      return jsonResponse({ error: 'Unauthorized: Valid Google Bearer token required.' }, 401, origin, env);
    }

    const admin = isAdminUser(user, env);
    const state = await loadAdminState(env);

    // GET /api/me
    if (url.pathname === '/api/me' && request.method === 'GET') {
      const access = await getAllowedModelsForUser(user, state, env);
      const today = new Date().toISOString().slice(0, 10);
      const usedToday = Number((await env.JIMMY_KV.get(`quota:${user.email}:${today}`)) || '0');
      const resolvedDefault =
        access.models.find((m) => m.id === state.defaultModelId)?.id ||
        access.models[0]?.id ||
        '';
      return jsonResponse(
        {
          email: user.email,
          name: user.name,
          picture: user.picture,
          role: admin ? 'admin' : 'user',
          approved: access.approved,
          dailyLimit: access.dailyLimit,
          usedToday,
          models: access.models,
          defaultModelId: resolvedDefault,
          globalSystemPrompt: state.globalSystemPrompt,
        },
        200,
        origin,
        env
      );
    }

    // Admin-only routes
    if (url.pathname.startsWith('/api/admin/')) {
      if (!admin) {
        return jsonResponse({ error: 'Forbidden: Admin access only.' }, 403, origin, env);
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
            providers: {
              gemini: maskKey(gemini),
              groq: maskKey(groq),
              nvidia: maskKey(nvidia),
              grok: maskKey(grok),
            },
            models: state.models,
            approvedUsers: Object.values(state.approvedUsers),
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
          keys?: Partial<Record<'gemini' | 'groq' | 'nvidia' | 'grok', string>>;
          models?: ModelInfo[];
          approvedUsers?: ApprovedUserRule[];
        };

        if (typeof body.defaultModelId === 'string') state.defaultModelId = body.defaultModelId;
        if (typeof body.globalSystemPrompt === 'string') {
          state.globalSystemPrompt = body.globalSystemPrompt;
        }
        if (typeof body.kaggleBaseUrl === 'string' && body.kaggleBaseUrl.trim()) {
          state.kaggleBaseUrl = validateExternalHttpsUrl(body.kaggleBaseUrl);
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
              note: u.note,
            };
          }
          state.approvedUsers = map;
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

      return jsonResponse({ error: 'Admin endpoint not found.' }, 404, origin, env);
    }

    // POST /api/chat — Hardened Streaming Proxy
    if (url.pathname === '/api/chat' && request.method === 'POST') {
      const access = await getAllowedModelsForUser(user, state, env);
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

      // Daily quota check & increment
      const today = new Date().toISOString().slice(0, 10);
      const quotaKey = `quota:${user.email}:${today}`;
      const used = Number((await env.JIMMY_KV.get(quotaKey)) || '0');
      if (used >= access.dailyLimit) {
        return jsonResponse(
          { error: `Daily quota reached (${access.dailyLimit} requests/day).` },
          429,
          origin,
          env
        );
      }
      await env.JIMMY_KV.put(quotaKey, String(used + 1), { expirationTtl: 172800 });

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

      if (model.provider === 'gemini') {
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
                : validateExternalHttpsUrl(state.kaggleBaseUrl);

        upstreamUrl = `${base}/chat/completions`;
        upstreamHeaders.Authorization = `Bearer ${apiKey}`;
        if (model.provider === 'kaggle') {
          upstreamHeaders['ngrok-skip-browser-warning'] = 'true';
        }
        upstreamBody = JSON.stringify({
          model: model.id,
          messages: body.messages || [],
          stream: true,
        });
      }

      const upstreamRes = await fetch(upstreamUrl, {
        method: 'POST',
        headers: upstreamHeaders,
        body: upstreamBody,
      });

      if (!upstreamRes.ok) {
        const errText = await upstreamRes.text().catch(() => '');
        return jsonResponse(
          { error: `Upstream ${model.provider} error (${upstreamRes.status}): ${errText.slice(0, 200)}` },
          upstreamRes.status,
          origin,
          env
        );
      }

      return new Response(upstreamRes.body, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          ...securityHeaders(origin, env),
        },
      });
    }

    return jsonResponse({ error: 'Not found.' }, 404, origin, env);
  },
};
