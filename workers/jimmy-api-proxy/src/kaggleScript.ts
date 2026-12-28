export type KaggleTierId = 'fast_14b' | 'uncensored_32b';
export type KaggleAcceleratorTier = 'single-t4' | 'dual-t4';

export interface KagglePresetModel {
  id: string;
  key?: string;
  label: string;
  role: 'reasoning' | 'coding' | 'general';
  badges?: string[];
}

export interface KaggleNotebookConfig {
  fast14bSlug: string;
  dual32bSlug: string;
  fast14bModelId: string;
  dual32bModelId: string;
  idleTimeoutMinutes: number;
}

export const DEFAULT_FAST_14B_SLUG = 'jimmy-uncensored-gpu';
export const DEFAULT_DUAL_32B_SLUG = 'jimmy-uncensored-32b';
export const SINGLE_T4_CONTEXT_LENGTH = '16384';
export const DUAL_T4_CONTEXT_LENGTH = '32768';
export const DEFAULT_FAST_14B_MODEL =
  'hf.co/mradermacher/Qwen2.5-14B-Instruct-abliterated-v2-GGUF:Q4_K_M';
export const DEFAULT_DUAL_32B_MODEL =
  'huihui_ai/Qwen3.8-abliterated:27b';
export const CODING_DUAL_32B_MODEL =
  'huihui_ai/qwen3-coder-abliterated:30b';

export const LEGACY_DUAL_32B_MODEL_MAP: Record<string, string> = {
  'qwen38-27b': DEFAULT_DUAL_32B_MODEL,
  'qwen3-coder-30b': CODING_DUAL_32B_MODEL,
  'qwq-32b': DEFAULT_DUAL_32B_MODEL,
  'qwen2.5-coder-32b': CODING_DUAL_32B_MODEL,
  'hf.co/bartowski/huihui-ai_qwq-32b-abliterated-gguf:q4_k_m': DEFAULT_DUAL_32B_MODEL,
  'hf.co/bartowski/qwen2.5-coder-32b-instruct-abliterated-gguf:q4_k_m': CODING_DUAL_32B_MODEL,
};

export function migrateDual32bModelId(rawModelId: string | undefined): string {
  const trimmed = (rawModelId || '').trim();
  if (!trimmed) return DEFAULT_DUAL_32B_MODEL;
  const lower = trimmed.toLowerCase();
  if (LEGACY_DUAL_32B_MODEL_MAP[lower]) {
    return LEGACY_DUAL_32B_MODEL_MAP[lower];
  }
  if (lower.includes('qwq-32b') || lower.includes('qwq_32b')) {
    return DEFAULT_DUAL_32B_MODEL;
  }
  if (lower.includes('qwen2.5-coder-32b')) {
    return CODING_DUAL_32B_MODEL;
  }
  return trimmed;
}

export const DEFAULT_KAGGLE_NOTEBOOK_CONFIG: KaggleNotebookConfig = {
  fast14bSlug: DEFAULT_FAST_14B_SLUG,
  dual32bSlug: DEFAULT_DUAL_32B_SLUG,
  fast14bModelId: DEFAULT_FAST_14B_MODEL,
  dual32bModelId: DEFAULT_DUAL_32B_MODEL,
  idleTimeoutMinutes: 15,
};

export const VERIFIED_14B_PRESETS: KagglePresetModel[] = [
  {
    id: DEFAULT_FAST_14B_MODEL,
    label: 'Qwen2.5-14B Abliterated v2 (General Uncensored)',
    role: 'general',
  },
  {
    id: 'hf.co/bartowski/Qwen2.5-Coder-14B-Instruct-abliterated-GGUF:Q4_K_M',
    label: 'Qwen2.5-Coder-14B Abliterated (Coding Uncensored)',
    role: 'coding',
  },
  {
    id: 'hf.co/mradermacher/DeepSeek-R1-Distill-Qwen-14B-abliterated-GGUF:Q4_K_M',
    label: 'DeepSeek-R1-Distill-14B Abliterated (Reasoning)',
    role: 'reasoning',
  },
];

export const VERIFIED_32B_PRESETS: KagglePresetModel[] = [
  {
    key: 'qwen38-27b',
    id: DEFAULT_DUAL_32B_MODEL,
    label: 'Qwen 3.8 27B Abliterated (Deep Analysis + Coding + Vision)',
    role: 'reasoning',
    badges: ['Reasoning', 'Code', 'Vision', 'Uncensored'],
  },
  {
    key: 'qwen3-coder-30b',
    id: CODING_DUAL_32B_MODEL,
    label: 'Qwen3-Coder 30B-A3B Abliterated (Fast Pure Coding)',
    role: 'coding',
    badges: ['Fast', 'Code', 'Uncensored'],
  },
];

export interface KaggleRuntimeSnapshot {
  state: 'offline' | 'starting' | 'online' | 'stopping';
  tunnelUrl: string;
  activeRunToken?: string;
  supersededRunTokens?: string[];
  startedAt?: number;
  lastHeartbeat?: number;
  stopRequested?: boolean;
}

export interface KaggleRegisterDecisionInput {
  tunnelUrl: string;
  runToken?: string;
  source?: string;
  isTunnelRestart?: boolean;
  existingTunnelReachable?: boolean;
  now: number;
  heartbeatTtlMs?: number;
  newRunTokenFallback?: string;
}

