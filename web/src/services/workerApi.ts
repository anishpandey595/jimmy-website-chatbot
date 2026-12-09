import {
  WORKER_URL,
  type ApprovedUserRule,
  type ModelDefinition,
  type ProviderId,
  type WorkerAdminConfigResponse,
  type WorkerMeResponse,
} from '../types';

async function workerFetch(path: string, token: string, init?: RequestInit): Promise<Response> {
  if (!WORKER_URL) {
    throw new Error('VITE_WORKER_URL is not configured.');
  }
  return fetch(`${WORKER_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
}

export async function fetchWorkerMe(token: string): Promise<WorkerMeResponse> {
  const res = await workerFetch('/api/me', token);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Auth failed (${res.status})`);
  }
  return (await res.json()) as WorkerMeResponse;
}

export async function fetchAdminConfig(token: string): Promise<WorkerAdminConfigResponse> {
  const res = await workerFetch('/api/admin/config', token);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Admin config error (${res.status})`);
  }
  return (await res.json()) as WorkerAdminConfigResponse;
}

export async function saveAdminConfig(
  token: string,
  payload: {
    defaultModelId?: string;
    globalSystemPrompt?: string;
    kaggleBaseUrl?: string;
    kaggleApiKey?: string;
    keys?: Partial<Record<'gemini' | 'groq' | 'nvidia' | 'grok', string>>;
    models?: ModelDefinition[];
    approvedUsers?: ApprovedUserRule[];
  }
): Promise<void> {
  const res = await workerFetch('/api/admin/config', token, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Failed to save config (${res.status})`);
  }
}

export async function testAdminProvider(
  token: string,
  provider: ProviderId
): Promise<{ ok: boolean; message: string }> {
  const res = await workerFetch('/api/admin/test', token, {
    method: 'POST',
    body: JSON.stringify({ provider }),
  });
  return (await res.json()) as { ok: boolean; message: string };
}

export async function discoverAdminKaggleModels(
  token: string,
  baseUrl: string,
  apiKey?: string
): Promise<string[]> {
  const res = await workerFetch('/api/admin/kaggle-models', token, {
    method: 'POST',
    body: JSON.stringify({ baseUrl, apiKey }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Discovery failed (${res.status})`);
  }
  const data = (await res.json()) as { models: string[] };
  return data.models || [];
}
