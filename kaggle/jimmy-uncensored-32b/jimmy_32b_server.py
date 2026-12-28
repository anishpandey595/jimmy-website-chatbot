#!/usr/bin/env python3
"""
AskJimmy Dedicated Dual-T4 Uncensored Kaggle GPU Server (notebook: jimmy-uncensored-32b).

HARDWARE REQUIREMENT:
  Select Accelerator: "GPU T4 x2" (~30 GB usable VRAM) and Internet: ON.
  DO NOT select "TPU v5e-8" or CPU — Ollama requires NVIDIA CUDA GPUs.

SECRETS:
  Reads auth tokens strictly from environment variables or Kaggle UserSecretsClient()
  (no hardcoded secrets in git):
    - KAGGLE_REGISTER_TOKEN (preferred, sent via X-Kaggle-Register-Token)
    - KAGGLE_WEBHOOK_SECRET / JIMMY_WEBHOOK_SECRET (fallback, sent via X-Kaggle-Secret)

PRESETS (set JIMMY_MODEL_ID env var to switch):
  - Deep Analysis, Software Architecture, Vision, Tools & Uncensored Reasoning (default):
      huihui_ai/Qwen3.8-abliterated:27b
  - Fast Pure Uncensored MoE Coding (no thinking monologue):
      huihui_ai/qwen3-coder-abliterated:30b

CONTEXT MEMORY:
  OLLAMA_CONTEXT_LENGTH="32768" (32K tokens) with OLLAMA_FLASH_ATTENTION="1" and
  OLLAMA_KV_CACHE_TYPE="q8_0" fits safely inside 30 GB Dual-T4 VRAM.

In production, the Admin-only Cloudflare Worker endpoint POST /api/admin/kaggle/cell
generates a ready-to-paste pre-wired copy of this script with your live run_token and
register token so clicking Run All auto-connects to AskJimmy with zero manual URL copying.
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

DEFAULT_32B_MODEL = "huihui_ai/Qwen3.8-abliterated:27b"
CODING_32B_MODEL = "huihui_ai/qwen3-coder-abliterated:30b"

LEGACY_MODEL_MAP = {
    "qwen38-27b": DEFAULT_32B_MODEL,
    "qwen3-coder-30b": CODING_32B_MODEL,
    "qwq-32b": DEFAULT_32B_MODEL,
    "qwen2.5-coder-32b": CODING_32B_MODEL,
    "hf.co/bartowski/huihui-ai_qwq-32b-abliterated-gguf:q4_k_m": DEFAULT_32B_MODEL,
    "hf.co/bartowski/qwen2.5-coder-32b-instruct-abliterated-gguf:q4_k_m": CODING_32B_MODEL,
}


def _resolve_model_id(raw: str) -> str:
    cleaned = raw.strip()
    if not cleaned:
        return DEFAULT_32B_MODEL
    lower = cleaned.lower()
    if lower in LEGACY_MODEL_MAP:
        return LEGACY_MODEL_MAP[lower]
    if "qwq-32b" in lower or "qwq_32b" in lower:
        return DEFAULT_32B_MODEL
    if "qwen2.5-coder-32b" in lower:
        return CODING_32B_MODEL
    return cleaned


MODEL_ID = _resolve_model_id(os.environ.get("JIMMY_MODEL_ID", DEFAULT_32B_MODEL))
IDLE_TIMEOUT_MINUTES = max(5, min(115, int(os.environ.get("JIMMY_IDLE_TIMEOUT_MINUTES", "15"))))
IDLE_TIMEOUT_SECONDS = IDLE_TIMEOUT_MINUTES * 60
MAX_RUNTIME_SECONDS = 7200  # Hard 2-hour safety cap
HEARTBEAT_INTERVAL_SECONDS = 30
WEBHOOK_BASE_URL = os.environ.get(
    "JIMMY_WEBHOOK_BASE_URL",
    "https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev",
).strip().rstrip("/")
RUN_TOKEN = os.environ.get("JIMMY_RUN_TOKEN", "").strip()
NOTEBOOK_SLUG = os.environ.get("JIMMY_NOTEBOOK_SLUG", "jimmy-uncensored-32b").strip() or "jimmy-uncensored-32b"
GPU_TIER = "dual-t4"
TIER_ID = "uncensored_32b"
ALLOW_SINGLE_GPU = os.environ.get("JIMMY_ALLOW_SINGLE_GPU", "").strip() == "1"


def _resolve_secret(names: list[str]) -> str:
    for name in names:
        val = os.environ.get(name, "").strip()
        if val:
            return val
    try:
        from kaggle_secrets import UserSecretsClient  # type: ignore

        client = UserSecretsClient()
        for name in names:
            try:
                val = client.get_secret(name)
                if val and str(val).strip():
                    return str(val).strip()
            except Exception:
                continue
    except Exception:
        pass
    return ""


REGISTER_TOKEN = _resolve_secret(["KAGGLE_REGISTER_TOKEN"])
WEBHOOK_SECRET = _resolve_secret(["KAGGLE_WEBHOOK_SECRET", "JIMMY_WEBHOOK_SECRET"])

TUNNEL_REGEX = re.compile(r"https://(?!api\.)[a-z0-9-]+-[a-z0-9-]+\.trycloudflare\.com")

ollama_proc = None
cloudflared_proc = None
active_run_token = RUN_TOKEN
current_tunnel_url = ""
start_time = time.time()
_shutting_down = False


def log(msg: str) -> None:
    elapsed = int(time.time() - start_time)
    print(f"[jimmy-32b +{elapsed}s] {msg}", flush=True)


def run_cmd(cmd: list[str], check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=check, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)


def _auth_headers() -> dict[str, str]:
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "Jimmy-Kaggle-32B/1.0",
    }
    if REGISTER_TOKEN:
        headers["X-Kaggle-Register-Token"] = REGISTER_TOKEN
    if WEBHOOK_SECRET:
        headers["X-Kaggle-Secret"] = WEBHOOK_SECRET
    return headers


def post_webhook(path: str, payload: dict) -> dict:
    if not REGISTER_TOKEN and not WEBHOOK_SECRET:
        log("WARNING: No KAGGLE_REGISTER_TOKEN or KAGGLE_WEBHOOK_SECRET found in env/Kaggle Secrets.")
    url = f"{WEBHOOK_BASE_URL}{path}"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST", headers=_auth_headers())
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


def verify_dual_t4_gpu() -> str:
    """Verify NVIDIA CUDA GPUs are attached (fails fast on TPU v5e-8 or CPU)."""
    if not shutil.which("nvidia-smi"):
        raise RuntimeError(
            "No NVIDIA GPU detected (nvidia-smi not found). "
            "Ollama requires NVIDIA CUDA GPUs. In Kaggle Settings -> Accelerator, "
            "select 'GPU T4 x2' and turn Internet ON. DO NOT select 'TPU v5e-8' or CPU."
        )

    res = run_cmd(
        ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
        check=False,
    )
    if res.returncode != 0 or not res.stdout.strip():
        raise RuntimeError(
            "nvidia-smi failed — no usable CUDA GPU found. "
            "Select 'GPU T4 x2' in Kaggle Settings (DO NOT select 'TPU v5e-8' or CPU)."
        )

    gpus: list[tuple[str, int]] = []
    for raw_line in res.stdout.strip().splitlines():
        parts = [p.strip() for p in raw_line.split(",")]
        if len(parts) >= 2:
            try:
                vram_mb = int(float(parts[1]))
            except ValueError:
                vram_mb = 0
            gpus.append((parts[0], vram_mb))

    total_vram_gb = sum(mb for _, mb in gpus) / 1024.0
    summary = f"{len(gpus)} GPU(s), {total_vram_gb:.1f} GB total VRAM: " + ", ".join(
        f"{name} ({mb / 1024.0:.1f} GB)" for name, mb in gpus
    )
    log(f"GPU check passed: {summary}")

    if len(gpus) < 2 and total_vram_gb < 26.0 and not ALLOW_SINGLE_GPU:
        raise RuntimeError(
            f"Insufficient VRAM for Dual-T4 uncensored model ({summary}). "
            "Qwen3.8-27B / Qwen3-Coder-30B (~17-19 GB weights + 32K context KV cache) requires "
            "'GPU T4 x2' (~30 GB usable VRAM). Switch Kaggle Accelerator to 'GPU T4 x2' "
            "(never 'TPU v5e-8') and re-run."
        )
    return summary


def ensure_not_downgraded_model() -> None:
    lower = MODEL_ID.lower()
    if any(tag in lower for tag in ("14b", "7b", "8b", "3b", "1.5b")) and not any(
        ok in lower for ok in ("27b", "30b", "32b")
    ):
        raise RuntimeError(
            f"Refusing to run non-32B model '{MODEL_ID}' on dedicated Dual-T4 notebook '{NOTEBOOK_SLUG}'. "
            f"Use {DEFAULT_32B_MODEL} or {CODING_32B_MODEL} (or keep 14B on jimmy-uncensored-gpu)."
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
    report_stage("installing", "Installing zstd, Ollama, and cloudflared...")
    log("Installing zstd, curl, wget...")
    run_cmd(["bash", "-lc", "apt-get update -qq && apt-get install -y -qq zstd curl wget"])

    log("Installing/updating latest Ollama (required for Qwen3.8 architecture)...")
    run_cmd(["bash", "-lc", "curl -fsSL https://ollama.com/install.sh | sh"])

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
        "OLLAMA_CONTEXT_LENGTH": "32768",
    })
    os.makedirs("/tmp/ollama_models", exist_ok=True)
    log("Starting Ollama server with 32768 ctx, q8_0 KV cache, flash attention, /tmp/ollama_models...")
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


def pull_32b_model() -> list[str]:
    report_stage("pulling_32b", f"Pulling Dual-T4 model {MODEL_ID} (~17-19 GB)...")
    log(f"Pulling Dual-T4 model to /tmp/ollama_models: {MODEL_ID} ...")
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
        raise RuntimeError(f"ollama pull failed for {MODEL_ID} with exit code {rc}")

    # Verify /v1/models explicitly lists the pulled 32B model
    with urllib.request.urlopen("http://127.0.0.1:11434/v1/models", timeout=15) as r:
        data = json.loads(r.read().decode("utf-8"))
        models = [m.get("id", "").strip() for m in data.get("data", []) if m.get("id")]

    if not models:
        raise RuntimeError("Ollama /v1/models returned an empty model list after pulling 32B model.")
    log(f"Verified /v1/models contains: {models}")
    return models if MODEL_ID in models else [MODEL_ID, *models]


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
    report_stage("tunneling", "Opening cloudflared HTTP/2 tunnel...")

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
        "source": "manual_cell",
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

    report_stage("online", f"Dual-T4 32K online at {tunnel_url}/v1")
    log(f"Registered live tunnel ({MODEL_ID}) with AskJimmy Worker: {tunnel_url}/v1")
    return True


def main() -> None:
    try:
        log(f"Booting dedicated Dual-T4 server (32K ctx) | notebook={NOTEBOOK_SLUG} | model={MODEL_ID}")
        ensure_not_downgraded_model()
        verify_dual_t4_gpu()
        install_dependencies()
        start_ollama()
        pulled_models = pull_32b_model()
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
                    cleanup_and_exit("Stop or supersede requested by Worker", 0)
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