export interface KaggleRegisterDecision {
  accepted: boolean;
  stop: boolean;
  ignored: boolean;
  reason?: string;
  effectiveRunToken: string;
  nextSupersededRunTokens: string[];
  resetStartedAt: boolean;
}

export function normalizeTunnelUrlForCompare(rawUrl: string | undefined): string {
  return (rawUrl || '').trim().replace(/\/+$/, '').toLowerCase();
}

export function isSameTunnelUrl(a: string | undefined, b: string | undefined): boolean {
  const na = normalizeTunnelUrlForCompare(a);
  const nb = normalizeTunnelUrlForCompare(b);
  return Boolean(na && nb && na === nb);
}

/**
 * Pure decision function for POST /api/internal/kaggle-register.
 *
 * Goals:
 * 1. If a user re-runs a previously pasted cell (same runToken OR older superseded runToken)
 *    and it brings up a brand-new live trycloudflare.com URL, ACCEPT it and reset startedAt
 *    (unless it is a background cloudflared_restart from an explicitly superseded token while
 *    another healthy tunnel is active).
 * 2. When a new session supersedes an older session, assign/keep a clean activeRunToken so
 *    zombie heartbeats or unregisters from the older tunnel NEVER clobber or stop the new one.
 */
export function evaluateKaggleRegister(
  runtime: KaggleRuntimeSnapshot,
  input: KaggleRegisterDecisionInput
): KaggleRegisterDecision {
  const incomingToken = (input.runToken || '').trim();
  const superseded = [...(runtime.supersededRunTokens || [])];
  const prevActive = (runtime.activeRunToken || '').trim();
  const heartbeatTtl = input.heartbeatTtlMs ?? 120_000;
  const existingFresh =
    runtime.state === 'online' &&
    Boolean(runtime.tunnelUrl.trim()) &&
    Boolean(runtime.lastHeartbeat) &&
    input.now - (runtime.lastHeartbeat || 0) < heartbeatTtl;

  const sameTunnel = isSameTunnelUrl(runtime.tunnelUrl, input.tunnelUrl);
  const isSupersededToken = Boolean(incomingToken && superseded.includes(incomingToken));
  const isSameToken = Boolean(incomingToken && prevActive && incomingToken === prevActive);
  const isBrandNewTunnel = !sameTunnel;

  // Reject a superseded token trying to re-register the same dead URL or doing a background restart
  // while a newer live tunnel is currently healthy.
  if (isSupersededToken) {
    const isRestart = Boolean(input.isTunnelRestart);
    const shouldReject =
      sameTunnel ||
      (isRestart && existingFresh) ||
      (existingFresh && input.existingTunnelReachable === true && input.source !== 'manual_cell');

    if (shouldReject) {
      return {
        accepted: false,
        stop: true,
        ignored: true,
        reason: 'superseded',
        effectiveRunToken: prevActive,
        nextSupersededRunTokens: superseded.slice(-20),
        resetStartedAt: false,
      };
    }

    // Fresh cell re-run with a brand-new live tunnel URL whose old token was previously superseded.
    // Mint a fresh effective runToken so the zombie copy holding the old token remains blocked.
    if (prevActive && !superseded.includes(prevActive)) {
      superseded.push(prevActive);
    }
    const mintedToken = (input.newRunTokenFallback || '').trim() || incomingToken;
    const nextSuperseded = superseded
      .filter((t) => t !== mintedToken)
      .slice(-20);
    return {
      accepted: true,
      stop: false,
      ignored: false,
      reason: 'rerun_new_tunnel_replaced_superseded',
      effectiveRunToken: mintedToken,
      nextSupersededRunTokens: nextSuperseded,
      resetStartedAt: true,
    };
  }

  // Same runToken re-registering a brand-new live tunnel (user clicked Run All on the same cell
  // OR cloudflared auto-restarted).
  if (isSameToken && isBrandNewTunnel) {
    if (input.isTunnelRestart) {
      return {
        accepted: true,
        stop: false,
        ignored: false,
        reason: 'cloudflared_restart',
        effectiveRunToken: incomingToken,
        nextSupersededRunTokens: superseded.slice(-20),
        resetStartedAt: false,
      };
    }
    // Fresh cell re-run: mint a new runToken if available and push old one so the old session
    // sharing the pasted token stops on its next heartbeat.
    const mintedToken = (input.newRunTokenFallback || '').trim() || incomingToken;
    if (mintedToken !== incomingToken && !superseded.includes(incomingToken)) {
      superseded.push(incomingToken);
    }
    return {
      accepted: true,
      stop: false,
      ignored: false,
      reason: 'rerun_same_token_new_tunnel',
      effectiveRunToken: mintedToken,
      nextSupersededRunTokens: superseded.filter((t) => t !== mintedToken).slice(-20),
      resetStartedAt: true,
    };
  }

  // Brand-new runToken registering -> supersede previous active token atomically
  if (incomingToken && prevActive && prevActive !== incomingToken && !superseded.includes(prevActive)) {
    superseded.push(prevActive);
  }

  const effectiveRunToken =
    incomingToken ||
    (isBrandNewTunnel ? (input.newRunTokenFallback || '').trim() : prevActive);

  // Empty-token legacy cell bringing a brand-new tunnel should also supersede previous active token
  if (!incomingToken && isBrandNewTunnel && prevActive && !superseded.includes(prevActive)) {
    superseded.push(prevActive);
  }

  return {
    accepted: true,
    stop: false,
    ignored: false,
    effectiveRunToken,
    nextSupersededRunTokens: superseded.filter((t) => t !== effectiveRunToken).slice(-20),
    resetStartedAt: isBrandNewTunnel || !runtime.startedAt || (Boolean(incomingToken) && !isSameToken),
  };
}

