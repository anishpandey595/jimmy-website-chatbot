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
                "runToken": RUN_TOKEN,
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
                "runToken": RUN_TOKEN,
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


def start_cloudflared() -> str:
    global cloudflared_proc
    report_stage(${JSON.stringify(tunnelStage)}, "Opening cloudflared HTTP/2 tunnel...")
    log("Starting cloudflared tunnel (--protocol http2 --http-host-header localhost:11434)...")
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

    def reader() -> None:
        assert cloudflared_proc is not None and cloudflared_proc.stdout is not None
        for line in cloudflared_proc.stdout:
            clean = line.strip()
            match = TUNNEL_REGEX.search(clean)
            if match and not tunnel_url_holder:
                tunnel_url_holder.append(match.group(0))
            elif "ERR" in clean or "failed" in clean.lower():
                log(f"cloudflared: {clean[:140]}")

    t = threading.Thread(target=reader, daemon=True)
    t.start()

    deadline = time.time() + 90
    while time.time() < deadline:
        if tunnel_url_holder:
            url = tunnel_url_holder[0]
            log(f"Tunnel ready: {url}")
            return url
        if cloudflared_proc.poll() is not None:
            raise RuntimeError("cloudflared exited unexpectedly.")
        time.sleep(0.5)

    raise RuntimeError("Timed out waiting for trycloudflare.com URL.")


def main() -> None:
    try:
        verify_nvidia_gpu()
        install_dependencies()
        start_ollama()
        pulled_models = pull_model()
        tunnel_url = start_cloudflared()

        reg_payload = {
            "tunnelUrl": f"{tunnel_url}/v1",
            "modelId": MODEL_ID,
            "models": pulled_models,
            "idleTimeoutMinutes": IDLE_TIMEOUT_MINUTES,
            "runToken": RUN_TOKEN,
            "notebookSlug": NOTEBOOK_SLUG,
            "gpuTier": GPU_TIER,
            "tier": TIER_ID,
        }
        reg_res = post_webhook("/api/internal/kaggle-register", reg_payload)
        if reg_res.get("stop") is True or reg_res.get("action") == "stop":
            cleanup_and_exit("Superseded by newer GPU run", 0)
        report_stage(${JSON.stringify(onlineStage)}, f"Online at {tunnel_url}/v1")
        log(f"Registered live tunnel ({MODEL_ID}) with AskJimmy Worker: {tunnel_url}/v1")

        while True:
            time.sleep(HEARTBEAT_INTERVAL_SECONDS)
            elapsed = time.time() - start_time

            if elapsed >= MAX_RUNTIME_SECONDS:
                cleanup_and_exit("Hard 2-hour max safety cap reached", 0)

            if ollama_proc and ollama_proc.poll() is not None:
                cleanup_and_exit("Ollama process exited unexpectedly", 1)

            if cloudflared_proc and cloudflared_proc.poll() is not None:
                cleanup_and_exit("cloudflared process exited unexpectedly", 1)

            try:
                hb = post_webhook(
                    "/api/internal/kaggle-heartbeat",
                    {
                        "tunnelUrl": f"{tunnel_url}/v1",
                        "modelId": MODEL_ID,
                        "runToken": RUN_TOKEN,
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
  });
}
