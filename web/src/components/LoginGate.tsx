import { Cloud, Cpu, Lock, Sparkles } from 'lucide-react';
import { JimmyLogo } from './JimmyLogo';

interface LoginGateProps {
  onContinueWithGoogle: () => void;
  onContinueAsGuest: () => void;
  isLoading?: boolean;
  errorMessage?: string | null;
}

const CAPABILITY_PILLS = [
  { icon: Lock, label: 'Zero-Server Privacy' },
  { icon: Cpu, label: 'Multi-Model + Kaggle GPU BYOK' },
  { icon: Sparkles, label: 'Image / PDF / Audio Creation' },
  { icon: Cloud, label: 'Seamless Drive Sync' },
];

export function LoginGate({
  onContinueWithGoogle,
  onContinueAsGuest,
  isLoading = false,
  errorMessage,
}: LoginGateProps) {
  return (
    <div className="flex min-h-dvh w-full items-center justify-center bg-[#F8FAFD] px-4 py-10 text-[#1F1F1F] dark:bg-[#131314] dark:text-[#E3E3E3]">
      <div className="w-full max-w-lg rounded-3xl border border-[#E3E3E3] bg-white p-7 shadow-2xl dark:border-[#3C4043] dark:bg-[#1E1F20] sm:p-9">
        <div className="flex flex-col items-center text-center">
          <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#E8F0FE] to-[#F3E8FD] shadow-sm dark:from-[#282A2C] dark:to-[#1E1F20]">
            <JimmyLogo size={38} />
          </div>

          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            <span className="jimmy-gradient-text">AskJimmy</span>
          </h1>
          <p className="mt-2 max-w-sm text-sm leading-relaxed text-[#5F6368] dark:text-[#9AA0A6]">
            Your private, multimodal AI workspace with cloud Drive sync, voice synthesis, and
            built-in creation tools.
          </p>

          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {CAPABILITY_PILLS.map((pill) => {
              const Icon = pill.icon;
              return (
                <span
                  key={pill.label}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E3E3E3] bg-[#F8FAFD] px-3 py-1.5 text-xs font-medium text-[#444746] dark:border-[#3C4043] dark:bg-[#131314] dark:text-[#C4C7C5]"
                >
                  <Icon className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  <span>{pill.label}</span>
                </span>
              );
            })}
          </div>

          {errorMessage && (
            <div className="mt-5 w-full rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-300">
              {errorMessage}
            </div>
          )}

          <div className="mt-7 w-full space-y-3">
            <button
              type="button"
              onClick={onContinueWithGoogle}
              disabled={isLoading}
              className="flex w-full items-center justify-center gap-2.5 rounded-full bg-[#0B57D0] px-5 py-3 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#0842A0] disabled:opacity-60 dark:bg-[#A8C7FA] dark:text-[#062E6F] dark:hover:bg-[#8AB4F8]"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
                />
              </svg>
              <span>{isLoading ? 'Connecting...' : 'Continue with Google'}</span>
            </button>

            <button
              type="button"
              onClick={onContinueAsGuest}
              disabled={isLoading}
              className="w-full rounded-full border border-[#E3E3E3] px-5 py-2.5 text-sm font-medium text-[#444746] transition-colors hover:bg-black/5 disabled:opacity-60 dark:border-[#3C4043] dark:text-[#C4C7C5] dark:hover:bg-white/5"
            >
              Continue as Guest (Local Only)
            </button>
          </div>

          <p className="mt-5 text-[11px] leading-relaxed text-[#5F6368] dark:text-[#8E918F]">
            BYOK API keys stay strictly in your browser and are never uploaded to Google Drive.
          </p>
        </div>
      </div>
    </div>
  );
}