export interface KaggleHeartbeatDecision {
  allowUpdate: boolean;
  stop: boolean;
  reason?: string;
}

/**
 * Pure guard for POST /api/internal/kaggle-heartbeat.
 * Prevents stale older sessions (older tunnelUrl or superseded/mismatched runToken)
 * from overwriting a newer live tunnelUrl.
 */
export function evaluateKaggleHeartbeat(
  runtime: KaggleRuntimeSnapshot,
  incoming: { runToken?: string; tunnelUrl?: string }
): KaggleHeartbeatDecision {
  const incomingToken = (incoming.runToken || '').trim();
  const prevActive = (runtime.activeRunToken || '').trim();
  const superseded = runtime.supersededRunTokens || [];

  if (incomingToken && superseded.includes(incomingToken)) {
    return { allowUpdate: false, stop: true, reason: 'superseded' };
  }
  if (incomingToken && prevActive && incomingToken !== prevActive) {
    return { allowUpdate: false, stop: true, reason: 'run_token_mismatch' };
  }
  if (
    incoming.tunnelUrl &&
    runtime.tunnelUrl &&
    !isSameTunnelUrl(incoming.tunnelUrl, runtime.tunnelUrl)
  ) {
    return { allowUpdate: false, stop: true, reason: 'superseded_tunnel' };
  }
  const shouldStop = Boolean(runtime.stopRequested || runtime.state === 'stopping');
  return {
    allowUpdate: true,
    stop: shouldStop,
    reason: shouldStop ? 'stop_requested' : undefined,
  };
}

export interface KaggleUnregisterDecision {
  shouldOffline: boolean;
  ignored: boolean;
  reason?: string;
}

/**
 * Pure guard for POST /api/internal/kaggle-unregister.
 * Ensures an older session's cleanup cannot knock a newer live tunnel offline.
 */
export function evaluateKaggleUnregister(
  runtime: KaggleRuntimeSnapshot,
  incoming: { runToken?: string; tunnelUrl?: string }
): KaggleUnregisterDecision {
  const incomingToken = (incoming.runToken || '').trim();
  const prevActive = (runtime.activeRunToken || '').trim();
  const superseded = runtime.supersededRunTokens || [];

  if (incomingToken && superseded.includes(incomingToken)) {
    return { shouldOffline: false, ignored: true, reason: 'superseded_token' };
  }
  if (incomingToken && prevActive && incomingToken !== prevActive) {
    return { shouldOffline: false, ignored: true, reason: 'run_token_mismatch' };
  }
  if (
    incoming.tunnelUrl &&
    runtime.tunnelUrl &&
    !isSameTunnelUrl(incoming.tunnelUrl, runtime.tunnelUrl)
  ) {
    return { shouldOffline: false, ignored: true, reason: 'tunnel_mismatch' };
  }
  return { shouldOffline: true, ignored: false };
}

export function isRetryableKaggleStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 530;
}

export function isCloudflareTunnelErrorBody(bodyText: string): '1016' | '1033' | null {
  const lower = (bodyText || '').toLowerCase();
  if (/error\s*code:\s*1016\b/.test(lower) || /\b1016\b.*origin dns/.test(lower)) {
    return '1016';
  }
  if (/error\s*code:\s*1033\b/.test(lower) || /argo tunnel error/.test(lower)) {
    return '1033';
  }
  return null;
}

export function formatKaggleUpstreamError(status: number, bodyText: string): string {
  const snippet = (bodyText || '').slice(0, 200).trim();
  if (status === 530) {
    const cfCode = isCloudflareTunnelErrorBody(bodyText);
    if (cfCode === '1016') {
      return (
        'Cloudflare Quick Tunnel DNS is unreachable or expired (530 / error 1016). ' +
        'Your trycloudflare.com hostname may still be propagating or the Kaggle session stopped. ' +
        'Wait a few seconds and retry, or check the active tunnel URL in Admin Panel.'
      );
    }
    if (cfCode === '1033') {
      return (
        'Cloudflare Quick Tunnel disconnected (530 / error 1033). ' +
        'cloudflared lost its connection inside Kaggle. Check your Kaggle notebook or reconnect in Admin Panel.'
      );
    }
    return (
      'Cloudflare Quick Tunnel returned HTTP 530 (unreachable or expired). ' +
      'Verify your Kaggle GPU notebook is running and check the active tunnel URL in Admin Panel.'
    );
  }
  return `Upstream kaggle error (${status}): ${snippet}`;
}

export const TRYCLOUDFLARE_TUNNEL_REGEX =
  /https:\/\/(?!api\.)[a-z0-9-]+-[a-z0-9-]+\.trycloudflare\.com/;

export function matchTryCloudflareUrl(line: string): string | null {
  const match = TRYCLOUDFLARE_TUNNEL_REGEX.exec(line);
  return match ? match[0] : null;
}

export function sanitizeKaggleModelId(modelId: string): string {
  const trimmed = modelId.trim();
  if (!trimmed || !/^[a-zA-Z0-9._:/-]+$/.test(trimmed)) {
    throw new Error('Invalid model ID format.');
  }
  return trimmed;
}

