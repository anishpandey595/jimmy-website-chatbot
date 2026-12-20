import {
  Cloud,
  Code2,
  Compass,
  FileSearch,
  FileText,
  Image as ImageIcon,
  Lightbulb,
  PenLine,
  Volume2,
} from 'lucide-react';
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
    title: 'Write clean code',
    prompt: 'Write a TypeScript fetchWithRetry helper with exponential backoff and explain how it works.',
    color: 'text-blue-500 dark:text-[#A8C7FA]',
  },
  {
    icon: Compass,
    title: 'LaTeX & Reasoning',
    prompt: 'Explain the Gaussian integral with step-by-step LaTeX math and intuition.',
    color: 'text-purple-500 dark:text-[#C58AF9]',
  },
  {
    icon: Lightbulb,
    title: 'Compare & Decide',
    prompt: 'Compare a standard web app vs a Progressive Web App (PWA) for iOS and Android in a clean table.',
    color: 'text-amber-500 dark:text-[#FDD663]',
  },
  {
    icon: PenLine,
    title: 'Draft & Polish',
    prompt: 'Help me write a concise, friendly product launch announcement for my new app.',
    color: 'text-rose-500 dark:text-[#F28B82]',
  },
];

export function WelcomeScreen({
  profile,
  onSelectPrompt,
  onSelectTool,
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
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-8 sm:px-6">
      <div className="w-full max-w-3xl">
        <div className="mb-8 sm:mb-10">
          <div className="mb-4 inline-flex items-center gap-2.5 rounded-full border border-[#E3E3E3] bg-[#F0F4F9] px-3.5 py-1.5 text-xs font-medium text-[#444746] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#C4C7C5]">
            <JimmyLogo size={16} />
            <span>AskJimmy • Privacy-First &amp; Multimodal</span>
          </div>
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
            <span className="jimmy-gradient-text">
              {firstName ? `Hello, ${firstName}` : "Hello, I'm Jimmy"}
            </span>
          </h1>
          <p className="mt-2 text-xl font-normal text-[#5F6368] dark:text-[#8E918F] sm:text-2xl">
            How can I help you create today?
          </p>
        </div>

        {/* Quick-Action Creation Chips */}
        <div className="mb-6 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onSelectTool?.('image')}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E3E3E3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] transition-colors hover:bg-[#E8F0FE] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#E3E3E3] dark:hover:bg-[#282A2C]"
          >
            <ImageIcon className="h-3.5 w-3.5 text-blue-500 dark:text-[#A8C7FA]" />
            <span>Create Image</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectTool?.('pdf')}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E3E3E3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] transition-colors hover:bg-rose-500/10 dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#E3E3E3]"
          >
            <FileText className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />
            <span>Create PDF</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectTool?.('audio')}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E3E3E3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] transition-colors hover:bg-emerald-500/10 dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#E3E3E3]"
          >
            <Volume2 className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
            <span>Create Audio</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onSelectPrompt('Analyze the file I attach and summarize key findings, metrics, and action items.')
            }
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E3E3E3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] transition-colors hover:bg-amber-500/10 dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#E3E3E3]"
          >
            <FileSearch className="h-3.5 w-3.5 text-amber-500 dark:text-amber-300" />
            <span>Analyze File</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onSelectPrompt('Write clean, production-ready TypeScript code with unit tests for: ')
            }
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E3E3E3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] transition-colors hover:bg-purple-500/10 dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#E3E3E3]"
          >
            <Code2 className="h-3.5 w-3.5 text-purple-500 dark:text-[#C58AF9]" />
            <span>Write Code</span>
          </button>
        </div>

        {/* Optional Google Drive Sync Banner (Guest Mode) */}
        {showDriveLoginCard && onSignInGoogle && (
          <div className="mb-6 flex flex-col justify-between gap-3 rounded-2xl border border-[#0B57D0]/25 bg-[#E8F0FE]/70 p-4 dark:border-[#A8C7FA]/25 dark:bg-[#1E1F20] sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0B57D0]/15 text-[#0B57D0] dark:bg-[#A8C7FA]/15 dark:text-[#A8C7FA]">
                <Cloud className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                  Sync your chats &amp; folders with Google Drive
                </h2>
                <p className="mt-0.5 text-xs text-[#5F6368] dark:text-[#9AA0A6]">
                  Sign in with Google to back up to <code>Jimmy_AI_Backups</code> in your own
                  Drive, or continue as Guest in local browser storage.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {onDismissDriveLogin && (
                <button
                  type="button"
                  onClick={onDismissDriveLogin}
                  className="rounded-full px-3 py-1.5 text-xs font-medium text-[#5F6368] hover:bg-black/5 dark:text-[#9AA0A6] dark:hover:bg-white/5"
                >
                  Dismiss
                </button>
              )}
              <button
                type="button"
                onClick={onSignInGoogle}
                disabled={isSigningIn}
                className="inline-flex items-center gap-2 rounded-full bg-[#0B57D0] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0842A0] disabled:opacity-60 dark:bg-[#A8C7FA] dark:text-[#062E6F] dark:hover:bg-[#8AB4F8]"
              >
                <span>{isSigningIn ? 'Connecting...' : 'Sign in with Google'}</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STARTER_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.title}
                type="button"
                onClick={() => onSelectPrompt(card.prompt)}
                className="group flex flex-col justify-between rounded-2xl border border-[#E3E3E3] bg-[#F0F4F9]/70 p-4 text-left transition-all hover:bg-[#E8F0FE] active:scale-[0.98] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:hover:bg-[#282A2C]"
              >
                <p className="line-clamp-3 text-sm leading-relaxed text-[#1F1F1F] dark:text-[#E3E3E3]">
                  {card.prompt}
                </p>
                <div className="mt-4 flex items-center justify-between">
                  <span className="text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6]">
                    {card.title}
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-xs transition-transform group-hover:scale-105 dark:bg-[#131314]">
                    <Icon className={`h-4 w-4 ${card.color}`} />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
