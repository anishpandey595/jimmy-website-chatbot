import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import {
  discoverAdminKaggleModels,
  fetchAdminConfig,
  saveAdminConfig,
  testAdminProvider,
} from '../services/workerApi';
import type {
  ApprovedUserRule,
  ModelDefinition,
  ProviderId,
  WorkerAdminConfigResponse,
} from '../types';

interface AdminPanelModalProps {
  isOpen: boolean;
  onClose: () => void;
  googleToken: string | null;
  isAdmin: boolean;
  onConfigSaved: () => void;
}

export function AdminPanelModal({
  isOpen,
  onClose,
  googleToken,
  isAdmin,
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

  useEffect(() => {
    if (!isOpen || !isAdmin || !googleToken) return;
    setLoading(true);
    setError('');
    fetchAdminConfig(googleToken)
      .then((data) => setConfig(data))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load admin config'))
      .finally(() => setLoading(false));
  }, [isOpen, isAdmin, googleToken]);

  if (!isOpen || !isAdmin) return null;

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
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-center sm:p-4">
      <div className="jimmy-scroll max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl border border-[#E3E3E3] bg-white p-5 shadow-2xl dark:border-[#3C4043] dark:bg-[#1E1F20] sm:max-w-3xl sm:rounded-3xl sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-[#0B57D0] dark:text-[#A8C7FA]" />
            <h2 className="text-lg font-semibold">Admin Panel • Cloudflare Worker Vault</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Admin Panel"
            className="rounded-full p-2 text-[#5F6368] hover:bg-black/5 dark:text-[#9AA0A6] dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {loading && <p className="py-8 text-center text-sm text-[#5F6368]">Loading Worker config...</p>}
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
            {/* Server-side Encrypted Provider Keys */}
            <div className="space-y-3">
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

            {/* Global Visible Models */}
            <div>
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

            {/* Per-Email Approved Users & Quotas */}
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
                          <div className="flex items-center gap-2">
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
            <div>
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

            <div className="flex justify-end gap-2 border-t border-[#E3E3E3] pt-4 dark:border-[#3C4043]">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full px-4 py-2 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] px-5 py-2 text-xs font-medium text-white hover:bg-[#0842A0] disabled:opacity-60 dark:bg-[#A8C7FA] dark:text-[#062E6F]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{saving ? 'Saving...' : 'Save to Worker Vault'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
