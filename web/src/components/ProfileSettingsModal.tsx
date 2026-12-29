import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  CloudDownload,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  HelpCircle,
  KeyRound,
  LogOut,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldAlert,
  Trash2,
  Upload,
  User,
  Volume2,
  X,
} from 'lucide-react';
import { fetchByokKaggleModels } from '../services/ai';
import { canConfirmDriveReset } from '../services/accountStorage';
import { getAuthSyncBadge } from '../services/authSyncState';
import { getStorageStats, type StorageStats } from '../services/db';
import { getUserInitial, resolveAvatarUrl } from '../services/uiHelpers';
import {
  disconnectUserKaggle,
  generateUserKaggleCell,
  rotateUserKaggleToken,
} from '../services/workerApi';
import {
  clampTtsSpeed,
  getVoiceById,
  speakMessage,
  stopAllSpeech,
  TTS_VOICE_CATALOG,
  type TtsEngineKind,
  type TtsRegion,
  type TtsSettings,
} from '../services/tts';
import type {
  AuthSyncStatus,
  ByokSettings,
  DriveBackupPayload,
  ThemeMode,
  UserKagglePreset,
  UserKaggleStatusResponse,
  UserProfile,
} from '../types';
import { KaggleGuideModal } from './KaggleGuideModal';

export type ProfileSettingsTab = 'profile' | 'voice' | 'keys' | 'kaggle' | 'sync';

const DEFAULT_USER_KAGGLE_PRESETS: UserKagglePreset[] = [
  {
    id: 'qwen38-27b',
    modelId: 'huihui_ai/Qwen3.8-abliterated:27b',
    label: 'Qwen 3.8 27B Abliterated',
    summary: 'Deep Analysis, Coding, Vision & Uncensored Reasoning (32K Context)',
    contextLength: '32768',
    accelerator: 'GPU T4 x2',
    requireDualT4: true,
    badges: ['Reasoning', 'Code', 'Vision', 'Uncensored'],
  },
  {
    id: 'qwen3-coder-30b',
    modelId: 'huihui_ai/qwen3-coder-abliterated:30b',
    label: 'Qwen3-Coder 30B-A3B Abliterated',
    summary: 'Fast Pure Uncensored MoE Coding, Direct Answers (32K Context)',
    contextLength: '32768',
    accelerator: 'GPU T4 x2',
    requireDualT4: true,
    badges: ['Fast', 'Code', 'Uncensored'],
  },
  {
    id: 'fast-14b',
    modelId: 'hf.co/mradermacher/Qwen2.5-14B-Instruct-abliterated-v2-GGUF:Q4_K_M',
    label: 'Qwen2.5-14B Abliterated v2',
    summary: 'Lighter Single-T4 General Uncensored (16K Context)',
    contextLength: '16384',
    accelerator: 'GPU T4',
    requireDualT4: false,
    badges: ['Fast', 'Uncensored'],
  },
];

interface ProfileSettingsModalProps {
  isOpen: boolean;
  initialTab?: ProfileSettingsTab;
  onClose: () => void;
  profile: UserProfile;
  googleToken?: string | null;
  authSyncStatus: AuthSyncStatus;
  syncError: string | null;
  lastSyncedAt: number | null;
  isAdmin: boolean;
  isApprovedUser: boolean;
  settings: ByokSettings;
  onUpdateSettings: (next: ByokSettings) => void;
  userKaggleStatus?: UserKaggleStatusResponse | null;
  onRefreshUserKaggleStatus?: () => Promise<unknown>;
  ttsSettings: TtsSettings;
  onUpdateTtsSettings: (next: TtsSettings) => void;
  activeTtsEngine: TtsEngineKind;
  theme: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
  onSignInGoogle: () => void;
  onSignOut: () => void;
  onSyncDrive: () => void;
  onRestoreDrive: () => void;
  onClearChats: () => void;
  onResetDriveBackup?: () => Promise<{ ok: boolean; message: string }>;
  activeScope?: string;
  onExportJsonBackup: () => DriveBackupPayload;
  onImportJsonBackup: (payload: DriveBackupPayload) => void;
}

