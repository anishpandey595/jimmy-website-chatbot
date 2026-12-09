import { useState } from 'react';
import { Check, Copy, ExternalLink, HelpCircle, Terminal, X } from 'lucide-react';

interface KaggleGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const KAGGLE_NOTEBOOK_CELL = `# 1. Pick any Ollama model (30B fits cleanly on Kaggle GPU T4 x2 = 30 GB VRAM)
MODEL = "qwen3-coder:30b"

import os, re, subprocess, time, urllib.request

# 2. Install Ollama & cloudflared
subprocess.run("curl -fsSL https://ollama.com/install.sh | sh", shell=True, check=True)
subprocess.run(
    "curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o /usr/local/bin/cloudflared && chmod +x /usr/local/bin/cloudflared",
    shell=True,
    check=True,
)

# 3. Allow browser CORS requests from askjimmy.me and bind Ollama on 0.0.0.0:11434
os.environ["OLLAMA_ORIGINS"] = "*"
os.environ["OLLAMA_HOST"] = "0.0.0.0:11434"
os.environ["OLLAMA_FLASH_ATTENTION"] = "1"

ollama_proc = subprocess.Popen(["ollama", "serve"], stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)

for _ in range(30):
    try:
        urllib.request.urlopen("http://127.0.0.1:11434/api/tags", timeout=2)
        break
    except Exception:
        time.sleep(1)

print(f"Pulling {MODEL}...")
subprocess.run(["ollama", "pull", MODEL], check=True)

# 4. Start Cloudflare Quick Tunnel and print the /v1 URL for Jimmy AI
cf_proc = subprocess.Popen(
    ["cloudflared", "tunnel", "--url", "http://127.0.0.1:11434"],
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
)

tunnel_re = re.compile(r"https://(?!api\\.)[a-z0-9-]+-[a-z0-9-]+\\.trycloudflare\\.com")
printed = False
for line in cf_proc.stdout:
    m = tunnel_re.search(line)
    if m and not printed:
        v1_url = m.group(0) + "/v1"
        print("\\n" + "=" * 60)
        print("COPY THIS TUNNEL URL INTO JIMMY AI (BYOK -> Tunnel URL):")
        print(v1_url)
        print("API Key / Bearer Token: ollama")
        print("=" * 60 + "\\n", flush=True)
        printed = True

cf_proc.wait()
ollama_proc.terminate()`;

