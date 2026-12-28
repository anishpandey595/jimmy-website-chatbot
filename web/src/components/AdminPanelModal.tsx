import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Copy,
  Cpu,
  Link2,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import {
  connectManualKaggleTunnel,
  discoverAdminKaggleModels,
  fetchAdminConfig,
  fetchAdminUsers,
  fetchKaggleAutoConnectCell,
  fetchKaggleStatus,
  grantAdminRole,
  revokeAdminRole,
  saveAdminConfig,
  startKaggleGpu,
  stopKaggleGpu,
  testAdminProvider,
} from '../services/workerApi';
import {
  type AdminUsersResponse,
  type ApprovedUserRule,
  type KaggleGpuStatusResponse,
  type KaggleTierId,
  type ModelDefinition,
  type ProviderId,
  type WorkerAdminConfigResponse,
} from '../types';

const DEFAULT_FAST_14B_SLUG = 'jimmy-uncensored-gpu';
const DEFAULT_DUAL_32B_SLUG = 'jimmy-uncensored-32b';

const FAST_14B_PRESETS: Array<{ id: string; label: string }> = [
  {
    id: 'hf.co/mradermacher/Qwen2.5-14B-Instruct-abliterated-v2-GGUF:Q4_K_M',
    label: 'Qwen2.5-14B Abliterated v2 (General Uncensored)',
  },
  {
    id: 'hf.co/bartowski/Qwen2.5-Coder-14B-Instruct-abliterated-GGUF:Q4_K_M',
    label: 'Qwen2.5-Coder-14B Abliterated (Coding Uncensored)',
  },
  {
    id: 'hf.co/mradermacher/DeepSeek-R1-Distill-Qwen-14B-abliterated-GGUF:Q4_K_M',
    label: 'DeepSeek-R1-Distill-14B Abliterated (Reasoning)',
  },
  { id: '__custom__', label: 'Custom Hugging Face GGUF / Ollama Model ID...' },
];

const DUAL_32B_PRESETS: Array<{
  id: string;
  label: string;
  summary: string;
  badges: string[];
}> = [
  {
    id: 'huihui_ai/Qwen3.8-abliterated:27b',
    label: 'Qwen 3.8 27B Abliterated (Deep Analysis + Coding + Vision)',
    summary: 'Best Overall: Deep Software Analysis, Coding, Vision, 32K Context — Default',
    badges: ['Reasoning', 'Code', 'Reads Vision', 'Uncensored'],
  },
  {
    id: 'huihui_ai/qwen3-coder-abliterated:30b',
    label: 'Qwen3-Coder 30B-A3B Abliterated (Fast Pure Coding)',
    summary: 'Fastest Pure Coding MoE, Direct Answers, 32K Context',
    badges: ['Fast', 'Code', 'Uncensored'],
  },
  {
    id: '__custom__',
    label: 'Custom Dual-T4 Ollama / Hugging Face Model ID...',
    summary: '32K Context • Requires NVIDIA GPU T4 x2 (~30 GB VRAM)',
    badges: ['Uncensored'],
  },
];