export function normalizeKaggleSlug(raw: string | undefined, fallback: string): string {
  const value = (raw || '').trim();
  if (!value) return fallback;
  if (value.includes('..') || value.startsWith('/') || value.endsWith('/')) {
    throw new Error(
      `Invalid Kaggle notebook slug "${value}". Use 3-63 lowercase letters, numbers, or hyphens.`
    );
  }
  const segments = value.split('/');
  if (segments.length > 2 || segments.some((s) => !s)) {
    throw new Error(
      `Invalid Kaggle notebook slug "${value}". Use either "slug" or "username/slug".`
    );
  }
  if (segments.length === 2 && !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(segments[0])) {
    throw new Error(`Invalid Kaggle username prefix in slug "${value}".`);
  }
  const slug = segments[segments.length - 1].toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(slug)) {
    throw new Error(
      `Invalid Kaggle notebook slug "${value}". Use 3-63 lowercase letters, numbers, or hyphens.`
    );
  }
  return slug;
}

export function isVerified32bPreset(modelId: string): boolean {
  const trimmed = modelId.trim();
  return VERIFIED_32B_PRESETS.some((p) => p.id === trimmed);
}

export function isDualT4ModelId(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase();
  if (!lower) return false;
  return (
    VERIFIED_32B_PRESETS.some((p) => p.id.toLowerCase() === lower) ||
    lower.includes('qwen3.8') ||
    lower.includes('qwen3-coder') ||
    lower.includes('qwq-32b') ||
    lower.includes('qwen2.5-coder-32b') ||
    /(^|[-_/:\s])(27b|30b|32b)([-_/:\s]|$)/.test(lower)
  );
}

export function isDowngradedModelFor32b(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase();
  if (!lower) return false;
  if (/(^|[-_/:\s])(27b|30b|32b)([-_/:\s]|$)/.test(lower)) return false;
  return /(^|[-_/:\s])(14b|8b|7b|3b|1\.5b)([-_/:\s]|$)/.test(lower);
}

export interface ResolveKaggleTierInput {
  tier?: KaggleTierId;
  acceleratorTier?: KaggleAcceleratorTier;
  modelId?: string;
  notebookSlug?: string;
  config?: Partial<KaggleNotebookConfig>;
}

export interface ResolvedKaggleTier {
  tierId: KaggleTierId;
  acceleratorTier: KaggleAcceleratorTier;
  notebookSlug: string;
  modelId: string;
  machineShape: 'NvidiaTeslaT4' | 'GPU_T4_X2';
}

export function resolveKaggleTierConfig(input: ResolveKaggleTierInput): ResolvedKaggleTier {
  const fast14bSlug = normalizeKaggleSlug(
    input.config?.fast14bSlug,
    DEFAULT_FAST_14B_SLUG
  );
  const dual32bSlug = normalizeKaggleSlug(
    input.config?.dual32bSlug,
    DEFAULT_DUAL_32B_SLUG
  );

  const is32b =
    input.tier === 'uncensored_32b' ||
    (!input.tier && input.acceleratorTier === 'dual-t4');

  const tierId: KaggleTierId = is32b ? 'uncensored_32b' : 'fast_14b';
  const acceleratorTier: KaggleAcceleratorTier = is32b ? 'dual-t4' : 'single-t4';
  const defaultSlug = is32b ? dual32bSlug : fast14bSlug;
  const notebookSlug = input.notebookSlug
    ? normalizeKaggleSlug(input.notebookSlug, defaultSlug)
    : defaultSlug;

  const fallbackModel = is32b
    ? migrateDual32bModelId(input.config?.dual32bModelId)
    : input.config?.fast14bModelId?.trim() || DEFAULT_FAST_14B_MODEL;

  const rawModel = is32b
    ? migrateDual32bModelId(input.modelId?.trim() || fallbackModel)
    : input.modelId?.trim() || fallbackModel;
  const modelId = sanitizeKaggleModelId(rawModel);

  if (is32b && isDowngradedModelFor32b(modelId)) {
    throw new Error(
      `Refusing to run non-32B model "${modelId}" on the dedicated Dual-T4 tier (${notebookSlug}). Use a Dual-T4 model (27B/30B/32B) or start the Fast 14B notebook (${fast14bSlug}).`
    );
  }

  return {
    tierId,
    acceleratorTier,
    notebookSlug,
    modelId,
    machineShape: is32b ? 'GPU_T4_X2' : 'NvidiaTeslaT4',
  };
}

export interface KaggleScriptConfig {
  modelId: string;
  idleTimeoutMinutes: number;
  webhookBaseUrl: string;
  webhookSecret?: string;
  registerToken?: string;
  runToken?: string;
  gpuTier?: KaggleAcceleratorTier;
  tierId?: KaggleTierId;
  notebookSlug?: string;
  requireDualT4?: boolean;
  source?: 'manual_cell' | 'api_push';
}

/**
 * Generates a self-stopping headless Python script for Kaggle GPU (Fast 14B or Dedicated 32B Dual-T4).
 * Embeds ONLY the chosen model ID, idle timeout, run_token, and webhook URL/auth token.
 * Never embeds Gemini, Groq, NVIDIA, or Kaggle API keys.
 */
