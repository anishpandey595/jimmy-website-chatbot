import {
  GOOGLE_CLIENT_ID,
  WORKER_URL,
  type AdminUsersResponse,
  type ApprovedUserRule,
  type KaggleAcceleratorTier,
  type KaggleAutoConnectCellResponse,
  type KaggleGpuStatusResponse,
  type KaggleNotebookConfig,
  type KaggleTierId,
  type ModelDefinition,
  type ProviderCapConfig,
  type ProviderId,
  type UsageResponse,
  type UserKaggleCellResponse,
  type UserKaggleStatusResponse,
  type WorkerAdminConfigResponse,
  type WorkerMeResponse,
} from '../types';
import { clearDriveToken, ensureValidGoogleToken } from './googleDrive';

async function workerFetch(
  path: string,
  token: string,
  init?: RequestInit,
  retried = false
): Promise<Response> {
  if (!WORKER_URL) {
    throw new Error('VITE_WORKER_URL is not configured.');
  }

  let activeToken = token;
  if (GOOGLE_CLIENT_ID) {
    try {
      activeToken = await ensureValidGoogleToken(GOOGLE_CLIENT_ID);
    } catch {
      // Fall back to passed token if silent refresh isn't needed or failed
    }
  }

  const res = await fetch(`${WORKER_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${activeToken}`,
      ...(init?.headers || {}),
    },
  });

  if (res.status === 401 && !retried && GOOGLE_CLIENT_ID) {
    clearDriveToken(false);
    const refreshed = await ensureValidGoogleToken(GOOGLE_CLIENT_ID, true);
    return workerFetch(path, refreshed, init, true);
  }

  return res;
}

export async function fetchWorkerMe(token: string): Promise<WorkerMeResponse> {
  const res = await workerFetch('/api/me', token);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Auth failed (${res.status})`);
  }
  return (await res.json()) as WorkerMeResponse;
}

export async function fetchUsage(token: string): Promise<UsageResponse> {
  const res = await workerFetch('/api/usage', token);
  if (!res.ok) {
    throw new Error(`Usage fetch failed (${res.status})`);
  }
  return (await res.json()) as UsageResponse;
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
    kaggleConfig?: Partial<KaggleNotebookConfig>;
    keys?: Partial<Record<'gemini' | 'groq' | 'nvidia' | 'grok', string>>;
    models?: ModelDefinition[];
    approvedUsers?: ApprovedUserRule[];
    providerCaps?: Record<string, ProviderCapConfig>;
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

export async function fetchKaggleStatus(token: string): Promise<KaggleGpuStatusResponse> {
  const res = await workerFetch('/api/admin/kaggle/status', token);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Status check failed (${res.status})`);
  }
  return (await res.json()) as KaggleGpuStatusResponse;
}

export async function startKaggleGpu(
  token: string,
  modelId: string,
  idleTimeoutMinutes: number,
  acceleratorTier: KaggleAcceleratorTier = 'single-t4',
  options?: { tier?: KaggleTierId; notebookSlug?: string }
): Promise<KaggleGpuStatusResponse> {
  const res = await workerFetch('/api/admin/kaggle/start', token, {
    method: 'POST',
    body: JSON.stringify({
      modelId,
      idleTimeoutMinutes,
      acceleratorTier,
      tier: options?.tier || (acceleratorTier === 'dual-t4' ? 'uncensored_32b' : 'fast_14b'),
      notebookSlug: options?.notebookSlug,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Failed to start GPU (${res.status})`);
  }
  return (await res.json()) as KaggleGpuStatusResponse;
}

export async function fetchKaggleAutoConnectCell(
  token: string,
  payload: {
    tier: KaggleTierId;
    modelId?: string;
    idleTimeoutMinutes?: number;
    notebookSlug?: string;
  }
): Promise<KaggleAutoConnectCellResponse> {
  const res = await workerFetch('/api/admin/kaggle/cell', token, {
    method: 'POST',
    body: JSON.stringify({
      ...payload,
      acceleratorTier: payload.tier === 'uncensored_32b' ? 'dual-t4' : 'single-t4',
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Failed to generate cell (${res.status})`);
  }
  return (await res.json()) as KaggleAutoConnectCellResponse;
}

export async function stopKaggleGpu(token: string): Promise<KaggleGpuStatusResponse> {
  const res = await workerFetch('/api/admin/kaggle/stop', token, {
    method: 'POST',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Failed to stop GPU (${res.status})`);
  }
  return (await res.json()) as KaggleGpuStatusResponse;
}

export async function connectManualKaggleTunnel(
  token: string,
  tunnelUrl: string,
  modelId: string,
  options?: { tier?: KaggleTierId; notebookSlug?: string }
): Promise<KaggleGpuStatusResponse> {
  const res = await workerFetch('/api/admin/kaggle/manual', token, {
    method: 'POST',
    body: JSON.stringify({
      tunnelUrl,
      modelId,
      tier: options?.tier,
      gpuTier: options?.tier === 'uncensored_32b' ? 'dual-t4' : undefined,
      notebookSlug: options?.notebookSlug,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Manual connect failed (${res.status})`);
  }
  return (await res.json()) as KaggleGpuStatusResponse;
}

// ---------------- Super-Admin Role Delegation ----------------

export async function fetchAdminUsers(token: string): Promise<AdminUsersResponse> {
  const res = await workerFetch('/api/admin/users', token);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Failed to load users (${res.status})`);
  }
  return (await res.json()) as AdminUsersResponse;
}

export async function grantAdminRole(
  token: string,
  email: string
): Promise<{ ok: boolean; delegatedAdmins: string[] }> {
  const res = await workerFetch('/api/admin/roles/grant', token, {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Failed to grant admin (${res.status})`);
  }
  return (await res.json()) as { ok: boolean; delegatedAdmins: string[] };
}

export async function revokeAdminRole(
  token: string,
  email: string
): Promise<{ ok: boolean; delegatedAdmins: string[] }> {
  const res = await workerFetch('/api/admin/roles/revoke', token, {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Failed to revoke admin (${res.status})`);
  }
  return (await res.json()) as { ok: boolean; delegatedAdmins: string[] };
}

// ---------------- Per-User Personal Kaggle GPU Auto-Connect ----------------

export async function fetchUserKaggleStatus(
  token: string
): Promise<UserKaggleStatusResponse> {
  const res = await workerFetch('/api/user/kaggle/status', token);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Failed to load Kaggle status (${res.status})`);
  }
  return (await res.json()) as UserKaggleStatusResponse;
}

export async function generateUserKaggleCell(
  token: string,
  payload: { presetId?: string; customModelId?: string; regenerateToken?: boolean }
): Promise<UserKaggleCellResponse> {
  const res = await workerFetch('/api/user/kaggle/cell', token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Failed to generate cell (${res.status})`);
  }
  return (await res.json()) as UserKaggleCellResponse;
}

export async function rotateUserKaggleToken(
  token: string
): Promise<{ ok: boolean; tokenHint: string }> {
  const res = await workerFetch('/api/user/kaggle/token/rotate', token, {
    method: 'POST',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Failed to rotate token (${res.status})`);
  }
  return (await res.json()) as { ok: boolean; tokenHint: string };
}

export async function disconnectUserKaggle(token: string): Promise<void> {
  const res = await workerFetch('/api/user/kaggle/connection', token, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Failed to disconnect (${res.status})`);
  }
}