function migrateLegacyDual32bPreset(rawId: string | undefined): string {
  const trimmed = (rawId || '').trim();
  if (!trimmed) return DUAL_32B_PRESETS[0].id;
  const lower = trimmed.toLowerCase();
  if (lower === 'qwen38-27b' || lower === 'qwq-32b' || lower.includes('qwq-32b') || lower.includes('qwq_32b')) {
    return DUAL_32B_PRESETS[0].id;
  }
  if (lower === 'qwen3-coder-30b' || lower === 'qwen2.5-coder-32b' || lower.includes('qwen2.5-coder-32b')) {
    return DUAL_32B_PRESETS[1].id;
  }
  return trimmed;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m ${rem}s`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

interface AdminPanelModalProps {
  isOpen: boolean;
  onClose: () => void;
  googleToken: string | null;
  isAdmin: boolean;
  isSuperAdmin?: boolean;
  serverAuthEnabled?: boolean;
  onConfigSaved: () => void;
}

export function AdminPanelModal({
  isOpen,
  onClose,
  googleToken,
  isAdmin,
  isSuperAdmin = false,
  serverAuthEnabled = false,
  onConfigSaved,
}: AdminPanelModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [config, setConfig] = useState<WorkerAdminConfigResponse | null>(null);

  // New/updated keys (only sent if non-empty)
  const [keyInputs, setKeyInputs] = useState({
    gemini: '',
    groq: '',
    nvidia: '',
    grok: '',
  });
  const [kaggleKeyInput, setKaggleKeyInput] = useState('');

  const [testResults, setTestResults] = useState<
    Record<string, { loading?: boolean; ok?: boolean; message?: string }>
  >({});

  // Approved user editor
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserQuota, setNewUserQuota] = useState(100);

  // Kaggle dual-notebook GPU automation state
  const [kaggleStatus, setKaggleStatus] = useState<KaggleGpuStatusResponse | null>(null);
  const [fast14bSlug, setFast14bSlug] = useState(DEFAULT_FAST_14B_SLUG);
  const [dual32bSlug, setDual32bSlug] = useState(DEFAULT_DUAL_32B_SLUG);
  const [fast14bPreset, setFast14bPreset] = useState(FAST_14B_PRESETS[0].id);
  const [fast14bCustomModel, setFast14bCustomModel] = useState('');
  const [dual32bPreset, setDual32bPreset] = useState(DUAL_32B_PRESETS[0].id);
  const [dual32bCustomModel, setDual32bCustomModel] = useState('');
  const [kaggleIdleMinutes, setKaggleIdleMinutes] = useState(15);
  const [kaggleBusy, setKaggleBusy] = useState(false);
  const [cellBusy, setCellBusy] = useState(false);
  const [manualTunnelUrl, setManualTunnelUrl] = useState('');
  const [generatedCellPreview, setGeneratedCellPreview] = useState('');
  const [showCellPreview, setShowCellPreview] = useState(false);
  const [copiedCell, setCopiedCell] = useState(false);
  const [adminTab, setAdminTab] = useState<'gpu' | 'keys' | 'models' | 'access'>('gpu');
  const [directoryData, setDirectoryData] = useState<AdminUsersResponse | null>(null);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [roleBusy, setRoleBusy] = useState(false);
  const prevStateRef = useRef<string | null>(null);

  const loadDirectory = () => {
    if (!googleToken || !isSuperAdmin) return;
    fetchAdminUsers(googleToken)
      .then((res) => setDirectoryData(res))
      .catch(() => {});
  };

  useEffect(() => {
    if (!isOpen || !isSuperAdmin || !googleToken) return;
    loadDirectory();
  }, [isOpen, isSuperAdmin, googleToken]);

  const handleGrantAdmin = async (email: string) => {
    if (!googleToken || !isSuperAdmin) return;
    const trimmed = email.trim().toLowerCase();
    if (!trimmed) return;
    setRoleBusy(true);
    setError('');
    setStatusMsg('');
    try {
      await grantAdminRole(googleToken, trimmed);
      setNewAdminEmail('');
      setStatusMsg(`Granted Admin permissions to ${trimmed}.`);
      loadDirectory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to grant admin role');
    } finally {
      setRoleBusy(false);
    }
  };

  const handleRevokeAdmin = async (email: string) => {
    if (!googleToken || !isSuperAdmin) return;
    setRoleBusy(true);
    setError('');
    setStatusMsg('');
    try {
      await revokeAdminRole(googleToken, email);
      setStatusMsg(`Revoked Admin permissions from ${email}.`);
      loadDirectory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke admin role');
    } finally {
      setRoleBusy(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !isAdmin || !googleToken) return;
    setLoading(true);
    setError('');
    fetchAdminConfig(googleToken)
      .then((data) => {
        setConfig(data);
        const kc = data.kaggleConfig;
        if (kc) {
          setFast14bSlug(kc.fast14bSlug || DEFAULT_FAST_14B_SLUG);
          setDual32bSlug(kc.dual32bSlug || DEFAULT_DUAL_32B_SLUG);
          setKaggleIdleMinutes(kc.idleTimeoutMinutes || 15);
          if (kc.fast14bModelId) {
            if (FAST_14B_PRESETS.some((p) => p.id === kc.fast14bModelId)) {
              setFast14bPreset(kc.fast14bModelId);
            } else {
              setFast14bPreset('__custom__');
              setFast14bCustomModel(kc.fast14bModelId);
            }
          }
          if (kc.dual32bModelId) {
            const migrated = migrateLegacyDual32bPreset(kc.dual32bModelId);
            if (DUAL_32B_PRESETS.some((p) => p.id === migrated)) {
              setDual32bPreset(migrated);
            } else {
              setDual32bPreset('__custom__');
              setDual32bCustomModel(migrated);
            }
          }
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load admin config'))
      .finally(() => setLoading(false));
  }, [isOpen, isAdmin, googleToken]);

  useEffect(() => {
    if (!isOpen || !isAdmin || !googleToken) return;
    let cancelled = false;
    const poll = () => {
      fetchKaggleStatus(googleToken)
        .then((st) => {
          if (cancelled) return;
          setKaggleStatus(st);
          if (
            prevStateRef.current !== null &&
            prevStateRef.current !== st.state &&
            (st.state === 'online' || st.state === 'offline')
          ) {
            onConfigSaved();
          }
          prevStateRef.current = st.state;
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isOpen, isAdmin, googleToken, onConfigSaved]);

  if (!isOpen || !isAdmin) return null;

  const resolveChosenModel = (tier: KaggleTierId): string => {
    if (tier === 'uncensored_32b') {
      return dual32bPreset === '__custom__' ? dual32bCustomModel.trim() : dual32bPreset;
    }
    return fast14bPreset === '__custom__' ? fast14bCustomModel.trim() : fast14bPreset;
  };

  const handleSave = async () => {
    if (!googleToken || !config) return;
    setSaving(true);
    setError('');
    setStatusMsg('');
    try {
      await saveAdminConfig(googleToken, {
        defaultModelId: config.defaultModelId,
        globalSystemPrompt: config.globalSystemPrompt,
        kaggleBaseUrl: config.kaggleBaseUrl,
        kaggleApiKey: kaggleKeyInput.trim() || undefined,
        kaggleConfig: {
          fast14bSlug: fast14bSlug.trim() || DEFAULT_FAST_14B_SLUG,
          dual32bSlug: dual32bSlug.trim() || DEFAULT_DUAL_32B_SLUG,
          fast14bModelId: resolveChosenModel('fast_14b') || FAST_14B_PRESETS[0].id,
          dual32bModelId: resolveChosenModel('uncensored_32b') || DUAL_32B_PRESETS[0].id,
          idleTimeoutMinutes: kaggleIdleMinutes,
        },
        keys: {
          gemini: keyInputs.gemini.trim() || undefined,
          groq: keyInputs.groq.trim() || undefined,
          nvidia: keyInputs.nvidia.trim() || undefined,
          grok: keyInputs.grok.trim() || undefined,
        },
        models: config.models,
        approvedUsers: config.approvedUsers,
        providerCaps: config.providerCaps,
      });
      setKeyInputs({ gemini: '', groq: '', nvidia: '', grok: '' });
      setKaggleKeyInput('');
      setStatusMsg('Saved & encrypted in JIMMY_KV!');
      const refreshed = await fetchAdminConfig(googleToken);
      setConfig(refreshed);
      onConfigSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const runTest = async (provider: ProviderId) => {
    if (!googleToken) return;
    setTestResults((prev) => ({ ...prev, [provider]: { loading: true } }));
    try {
      const res = await testAdminProvider(googleToken, provider);
      setTestResults((prev) => ({
        ...prev,
        [provider]: { loading: false, ok: res.ok, message: res.message },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [provider]: {
          loading: false,
          ok: false,
          message: err instanceof Error ? err.message : 'Test failed',
        },
      }));
    }
  };

  const handleStartKaggleTier = async (tier: KaggleTierId) => {
    if (!googleToken) return;
    const chosenModel = resolveChosenModel(tier);
    const chosenSlug =
      tier === 'uncensored_32b'
        ? dual32bSlug.trim() || DEFAULT_DUAL_32B_SLUG
        : fast14bSlug.trim() || DEFAULT_FAST_14B_SLUG;
    if (!chosenModel) {
      setError('Please enter a valid Hugging Face GGUF / Ollama model ID.');
      return;
    }
    setKaggleBusy(true);
    setError('');
    setStatusMsg('');
    try {
      const accel = tier === 'uncensored_32b' ? 'dual-t4' : 'single-t4';
      const st = await startKaggleGpu(googleToken, chosenModel, kaggleIdleMinutes, accel, {
        tier,
        notebookSlug: chosenSlug,
      });
      setKaggleStatus(st);
      setStatusMsg(
        tier === 'uncensored_32b'
          ? `Notebook 2 (${chosenSlug}) pushed for Dual-T4 (32K context): ${chosenModel}`
          : `Notebook 1 (${chosenSlug}) pushed for Fast 14B...`
      );
      onConfigSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start Kaggle GPU');
    } finally {
      setKaggleBusy(false);
    }
  };

  const handleCopy32bAutoConnectCell = async () => {
    if (!googleToken) return;
    const chosenModel = resolveChosenModel('uncensored_32b');
    const chosenSlug = dual32bSlug.trim() || DEFAULT_DUAL_32B_SLUG;
    if (!chosenModel) {
      setError('Please enter a valid Dual-T4 Ollama / Hugging Face model ID.');
      return;
    }
    setCellBusy(true);
    setError('');
    setStatusMsg('');
    try {
      const res = await fetchKaggleAutoConnectCell(googleToken, {
        tier: 'uncensored_32b',
        modelId: chosenModel,
        idleTimeoutMinutes: kaggleIdleMinutes,
        notebookSlug: chosenSlug,
      });
      setGeneratedCellPreview(res.script);
      await navigator.clipboard.writeText(res.script);
      setCopiedCell(true);
      setTimeout(() => setCopiedCell(false), 3000);
      setStatusMsg(
        `Copied pre-wired Dual-T4 (32K ctx) cell for "${res.notebookSlug}" (${res.modelId}). Paste into Kaggle, select GPU T4 x2 + Internet On, and click Run All.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate Dual-T4 auto-connect cell');
    } finally {
      setCellBusy(false);
    }
  };

  const handleStopKaggleGpu = async () => {
    if (!googleToken) return;
    setKaggleBusy(true);
    setError('');
    setStatusMsg('');
    try {
      const st = await stopKaggleGpu(googleToken);
      setKaggleStatus(st);
      setStatusMsg('Stop signal sent to Kaggle GPU. Shutting down Ollama & cloudflared...');
      onConfigSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to stop Kaggle GPU');
    } finally {
      setKaggleBusy(false);
    }
  };

  const handleManualConnect = async () => {
    if (!googleToken) return;
    const url = manualTunnelUrl.trim();
    if (!url) {
      setError('Enter a https://....trycloudflare.com/v1 tunnel URL.');
      return;
    }
    const chosenModel = resolveChosenModel('uncensored_32b') || DUAL_32B_PRESETS[0].id;
    setKaggleBusy(true);
    setError('');
    setStatusMsg('');
    try {
      const st = await connectManualKaggleTunnel(googleToken, url, chosenModel, {
        tier: 'uncensored_32b',
        notebookSlug: dual32bSlug.trim() || DEFAULT_DUAL_32B_SLUG,
      });
      setKaggleStatus(st);
      setStatusMsg('Manual Kaggle tunnel connected & Online!');
      onConfigSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manual connect failed');
    } finally {
      setKaggleBusy(false);
    }
  };

  const handleDiscoverKaggle = async () => {
    if (!googleToken || !config) return;
    setError('');
    try {
      const ids = await discoverAdminKaggleModels(
        googleToken,
        config.kaggleBaseUrl,
        kaggleKeyInput.trim() || undefined
      );
      if (ids.length === 0) {
        setStatusMsg('No models returned from /v1/models');
        return;
      }
      const existingIds = new Set(config.models.map((m) => m.id));
      const added: ModelDefinition[] = ids
        .filter((id) => !existingIds.has(id))
        .map((id) => ({
          id,
          name: `${id} (Kaggle)`,
          provider: 'kaggle',
          badges: ['Code', 'Reasoning'],
          enabled: true,
        }));
      setConfig({ ...config, models: [...config.models, ...added] });
      setStatusMsg(`Discovered ${ids.length} model(s) from Kaggle tunnel.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kaggle discovery failed');
    }
  };

  const toggleModel = (id: string) => {
    if (!config) return;
    setConfig({
      ...config,
      models: config.models.map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m)),
    });
  };

  const addApprovedUser = () => {
    if (!config) return;
    const email = newUserEmail.toLowerCase().trim();
    if (!email || !email.includes('@')) return;
    if (config.approvedUsers.some((u) => u.email === email)) return;
    const rule: ApprovedUserRule = {
      email,
      allowedModels: [],
      dailyLimit: Math.max(1, newUserQuota),
    };
    setConfig({ ...config, approvedUsers: [...config.approvedUsers, rule] });
    setNewUserEmail('');
  };

  const toggleUserModel = (email: string, modelId: string) => {
    if (!config) return;
    setConfig({
      ...config,
      approvedUsers: config.approvedUsers.map((u) => {
        if (u.email !== email) return u;
        const has = u.allowedModels.includes(modelId);
        return {
          ...u,
          allowedModels: has
            ? u.allowedModels.filter((id) => id !== modelId)
            : [...u.allowedModels, modelId],
        };
      }),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-2xl sm:max-w-4xl sm:rounded-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--accent-text)]" />
            <h2 className="text-sm font-semibold">Admin Panel • Worker Vault</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Admin Panel"
            className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Clean Modular Admin Tabs — ready for Update 2 (Admins & Access) */}
        <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 py-2">
          {(
            [
              { id: 'gpu', label: 'Kaggle GPU' },
              { id: 'keys', label: 'Provider Keys' },
              { id: 'models', label: 'Models' },
              { id: 'access', label: 'Access & Quotas' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setAdminTab(t.id)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                adminTab === t.id
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="jimmy-scroll flex-1 overflow-y-auto p-5">
        {loading && <p className="py-8 text-center text-sm text-[var(--text-muted)]">Loading Worker config...</p>}
        {!serverAuthEnabled && (
          <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200">
            <div className="font-semibold">Permanent Zero-Popup Google OAuth Setup (Admin Note)</div>
            <p className="mt-1">
              <code>GOOGLE_CLIENT_SECRET</code> is missing or empty on the Worker (check <code>/auth/status</code> diagnostics), so clients are using GIS fallback.
              Run <code>npx wrangler secret put GOOGLE_CLIENT_SECRET</code> in <code>workers/jimmy-api-proxy/</code> and
              add <code>https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev/auth/callback</code> as an Authorized
              Redirect URI in Google Cloud Console.
            </p>
          </div>
        )}
        {error && (
          <p className="mb-4 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-500">{error}</p>
        )}
        {statusMsg && (
          <p className="mb-4 rounded-xl bg-emerald-500/10 px-3 py-2 text-xs text-emerald-500">
            {statusMsg}
          </p>
        )}

        {config && (
          <div className="space-y-6 text-sm">
            {/* TAB: Kaggle Uncensored GPU — Dedicated 2-Notebook Automation */}
            <div className={adminTab === 'gpu' ? 'space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4' : 'hidden'}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  <h3 className="text-sm font-semibold">Kaggle Uncensored GPU (2-Notebook Setup)</h3>
                </div>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
                    <span>Idle sleep (min):</span>
                    <input
                      type="number"
                      min={5}
                      max={115}
                      value={kaggleIdleMinutes}
                      onChange={(e) =>
                        setKaggleIdleMinutes(Math.max(5, Math.min(115, Number(e.target.value) || 15)))
                      }
                      className="w-16 rounded-lg border border-[#E3E3E3] bg-white px-2 py-0.5 text-xs outline-none dark:border-[#3C4043] dark:bg-[#1E1F20]"
                    />
                  </label>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      kaggleStatus?.state === 'online'
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : kaggleStatus?.state === 'starting'
                          ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                          : kaggleStatus?.state === 'stopping'
                            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                            : 'bg-black/10 text-[#5F6368] dark:bg-white/10 dark:text-[#9AA0A6]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        kaggleStatus?.state === 'online'
                          ? 'bg-emerald-500'
                          : kaggleStatus?.state === 'starting'
                            ? 'animate-pulse bg-amber-500'
                            : kaggleStatus?.state === 'stopping'
                              ? 'animate-pulse bg-rose-500'
                              : 'bg-[#5F6368]'
                      }`}
                    />
                    {kaggleStatus?.state === 'online'
                      ? kaggleStatus.tier === 'uncensored_32b' || kaggleStatus.gpuTier === 'dual-t4'
                        ? 'Online • Dual-T4'
                        : 'Online • 14B'
                      : kaggleStatus?.state === 'starting'
                        ? kaggleStatus.stage || 'Starting...'
                        : kaggleStatus?.state === 'stopping'
                          ? 'Stopping...'
                          : 'Offline'}
                  </span>
                </div>
              </div>

              {(kaggleStatus?.state === 'online' || kaggleStatus?.state === 'starting') && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-[#E3E3E3] bg-white px-3 py-2 text-[11px] text-[#5F6368] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#9AA0A6]">
                  <span>
                    Active Notebook:{' '}
                    <strong className="text-[#1F1F1F] dark:text-[#E3E3E3]">
                      {kaggleStatus.notebookSlug || DEFAULT_FAST_14B_SLUG}
                    </strong>
                  </span>
                  <span>
                    Model:{' '}
                    <strong className="text-[#1F1F1F] dark:text-[#E3E3E3]">
                      {kaggleStatus.activeModel || '—'}
                    </strong>
                  </span>
                  <span>Uptime: {formatDuration(kaggleStatus.uptimeSeconds)}</span>
                  {kaggleStatus.state === 'online' && (
                    <span>Idle sleep in: {formatDuration(kaggleStatus.idleCountdownSeconds)}</span>
                  )}
                  {kaggleStatus.state === 'online' && kaggleStatus.tunnelUrl && (() => {
                    const cleanUrl = kaggleStatus.tunnelUrl.replace(/\/+$/, '');
                    const modelsUrl = cleanUrl.endsWith('/v1')
                      ? `${cleanUrl}/models`
                      : `${cleanUrl}/v1/models`;
                    let hostname = cleanUrl;
                    try {
                      hostname = new URL(cleanUrl).hostname;
                    } catch {
                      // Keep raw value if malformed
                    }
                    return (
                      <span className="inline-flex items-center gap-1.5">
                        <span>Tunnel:</span>
                        <a
                          href={modelsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Open ${modelsUrl}`}
                          className="font-mono font-medium text-[#0B57D0] underline decoration-[#0B57D0]/40 underline-offset-2 hover:decoration-[#0B57D0] dark:text-[#A8C7FA] dark:decoration-[#A8C7FA]/40"
                        >
                          {hostname}
                        </a>
                      </span>
                    );
                  })()}
                </div>
              )}

              {kaggleStatus?.error && (
                <p className="rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-500">
                  {kaggleStatus.error}
                </p>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* Notebook 1 — Fast 14B */}
                <div className="flex flex-col justify-between rounded-2xl border border-[#E3E3E3] bg-white p-3.5 dark:border-[#3C4043] dark:bg-[#1E1F20]">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold">Notebook 1 — Fast 14B</div>
                        <div className="text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">
                          Existing fast notebook (untouched slug)
                        </div>
                      </div>
                      <span className="rounded-full bg-black/5 px-2 py-0.5 text-[10px] font-medium text-[#5F6368] dark:bg-white/10 dark:text-[#9AA0A6]">
                        14B • T4
                      </span>
                    </div>

                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-[#5F6368] dark:text-[#9AA0A6]">
                        Notebook Slug
                      </label>
                      <input
                        type="text"
                        value={fast14bSlug}
                        onChange={(e) => setFast14bSlug(e.target.value)}
                        placeholder={DEFAULT_FAST_14B_SLUG}
                        className="w-full rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-2.5 py-1.5 font-mono text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-[#5F6368] dark:text-[#9AA0A6]">
                        14B Model Preset
                      </label>
                      <select
                        value={fast14bPreset}
                        onChange={(e) => setFast14bPreset(e.target.value)}
                        className="w-full rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-2.5 py-1.5 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
                      >
                        {FAST_14B_PRESETS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {fast14bPreset === '__custom__' && (
                      <input
                        type="text"
                        value={fast14bCustomModel}
                        onChange={(e) => setFast14bCustomModel(e.target.value)}
                        placeholder="hf.co/user/model-14B-GGUF:Q4_K_M"
                        className="w-full rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-2.5 py-1.5 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
                      />
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleStartKaggleTier('fast_14b')}
                      disabled={kaggleBusy}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0842A0] disabled:opacity-50 dark:bg-[#A8C7FA] dark:text-[#062E6F]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Start 14B</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStopKaggleGpu()}
                      disabled={kaggleBusy || !kaggleStatus || kaggleStatus.state === 'offline'}
                      className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-40"
                    >
                      <Square className="h-3 w-3" />
                      <span>Stop</span>
                    </button>
                  </div>
                </div>

                {/* Notebook 2 — Uncensored Dual-T4 (GPU T4 x2 • 32K Context) */}
                <div className="flex flex-col justify-between rounded-2xl border border-[#0B57D0]/40 bg-white p-3.5 dark:border-[#A8C7FA]/40 dark:bg-[#1E1F20]">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold">Notebook 2 — Uncensored Dual-T4</div>
                        <div className="text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">
                          Qwen 3.8 27B / Qwen3-Coder 30B • 32K Context
                        </div>
                      </div>
                      <span className="rounded-full bg-[#E8F0FE] px-2 py-0.5 text-[10px] font-semibold text-[#0B57D0] dark:bg-[#282A2C] dark:text-[#A8C7FA]">
                        GPU T4 x2
                      </span>
                    </div>

                    <p className="rounded-lg bg-amber-500/10 px-2.5 py-1 text-[10px] font-medium text-amber-800 dark:text-amber-200">
                      Notebook: <code>jimmy-uncensored-32b</code> • Accelerator: <code>GPU T4 x2</code> • Internet: <code>On</code> (never <code>TPU v5e-8</code>).
                    </p>

                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-[#5F6368] dark:text-[#9AA0A6]">
                        Notebook Slug
                      </label>
                      <input
                        type="text"
                        value={dual32bSlug}
                        onChange={(e) => setDual32bSlug(e.target.value)}
                        placeholder={DEFAULT_DUAL_32B_SLUG}
                        className="w-full rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-2.5 py-1.5 font-mono text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-[#5F6368] dark:text-[#9AA0A6]">
                        Dual-T4 Champion Preset (32K Context)
                      </label>
                      <select
                        value={dual32bPreset}
                        onChange={(e) => setDual32bPreset(e.target.value)}
                        className="w-full rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-2.5 py-1.5 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
                      >
                        {DUAL_32B_PRESETS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                      {(() => {
                        const activePreset =
                          DUAL_32B_PRESETS.find((p) => p.id === dual32bPreset) || DUAL_32B_PRESETS[0];
                        return (
                          <div className="mt-1.5 space-y-1">
                            <p className="text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">
                              {activePreset.summary}
                            </p>
                            <div className="flex flex-wrap gap-1">
                              {activePreset.badges.map((badge) => (
                                <span
                                  key={badge}
                                  className="rounded-md bg-[#E8F0FE] px-1.5 py-0.5 text-[9px] font-medium text-[#0B57D0] dark:bg-[#282A2C] dark:text-[#A8C7FA]"
                                >
                                  {badge}
                                </span>
                              ))}
                              <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-medium text-emerald-600 dark:text-emerald-400">
                                32K ctx
                              </span>
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {dual32bPreset === '__custom__' && (
                      <input
                        type="text"
                        value={dual32bCustomModel}
                        onChange={(e) => setDual32bCustomModel(e.target.value)}
                        placeholder="huihui_ai/Qwen3.8-abliterated:27b"
                        className="w-full rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-2.5 py-1.5 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
                      />
                    )}
                  </div>

                  <div className="mt-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleStartKaggleTier('uncensored_32b')}
                        disabled={kaggleBusy}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0842A0] disabled:opacity-50 dark:bg-[#A8C7FA] dark:text-[#062E6F]"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>Start Dual-T4</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleStopKaggleGpu()}
                        disabled={kaggleBusy || !kaggleStatus || kaggleStatus.state === 'offline'}
                        className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-40"
                      >
                        <Square className="h-3 w-3" />
                        <span>Stop</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopy32bAutoConnectCell()}
                      disabled={cellBusy}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-[#0B57D0]/40 bg-[#E8F0FE] px-3 py-1.5 text-xs font-medium text-[#0B57D0] hover:bg-[#D2E3FC] disabled:opacity-50 dark:border-[#A8C7FA]/40 dark:bg-[#282A2C] dark:text-[#A8C7FA] dark:hover:bg-[#3C4043]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>
                        {cellBusy
                          ? 'Generating Dual-T4 Cell...'
                          : copiedCell
                            ? 'Copied Auto-Connect Kaggle Cell!'
                            : 'Copy Auto-Connect Kaggle Cell'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {generatedCellPreview && (
                <div className="border-t border-[#E3E3E3] pt-2 dark:border-[#3C4043]">
                  <button
                    type="button"
                    onClick={() => setShowCellPreview((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0B57D0] hover:underline dark:text-[#A8C7FA]"
                  >
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${showCellPreview ? 'rotate-180' : ''}`}
                    />
                    <span>Preview generated Dual-T4 cell (contains live run token — admin only)</span>
                  </button>
                  {showCellPreview && (
                    <pre className="jimmy-scroll mt-2 max-h-44 overflow-auto rounded-xl border border-[#E3E3E3] bg-white p-2.5 text-[10px] leading-relaxed dark:border-[#3C4043] dark:bg-[#1E1F20]">
                      {generatedCellPreview}
                    </pre>
                  )}
                </div>
              )}

              {/* Quick Manual Tunnel URL Fallback */}
              <div className="border-t border-[#E3E3E3] pt-2.5 dark:border-[#3C4043]">
                <label className="mb-1 block text-[10px] font-medium text-[#5F6368] dark:text-[#9AA0A6]">
                  Manual Tunnel URL Fallback (optional, if Kaggle queue is slow)
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="url"
                    value={manualTunnelUrl}
                    onChange={(e) => setManualTunnelUrl(e.target.value)}
                    placeholder="https://....trycloudflare.com/v1"
                    className="min-w-[200px] flex-1 rounded-xl border border-[#E3E3E3] bg-white px-3 py-1.5 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#1E1F20] sm:text-xs"
                  />
                  <button
                    type="button"
                    disabled={kaggleBusy}
                    onClick={() => void handleManualConnect()}
                    className="inline-flex items-center gap-1 rounded-full border border-[#E3E3E3] bg-white px-3 py-1.5 text-xs font-medium hover:bg-black/5 disabled:opacity-50 dark:border-[#3C4043] dark:bg-[#1E1F20] dark:hover:bg-white/5"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    <span>Connect Tunnel</span>
                  </button>
                </div>
              </div>
            </div>

            {/* TAB: Server-side Encrypted Provider Keys */}
            <div className={adminTab === 'keys' ? 'space-y-3' : 'hidden'}>
              <h3 className="text-xs font-semibold tracking-wider text-[#5F6368] uppercase dark:text-[#9AA0A6]">
                Server-Side API Keys (AES-GCM Encrypted in KV • Never Returned Plaintext)
              </h3>
              {(
                [
                  { id: 'gemini', label: 'Google Gemini API', placeholder: 'Update key (AIza... / AQ...)' },
                  { id: 'groq', label: 'Groq API (api.groq.com)', placeholder: 'Update key (gsk_...)' },
                  { id: 'nvidia', label: 'NVIDIA NIM API', placeholder: 'Update key (nvapi-...)' },
                  { id: 'grok', label: 'xAI Grok API', placeholder: 'Update key (xai-...)' },
                ] as const
              ).map((p) => {
                const status = config.providers[p.id];
                const test = testResults[p.id];
                return (
                  <div
                    key={p.id}
                    className="rounded-2xl border border-[#E3E3E3] p-3.5 dark:border-[#3C4043]"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-medium">{p.label}</span>
                        <span
                          className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            status.configured
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {status.configured ? `Configured (••••${status.last4})` : 'Not set'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void runTest(p.id)}
                        className="rounded-full bg-[#E8F0FE] px-3 py-1 text-xs font-medium text-[#0B57D0] dark:bg-[#282A2C] dark:text-[#A8C7FA]"
                      >
                        {test?.loading ? 'Testing...' : 'Test Connection'}
                      </button>
                    </div>
                    <input
                      type="password"
                      value={keyInputs[p.id]}
                      onChange={(e) => setKeyInputs({ ...keyInputs, [p.id]: e.target.value })}
                      placeholder={p.placeholder}
                      className="w-full rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-3 py-2 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
                    />
                    {test?.message && (
                      <p
                        className={`mt-1.5 flex items-center gap-1 text-xs ${
                          test.ok ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {test.ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {test.message}
                      </p>
                    )}
                  </div>
                );
              })}

              {/* Kaggle Dual-T4 Tunnel */}
              <div className="space-y-2 rounded-2xl border border-[#E3E3E3] p-3.5 dark:border-[#3C4043]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">Kaggle Dual-T4 Tunnel (HTTPS Only + SSRF Guard)</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDiscoverKaggle()}
                      className="inline-flex items-center gap-1 rounded-full border border-[#E3E3E3] px-3 py-1 text-xs font-medium hover:bg-black/5 dark:border-[#3C4043]"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>Discover /v1/models</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void runTest('kaggle')}
                      className="rounded-full bg-[#E8F0FE] px-3 py-1 text-xs font-medium text-[#0B57D0] dark:bg-[#282A2C] dark:text-[#A8C7FA]"
                    >
                      Test
                    </button>
                  </div>
                </div>
                <input
                  type="url"
                  value={config.kaggleBaseUrl}
                  onChange={(e) => setConfig({ ...config, kaggleBaseUrl: e.target.value })}
                  placeholder="https://....trycloudflare.com/v1"
                  className="w-full rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-3 py-2 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
                />
                <input
                  type="password"
                  value={kaggleKeyInput}
                  onChange={(e) => setKaggleKeyInput(e.target.value)}
                  placeholder="Tunnel Bearer Key (default: ollama)"
                  className="w-full rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-3 py-2 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
                />
              </div>
            </div>

            {/* TAB: Global Visible Models */}
            <div className={adminTab === 'models' ? 'space-y-4' : 'hidden'}>
              <h3 className="mb-2 text-xs font-semibold tracking-wider text-[#5F6368] uppercase dark:text-[#9AA0A6]">
                Global Admin-Hosted Models
              </h3>
              <div className="grid grid-cols-1 gap-1.5 rounded-2xl border border-[#E3E3E3] p-3 dark:border-[#3C4043] sm:grid-cols-2">
                {config.models.map((m) => (
                  <label
                    key={m.id}
                    className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 text-xs hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <input
                      type="checkbox"
                      checked={m.enabled}
                      onChange={() => toggleModel(m.id)}
                      className="h-4 w-4 accent-[#0B57D0] dark:accent-[#A8C7FA]"
                    />
                    <span className="truncate font-medium">{m.name}</span>
                    <span className="ml-auto text-[10px] text-[#5F6368] uppercase">{m.provider}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* TAB: Per-Email Approved Users, Multi-Admin Roles & Quotas */}
            <div className={adminTab === 'access' ? 'space-y-5' : 'hidden'}>
              {/* Super Admin Role Delegation */}
              <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                      Admins &amp; Signed-In Users
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      Open Google auto-login is enabled. Ensure Google Cloud Console{' '}
                      <strong>Audience</strong> is set to <strong>In production</strong> for new accounts.
                    </p>
                  </div>
                  <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent-text)]">
                    {isSuperAdmin ? 'Super Admin' : 'Delegated Admin'}
                  </span>
                </div>

                {!isSuperAdmin ? (
                  <p className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-muted)]">
                    Only the immutable Super Admin can view the full user directory or grant/revoke Admin roles.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="email"
                        value={newAdminEmail}
                        onChange={(e) => setNewAdminEmail(e.target.value)}
                        placeholder="colleague@gmail.com"
                        className="min-w-[200px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                      />
                      <button
                        type="button"
                        disabled={roleBusy || !newAdminEmail.trim()}
                        onClick={() => void handleGrantAdmin(newAdminEmail)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>Grant Admin</span>
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      {(directoryData?.users || []).map((u) => (
                        <div
                          key={u.email}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--accent-soft)] text-[11px] font-semibold text-[var(--accent-text)]">
                              {u.picture ? (
                                <img
                                  src={u.picture}
                                  referrerPolicy="no-referrer"
                                  alt={u.name}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                (u.name || u.email).charAt(0).toUpperCase()
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate font-medium text-[var(--text-primary)]">
                                {u.name}
                              </div>
                              <div className="truncate text-[10px] text-[var(--text-muted)]">
                                {u.email}
                                {u.lastSeenAt
                                  ? ` • Seen ${new Date(u.lastSeenAt).toLocaleDateString()}`
                                  : ''}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${
                                u.role === 'super_admin'
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                                  : u.role === 'admin'
                                    ? 'bg-emerald-500/15 text-emerald-500'
                                    : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                              }`}
                            >
                              {u.role === 'super_admin'
                                ? 'Super Admin'
                                : u.role === 'admin'
                                  ? 'Admin'
                                  : 'User'}
                            </span>
                            {u.role === 'super_admin' ? (
                              <span className="text-[10px] text-[var(--text-muted)]">Owner</span>
                            ) : u.role === 'admin' ? (
                              <button
                                type="button"
                                disabled={roleBusy}
                                onClick={() => void handleRevokeAdmin(u.email)}
                                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[10px] font-medium text-rose-500 hover:bg-rose-500/20 disabled:opacity-50"
                              >
                                Revoke
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={roleBusy}
                                onClick={() => void handleGrantAdmin(u.email)}
                                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[10px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                              >
                                Make Admin
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <div>
              <h3 className="mb-2 text-xs font-semibold tracking-wider text-[#5F6368] uppercase dark:text-[#9AA0A6]">
                Approved Users, Per-Email Models &amp; Daily Quotas
              </h3>
              <div className="space-y-3 rounded-2xl border border-[#E3E3E3] p-3.5 dark:border-[#3C4043]">
                <div className="flex flex-wrap gap-2">
                  <input
                    type="email"
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    placeholder="friend@gmail.com"
                    className="min-w-[180px] flex-1 rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-3 py-1.5 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
                  />
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={newUserQuota}
                    onChange={(e) => setNewUserQuota(Number(e.target.value) || 100)}
                    className="w-24 rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-3 py-1.5 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
                  />
                  <button
                    type="button"
                    onClick={addApprovedUser}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#0B57D0] px-3 py-1.5 text-xs font-medium text-white dark:bg-[#A8C7FA] dark:text-[#062E6F]"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Add User</span>
                  </button>
                </div>

                {config.approvedUsers.length === 0 ? (
                  <p className="text-xs text-[#5F6368] dark:text-[#9AA0A6]">
                    No additional approved emails yet. Other visitors automatically use their own
                    BYOK / Kaggle keys.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {config.approvedUsers.map((u) => (
                      <div
                        key={u.email}
                        className="rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] p-3 text-xs dark:border-[#3C4043] dark:bg-[#131314]"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="font-semibold">{u.email}</span>
                          <div className="flex flex-wrap items-center gap-2.5">
                            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
                              <input
                                type="checkbox"
                                checked={Boolean(u.allowKaggle)}
                                onChange={(e) =>
                                  setConfig({
                                    ...config,
                                    approvedUsers: config.approvedUsers.map((x) =>
                                      x.email === u.email
                                        ? { ...x, allowKaggle: e.target.checked }
                                        : x
                                    ),
                                  })
                                }
                                className="h-3.5 w-3.5 accent-[#0B57D0] dark:accent-[#A8C7FA]"
                              />
                              <span>Kaggle Uncensored</span>
                            </label>
                            <span className="text-[11px] text-[#5F6368]">Daily limit:</span>
                            <input
                              type="number"
                              min={1}
                              value={u.dailyLimit}
                              onChange={(e) =>
                                setConfig({
                                  ...config,
                                  approvedUsers: config.approvedUsers.map((x) =>
                                    x.email === u.email
                                      ? { ...x, dailyLimit: Number(e.target.value) || 100 }
                                      : x
                                  ),
                                })
                              }
                              className="w-16 rounded-lg border border-[#E3E3E3] bg-white px-2 py-0.5 text-xs dark:border-[#3C4043] dark:bg-[#1E1F20]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setConfig({
                                  ...config,
                                  approvedUsers: config.approvedUsers.filter(
                                    (x) => x.email !== u.email
                                  ),
                                })
                              }
                              className="rounded-full p-1 text-rose-500 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <p className="mb-1.5 text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
                          Allowed models (leave all unchecked to allow all enabled models):
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {config.models
                            .filter((m) => m.enabled)
                            .map((m) => {
                              const checked = u.allowedModels.includes(m.id);
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => toggleUserModel(u.email, m.id)}
                                  className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                                    checked
                                      ? 'border-[#0B57D0] bg-[#E8F0FE] text-[#0B57D0] dark:border-[#A8C7FA] dark:bg-[#282A2C] dark:text-[#A8C7FA]'
                                      : 'border-[#E3E3E3] text-[#5F6368] dark:border-[#3C4043] dark:text-[#9AA0A6]'
                                  }`}
                                >
                                  {checked ? '✓ ' : '+ '}
                                  {m.name}
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Provider Quota Caps */}
            {config.providerCaps && (
              <div>
                <h3 className="mb-2 text-xs font-semibold tracking-wider text-[#5F6368] uppercase dark:text-[#9AA0A6]">
                  Default Provider Quota Caps (Daily / Weekly / Monthly Requests)
                </h3>
                <div className="space-y-2 rounded-2xl border border-[#E3E3E3] p-3 dark:border-[#3C4043]">
                  {(['gemini', 'groq', 'nvidia', 'grok', 'kaggle'] as const).map((pid) => {
                    const cap = config.providerCaps?.[pid];
                    if (!cap) return null;
                    return (
                      <div
                        key={pid}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F8FAFD] px-3 py-2 text-xs dark:bg-[#131314]"
                      >
                        <span className="w-16 font-semibold uppercase">{pid}</span>
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="flex items-center gap-1">
                            <span className="text-[10px] text-[#5F6368]">Day:</span>
                            <input
                              type="number"
                              min={1}
                              value={cap.dailyRequests}
                              onChange={(e) =>
                                setConfig({
                                  ...config,
                                  providerCaps: {
                                    ...config.providerCaps,
                                    [pid]: {
                                      ...cap,
                                      dailyRequests: Number(e.target.value) || 100,
                                    },
                                  },
                                })
                              }
                              className="w-20 rounded-lg border border-[#E3E3E3] bg-white px-2 py-0.5 text-xs dark:border-[#3C4043] dark:bg-[#1E1F20]"
                            />
                          </label>
                          <label className="flex items-center gap-1">
                            <span className="text-[10px] text-[#5F6368]">Week:</span>
                            <input
                              type="number"
                              min={1}
                              value={cap.weeklyRequests}
                              onChange={(e) =>
                                setConfig({
                                  ...config,
                                  providerCaps: {
                                    ...config.providerCaps,
                                    [pid]: {
                                      ...cap,
                                      weeklyRequests: Number(e.target.value) || 1000,
                                    },
                                  },
                                })
                              }
                              className="w-20 rounded-lg border border-[#E3E3E3] bg-white px-2 py-0.5 text-xs dark:border-[#3C4043] dark:bg-[#1E1F20]"
                            />
                          </label>
                          <label className="flex items-center gap-1">
                            <span className="text-[10px] text-[#5F6368]">Month:</span>
                            <input
                              type="number"
                              min={1}
                              value={cap.monthlyRequests}
                              onChange={(e) =>
                                setConfig({
                                  ...config,
                                  providerCaps: {
                                    ...config.providerCaps,
                                    [pid]: {
                                      ...cap,
                                      monthlyRequests: Number(e.target.value) || 10000,
                                    },
                                  },
                                })
                              }
                              className="w-20 rounded-lg border border-[#E3E3E3] bg-white px-2 py-0.5 text-xs dark:border-[#3C4043] dark:bg-[#1E1F20]"
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Global System Prompt */}
            </div>
            <div className={adminTab === 'models' ? '' : 'hidden'}>
              <label className="mb-1 block text-xs font-semibold tracking-wider text-[#5F6368] uppercase dark:text-[#9AA0A6]">
                Global System Prompt
              </label>
              <textarea
                rows={2}
                value={config.globalSystemPrompt}
                onChange={(e) => setConfig({ ...config, globalSystemPrompt: e.target.value })}
                className="w-full rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-3 py-2 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-5 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{saving ? 'Saving...' : 'Save to Worker Vault'}</span>
              </button>
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