export function ProfileSettingsModal({
  isOpen,
  initialTab = 'profile',
  onClose,
  profile,
  googleToken,
  authSyncStatus,
  syncError,
  lastSyncedAt,
  isAdmin,
  isApprovedUser,
  settings,
  onUpdateSettings,
  userKaggleStatus,
  onRefreshUserKaggleStatus,
  ttsSettings,
  onUpdateTtsSettings,
  activeTtsEngine,
  theme,
  onChangeTheme,
  onSignInGoogle,
  onSignOut,
  onSyncDrive,
  onRestoreDrive,
  onClearChats,
  onResetDriveBackup,
  activeScope,
  onExportJsonBackup,
  onImportJsonBackup,
}: ProfileSettingsModalProps) {
  const [tab, setTab] = useState<ProfileSettingsTab>(initialTab);
  const [voiceRegion, setVoiceRegion] = useState<TtsRegion>('indian');
  const [testingVoiceId, setTestingVoiceId] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

  const [showKeys, setShowKeys] = useState(false);
  const [draft, setDraft] = useState<ByokSettings>(settings);
  const [savedBadge, setSavedBadge] = useState(false);
  const [kaggleStatus, setKaggleStatus] = useState('');
  const [fetchingKaggle, setFetchingKaggle] = useState(false);
  const [showKaggleGuide, setShowKaggleGuide] = useState(false);
  const [selectedUserPreset, setSelectedUserPreset] = useState('qwen38-27b');
  const [customUserModel, setCustomUserModel] = useState('');
  const [userCellBusy, setUserCellBusy] = useState(false);
  const [userCellCopied, setUserCellCopied] = useState(false);
  const [userTokenHint, setUserTokenHint] = useState('');
  const [userKaggleMsg, setUserKaggleMsg] = useState('');
  const [userKaggleErr, setUserKaggleErr] = useState('');
  const [userActionBusy, setUserActionBusy] = useState(false);

  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDriveReset, setConfirmDriveReset] = useState(false);
  const [driveResetText, setDriveResetText] = useState('');
  const [driveResetBusy, setDriveResetBusy] = useState(false);
  const [driveResetFeedback, setDriveResetFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setDraft(settings);
      setSavedBadge(false);
      setImgError(false);
      setImportStatus(null);
      setConfirmDriveReset(false);
      setDriveResetText('');
      setDriveResetFeedback(null);
      setVoiceRegion(getVoiceById(ttsSettings.voiceId).region);
      void getStorageStats(activeScope).then(setStorageStats);
    }
  }, [isOpen, initialTab, settings, ttsSettings.voiceId, activeScope]);

  if (!isOpen) return null;

  const badge = getAuthSyncBadge(authSyncStatus);
  const isGoogle = profile.mode === 'google';
  const avatarUrl = resolveAvatarUrl(profile.picture);
  const activeModeLabel = isAdmin
    ? 'Admin Hosted'
    : isApprovedUser && !settings.useByokMode
      ? 'Hosted'
      : isGoogle
        ? 'BYOK + Drive'
        : 'Guest (Local Only)';

  const handleSaveKeys = () => {
    const next: ByokSettings = {
      ...draft,
      keys: {
        gemini: draft.keys.gemini.trim(),
        groq: draft.keys.groq.trim(),
        nvidia: draft.keys.nvidia.trim(),
        grok: draft.keys.grok.trim(),
        openrouter: draft.keys.openrouter.trim(),
      },
      kaggleTunnelUrl: draft.kaggleTunnelUrl.trim(),
      kaggleTunnelApiKey: draft.kaggleTunnelApiKey.trim(),
    };
    setDraft(next);
    onUpdateSettings(next);
    setSavedBadge(true);
    setTimeout(() => setSavedBadge(false), 3000);
  };

  const handleFetchKaggle = async () => {
    setFetchingKaggle(true);
    setKaggleStatus('');
    try {
      const models = await fetchByokKaggleModels(draft.kaggleTunnelUrl, draft.kaggleTunnelApiKey);
      const next: ByokSettings = {
        ...draft,
        useByokMode: true,
        kaggleModels: models,
        selectedModelId: models[0]?.id || draft.selectedModelId,
      };
      setDraft(next);
      onUpdateSettings(next);
      setKaggleStatus(`Loaded ${models.length} model(s) from your tunnel!`);
    } catch (err) {
      setKaggleStatus(err instanceof Error ? err.message : 'Failed to fetch /v1/models');
    } finally {
      setFetchingKaggle(false);
    }
  };

  const handleTestVoice = (voiceId: string) => {
    if (testingVoiceId === voiceId) {
      stopAllSpeech();
      setTestingVoiceId(null);
      return;
    }
    const voice = getVoiceById(voiceId);
    const sample =
      voice.id.startsWith('in-hi')
        ? 'Namaste! Main Jimmy hoon, aapka AI assistant. Kaise madad kar sakta hoon?'
        : voice.region === 'indian'
          ? 'Hello! I am AskJimmy, your natural Indian English AI assistant.'
          : 'Hello! I am AskJimmy, ready to help you create and explore.';
    setTestingVoiceId(voiceId);
    void speakMessage(
      sample,
      { ...ttsSettings, voiceId },
      {
        onEnd: () => setTestingVoiceId(null),
      },
      settings.keys.gemini
    );
  };

  const handleExportJson = () => {
    const payload = onExportJsonBackup();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `askjimmy-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportJson = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as DriveBackupPayload;
      if (!parsed || !Array.isArray(parsed.chats) || !Array.isArray(parsed.folders)) {
        setImportStatus('Invalid backup JSON format.');
        return;
      }
      onImportJsonBackup(parsed);
      setImportStatus(`Imported ${parsed.chats.length} chat(s) and ${parsed.folders.length} folder(s).`);
      void getStorageStats(activeScope).then(setStorageStats);
    } catch {
      setImportStatus('Could not parse JSON backup file.');
    }
  };

  const handleCopyUserAutoConnectCell = async () => {
    if (!googleToken) {
      setUserKaggleErr('Sign in with Google to use Auto-Connect (or use Manual Tunnel URL below).');
      return;
    }
    setUserCellBusy(true);
    setUserKaggleErr('');
    setUserKaggleMsg('');
    try {
      const res = await generateUserKaggleCell(googleToken, {
        presetId: selectedUserPreset === '__custom__' ? undefined : selectedUserPreset,
        customModelId: selectedUserPreset === '__custom__' ? customUserModel.trim() : undefined,
      });
      await navigator.clipboard.writeText(res.script);
      setUserTokenHint(res.tokenHint);
      setUserCellCopied(true);
      setTimeout(() => setUserCellCopied(false), 3000);
      setUserKaggleMsg(
        `Copied personal Auto-Connect cell for ${res.modelId} (${res.contextLength} ctx). Paste into a PRIVATE Kaggle notebook, select ${res.requireDualT4 ? 'GPU T4 x2' : 'GPU T4'} + Internet On, and click Run All.`
      );
      await onRefreshUserKaggleStatus?.();
    } catch (err) {
      setUserKaggleErr(err instanceof Error ? err.message : 'Failed to generate cell.');
    } finally {
      setUserCellBusy(false);
    }
  };

  const handleRotateUserToken = async () => {
    if (!googleToken) return;
    setUserActionBusy(true);
    setUserKaggleErr('');
    setUserKaggleMsg('');
    try {
      const res = await rotateUserKaggleToken(googleToken);
      setUserTokenHint(res.tokenHint);
      setUserKaggleMsg('Token rotated! Any previous Kaggle notebook cell is now revoked.');
      await onRefreshUserKaggleStatus?.();
    } catch (err) {
      setUserKaggleErr(err instanceof Error ? err.message : 'Failed to rotate token.');
    } finally {
      setUserActionBusy(false);
    }
  };

  const handleDisconnectUserKaggle = async () => {
    if (!googleToken) return;
    setUserActionBusy(true);
    setUserKaggleErr('');
    setUserKaggleMsg('');
    try {
      await disconnectUserKaggle(googleToken);
      setUserKaggleMsg('Personal Kaggle tunnel disconnected.');
      await onRefreshUserKaggleStatus?.();
    } catch (err) {
      setUserKaggleErr(err instanceof Error ? err.message : 'Failed to disconnect.');
    } finally {
      setUserActionBusy(false);
    }
  };

  const userPresets =
    userKaggleStatus?.presets && userKaggleStatus.presets.length > 0
      ? userKaggleStatus.presets
      : DEFAULT_USER_KAGGLE_PRESETS;

  const tabs: Array<{ id: ProfileSettingsTab; label: string; icon: typeof User }> = [
    { id: 'profile', label: 'Profile', icon: User },
    { id: 'kaggle', label: 'My Kaggle GPU', icon: Cpu },
    { id: 'voice', label: 'Voice & Speech', icon: Volume2 },
    { id: 'keys', label: 'API Keys', icon: KeyRound },
    { id: 'sync', label: 'Cloud Sync', icon: Cloud },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4">
      <div className="flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-2xl sm:max-w-3xl sm:rounded-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Settings &amp; Account
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Clean Modular Sidebar (desktop) / Tab Strip (mobile) — ready for Update 2 tabs */}
        <div className="flex flex-1 flex-col overflow-hidden sm:flex-row">
          <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2 sm:w-48 sm:flex-col sm:border-r sm:border-b-0 sm:p-3">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>

        {/* Tab Body */}
        <div className="jimmy-scroll flex-1 overflow-y-auto p-5 text-sm">
          {/* TAB 1: Profile & Account */}
          {tab === 'profile' && (
            <div className="space-y-5">
              <div className="flex items-center gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
                <div
                  className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] text-lg font-semibold text-[var(--accent-text)]"
                >
                  {isGoogle && avatarUrl && !imgError ? (
                    <img
                      src={avatarUrl}
                      referrerPolicy="no-referrer"
                      onError={() => setImgError(true)}
                      alt={profile.name}
                      className="h-full w-full object-cover"
                    />
                  ) : isGoogle ? (
                    <span>{getUserInitial(profile.name, profile.email)}</span>
                  ) : (
                    <User className="h-6 w-6 text-[var(--text-muted)]" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    {isGoogle ? profile.name : 'Guest Mode'}
                  </div>
                  <div className="truncate text-xs text-[var(--text-muted)]">
                    {isGoogle ? profile.email || 'Google Account' : 'Local browser storage only'}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent-text)]">
                      {activeModeLabel}
                    </span>
                    <span className="rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                      {badge.label}
                    </span>
                  </div>
                </div>
              </div>

              {/* Theme Picker */}
              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#5F6368] dark:text-[#9AA0A6]">
                  Appearance
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'dark', label: 'Night Mode' },
                      { id: 'light', label: 'Day Mode' },
                      { id: 'system', label: 'System' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => onChangeTheme(mode.id)}
                      className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                        theme === mode.id
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                          : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              {isGoogle ? (
                <button
                  type="button"
                  onClick={() => {
                    onSignOut();
                    onClose();
                  }}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-400"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Sign Out</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onSignInGoogle}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  <Cloud className="h-4 w-4" />
                  <span>Sign in with Google</span>
                </button>
              )}
            </div>
          )}

          {/* TAB: My Kaggle GPU (Personal Auto-Connect + Manual Fallback) */}
          {tab === 'kaggle' && (
            <div className="space-y-4">
              {/* Mode 1 — Auto-Connect Notebook */}
              <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                      Mode 1 — Personal Auto-Connect Notebook (Recommended)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      Strictly isolated to your account • Zero heartbeat bloat
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
                        userKaggleStatus?.connected
                          ? 'bg-emerald-500/15 text-emerald-500'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          userKaggleStatus?.connected ? 'bg-emerald-500' : 'bg-slate-400'
                        }`}
                      />
                      {userKaggleStatus?.connected ? 'Online' : 'Offline'}
                    </span>
                    {googleToken && (
                      <button
                        type="button"
                        onClick={() => void onRefreshUserKaggleStatus?.()}
                        title="Refresh personal GPU status"
                        className="rounded-lg border border-[var(--border-subtle)] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {userKaggleStatus?.connected && userKaggleStatus.tunnelUrl && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-[11px]">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--text-primary)]">
                        {userKaggleStatus.activeModel || userKaggleStatus.models[0] || 'Personal GPU'}
                      </div>
                      <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                        {userKaggleStatus.tunnelUrl}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={userActionBusy}
                      onClick={() => void handleDisconnectUserKaggle()}
                      className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-500 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      Disconnect
                    </button>
                  </div>
                )}

                {!isGoogle ? (
                  <p className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                    Sign in with Google to generate your personal Auto-Connect Kaggle cell, or use
                    Manual Tunnel URL below.
                  </p>
                ) : (
                  <>
                    <div>
                      <label className="mb-1 block text-[10px] font-medium tracking-wider text-[var(--text-muted)] uppercase">
                        Select Model Preset
                      </label>
                      <select
                        value={selectedUserPreset}
                        onChange={(e) => setSelectedUserPreset(e.target.value)}
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                      >
                        {userPresets.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label} — {p.accelerator} ({p.contextLength === '32768' ? '32K' : '16K'} ctx)
                          </option>
                        ))}
                        <option value="__custom__">Custom Ollama / Hugging Face Model ID...</option>
                      </select>
                      {selectedUserPreset === '__custom__' && (
                        <input
                          type="text"
                          value={customUserModel}
                          onChange={(e) => setCustomUserModel(e.target.value)}
                          placeholder="huihui_ai/Qwen3.8-abliterated:27b"
                          className="mt-2 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                        />
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={userCellBusy || (selectedUserPreset === '__custom__' && !customUserModel.trim())}
                      onClick={() => void handleCopyUserAutoConnectCell()}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>
                        {userCellBusy
                          ? 'Generating Personal Cell...'
                          : userCellCopied
                            ? 'Copied My Auto-Connect Kaggle Cell!'
                            : 'Copy My Auto-Connect Kaggle Cell'}
                      </span>
                    </button>

                    <ol className="list-decimal space-y-1 pl-4 text-[11px] text-[var(--text-secondary)]">
                      <li>Create a new <strong>Private</strong> Kaggle Notebook.</li>
                      <li>
                        Set Accelerator to <code>GPU T4 x2</code> + Internet <code>On</code> (never{' '}
                        <code>TPU v5e-8</code>).
                      </li>
                      <li>Paste the cell &amp; click <strong>Run All</strong> — your model auto-appears in Model Selector!</li>
                    </ol>

                    {userKaggleErr && (
                      <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
                        {userKaggleErr}
                      </p>
                    )}
                    {userKaggleMsg && (
                      <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-600 dark:text-emerald-400">
                        {userKaggleMsg}
                      </p>
                    )}

                    {/* Security & Token Rotation Card */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-[11px]">
                      <div className="flex items-start gap-2 text-amber-800 dark:text-amber-200">
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <div>
                          <div className="font-medium">Keep your Kaggle notebook Private</div>
                          <div className="text-[10px] opacity-80">
                            {userTokenHint
                              ? `Token: ${userTokenHint}`
                              : userKaggleStatus?.hasPairingToken
                                ? 'Personal pairing token active'
                                : 'Token created when you copy your cell'}
                          </div>
                        </div>
                      </div>
                      {userKaggleStatus?.hasPairingToken && (
                        <button
                          type="button"
                          disabled={userActionBusy}
                          onClick={() => void handleRotateUserToken()}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-500/10 disabled:opacity-50 dark:text-amber-300"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Regenerate Token</span>
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Mode 2 — Manual Tunnel URL Fallback (works in Guest mode too) */}
              <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                    <Server className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                    <span>Mode 2 — Manual Tunnel URL</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowKaggleGuide(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[10px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      <HelpCircle className="h-3 w-3" />
                      <span>Guide</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleFetchKaggle()}
                      disabled={fetchingKaggle || !draft.kaggleTunnelUrl.trim()}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-text)] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${fetchingKaggle ? 'animate-spin' : ''}`} />
                      <span>Fetch Models</span>
                    </button>
                  </div>
                </div>
                <input
                  type="url"
                  value={draft.kaggleTunnelUrl}
                  onChange={(e) => {
                    setSavedBadge(false);
                    setDraft({ ...draft, kaggleTunnelUrl: e.target.value });
                  }}
                  placeholder="https://....trycloudflare.com/v1"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
                {kaggleStatus && (
                  <p className="text-[11px] text-[var(--accent-text)]">{kaggleStatus}</p>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Voice & Speech */}
          {tab === 'voice' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] px-4 py-3 dark:border-[#3C4043] dark:bg-[#131314]">
                <div>
                  <div className="text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    Active Speech Engine
                  </div>
                  <div className="text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
                    Cloud Neural (Gemini / Groq) with automatic Browser Natural fallback
                  </div>
                </div>
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  {activeTtsEngine === 'cloud-neural' ? 'Cloud Neural' : 'Browser Natural'}
                </span>
              </div>

              {/* Indian / Foreign Toggle */}
              <div className="flex gap-2">
                {(['indian', 'foreign'] as const).map((reg) => (
                  <button
                    key={reg}
                    type="button"
                    onClick={() => setVoiceRegion(reg)}
                    className={`flex-1 rounded-xl border py-2 text-xs font-medium capitalize transition-colors ${
                      voiceRegion === reg
                        ? 'border-[#0B57D0] bg-[#E8F0FE] text-[#0B57D0] dark:border-[#A8C7FA] dark:bg-[#282A2C] dark:text-[#A8C7FA]'
                        : 'border-[#E3E3E3] text-[#444746] dark:border-[#3C4043] dark:text-[#C4C7C5]'
                    }`}
                  >
                    {reg === 'indian' ? 'Indian Voices' : 'Foreign Voices'}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {TTS_VOICE_CATALOG.filter((v) => v.region === voiceRegion).map((voice) => {
                  const selected = ttsSettings.voiceId === voice.id;
                  return (
                    <div
                      key={voice.id}
                      onClick={() => onUpdateTtsSettings({ ...ttsSettings, voiceId: voice.id })}
                      className={`cursor-pointer rounded-2xl border p-3 transition-colors ${
                        selected
                          ? 'border-[#0B57D0] bg-[#E8F0FE]/70 dark:border-[#A8C7FA] dark:bg-[#282A2C]'
                          : 'border-[#E3E3E3] hover:bg-black/5 dark:border-[#3C4043] dark:hover:bg-white/5'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                            {voice.label}
                          </div>
                          <div className="text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
                            {voice.subtitle} • {voice.lang}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleTestVoice(voice.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-[#E3E3E3] bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-black/5 dark:border-[#3C4043] dark:bg-[#131314]"
                        >
                          <Play className="h-3 w-3" />
                          <span>{testingVoiceId === voice.id ? 'Stop' : 'Test Voice'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Speed Slider */}
              <div className="rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] p-3.5 dark:border-[#3C4043] dark:bg-[#131314]">
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium">Speech Speed</span>
                  <span className="font-mono text-[#0B57D0] dark:text-[#A8C7FA]">
                    {ttsSettings.speed.toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={0.75}
                  max={1.5}
                  step={0.05}
                  value={ttsSettings.speed}
                  onChange={(e) =>
                    onUpdateTtsSettings({
                      ...ttsSettings,
                      speed: clampTtsSpeed(Number(e.target.value)),
                    })
                  }
                  className="w-full accent-indigo-500"
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-2xl border border-[#E3E3E3] px-4 py-3 dark:border-[#3C4043]">
                <div>
                  <div className="text-xs font-medium">Auto-Read replies aloud</div>
                  <div className="text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
                    Automatically play Jimmy&apos;s responses when finished
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={ttsSettings.autoRead}
                  onChange={(e) =>
                    onUpdateTtsSettings({ ...ttsSettings, autoRead: e.target.checked })
                  }
                  className="h-4 w-4 accent-indigo-500"
                />
              </label>
            </div>
          )}

          {/* TAB 3: API Keys & Kaggle (BYOK) */}
          {tab === 'keys' && (
            <div className="space-y-4">
              {isApprovedUser && (
                <label className="flex cursor-pointer items-center justify-between rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] px-4 py-3 dark:border-[#3C4043] dark:bg-[#131314]">
                  <div>
                    <div className="font-medium">Use my personal BYOK keys</div>
                    <div className="text-xs text-[#5F6368] dark:text-[#9AA0A6]">
                      Switch between Hosted models and your personal provider keys
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.useByokMode}
                    onChange={(e) => {
                      const next = { ...draft, useByokMode: e.target.checked };
                      setDraft(next);
                      onUpdateSettings(next);
                    }}
                    className="h-4 w-4 accent-indigo-500"
                  />
                </label>
              )}

              <div className="space-y-2.5 rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] p-4 dark:border-[#3C4043] dark:bg-[#131314]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-medium">
                    <KeyRound className="h-4 w-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
                    <span>Personal Provider Keys (Browser Only — Never Uploaded to Drive)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowKeys((s) => !s)}
                    className="inline-flex items-center gap-1 text-xs text-[#0B57D0] dark:text-[#A8C7FA]"
                  >
                    {showKeys ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    <span>{showKeys ? 'Hide' : 'Show'}</span>
                  </button>
                </div>

                {(
                  [
                    { k: 'gemini', label: 'Google Gemini', placeholder: 'AIza...' },
                    { k: 'groq', label: 'Groq', placeholder: 'gsk_...' },
                    { k: 'nvidia', label: 'NVIDIA NIM', placeholder: 'nvapi-...' },
                    { k: 'grok', label: 'xAI Grok', placeholder: 'xai-...' },
                    { k: 'openrouter', label: 'OpenRouter', placeholder: 'sk-or-...' },
                  ] as const
                ).map((item) => (
                  <div key={item.k} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-[#444746] dark:text-[#C4C7C5]">
                        {item.label}
                      </label>
                      {draft.keys[item.k].trim() && (
                        <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          Configured
                        </span>
                      )}
                    </div>
                    <input
                      type={showKeys ? 'text' : 'password'}
                      value={draft.keys[item.k]}
                      onChange={(e) => {
                        setSavedBadge(false);
                        setDraft({ ...draft, keys: { ...draft.keys, [item.k]: e.target.value } });
                      }}
                      placeholder={item.placeholder}
                      className="w-full rounded-xl border border-[#E3E3E3] bg-white px-3 py-2 text-xs outline-none focus:border-[#0B57D0] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:focus:border-[#A8C7FA]"
                    />
                  </div>
                ))}
              </div>

              {/* Kaggle Tunnel */}
              <div className="space-y-2.5 rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] p-4 dark:border-[#3C4043] dark:bg-[#131314]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium">
                    <Server className="h-4 w-4 text-purple-500 dark:text-[#C58AF9]" />
                    <span>Personal Kaggle / Ollama Tunnel</span>
                    <button
                      type="button"
                      onClick={() => setShowKaggleGuide(true)}
                      className="inline-flex items-center gap-1 rounded-full border border-[#E3E3E3] bg-white px-2 py-0.5 text-[11px] font-medium text-[#0B57D0] hover:bg-[#E8F0FE] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#A8C7FA]"
                    >
                      <HelpCircle className="h-3 w-3" />
                      <span>How to run on Kaggle (?)</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleFetchKaggle()}
                    disabled={fetchingKaggle || !draft.kaggleTunnelUrl.trim()}
                    className="inline-flex items-center gap-1 rounded-full bg-[#E8F0FE] px-3 py-1 text-xs font-medium text-[#0B57D0] disabled:opacity-50 dark:bg-[#282A2C] dark:text-[#A8C7FA]"
                  >
                    <RefreshCw className={`h-3 w-3 ${fetchingKaggle ? 'animate-spin' : ''}`} />
                    <span>Fetch Models</span>
                  </button>
                </div>
                <input
                  type="url"
                  value={draft.kaggleTunnelUrl}
                  onChange={(e) => {
                    setSavedBadge(false);
                    setDraft({ ...draft, kaggleTunnelUrl: e.target.value });
                  }}
                  placeholder="https://....trycloudflare.com/v1 or https://....ngrok-free.app/v1"
                  className="w-full rounded-xl border border-[#E3E3E3] bg-white px-3 py-2 text-xs outline-none dark:border-[#3C4043] dark:bg-[#1E1F20]"
                />
                <input
                  type={showKeys ? 'text' : 'password'}
                  value={draft.kaggleTunnelApiKey}
                  onChange={(e) => {
                    setSavedBadge(false);
                    setDraft({ ...draft, kaggleTunnelApiKey: e.target.value });
                  }}
                  placeholder="Bearer token (default: ollama)"
                  className="w-full rounded-xl border border-[#E3E3E3] bg-white px-3 py-2 text-xs outline-none dark:border-[#3C4043] dark:bg-[#1E1F20]"
                />
                {kaggleStatus && (
                  <p className="text-xs text-[#0B57D0] dark:text-[#A8C7FA]">{kaggleStatus}</p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2">
                {savedBadge && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    <Check className="h-3.5 w-3.5" />
                    Saved ✓
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleSaveKeys}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-5 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>Save &amp; Apply Keys</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 4: Cloud Sync & Data */}
          {tab === 'sync' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] p-4 dark:border-[#3C4043] dark:bg-[#131314]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Google Drive Sync Status</span>
                  <span className="rounded-full border border-[#E3E3E3] px-2.5 py-0.5 text-[11px] font-medium dark:border-[#3C4043]">
                    {badge.label}
                  </span>
                </div>
                {lastSyncedAt && (
                  <p className="mt-1 text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
                    Last synced: {new Date(lastSyncedAt).toLocaleString()}
                  </p>
                )}
                {syncError && (
                  <p className="mt-2 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
                    {syncError}
                  </p>
                )}
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={onSyncDrive}
                    disabled={!isGoogle || authSyncStatus === 'authenticated_syncing'}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <Cloud className="h-3.5 w-3.5" />
                    <span>Sync Now</span>
                  </button>
                  <button
                    type="button"
                    onClick={onRestoreDrive}
                    disabled={!isGoogle || authSyncStatus === 'authenticated_syncing'}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[#E3E3E3] py-2 text-xs font-medium hover:bg-black/5 disabled:opacity-50 dark:border-[#3C4043]"
                  >
                    <CloudDownload className="h-3.5 w-3.5" />
                    <span>Restore</span>
                  </button>
                </div>
              </div>

              {/* Local IndexedDB Stats */}
              <div className="rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] p-4 dark:border-[#3C4043] dark:bg-[#131314]">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold">
                  <HardDrive className="h-4 w-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  <span>Local IndexedDB Storage</span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-xl border border-[#E3E3E3] bg-white p-2 dark:border-[#3C4043] dark:bg-[#1E1F20]">
                    <div className="font-semibold">{storageStats?.chatCount ?? 0}</div>
                    <div className="text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">Chats</div>
                  </div>
                  <div className="rounded-xl border border-[#E3E3E3] bg-white p-2 dark:border-[#3C4043] dark:bg-[#1E1F20]">
                    <div className="font-semibold">{storageStats?.mediaCount ?? 0}</div>
                    <div className="text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">Media Blobs</div>
                  </div>
                  <div className="rounded-xl border border-[#E3E3E3] bg-white p-2 dark:border-[#3C4043] dark:bg-[#1E1F20]">
                    <div className="font-semibold">
                      {((storageStats?.approxBytes ?? 0) / 1024).toFixed(1)} KB
                    </div>
                    <div className="text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">Local Size</div>
                  </div>
                </div>
              </div>

              {/* JSON Backup Export / Import */}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[#E3E3E3] py-2 text-xs font-medium hover:bg-black/5 dark:border-[#3C4043]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export JSON Backup</span>
                </button>
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[#E3E3E3] py-2 text-xs font-medium hover:bg-black/5 dark:border-[#3C4043]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Import JSON Backup</span>
                </button>
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    void handleImportJson(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>
              {importStatus && (
                <p className="text-xs text-[#0B57D0] dark:text-[#A8C7FA]">{importStatus}</p>
              )}

              {/* Clear Chats & Reset My Drive Backup */}
              <div className="space-y-3 border-t border-[#E3E3E3] pt-3 dark:border-[#3C4043]">
                {confirmClear ? (
                  <div className="flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs">
                    <span className="text-rose-600 dark:text-rose-300">Delete all chats &amp; folders?</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmClear(false)}
                        className="rounded-full px-2.5 py-1 hover:bg-black/5"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClearChats();
                          setConfirmClear(false);
                        }}
                        className="rounded-full bg-rose-600 px-3 py-1 font-medium text-white"
                      >
                        Confirm
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 hover:underline dark:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Clear all chats &amp; folders</span>
                  </button>
                )}

                {isGoogle && profile.email && onResetDriveBackup && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3">
                    {!confirmDriveReset ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                            Clear All Chats &amp; Reset My Drive Backup
                          </div>
                          <div className="text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
                            Wipes local chats and resets Google Drive backup for{' '}
                            <span className="font-mono font-medium">{profile.email}</span> only.
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDriveReset(true);
                            setDriveResetText('');
                            setDriveResetFeedback(null);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Reset My Drive Backup</span>
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2.5 text-xs">
                        <div className="font-medium text-rose-600 dark:text-rose-300">
                          Type <code className="rounded bg-rose-500/15 px-1.5 py-0.5 font-mono">DELETE</code>{' '}
                          to wipe chats and reset Google Drive backup for{' '}
                          <span className="font-mono underline">{profile.email}</span> only:
                        </div>
                        <input
                          type="text"
                          value={driveResetText}
                          onChange={(e) => setDriveResetText(e.target.value)}
                          placeholder="Type DELETE to confirm"
                          className="w-full rounded-lg border border-rose-500/40 bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-rose-500"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={driveResetBusy}
                            onClick={() => {
                              setConfirmDriveReset(false);
                              setDriveResetText('');
                            }}
                            className="rounded-lg px-3 py-1.5 text-xs hover:bg-black/5 dark:hover:bg-white/5"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={
                              driveResetBusy ||
                              !canConfirmDriveReset({
                                typedText: driveResetText,
                                expectedEmail: profile.email,
                                authenticatedEmail: profile.email,
                              })
                            }
                            onClick={async () => {
                              setDriveResetBusy(true);
                              setDriveResetFeedback(null);
                              try {
                                const res = await onResetDriveBackup();
                                setDriveResetFeedback(res);
                                if (res.ok) {
                                  setConfirmDriveReset(false);
                                  setDriveResetText('');
                                  void getStorageStats(activeScope).then(setStorageStats);
                                }
                              } finally {
                                setDriveResetBusy(false);
                              }
                            }}
                            className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-40"
                          >
                            {driveResetBusy ? 'Resetting...' : `Wipe ${profile.email}`}
                          </button>
                        </div>
                      </div>
                    )}
                    {driveResetFeedback && (
                      <p
                        className={`mt-2 rounded-lg px-2.5 py-1.5 text-[11px] ${
                          driveResetFeedback.ok
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {driveResetFeedback.message}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        </div>
      </div>

      <KaggleGuideModal isOpen={showKaggleGuide} onClose={() => setShowKaggleGuide(false)} />
    </div>
  );
}