export function generateKaggleGpuScript(config: KaggleScriptConfig): string {
  const is32b =
    config.tierId === 'uncensored_32b' ||
    config.gpuTier === 'dual-t4';
  const tierId: KaggleTierId = is32b ? 'uncensored_32b' : 'fast_14b';
  const safeGpuTier: KaggleAcceleratorTier = is32b ? 'dual-t4' : 'single-t4';
  const safeNotebookSlug = normalizeKaggleSlug(
    config.notebookSlug,
    is32b ? DEFAULT_DUAL_32B_SLUG : DEFAULT_FAST_14B_SLUG
  );
  const safeModelId = sanitizeKaggleModelId(
    is32b ? migrateDual32bModelId(config.modelId) : config.modelId
  );
  if (is32b && isDowngradedModelFor32b(safeModelId)) {
    throw new Error(
      `Refusing to generate 32B script with non-32B model "${safeModelId}".`
    );
  }
  const ollamaContextLength = is32b ? DUAL_T4_CONTEXT_LENGTH : SINGLE_T4_CONTEXT_LENGTH;
  const safeIdleMinutes = Math.max(5, Math.min(115, Math.floor(config.idleTimeoutMinutes || 15)));
  const safeWebhookBase = config.webhookBaseUrl.trim().replace(/\/+$/, '');
  const safeRunToken = (config.runToken || '').trim();
  const safeWebhookSecret = (config.webhookSecret || '').trim();
  const safeRegisterToken = (config.registerToken || '').trim();
  const requireDualT4 = config.requireDualT4 ?? is32b;
  const scriptSource = config.source || 'manual_cell';
  const pullStage = is32b ? 'pulling_32b' : 'Pulling Model';
  const installStage = is32b ? 'installing' : 'Installing';
  const tunnelStage = is32b ? 'tunneling' : 'Starting Tunnel';
  const onlineStage = is32b ? 'online' : 'Online';
  const logPrefix = is32b ? 'jimmy-32b' : 'jimmy-gpu';

  return `#!/usr/bin/env python3
"""
AskJimmy - Self-Stopping Kaggle GPU Server (${is32b ? 'Dual-T4 27B/30B Uncensored • 32K Context' : 'Fast 14B'})
Notebook slug: ${safeNotebookSlug}
IMPORTANT: Select Accelerator "GPU T4 x2" + Internet ON.
DO NOT select "TPU v5e-8" or CPU — Ollama requires NVIDIA CUDA GPUs.

Runs Ollama + cloudflared tunnel (--protocol http2), auto-registers with AskJimmy Worker,
and auto-stops on admin stop, idle timeout, superseded run_token, or 2-hour safety cap.
"""

import json
import os
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

MODEL_ID = ${JSON.stringify(safeModelId)}
IDLE_TIMEOUT_MINUTES = ${safeIdleMinutes}
IDLE_TIMEOUT_SECONDS = IDLE_TIMEOUT_MINUTES * 60
MAX_RUNTIME_SECONDS = 7200  # Hard 2-hour safety cap
HEARTBEAT_INTERVAL_SECONDS = 30
WEBHOOK_BASE_URL = ${JSON.stringify(safeWebhookBase)}
WEBHOOK_SECRET = ${JSON.stringify(safeWebhookSecret)}
REGISTER_TOKEN = ${JSON.stringify(safeRegisterToken)}
RUN_TOKEN = ${JSON.stringify(safeRunToken)}
GPU_TIER = ${JSON.stringify(safeGpuTier)}
TIER_ID = ${JSON.stringify(tierId)}
NOTEBOOK_SLUG = ${JSON.stringify(safeNotebookSlug)}
REQUIRE_DUAL_T4 = ${requireDualT4 ? 'True' : 'False'}

TUNNEL_REGEX = re.compile(r"https://(?!api\\.)[a-z0-9-]+-[a-z0-9-]+\\.trycloudflare\\.com")

ollama_proc = None
cloudflared_proc = None
active_run_token = RUN_TOKEN
start_time = time.time()
_shutting_down = False


def log(msg: str) -> None:
    elapsed = int(time.time() - start_time)
    print(f"[${logPrefix} +{elapsed}s] {msg}", flush=True)


def run_cmd(cmd: list[str], check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=check, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)


def _auth_headers() -> dict[str, str]:
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "Jimmy-Kaggle-GPU/2.0",
    }
    if REGISTER_TOKEN:
        headers["X-Kaggle-Register-Token"] = REGISTER_TOKEN
    if WEBHOOK_SECRET:
        headers["X-Kaggle-Secret"] = WEBHOOK_SECRET
    return headers


def post_webhook(path: str, payload: dict) -> dict:
    url = f"{WEBHOOK_BASE_URL}{path}"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers=_auth_headers(),
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}


def report_stage(stage: str, detail: str = "") -> None:
    log(f"Stage -> {stage}: {detail}" if detail else f"Stage -> {stage}")
    try:
        res = post_webhook(
            "/api/internal/kaggle-stage",
            {
                "stage": stage,
                "detail": detail,
                "modelId": MODEL_ID,
                "runToken": active_run_token,
                "notebookSlug": NOTEBOOK_SLUG,
                "gpuTier": GPU_TIER,
                "tier": TIER_ID,
                "uptimeSeconds": int(time.time() - start_time),
            },
        )
        if res.get("stop") is True or res.get("action") == "stop":
            cleanup_and_exit("Superseded or stopped during startup", 0)
    except Exception as exc:
        log(f"Stage webhook warning ({stage}): {exc}")


def verify_nvidia_gpu() -> None:
    if not shutil.which("nvidia-smi"):
        raise RuntimeError(
            "No NVIDIA GPU detected (nvidia-smi missing). "
            "Ollama requires NVIDIA CUDA GPUs. In Kaggle Settings -> Accelerator, "
            "select 'GPU T4 x2' and turn Internet ON. DO NOT select 'TPU v5e-8' or CPU."
        )
    res = run_cmd(
        ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
        check=False,
    )
    if res.returncode != 0 or not res.stdout.strip():
        raise RuntimeError(
            "nvidia-smi returned no CUDA GPUs. Select 'GPU T4 x2' in Kaggle Settings "
            "(DO NOT select 'TPU v5e-8' or CPU)."
        )
    gpus = []
    for raw_line in res.stdout.strip().splitlines():
        parts = [p.strip() for p in raw_line.split(",")]
        if len(parts) >= 2:
            try:
                vram_mb = int(float(parts[1]))
            except ValueError:
                vram_mb = 0
            gpus.append((parts[0], vram_mb))
    total_gb = sum(mb for _, mb in gpus) / 1024.0
    summary = f"{len(gpus)} GPU(s), {total_gb:.1f} GB VRAM: " + ", ".join(
        f"{n} ({m / 1024.0:.1f} GB)" for n, m in gpus
    )
    log(f"GPU check passed: {summary}")
    if REQUIRE_DUAL_T4 and len(gpus) < 2 and total_gb < 26.0:
        raise RuntimeError(
            f"Dual-T4 uncensored preset (27B/30B with 32K context) requires 'GPU T4 x2' (~30 GB VRAM), detected {summary}. "
            "Switch Accelerator to 'GPU T4 x2' (never 'TPU v5e-8') and re-run."
        )


def cleanup_and_exit(reason: str, exit_code: int = 0) -> None:
    global _shutting_down
    if _shutting_down:
        return
    _shutting_down = True
    log(f"Shutting down: {reason}")
    for name, proc in [("cloudflared", cloudflared_proc), ("ollama", ollama_proc)]:
        if proc and proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
            log(f"Stopped {name}")

    for proc_name in ("ollama", "cloudflared"):
        try:
            subprocess.run(["pkill", "-f", proc_name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except Exception:
            pass

    try:
        post_webhook(
            "/api/internal/kaggle-unregister",
            {
                "reason": reason,
                "modelId": MODEL_ID,
                "tunnelUrl": f"{current_tunnel_url}/v1" if current_tunnel_url else "",
                "runToken": active_run_token,
                "notebookSlug": NOTEBOOK_SLUG,
                "gpuTier": GPU_TIER,
                "tier": TIER_ID,
                "uptimeSeconds": int(time.time() - start_time),
            },
        )
        log("Unregistered from Worker.")
    except Exception as exc:
        log(f"Unregister warning: {exc}")

    sys.exit(exit_code)


def handle_signal(signum, _frame) -> None:
    cleanup_and_exit(f"Signal {signum}", 0)


signal.signal(signal.SIGTERM, handle_signal)
signal.signal(signal.SIGINT, handle_signal)


def install_dependencies() -> None:
    report_stage(${JSON.stringify(installStage)}, "Installing zstd, Ollama, and cloudflared...")
    log("Installing zstd, curl, wget...")
    run_cmd(["bash", "-lc", "apt-get update -qq && apt-get install -y -qq zstd curl wget"])

    if ${is32b ? 'True' : 'not shutil.which("ollama")'}:
        log(${JSON.stringify(is32b ? 'Installing/updating latest Ollama (required for Qwen3.8 architecture)...' : 'Installing Ollama...')})
        run_cmd(["bash", "-lc", "curl -fsSL https://ollama.com/install.sh | sh"])
    else:
        log("Ollama already installed.")

    if not shutil.which("cloudflared"):
        log("Installing cloudflared (.deb)...")
        run_cmd([
            "bash",
            "-lc",
            "wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -O /tmp/cloudflared.deb && (dpkg -i /tmp/cloudflared.deb || apt-get install -f -y -qq)",
        ])
    else:
        log("cloudflared already installed.")


def start_ollama() -> None:
    global ollama_proc
    env = os.environ.copy()
    env.update({
        "OLLAMA_HOST": "0.0.0.0:11434",
        "OLLAMA_ORIGINS": "*",
        "OLLAMA_MODELS": "/tmp/ollama_models",
        "OLLAMA_FLASH_ATTENTION": "1",
        "OLLAMA_KV_CACHE_TYPE": "q8_0",
        "OLLAMA_CONTEXT_LENGTH": ${JSON.stringify(ollamaContextLength)},
    })
    os.makedirs("/tmp/ollama_models", exist_ok=True)
    log("Starting Ollama server (${ollamaContextLength} ctx, q8_0 KV, flash attention, /tmp/ollama_models)...")
    ollama_proc = subprocess.Popen(
        ["ollama", "serve"],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )

    for _ in range(45):
        try:
            with urllib.request.urlopen("http://127.0.0.1:11434/api/tags", timeout=2) as r:
                if r.status == 200:
                    log("Ollama is ready.")
                    return
        except Exception:
            time.sleep(1)
    raise RuntimeError("Ollama failed to start within 45 seconds.")


def pull_model() -> list[str]:
    report_stage(${JSON.stringify(pullStage)}, f"Pulling {MODEL_ID}...")
    log(f"Pulling model to /tmp/ollama_models: {MODEL_ID} ...")
    proc = subprocess.Popen(
        ["ollama", "pull", MODEL_ID],
        env={**os.environ, "OLLAMA_MODELS": "/tmp/ollama_models"},
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    assert proc.stdout is not None
    last_log = 0.0
    for line in proc.stdout:
        line = line.strip()
        if not line:
            continue
        now = time.time()
        if now - last_log >= 2.0 or "success" in line.lower() or "error" in line.lower():
            log(f"pull: {line[:120]}")
            last_log = now
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ollama pull failed with exit code {rc}")

    with urllib.request.urlopen("http://127.0.0.1:11434/v1/models", timeout=15) as r:
        data = json.loads(r.read().decode("utf-8"))
        models = [m.get("id", "").strip() for m in data.get("data", []) if m.get("id")]
    if not models:
        raise RuntimeError("Ollama /v1/models returned empty list after pulling model.")
    log(f"Verified /v1/models lists: {models}")
    return models if MODEL_ID in models else [MODEL_ID, *models]


current_tunnel_url = ""


def _stop_cloudflared() -> None:
    global cloudflared_proc
    if cloudflared_proc and cloudflared_proc.poll() is None:
        try:
            cloudflared_proc.terminate()
            cloudflared_proc.wait(timeout=5)
        except Exception:
            try:
                cloudflared_proc.kill()
            except Exception:
                pass
    cloudflared_proc = None


def wait_for_public_tunnel(tunnel_url: str, timeout_seconds: int = 45, poll_interval: float = 2.0) -> bool:
    """Poll the public trycloudflare.com /v1/models endpoint until HTTP 200 with JSON data list."""
    models_url = f"{tunnel_url.rstrip('/')}/v1/models"
    deadline = time.time() + timeout_seconds
    attempt = 0
    started_wait = time.time()
    log(f"Verifying public DNS & HTTP 200 at {models_url} (up to {timeout_seconds}s)...")
    while time.time() < deadline:
        attempt += 1
        if cloudflared_proc and cloudflared_proc.poll() is not None:
            log("cloudflared exited while waiting for public DNS propagation.")
            return False
        try:
            req = urllib.request.Request(
                models_url,
                method="GET",
                headers={"User-Agent": "Jimmy-Tunnel-Probe/1.0"},
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                if resp.status == 200:
                    payload = json.loads(resp.read().decode("utf-8"))
                    if isinstance(payload, dict) and isinstance(payload.get("data"), list):
                        waited = int(time.time() - started_wait)
                        log(f"Public tunnel verified HTTP 200 after {waited}s ({attempt} probe(s)): {models_url}")
                        return True
        except urllib.error.HTTPError as exc:
            if attempt == 1 or attempt % 5 == 0:
                log(f"Waiting for public tunnel DNS/edge (HTTP {exc.code}, probe #{attempt})...")
        except Exception as exc:
            if attempt == 1 or attempt % 5 == 0:
                log(f"Waiting for public tunnel DNS/edge ({type(exc).__name__}, probe #{attempt})...")
        time.sleep(poll_interval)
    log(f"Public tunnel readiness gate timed out after {timeout_seconds}s for {models_url}")
    return False


def start_cloudflared(max_attempts: int = 2) -> str:
    global cloudflared_proc, current_tunnel_url
    report_stage(${JSON.stringify(tunnelStage)}, "Opening cloudflared HTTP/2 tunnel...")

    for attempt in range(1, max_attempts + 1):
        _stop_cloudflared()
        log(f"Starting cloudflared tunnel (attempt {attempt}/{max_attempts}, --protocol http2 --http-host-header localhost:11434)...")
        cloudflared_proc = subprocess.Popen(
            [
                "cloudflared",
                "tunnel",
                "--url",
                "http://127.0.0.1:11434",
                "--protocol",
                "http2",
                "--http-host-header",
                "localhost:11434",
                "--no-autoupdate",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        tunnel_url_holder: list[str] = []

        def reader(proc=cloudflared_proc, holder=tunnel_url_holder) -> None:
            assert proc is not None and proc.stdout is not None
            for line in proc.stdout:
                clean = line.strip()
                match = TUNNEL_REGEX.search(clean)
                if match and not holder:
                    holder.append(match.group(0))
                elif "ERR" in clean or "failed" in clean.lower():
                    log(f"cloudflared: {clean[:140]}")

        t = threading.Thread(target=reader, daemon=True)
        t.start()

        deadline = time.time() + 90
        url = ""
        while time.time() < deadline:
            if tunnel_url_holder:
                url = tunnel_url_holder[0]
                log(f"Tunnel assigned: {url}")
                break
            if cloudflared_proc.poll() is not None:
                log(f"cloudflared exited unexpectedly on attempt {attempt}/{max_attempts}.")
                break
            time.sleep(0.5)

        if url and wait_for_public_tunnel(url, timeout_seconds=45, poll_interval=2.0):
            current_tunnel_url = url
            log(f"Tunnel ready & publicly reachable: {url}")
            return url

        log(f"Tunnel attempt {attempt}/{max_attempts} failed public readiness check; restarting cloudflared...")
        _stop_cloudflared()
        time.sleep(2)

    raise RuntimeError("trycloudflare.com tunnel failed public DNS/HTTP 200 verification after 2 attempts.")


def register_with_worker(tunnel_url: str, pulled_models: list[str], is_tunnel_restart: bool = False) -> bool:
    global active_run_token
    reg_payload = {
        "tunnelUrl": f"{tunnel_url}/v1",
        "modelId": MODEL_ID,
        "models": pulled_models,
        "idleTimeoutMinutes": IDLE_TIMEOUT_MINUTES,
        "runToken": active_run_token,
        "notebookSlug": NOTEBOOK_SLUG,
        "gpuTier": GPU_TIER,
        "tier": TIER_ID,
        "source": ${JSON.stringify(scriptSource)},
        "isTunnelRestart": is_tunnel_restart,
    }
    try:
        reg_res = post_webhook("/api/internal/kaggle-register", reg_payload)
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        log(f"ERROR: Worker rejected tunnel registration (HTTP {exc.code}): {body}")
        return False
    except Exception as exc:
        log(f"ERROR: Worker tunnel registration request failed: {exc}")
        return False

    if reg_res.get("stop") is True or reg_res.get("action") == "stop":
        log(f"Registration stopped/superseded by Worker: {reg_res}")
        cleanup_and_exit("Superseded by newer GPU run", 0)
        return False

    if (
        reg_res.get("ok") is not True
        or reg_res.get("accepted") is False
        or reg_res.get("ignored") is True
    ):
        log(f"WARNING: Worker did NOT accept tunnel registration: {reg_res}")
        return False

    returned_token = reg_res.get("runToken")
    if isinstance(returned_token, str) and returned_token.strip():
        active_run_token = returned_token.strip()

    report_stage(${JSON.stringify(onlineStage)}, f"Online at {tunnel_url}/v1")
    log(f"Registered live tunnel ({MODEL_ID}) with AskJimmy Worker: {tunnel_url}/v1")
    return True


def main() -> None:
    try:
        verify_nvidia_gpu()
        install_dependencies()
        start_ollama()
        pulled_models = pull_model()
        tunnel_url = start_cloudflared(max_attempts=2)

        if not register_with_worker(tunnel_url, pulled_models, is_tunnel_restart=False):
            raise RuntimeError("Worker did not accept live tunnel registration.")

        while True:
            time.sleep(HEARTBEAT_INTERVAL_SECONDS)
            elapsed = time.time() - start_time

            if elapsed >= MAX_RUNTIME_SECONDS:
                cleanup_and_exit("Hard 2-hour max safety cap reached", 0)

            if ollama_proc and ollama_proc.poll() is not None:
                cleanup_and_exit("Ollama process exited unexpectedly", 1)

            if cloudflared_proc and cloudflared_proc.poll() is not None:
                log("cloudflared exited while Ollama is still alive — auto-restarting tunnel...")
                tunnel_url = start_cloudflared(max_attempts=2)
                if not register_with_worker(tunnel_url, pulled_models, is_tunnel_restart=True):
                    cleanup_and_exit("Failed to re-register restarted cloudflared tunnel", 1)
                continue

            try:
                hb = post_webhook(
                    "/api/internal/kaggle-heartbeat",
                    {
                        "tunnelUrl": f"{tunnel_url}/v1",
                        "modelId": MODEL_ID,
                        "runToken": active_run_token,
                        "notebookSlug": NOTEBOOK_SLUG,
                        "gpuTier": GPU_TIER,
                        "tier": TIER_ID,
                        "uptimeSeconds": int(elapsed),
                    },
                )
                action = hb.get("action") or hb.get("status")
                idle_sec = float(hb.get("idleSeconds", 0))
                idle_limit = float(hb.get("idleTimeoutSeconds", IDLE_TIMEOUT_SECONDS))

                if action == "stop" or hb.get("stop") is True:
                    cleanup_and_exit("Stop or supersede requested by Admin/Worker", 0)
                if idle_sec >= idle_limit:
                    cleanup_and_exit(f"Idle timeout reached ({int(idle_sec)}s >= {int(idle_limit)}s)", 0)
            except urllib.error.HTTPError as exc:
                log(f"Heartbeat HTTP error: {exc.code}")
            except Exception as exc:
                log(f"Heartbeat error: {exc}")

    except Exception as exc:
        cleanup_and_exit(f"Fatal error: {exc}", 1)


if __name__ == "__main__":
    main()
`;
}

export function generateKaggle32bAutoConnectCell(config: {
  modelId?: string;
  idleTimeoutMinutes?: number;
  webhookBaseUrl: string;
  registerToken?: string;
  webhookSecret?: string;
  runToken: string;
  notebookSlug?: string;
}): string {
  const resolved = resolveKaggleTierConfig({
    tier: 'uncensored_32b',
    modelId: config.modelId,
    notebookSlug: config.notebookSlug,
  });
  return generateKaggleGpuScript({
    modelId: resolved.modelId,
    idleTimeoutMinutes: config.idleTimeoutMinutes ?? 15,
    webhookBaseUrl: config.webhookBaseUrl,
    registerToken: config.registerToken,
    webhookSecret: config.webhookSecret,
    runToken: config.runToken,
    gpuTier: 'dual-t4',
    tierId: 'uncensored_32b',
    notebookSlug: resolved.notebookSlug,
    requireDualT4: true,
    source: 'manual_cell',
  });
}
