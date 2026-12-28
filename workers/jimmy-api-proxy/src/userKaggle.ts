import {
  CODING_DUAL_32B_MODEL,
  DEFAULT_DUAL_32B_MODEL,
  DEFAULT_FAST_14B_MODEL,
  DUAL_T4_CONTEXT_LENGTH,
  sanitizeKaggleModelId,
  SINGLE_T4_CONTEXT_LENGTH,
} from './kaggleScript';

export const USER_KAGGLE_TOKEN_PREFIX = 'jk_usr_';
export const USER_KAGGLE_SESSION_TTL_SEC = 12 * 60 * 60; // 12 hours (Kaggle max session)
export const USER_KAGGLE_HEADER = 'X-User-Kaggle-Token';

export interface UserKagglePreset {
  id: string;
  modelId: string;
  label: string;
  summary: string;
  contextLength: string;
  accelerator: 'GPU T4 x2' | 'GPU T4';
  requireDualT4: boolean;
  badges: string[];
}

export const USER_KAGGLE_PRESETS: UserKagglePreset[] = [
  {
    id: 'qwen38-27b',
    modelId: DEFAULT_DUAL_32B_MODEL,
    label: 'Qwen 3.8 27B Abliterated',
    summary: 'Deep Analysis, Coding, Vision & Uncensored Reasoning (32K Context)',
    contextLength: DUAL_T4_CONTEXT_LENGTH,
    accelerator: 'GPU T4 x2',
    requireDualT4: true,
    badges: ['Reasoning', 'Code', 'Vision', 'Uncensored'],
  },
  {
    id: 'qwen3-coder-30b',
    modelId: CODING_DUAL_32B_MODEL,
    label: 'Qwen3-Coder 30B-A3B Abliterated',
    summary: 'Fast Pure Uncensored MoE Coding, Direct Answers (32K Context)',
    contextLength: DUAL_T4_CONTEXT_LENGTH,
    accelerator: 'GPU T4 x2',
    requireDualT4: true,
    badges: ['Fast', 'Code', 'Uncensored'],
  },
  {
    id: 'fast-14b',
    modelId: DEFAULT_FAST_14B_MODEL,
    label: 'Qwen2.5-14B Abliterated v2',
    summary: 'Lighter Single-T4 General Uncensored (16K Context)',
    contextLength: SINGLE_T4_CONTEXT_LENGTH,
    accelerator: 'GPU T4',
    requireDualT4: false,
    badges: ['Fast', 'Uncensored'],
  },
];

export interface UserKaggleConnectionRecord {
  tunnelUrl: string;
  models: string[];
  activeModel: string;
  updatedAt: number;
}

/**
 * Strict SSRF-hardened validator for per-user Kaggle tunnel URLs.
 * - Requires HTTPS (no credentials, no loopback/private/link-local/metadata IPs)
 * - Blocks api.trycloudflare.com
 * - Allows only valid multi-label *.trycloudflare.com, *.ngrok-free.app, *.ngrok-free.dev, *.ngrok.io
 */
export function validateUserKaggleTunnelUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('Tunnel URL is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid tunnel URL format.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Tunnel URL must use HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Tunnel URL must not contain embedded credentials.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '[::1]' ||
    host === '::1' ||
    host === 'api.trycloudflare.com' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^\[?(fc00|fd00|fe80):/i.test(host) ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host)
  ) {
    throw new Error('Blocked unsafe or private tunnel host.');
  }

  const isValidTryCloudflare = /^[a-z0-9][a-z0-9-]*-[a-z0-9-]+\.trycloudflare\.com$/.test(host);
  const isValidNgrok = /^[a-z0-9][a-z0-9-]*\.(ngrok-free\.app|ngrok-free\.dev|ngrok\.io)$/.test(host);

  if (!isValidTryCloudflare && !isValidNgrok) {
    throw new Error(
      'Tunnel URL must be a valid HTTPS *.trycloudflare.com or *.ngrok-free.app/.dev/.io tunnel.'
    );
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

export function generateUserPairingToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${USER_KAGGLE_TOKEN_PREFIX}${b64}`;
}

export function isValidUserPairingTokenFormat(token: string | undefined | null): boolean {
  if (!token || typeof token !== 'string') return false;
  const trimmed = token.trim();
  return /^jk_usr_[A-Za-z0-9_-]{24,64}$/.test(trimmed);
}

export function resolveUserKaggleModelConfig(input: {
  presetId?: string;
  customModelId?: string;
}): {
  presetId: string;
  modelId: string;
  contextLength: string;
  requireDualT4: boolean;
  label: string;
} {
  const custom = (input.customModelId || '').trim();
  if (custom) {
    const safeCustom = sanitizeKaggleModelId(custom);
    const isSmall = /(^|[-_/:\s])(14b|8b|7b|3b|1\.5b)([-_/:\s]|$)/i.test(safeCustom) &&
      !/(^|[-_/:\s])(27b|30b|32b)([-_/:\s]|$)/i.test(safeCustom);
    return {
      presetId: 'custom',
      modelId: safeCustom,
      contextLength: isSmall ? SINGLE_T4_CONTEXT_LENGTH : DUAL_T4_CONTEXT_LENGTH,
      requireDualT4: !isSmall,
      label: safeCustom.split('/').pop() || safeCustom,
    };
  }

  const matched =
    USER_KAGGLE_PRESETS.find((p) => p.id === input.presetId) || USER_KAGGLE_PRESETS[0];

  return {
    presetId: matched.id,
    modelId: matched.modelId,
    contextLength: matched.contextLength,
    requireDualT4: matched.requireDualT4,
    label: matched.label,
  };
}

/**
 * Generates a self-contained single-cell Python script for a user's personal Private Kaggle Notebook.
 *
 * Security & KV Quota guarantees:
 * - Authenticates strictly with the user's personal `X-User-Kaggle-Token` (NEVER embeds admin secrets).
 * - ZERO periodic KV heartbeat loops: registers ONCE on startup and unregisters ONCE on exit (max 2 KV writes/session).
 * - Rejects `TPU v5e-8`/CPU via `nvidia-smi` check.
 * - Filters out `api.trycloudflare.com` via `(?!api\.)` regex.
 */
export function generateUserKaggleAutoConnectCell(config: {
  webhookBaseUrl: string;
  pairingToken: string;
  modelId: string;
  contextLength: string;
  requireDualT4: boolean;
}): string {
  const safeBase = config.webhookBaseUrl.trim().replace(/\/+$/, '');
  const safeModel = sanitizeKaggleModelId(config.modelId);
  const safeToken = config.pairingToken.trim();
  if (!isValidUserPairingTokenFormat(safeToken)) {
    throw new Error('Invalid user pairing token format.');
  }
  const safeCtx = config.contextLength === SINGLE_T4_CONTEXT_LENGTH
    ? SINGLE_T4_CONTEXT_LENGTH
    : DUAL_T4_CONTEXT_LENGTH;

  return `#!/usr/bin/env python3
"""
AskJimmy Personal Kaggle GPU Auto-Connect (Single Cell)
SECURITY: Keep this Kaggle Notebook PRIVATE (your personal pairing token is embedded below).
          You can rotate/revoke this token anytime in AskJimmy Settings -> My Kaggle GPU.
HARDWARE: Select Accelerator "${config.requireDualT4 ? 'GPU T4 x2' : 'GPU T4'}" + Internet ON.
          DO NOT select "TPU v5e-8" or CPU — Ollama requires NVIDIA CUDA GPUs.

KV-BUDGET SAFE: Calls /api/user/kaggle/register ONCE on startup and /unregister ONCE on exit.
                NO periodic heartbeat polling. Browser chats go directly to your tunnel URL.
"""

import atexit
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

MODEL_ID = ${JSON.stringify(safeModel)}
WORKER_BASE_URL = ${JSON.stringify(safeBase)}
USER_PAIRING_TOKEN = ${JSON.stringify(safeToken)}
CONTEXT_LENGTH = ${JSON.stringify(safeCtx)}
REQUIRE_DUAL_T4 = ${config.requireDualT4 ? 'True' : 'False'}

TUNNEL_REGEX = re.compile(r"https://(?!api\\.)[a-z0-9-]+-[a-z0-9-]+\\.trycloudflare\\.com")

ollama_proc = None
cloudflared_proc = None
_cleaned = False
_registered = False


def log(msg: str) -> None:
    print(f"[my-jimmy-gpu] {msg}", flush=True)


def run_cmd(cmd: list[str], check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=check, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)


def post_user_api(path: str, payload: dict) -> dict:
    url = f"{WORKER_BASE_URL}{path}"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "User-Agent": "Jimmy-User-Kaggle/1.0",
            "${USER_KAGGLE_HEADER}": USER_PAIRING_TOKEN,
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}


