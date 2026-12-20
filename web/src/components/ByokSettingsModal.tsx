import { useEffect, useState } from 'react';
import { Check, Cloud, Eye, EyeOff, HelpCircle, KeyRound, RefreshCw, Save, Server, Trash2, X } from 'lucide-react';
import { fetchByokKaggleModels } from '../services/ai';
import type { ByokSettings, ThemeMode } from '../types';
import { KaggleGuideModal } from './KaggleGuideModal';

interface ByokSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: ByokSettings;
  onUpdateSettings: (next: ByokSettings) => void;
  theme: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
  onClearChats: () => void;
  onSyncDrive: () => void;
  onRestoreDrive: () => void;
  isApprovedUser: boolean;
}

export function ByokSettingsModal({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  theme,
  onChangeTheme,
  onClearChats,
  onSyncDrive,
  onRestoreDrive,
  isApprovedUser,
}: ByokSettingsModalProps) {
  const [showKeys, setShowKeys] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [kaggleStatus, setKaggleStatus] = useState('');
  const [fetchingKaggle, setFetchingKaggle] = useState(false);
  const [showKaggleGuide, setShowKaggleGuide] = useState(false);
  const [draft, setDraft] = useState<ByokSettings>(settings);
  const [savedBadge, setSavedBadge] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setDraft(settings);
      setSavedBadge(false);
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleSaveAndApply = () => {
    const trimmedKeys = {
      gemini: draft.keys.gemini.trim(),
      groq: draft.keys.groq.trim(),
      nvidia: draft.keys.nvidia.trim(),
      grok: draft.keys.grok.trim(),
      openrouter: draft.keys.openrouter.trim(),
    };
    const next: ByokSettings = {
      ...draft,
      keys: trimmedKeys,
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
      const models = await fetchByokKaggleModels(
        draft.kaggleTunnelUrl,
        draft.kaggleTunnelApiKey
      );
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

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-xs sm:items-center sm:p-4">
      <div className="jimmy-scroll max-h-[90dvh] w-full overflow-y-auto rounded-t-3xl border border-[#E3E3E3] bg-white p-5 shadow-2xl dark:border-[#3C4043] dark:bg-[#1E1F20] sm:max-w-lg sm:rounded-3xl sm:p-6">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
            My API Keys &amp; Models (BYOK)
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-full p-2 text-[#5F6368] hover:bg-black/5 dark:text-[#9AA0A6] dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 text-sm">
          {isApprovedUser && (
            <label className="flex cursor-pointer items-center justify-between rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] px-4 py-3 dark:border-[#3C4043] dark:bg-[#131314]">
              <div>
                <div className="font-medium">Use my personal BYOK keys</div>
                <div className="text-xs text-[#5F6368] dark:text-[#9AA0A6]">
                  Switch between Admin-hosted models and your own keys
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
                className="h-4 w-4 accent-[#0B57D0] dark:accent-[#A8C7FA]"
              />
            </label>
          )}

          {/* Personal API Keys */}
          <div className="space-y-2.5 rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] p-4 dark:border-[#3C4043] dark:bg-[#131314]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-medium">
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
                  <label
                    htmlFor={`byok-key-${item.k}`}
                    className="text-xs font-medium text-[#444746] dark:text-[#C4C7C5]"
                  >
                    {item.label}
                  </label>
                  {draft.keys[item.k].trim() && (
                    <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      Configured
                    </span>
                  )}
                </div>
                <input
                  id={`byok-key-${item.k}`}
                  type={showKeys ? 'text' : 'password'}
                  value={draft.keys[item.k]}
                  onChange={(e) => {
                    setSavedBadge(false);
                    setDraft({
                      ...draft,
                      keys: { ...draft.keys, [item.k]: e.target.value },
                    });
                  }}
                  placeholder={item.placeholder}
                  className="w-full rounded-xl border border-[#E3E3E3] bg-white px-3 py-2 text-[16px] outline-none focus:border-[#0B57D0] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:focus:border-[#A8C7FA] sm:text-xs"
                />
              </div>
            ))}
          </div>

          {/* Personal Kaggle Dual-T4 Uncensored Tunnel */}
          <div className="space-y-2.5 rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] p-4 dark:border-[#3C4043] dark:bg-[#131314]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium">
                <Server className="h-4 w-4 text-purple-500 dark:text-[#C58AF9]" />
                <span>Personal Kaggle / Ollama Tunnel</span>
                <button
                  type="button"
                  onClick={() => setShowKaggleGuide(true)}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E3E3E3] bg-white px-2 py-0.5 text-[11px] font-medium text-[#0B57D0] hover:bg-[#E8F0FE] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#A8C7FA] dark:hover:bg-[#282A2C]"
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
              className="w-full rounded-xl border border-[#E3E3E3] bg-white px-3 py-2 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#1E1F20] sm:text-xs"
            />
            <input
              type={showKeys ? 'text' : 'password'}
              value={draft.kaggleTunnelApiKey}
              onChange={(e) => {
                setSavedBadge(false);
                setDraft({ ...draft, kaggleTunnelApiKey: e.target.value });
              }}
              placeholder="Bearer token (default: ollama)"
              className="w-full rounded-xl border border-[#E3E3E3] bg-white px-3 py-2 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#1E1F20] sm:text-xs"
            />
            {kaggleStatus && (
              <p className="text-xs text-[#0B57D0] dark:text-[#A8C7FA]">{kaggleStatus}</p>
            )}
          </div>

          {/* Custom System Prompt */}
          <div>
            <label className="mb-1 block text-xs font-semibold tracking-wider text-[#5F6368] uppercase dark:text-[#9AA0A6]">
              Personal System Prompt
            </label>
            <textarea
              rows={2}
              value={draft.customSystemPrompt}
              onChange={(e) => {
                setSavedBadge(false);
                setDraft({ ...draft, customSystemPrompt: e.target.value });
              }}
              className="w-full rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-3 py-2 text-[16px] outline-none dark:border-[#3C4043] dark:bg-[#131314] sm:text-xs"
            />
          </div>

          {/* Theme & Drive */}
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
                className={`rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                  theme === mode.id
                    ? 'border-[#0B57D0] bg-[#E8F0FE] text-[#0B57D0] dark:border-[#A8C7FA] dark:bg-[#282A2C] dark:text-[#A8C7FA]'
                    : 'border-[#E3E3E3] text-[#444746] hover:bg-black/5 dark:border-[#3C4043] dark:text-[#C4C7C5]'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onSyncDrive}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#0B57D0] py-2 text-xs font-medium text-white hover:bg-[#0842A0] dark:bg-[#A8C7FA] dark:text-[#062E6F]"
            >
              <Cloud className="h-3.5 w-3.5" />
              <span>Backup to Drive</span>
            </button>
            <button
              type="button"
              onClick={onRestoreDrive}
              className="flex-1 rounded-full border border-[#E3E3E3] py-2 text-xs font-medium hover:bg-black/5 dark:border-[#3C4043]"
            >
              Restore from Drive
            </button>
          </div>

          {/* Behavior Toggles */}
          <div className="space-y-2">
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#E3E3E3] px-3.5 py-2.5 dark:border-[#3C4043]">
              <span>Send on Enter (Desktop)</span>
              <input
                type="checkbox"
                checked={draft.sendOnEnter}
                onChange={(e) => {
                  const next = { ...draft, sendOnEnter: e.target.checked };
                  setDraft(next);
                  onUpdateSettings(next);
                }}
                className="h-4 w-4 accent-[#0B57D0] dark:accent-[#A8C7FA]"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#E3E3E3] px-3.5 py-2.5 dark:border-[#3C4043]">
              <span>Auto-read Jimmy&apos;s replies aloud</span>
              <input
                type="checkbox"
                checked={draft.autoSpeak}
                onChange={(e) => {
                  const next = { ...draft, autoSpeak: e.target.checked };
                  setDraft(next);
                  onUpdateSettings(next);
                }}
                className="h-4 w-4 accent-[#0B57D0] dark:accent-[#A8C7FA]"
              />
            </label>
          </div>

          {/* Save & Apply + Clear Local Data */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E3E3E3] pt-4 dark:border-[#3C4043]">
            {confirmClear ? (
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-xs text-rose-500">Delete all local chats &amp; folders?</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="rounded-full px-3 py-1.5 text-xs hover:bg-black/5"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClearChats();
                      setConfirmClear(false);
                      onClose();
                    }}
                    className="rounded-full bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white"
                  >
                    Confirm
                  </button>
                </div>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear all local chats &amp; folders</span>
                </button>

                <div className="flex items-center gap-2">
                  {savedBadge && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <Check className="h-3.5 w-3.5" />
                      <span>Saved âœ“</span>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleSaveAndApply}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] px-4 py-2 text-xs font-medium text-white hover:bg-[#0842A0] dark:bg-[#A8C7FA] dark:text-[#062E6F]"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>Save &amp; Apply Keys</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <KaggleGuideModal
        isOpen={showKaggleGuide}
        onClose={() => setShowKaggleGuide(false)}
      />
    </div>
  );
}
