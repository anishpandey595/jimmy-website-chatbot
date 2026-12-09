export interface KaggleScriptConfig {
  modelId: string;
  idleTimeoutMinutes: number;
  webhookBaseUrl: string;
  webhookSecret: string;
  runToken?: string;
  gpuTier?: 'single-t4' | 'dual-t4';
}

export function sanitizeKaggleModelId(modelId: string): string {
  const trimmed = modelId.trim();
  if (!trimmed || !/^[a-zA-Z0-9._:/-]+$/.test(trimmed)) {
    throw new Error('Invalid model ID format.');
  }
  return trimmed;
}

/**
 * Generates a self-stopping headless Python script for Kaggle Dual-T4 GPU.
 * Embeds ONLY the chosen model ID, idle timeout, and webhook URL/secret.
 * Never embeds Gemini, Groq, NVIDIA, or Kaggle API keys.
 */
export function generateKaggleGpuScript(config: KaggleScriptConfig): string {
  const safeModelId = sanitizeKaggleModelId(config.modelId);
  const safeIdleMinutes = Math.max(5, Math.min(115, Math.floor(config.idleTimeoutMinutes || 15)));
  const safeWebhookBase = config.webhookBaseUrl.trim().replace(/\/+$/, '');
  const safeRunToken = (config.runToken || '').trim();
  const safeGpuTier = config.gpuTier === 'dual-t4' ? 'dual-t4' : 'single-t4';

  return `#!/usr/bin/env python3
"""
Jimmy AI - Self-Stopping Kaggle GPU Server (Single-T4 / Dual-T4)
Runs Ollama + cloudflared tunnel, registers with Jimmy Worker, and auto-stops
on admin stop, idle timeout, superseded run_token, or hard 2-hour safety cap.
"""

import json
import os
import re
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
WEBHOOK_SECRET = ${JSON.stringify(config.webhookSecret)}
RUN_TOKEN = ${JSON.stringify(safeRunToken)}
GPU_TIER = ${JSON.stringify(safeGpuTier)}
NOTEBOOK_SLUG = "jimmy-uncensored-gpu"

TUNNEL_REGEX = re.compile(r"https://(?!api\\.)[a-z0-9-]+-[a-z0-9-]+\\.trycloudflare\\.com")

ollama_proc = None
cloudflared_proc = None
start_time = time.time()


def log(msg: str) -> None:
    elapsed = int(time.time() - start_time)
    print(f"[jimmy-gpu +{elapsed}s] {msg}", flush=True)


def run_cmd(cmd: list[str], check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=check, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)


def post_webhook(path: str, payload: dict) -> dict:
    url = f"{WEBHOOK_BASE_URL}{path}"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "X-Kaggle-Secret": WEBHOOK_SECRET,
            "User-Agent": "Jimmy-Kaggle-GPU/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}


def report_stage(stage: str, detail: str = "") -> None:
    try:
        res = post_webhook(
            "/api/internal/kaggle-stage",
            {
                "stage": stage,
                "detail": detail,
                "modelId": MODEL_ID,
                "runToken": RUN_TOKEN,
                "uptimeSeconds": int(time.time() - start_time),
            },
        )
        if res.get("stop") is True or res.get("action") == "stop":
            cleanup_and_exit("Superseded or stopped during startup", 0)
    except Exception as exc:
        log(f"Stage webhook warning ({stage}): {exc}")


def cleanup_and_exit(reason: str, exit_code: int = 0) -> None:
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

    try:
        subprocess.run(["pkill", "-f", "ollama"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(["pkill", "-f", "cloudflared"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass

    try:
        post_webhook(
            "/api/internal/kaggle-unregister",
            {
                "reason": reason,
                "modelId": MODEL_ID,
                "runToken": RUN_TOKEN,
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
    report_stage("Installing", "Installing zstd, Ollama, and cloudflared...")
    log("Installing zstd...")
    run_cmd(["bash", "-lc", "apt-get update -qq && apt-get install -y -qq zstd curl wget"])

    log("Installing Ollama...")
    run_cmd(["bash", "-lc", "curl -fsSL https://ollama.com/install.sh | sh"])

    log("Installing cloudflared (.deb)...")
    run_cmd([
        "bash",
        "-lc",
        "wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -O /tmp/cloudflared.deb && dpkg -i /tmp/cloudflared.deb",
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
        "OLLAMA_CONTEXT_LENGTH": "16384",
    })
    os.makedirs("/tmp/ollama_models", exist_ok=True)
    log("Starting Ollama server...")
    ollama_proc = subprocess.Popen(
        ["ollama", "serve"],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )

    for _ in range(30):
        try:
            with urllib.request.urlopen("http://127.0.0.1:11434/api/tags", timeout=2) as r:
                if r.status == 200:
                    log("Ollama is ready.")
                    return
        except Exception:
            time.sleep(1)
    raise RuntimeError("Ollama failed to start within 30 seconds.")


def pull_model() -> list[str]:
    report_stage("Pulling Model", f"Pulling {MODEL_ID}...")
    log(f"Pulling model: {MODEL_ID} ...")
    proc = subprocess.Popen(
        ["ollama", "pull", MODEL_ID],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    assert proc.stdout is not None
    for line in proc.stdout:
        line = line.strip()
        if line:
            log(f"pull: {line[:120]}")
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ollama pull failed with exit code {rc}")

    with urllib.request.urlopen("http://127.0.0.1:11434/api/tags", timeout=10) as r:
        tags = json.loads(r.read().decode("utf-8"))
        models = [m.get("name", "") for m in tags.get("models", []) if m.get("name")]
        return models or [MODEL_ID]


def start_cloudflared() -> str:
    global cloudflared_proc
    report_stage("Starting Tunnel", "Opening cloudflared tunnel...")
    log("Starting cloudflared tunnel (--protocol http2)...")
    cloudflared_proc = subprocess.Popen(
        ["cloudflared", "tunnel", "--url", "http://127.0.0.1:11434", "--protocol", "http2", "--no-autoupdate"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    tunnel_url_holder: list[str] = []

    def reader() -> None:
        assert cloudflared_proc is not None and cloudflared_proc.stdout is not None
        for line in cloudflared_proc.stdout:
            match = TUNNEL_REGEX.search(line)
            if match and not tunnel_url_holder:
                tunnel_url_holder.append(match.group(0))

    t = threading.Thread(target=reader, daemon=True)
    t.start()

    deadline = time.time() + 60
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
        }
        reg_res = post_webhook("/api/internal/kaggle-register", reg_payload)
        if reg_res.get("stop") is True or reg_res.get("action") == "stop":
            cleanup_and_exit("Superseded by newer GPU run", 0)
        log("Registered live tunnel with Jimmy Worker.")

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
                        "modelId": MODEL_ID,
                        "runToken": RUN_TOKEN,
                        "notebookSlug": NOTEBOOK_SLUG,
                        "gpuTier": GPU_TIER,
                        "uptimeSeconds": int(elapsed),
                    },
                )
                action = hb.get("action") or hb.get("status")
                idle_sec = float(hb.get("idleSeconds", 0))
                idle_limit = float(hb.get("idleTimeoutSeconds", IDLE_TIMEOUT_SECONDS))

                if action == "stop" or hb.get("stop") is True:
                    cleanup_and_exit("Stop requested by Admin", 0)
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
