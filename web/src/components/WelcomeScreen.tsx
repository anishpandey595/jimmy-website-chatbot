import { Cloud, Code2, Compass, Lightbulb, PenLine } from 'lucide-react';
import type { ComposerToolMode, UserProfile } from '../types';
import { JimmyLogo } from './JimmyLogo';

interface WelcomeScreenProps {
  profile?: UserProfile;
  onSelectPrompt: (prompt: string) => void;
  onSelectTool?: (mode: ComposerToolMode) => void;
  showDriveLoginCard?: boolean;
  isSigningIn?: boolean;
  onSignInGoogle?: () => void;
  onDismissDriveLogin?: () => void;
}

const STARTER_CARDS = [
  {
    icon: Code2,
    title: 'Code & Architecture',
    prompt: 'Write a TypeScript fetchWithRetry helper with exponential backoff and unit tests.',
  },
  {
    icon: Compass,
    title: 'Deep Reasoning',
    prompt: 'Explain the Gaussian integral with step-by-step LaTeX math and geometric intuition.',
  },
  {
    icon: Lightbulb,
    title: 'Compare & Decide',
    prompt: 'Compare a standard web app vs a Progressive Web App (PWA) for iOS and Android in a clean table.',
  },
  {
    icon: PenLine,
    title: 'Draft & Polish',
    prompt: 'Write a crisp, friendly product launch note introducing a new AI workspace feature.',
  },
];

export function WelcomeScreen({
  profile,
  onSelectPrompt,
  showDriveLoginCard = false,
  isSigningIn = false,
  onSignInGoogle,
  onDismissDriveLogin,
}: WelcomeScreenProps) {
  const firstName =
    profile?.mode === 'google' && profile.name
      ? profile.name.trim().split(/\s+/)[0]
      : null;

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6">
      <div className="w-full max-w-3xl">
        <div className="mb-8 text-center sm:mb-10">
          <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <JimmyLogo size={24} />
          </div>
          <h1 className="text-3xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-4xl">
            {firstName ? `What are we building, ${firstName}?` : 'What can I help you build?'}
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)] sm:text-[15px]">
            Ask anything, attach code or PDFs, or generate images and audio.
          </p>
        </div>

        {/* Optional Google Drive Sync Banner (Guest Mode) */}
        {showDriveLoginCard && onSignInGoogle && (
          <div className="mb-6 flex flex-col justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
                <Cloud className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-xs font-semibold text-[var(--text-primary)]">
                  Back up chats to Google Drive
                </h2>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  Sync securely to <code>Jimmy_AI_Backups</code> across devices, or stay local as Guest.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {onDismissDriveLogin && (
                <button
                  type="button"
                  onClick={onDismissDriveLogin}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  Dismiss
                </button>
              )}
              <button
                type="button"
                onClick={onSignInGoogle}
                disabled={isSigningIn}
                className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-[0.98] disabled:opacity-60"
              >
                <span>{isSigningIn ? 'Connecting...' : 'Sign in with Google'}</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {STARTER_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.title}
                type="button"
                onClick={() => onSelectPrompt(card.prompt)}
                className="group flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-left transition-all duration-150 hover:-translate-y-[1px] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] hover:shadow-sm active:scale-[0.985]"
              >
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-canvas)] text-[var(--text-secondary)] transition-colors group-hover:text-[var(--accent-text)]">
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    {card.title}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-[var(--text-muted)]">
                    {card.prompt}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