def verify_gpu() -> None:
    if not shutil.which("nvidia-smi"):
        raise RuntimeError(
            "No NVIDIA GPU detected (nvidia-smi missing). "
            "In Kaggle Settings -> Accelerator, select 'GPU T4 x2' and turn Internet ON. "
            "DO NOT select 'TPU v5e-8' or CPU."
        )
    res = run_cmd(
        ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
        check=False,
    )
    if res.returncode != 0 or not res.stdout.strip():
        raise RuntimeError(
            "nvidia-smi returned no CUDA GPUs. Select 'GPU T4 x2' (never 'TPU v5e-8' or CPU)."
        )
    gpus = []
    for line in res.stdout.strip().splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) >= 2:
            try:
                vram_mb = int(float(parts[1]))
            except ValueError:
                vram_mb = 0
            gpus.append((parts[0], vram_mb))
    total_gb = sum(mb for _, mb in gpus) / 1024.0
    summary = f"{len(gpus)} GPU(s), {total_gb:.1f} GB VRAM"
    log(f"GPU OK: {summary}")
    if REQUIRE_DUAL_T4 and len(gpus) < 2 and total_gb < 26.0:
        raise RuntimeError(
            f"Selected model requires 'GPU T4 x2' (~30 GB VRAM), detected {summary}. "
            "Switch Accelerator to 'GPU T4 x2' (never 'TPU v5e-8') and re-run."
        )


def cleanup() -> None:
    global _cleaned
    if _cleaned:
        return
    _cleaned = True
    if _registered:
        try:
            post_user_api("/api/user/kaggle/unregister", {"reason": "shutdown"})
            log("Unregistered personal tunnel from AskJimmy.")
        except Exception as exc:
            log(f"Unregister warning: {exc}")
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


atexit.register(cleanup)
signal.signal(signal.SIGTERM, lambda *_: (cleanup(), sys.exit(0)))
signal.signal(signal.SIGINT, lambda *_: (cleanup(), sys.exit(0)))


def install_deps() -> None:
    log("Installing dependencies & latest Ollama (supports Qwen3.8)...")
    run_cmd(["bash", "-lc", "apt-get update -qq && apt-get install -y -qq zstd curl wget"])
    run_cmd(["bash", "-lc", "curl -fsSL https://ollama.com/install.sh | sh"])
    if not shutil.which("cloudflared"):
        run_cmd([
            "bash",
            "-lc",
            "wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -O /tmp/cloudflared.deb && (dpkg -i /tmp/cloudflared.deb || apt-get install -f -y -qq)",
        ])


def start_ollama() -> None:
    global ollama_proc
    env = os.environ.copy()
    env.update({
        "OLLAMA_HOST": "0.0.0.0:11434",
        "OLLAMA_ORIGINS": "*",
        "OLLAMA_MODELS": "/tmp/ollama_models",
        "OLLAMA_FLASH_ATTENTION": "1",
        "OLLAMA_KV_CACHE_TYPE": "q8_0",
        "OLLAMA_CONTEXT_LENGTH": CONTEXT_LENGTH,
    })
    os.makedirs("/tmp/ollama_models", exist_ok=True)
    log(f"Starting Ollama ({CONTEXT_LENGTH} ctx, q8_0 KV, flash attention)...")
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
                    log("Ollama ready.")
                    return
        except Exception:
            time.sleep(1)
    raise RuntimeError("Ollama failed to start within 45 seconds.")