export function KaggleGuideModal({ isOpen, onClose }: KaggleGuideModalProps) {
  const [copied, setCopied] = useState(false);
  const [activeStep, setActiveStep] = useState<1 | 2 | 3>(1);

  if (!isOpen) return null;

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(KAGGLE_NOTEBOOK_CELL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard fallback ignored if blocked
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-center sm:p-4">
      <div className="jimmy-scroll max-h-[90dvh] w-full overflow-y-auto rounded-t-3xl border border-[#E3E3E3] bg-white p-5 shadow-2xl dark:border-[#3C4043] dark:bg-[#1E1F20] sm:max-w-2xl sm:rounded-3xl sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5 text-purple-500 dark:text-[#C58AF9]" />
            <h3 className="text-base font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              How to Run Your Own Model on Kaggle (Free GPU T4 x2)
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Kaggle guide"
            className="rounded-full p-2 text-[#5F6368] hover:bg-black/5 dark:text-[#9AA0A6] dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Interactive Step Tabs */}
        <div className="mb-4 grid grid-cols-3 gap-2">
          {(
            [
              { step: 1, title: '1. Notebook Setup' },
              { step: 2, title: '2. Run Ollama Cell' },
              { step: 3, title: '3. Connect in Jimmy' },
            ] as const
          ).map((item) => (
            <button
              key={item.step}
              type="button"
              onClick={() => setActiveStep(item.step)}
              className={`rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                activeStep === item.step
                  ? 'border-[#0B57D0] bg-[#E8F0FE] text-[#0B57D0] dark:border-[#A8C7FA] dark:bg-[#282A2C] dark:text-[#A8C7FA]'
                  : 'border-[#E3E3E3] text-[#444746] hover:bg-black/5 dark:border-[#3C4043] dark:text-[#C4C7C5]'
              }`}
            >
              {item.title}
            </button>
          ))}
        </div>

        <div className="space-y-4 text-sm text-[#1F1F1F] dark:text-[#E3E3E3]">
          {/* Step 1 */}
          <div
            className={`rounded-2xl border p-4 transition-colors ${
              activeStep === 1
                ? 'border-[#0B57D0]/50 bg-[#F8FAFD] dark:border-[#A8C7FA]/40 dark:bg-[#131314]'
                : 'border-[#E3E3E3] bg-[#F8FAFD]/60 dark:border-[#3C4043] dark:bg-[#131314]/60'
            }`}
          >
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-semibold tracking-wider text-[#0B57D0] uppercase dark:text-[#A8C7FA]">
                Step 1 — Create &amp; Configure Notebook
              </span>
              <a
                href="https://www.kaggle.com/code"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#0B57D0] hover:underline dark:text-[#A8C7FA]"
              >
                <span>Open Kaggle</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <ul className="list-disc space-y-1 pl-5 text-xs text-[#444746] dark:text-[#C4C7C5]">
              <li>
                Create a new <strong>Private</strong> Kaggle Notebook (Phone verification is required once for GPU/Internet access).
              </li>
              <li>
                In the right-hand <strong>Notebook Options</strong> sidebar, set <strong>Accelerator</strong> to{' '}
                <code className="rounded bg-black/5 px-1.5 py-0.5 font-mono dark:bg-white/10">GPU T4 x2</code>.
              </li>
              <li>
                Toggle <strong>Internet</strong> to{' '}
                <code className="rounded bg-black/5 px-1.5 py-0.5 font-mono dark:bg-white/10">On</code>.
              </li>
            </ul>
          </div>

          {/* Step 2 */}
          <div
            className={`rounded-2xl border p-4 transition-colors ${
              activeStep === 2
                ? 'border-[#0B57D0]/50 bg-[#F8FAFD] dark:border-[#A8C7FA]/40 dark:bg-[#131314]'
                : 'border-[#E3E3E3] bg-[#F8FAFD]/60 dark:border-[#3C4043] dark:bg-[#131314]/60'
            }`}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5 text-purple-500 dark:text-[#C58AF9]" />
                <span className="text-xs font-semibold tracking-wider text-[#0B57D0] uppercase dark:text-[#A8C7FA]">
                  Step 2 — Paste &amp; Run This Cell
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] px-3 py-1 text-xs font-medium text-white hover:bg-[#0842A0] dark:bg-[#A8C7FA] dark:text-[#062E6F]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied!' : 'Copy Code'}</span>
              </button>
            </div>
            <p className="mb-2 text-xs text-[#444746] dark:text-[#C4C7C5]">
              Installs <strong>Ollama</strong> + <strong>cloudflared</strong>, sets{' '}
              <code className="rounded bg-black/5 px-1 py-0.5 font-mono dark:bg-white/10">OLLAMA_ORIGINS="*"</code> and{' '}
              <code className="rounded bg-black/5 px-1 py-0.5 font-mono dark:bg-white/10">OLLAMA_HOST="0.0.0.0:11434"</code>, pulls{' '}
              <code className="rounded bg-black/5 px-1 py-0.5 font-mono dark:bg-white/10">qwen3-coder:30b</code>, and prints your{' '}
              <code className="rounded bg-black/5 px-1 py-0.5 font-mono dark:bg-white/10">https://....trycloudflare.com/v1</code> URL.
            </p>
            <pre className="jimmy-scroll max-h-56 overflow-auto rounded-xl border border-[#E3E3E3] bg-[#1E1F20] p-3 font-mono text-[11px] leading-relaxed text-[#E3E3E3] dark:border-[#3C4043]">
              <code>{KAGGLE_NOTEBOOK_CELL}</code>
            </pre>
          </div>

          {/* Step 3 */}
          <div
            className={`rounded-2xl border p-4 transition-colors ${
              activeStep === 3
                ? 'border-[#0B57D0]/50 bg-[#F8FAFD] dark:border-[#A8C7FA]/40 dark:bg-[#131314]'
                : 'border-[#E3E3E3] bg-[#F8FAFD]/60 dark:border-[#3C4043] dark:bg-[#131314]/60'
            }`}
          >
            <span className="mb-1.5 block text-xs font-semibold tracking-wider text-[#0B57D0] uppercase dark:text-[#A8C7FA]">
              Step 3 — Connect to Jimmy AI
            </span>
            <ol className="list-decimal space-y-1 pl-5 text-xs text-[#444746] dark:text-[#C4C7C5]">
              <li>
                Copy the printed <code className="rounded bg-black/5 px-1 py-0.5 font-mono dark:bg-white/10">https://....trycloudflare.com/v1</code> URL into the{' '}
                <strong>Tunnel URL</strong> box.
              </li>
              <li>
                Enter <code className="rounded bg-black/5 px-1 py-0.5 font-mono dark:bg-white/10">ollama</code> in the <strong>API key / Bearer token</strong> box.
              </li>
              <li>
                Click <strong>Fetch Models</strong>, then select your model from the top model picker and start chatting!
              </li>
            </ol>
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-[#0B57D0] px-5 py-2 text-xs font-medium text-white hover:bg-[#0842A0] dark:bg-[#A8C7FA] dark:text-[#062E6F]"
          >
            Got it, Back to Settings
          </button>
        </div>
      </div>
    </div>
  );
}