def pull_model() -> list[str]:
    log(f"Pulling {MODEL_ID} into /tmp/ollama_models ...")
    proc = subprocess.Popen(
        ["ollama", "pull", MODEL_ID],
        env={**os.environ, "OLLAMA_MODELS": "/tmp/ollama_models"},
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    assert proc.stdout is not None
    last = 0.0
    for line in proc.stdout:
        clean = line.strip()
        if not clean:
            continue
        now = time.time()
        if now - last >= 3.0 or "success" in clean.lower() or "error" in clean.lower():
            log(f"pull: {clean[:120]}")
            last = now
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ollama pull failed with exit code {rc}")
    with urllib.request.urlopen("http://127.0.0.1:11434/v1/models", timeout=15) as r:
        data = json.loads(r.read().decode("utf-8"))
        models = [m.get("id", "").strip() for m in data.get("data", []) if m.get("id")]
    if MODEL_ID not in models:
        models.insert(0, MODEL_ID)
    return models


def _stop_tunnel() -> None:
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
                        log(f"Public tunnel verified HTTP 200 after {int(time.time() - started_wait)}s.")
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


def start_tunnel(max_attempts: int = 2) -> str:
    global cloudflared_proc
    for attempt in range(1, max_attempts + 1):
        _stop_tunnel()
        log(f"Opening cloudflared HTTP/2 tunnel (attempt {attempt}/{max_attempts})...")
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
        holder: list[str] = []

        def reader(proc=cloudflared_proc, target=holder) -> None:
            assert proc is not None and proc.stdout is not None
            for line in proc.stdout:
                m = TUNNEL_REGEX.search(line.strip())
                if m and not target:
                    target.append(m.group(0))

        threading.Thread(target=reader, daemon=True).start()
        deadline = time.time() + 90
        url = ""
        while time.time() < deadline:
            if holder:
                url = holder[0]
                log(f"Tunnel assigned: {url}")
                break
            if cloudflared_proc.poll() is not None:
                log(f"cloudflared exited unexpectedly on attempt {attempt}/{max_attempts}.")
                break
            time.sleep(0.5)

        if url and wait_for_public_tunnel(url, timeout_seconds=45, poll_interval=2.0):
            return url

        log(f"Tunnel attempt {attempt}/{max_attempts} failed public readiness check; restarting cloudflared...")
        _stop_tunnel()
        time.sleep(2)

    raise RuntimeError("trycloudflare.com tunnel failed public DNS/HTTP 200 verification after 2 attempts.")


def main() -> None:
    global _registered
    verify_gpu()
    install_deps()
    start_ollama()
    models = pull_model()
    tunnel_url = start_tunnel(max_attempts=2)
    v1_url = f"{tunnel_url}/v1"

    try:
        reg_res = post_user_api(
            "/api/user/kaggle/register",
            {
                "tunnelUrl": v1_url,
                "activeModel": MODEL_ID,
                "models": models,
            },
        )
    except urllib.error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        raise RuntimeError(f"AskJimmy rejected personal tunnel registration (HTTP {exc.code}): {err_body}")

    if reg_res.get("ok") is not True or reg_res.get("connected") is not True or reg_res.get("ignored") is True:
        raise RuntimeError(f"AskJimmy did not accept personal tunnel registration: {reg_res}")

    _registered = True
    log("=" * 60)
    log(f"ONLINE & AUTO-CONNECTED TO ASKJIMMY!")
    log(f"Model: {MODEL_ID} ({CONTEXT_LENGTH} ctx)")
    log(f"Tunnel: {v1_url}")
    log("Refresh AskJimmy or open the Model Selector -> My Kaggle GPU (Personal).")
    log("Stop this cell anytime to disconnect cleanly.")
    log("=" * 60)

    # Local console keep-alive ONLY (ZERO periodic Worker/KV requests)
    while True:
        time.sleep(60)
        if ollama_proc and ollama_proc.poll() is not None:
            raise RuntimeError("Ollama process exited unexpectedly.")
        if cloudflared_proc and cloudflared_proc.poll() is not None:
            raise RuntimeError("cloudflared process exited unexpectedly.")
        log(f"Serving {MODEL_ID} @ {v1_url}")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    finally:
        cleanup()
`;
}
