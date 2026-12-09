import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  Cloud,
  Cpu,
  KeyRound,
  Menu,
  Moon,
  PanelLeftOpen,
  Square,
  SquarePen,
  Sun,
  WifiOff,
} from 'lucide-react';
import { AccountMenu } from './components/AccountMenu';
import { AdminPanelModal } from './components/AdminPanelModal';
import { ByokSettingsModal } from './components/ByokSettingsModal';
import { ChatMessage } from './components/ChatMessage';
import { Composer } from './components/Composer';
import { JimmyLogo } from './components/JimmyLogo';
import { ModelSelector } from './components/ModelSelector';
import { Sidebar } from './components/Sidebar';
import { UsageBar } from './components/UsageBar';
import { WelcomeScreen } from './components/WelcomeScreen';
import { useAppState } from './hooks/useAppState';
import { useTheme } from './hooks/useTheme';
import { streamChatResponse } from './services/ai';
import { fetchKaggleStatus, fetchUsage, stopKaggleGpu } from './services/workerApi';
import {
  GOOGLE_CLIENT_ID,
  type Attachment,
  type KaggleGpuStatusResponse,
  type Message,
  type ProviderUsageSnapshot,
} from './types';

export function App() {
  const {
    chats,
    folders,
    activeChat,
    activeChatId,
    setActiveChatId,
    googleToken,
    sessionExpired,
    workerUser,
    availableModels,
    byokSettings,
    setByokSettings,
    userProfile,
    syncStatus,
    syncError,
    lastSyncedAt,
    startNewChat,
    ensureChatAndAddMessage,
    updateMessage,
    replaceMessagesFrom,
    renameChat,
    moveChatToFolder,
    togglePinChat,
    deleteChat,
    clearAllChats,
    createFolder,
    renameFolder,
    toggleFolderCollapsed,
    deleteFolder,
    handleSignInGoogle,
    handleSignOut,
    handleSyncToDrive,
    handleRestoreFromDrive,
    refreshWorkerUser,
    generateId,
  } = useAppState();

  const { theme, setTheme, resolvedDark, toggleTheme } = useTheme();

  const isAdmin = workerUser?.role === 'admin';
  const isApproved = Boolean(workerUser?.approved);

  const [sidebarDesktopOpen, setSidebarDesktopOpen] = useState(true);
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);
  const [byokOpen, setByokOpen] = useState(false);
  const [driveCardDismissed, setDriveCardDismissed] = useState(false);
  const [adminOpen, setAdminOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname === '/admin' || window.location.hash === '#/admin';
  });

  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const [streamingStatus, setStreamingStatus] = useState<string | null>(null);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [usageByProvider, setUsageByProvider] = useState<Record<string, ProviderUsageSnapshot>>({});
  const [lastTurnTokens, setLastTurnTokens] = useState<number>(0);
  const [kaggleStatus, setKaggleStatus] = useState<KaggleGpuStatusResponse | null>(null);
  const [stoppingKaggle, setStoppingKaggle] = useState(false);
  const prevKaggleStateRef = useRef<string | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onHashChange = () => {
      if (window.location.hash === '#/admin' || window.location.pathname === '/admin') {
        setAdminOpen(true);
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  const activeModel =
    availableModels.find((m) => m.id === byokSettings.selectedModelId) ||
    availableModels.find((m) => m.id === workerUser?.defaultModelId) ||
    availableModels[0];

  useEffect(() => {
    if (!googleToken || !isApproved) {
      setUsageByProvider({});
      return;
    }
    fetchUsage(googleToken)
      .then((res) => setUsageByProvider(res.providers || {}))
      .catch(() => {});
  }, [googleToken, isApproved]);

  const hasKaggleModel = availableModels.some((m) => m.provider === 'kaggle');

  useEffect(() => {
    if (!isAdmin || !googleToken) {
      setKaggleStatus(null);
      prevKaggleStateRef.current = null;
      return;
    }
    let cancelled = false;
    const poll = () => {
      fetchKaggleStatus(googleToken)
        .then((st) => {
          if (cancelled) return;
          setKaggleStatus(st);
          const transitioned =
            prevKaggleStateRef.current !== null && prevKaggleStateRef.current !== st.state;
          const missingOnlineModel =
            st.state === 'online' &&
            (!hasKaggleModel ||
              (Boolean(st.activeModel) && !availableModels.some((m) => m.id === st.activeModel)));
          if (
            (transitioned && (st.state === 'online' || st.state === 'offline')) ||
            missingOnlineModel
          ) {
            void refreshWorkerUser();
          }
          prevKaggleStateRef.current = st.state;
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isAdmin, googleToken, hasKaggleModel, availableModels, refreshWorkerUser]);

  const contextTokens = useMemo(() => {
    if (!activeChat) return 0;
    const totalChars = activeChat.messages.reduce(
      (sum, m) => sum + (m.content?.length || 0) + (m.reasoning?.length || 0),
      0
    );
    return Math.ceil(totalChars / 4);
  }, [activeChat]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 90;
    autoScrollRef.current = nearBottom;
    setShowScrollBottom(!nearBottom && el.scrollHeight > el.clientHeight + 100);
  };

  useEffect(() => {
    if (autoScrollRef.current) {
      scrollToBottom('auto');
    }
  }, [activeChat?.messages.length, streamingMsgId, scrollToBottom]);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgId(null);
  }, []);

  const speakText = useCallback(
    (msgId: string, text: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      if (speakingMsgId === msgId) {
        stopSpeaking();
        return;
      }
      window.speechSynthesis.cancel();
      const plain = text
        .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
        .replace(/[#*_`>~$-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!plain) return;
      const utterance = new SpeechSynthesisUtterance(plain);
      utterance.onend = () => setSpeakingMsgId(null);
      utterance.onerror = () => setSpeakingMsgId(null);
      setSpeakingMsgId(msgId);
      window.speechSynthesis.speak(utterance);
    },
    [speakingMsgId, stopSpeaking]
  );

  const runAssistantStream = useCallback(
    async (chatId: string, history: Message[], assistantMsgId: string) => {
      if (!activeModel) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStreamingMsgId(assistantMsgId);
      setStreamingStatus(
        activeModel.provider === 'kaggle' ? 'Warming up GPU VRAM (~10-15s)...' : null
      );
      autoScrollRef.current = true;

      const sysPrompt =
        workerUser?.globalSystemPrompt ||
        'You are Jimmy, a helpful, accurate, and concise AI assistant.';

      await streamChatResponse(
        activeModel,
        history,
        googleToken,
        sysPrompt,
        byokSettings,
        controller.signal,
        {
          onStatus: (status) => {
            setStreamingStatus(status);
          },
          onChunk: (fullText, reasoning) => {
            setStreamingStatus(null);
            updateMessage(chatId, assistantMsgId, (m) => ({
              ...m,
              content: fullText,
              reasoning,
            }));
            if (autoScrollRef.current) scrollToBottom('auto');
          },
          onDone: (fullText, reasoning, meta) => {
            setStreamingStatus(null);
            updateMessage(chatId, assistantMsgId, (m) => ({
              ...m,
              content: fullText,
              reasoning,
            }));
            if (meta?.rateLimits) {
              setUsageByProvider((prev) => ({
                ...prev,
                [meta.rateLimits.provider]: meta.rateLimits,
              }));
            }
            if (meta?.usage?.totalTokens) {
              setLastTurnTokens(meta.usage.totalTokens);
            }
            setStreamingMsgId(null);
            if (byokSettings.autoSpeak && fullText) {
              speakText(assistantMsgId, fullText);
            }
          },
          onError: (err) => {
            setStreamingStatus(null);
            updateMessage(chatId, assistantMsgId, (m) => ({
              ...m,
              content: err.message,
              isError: true,
            }));
            setStreamingMsgId(null);
          },
        }
      );
    },
    [
      activeModel,
      byokSettings,
      googleToken,
      scrollToBottom,
      speakText,
      updateMessage,
      workerUser?.globalSystemPrompt,
    ]
  );

  const handleSend = useCallback(
    (text: string, attachments: Attachment[]) => {
      stopSpeaking();
      const userMsg: Message = {
        id: generateId(),
        role: 'user',
        content: text,
        attachments: attachments.length > 0 ? attachments : undefined,
        createdAt: Date.now(),
      };
      const assistantMsg: Message = {
        id: generateId(),
        role: 'assistant',
        content: '',
        createdAt: Date.now(),
        modelId: activeModel?.id,
      };

      const targetChatId = ensureChatAndAddMessage(userMsg, activeChatId);
      ensureChatAndAddMessage(assistantMsg, targetChatId);

      const currentHistory = activeChat ? [...activeChat.messages, userMsg] : [userMsg];
      void runAssistantStream(targetChatId, currentHistory, assistantMsg.id);
    },
    [
      activeChat,
      activeChatId,
      activeModel?.id,
      ensureChatAndAddMessage,
      generateId,
      runAssistantStream,
      stopSpeaking,
    ]
  );

  const handleStop = () => {
    abortRef.current?.abort();
    setStreamingMsgId(null);
  };

  const handleRegenerate = useCallback(
    (assistantMsgId: string) => {
      if (!activeChat || streamingMsgId) return;
      const idx = activeChat.messages.findIndex((m) => m.id === assistantMsgId);
      if (idx <= 0) return;

      const historyUpToUser = activeChat.messages.slice(0, idx);
      const newAssistantMsg: Message = {
        id: generateId(),
        role: 'assistant',
        content: '',
        createdAt: Date.now(),
        modelId: activeModel?.id,
      };

      replaceMessagesFrom(activeChat.id, assistantMsgId, [newAssistantMsg]);
      void runAssistantStream(activeChat.id, historyUpToUser, newAssistantMsg.id);
    },
    [
      activeChat,
      activeModel?.id,
      generateId,
      replaceMessagesFrom,
      runAssistantStream,
      streamingMsgId,
    ]
  );

  const handleEditUserMessage = useCallback(
    (userMsgId: string, newContent: string) => {
      if (!activeChat || streamingMsgId) return;
      const idx = activeChat.messages.findIndex((m) => m.id === userMsgId);
      if (idx === -1) return;

      const oldMsg = activeChat.messages[idx];
      const updatedUserMsg: Message = { ...oldMsg, content: newContent };
      const newAssistantMsg: Message = {
        id: generateId(),
        role: 'assistant',
        content: '',
        createdAt: Date.now(),
        modelId: activeModel?.id,
      };

      const history = [...activeChat.messages.slice(0, idx), updatedUserMsg];
      replaceMessagesFrom(activeChat.id, userMsgId, [updatedUserMsg, newAssistantMsg]);
      void runAssistantStream(activeChat.id, history, newAssistantMsg.id);
    },
    [
      activeChat,
      activeModel?.id,
      generateId,
      replaceMessagesFrom,
      runAssistantStream,
      streamingMsgId,
    ]
  );

  const isSidebarOpen =
    typeof window !== 'undefined' && window.innerWidth >= 768
      ? sidebarDesktopOpen
      : sidebarMobileOpen;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-white text-[#1F1F1F] dark:bg-[#131314] dark:text-[#E3E3E3]">
      <Sidebar
        chats={chats}
        folders={folders}
        activeChatId={activeChatId}
        isOpen={isSidebarOpen}
        onCloseMobile={() => setSidebarMobileOpen(false)}
        onCollapseDesktop={() => setSidebarDesktopOpen(false)}
        onSelectChat={(id) => {
          stopSpeaking();
          setActiveChatId(id);
        }}
        onNewChat={(folderId) => {
          stopSpeaking();
          startNewChat(folderId ?? null);
        }}
        onRenameChat={renameChat}
        onMoveChatToFolder={moveChatToFolder}
        onTogglePinChat={togglePinChat}
        onDeleteChat={deleteChat}
        onCreateFolder={createFolder}
        onRenameFolder={renameFolder}
        onToggleFolderCollapsed={toggleFolderCollapsed}
        onDeleteFolder={deleteFolder}
        onOpenUserSettings={() => setByokOpen(true)}
        onOpenAdminPanel={() => setAdminOpen(true)}
        isAdmin={isAdmin}
        resolvedDark={resolvedDark}
        onToggleTheme={toggleTheme}
        syncStatus={syncStatus}
        syncError={syncError}
        sessionExpired={sessionExpired}
        lastSyncedAt={lastSyncedAt}
        hasDriveClientId={Boolean(GOOGLE_CLIENT_ID)}
        onSyncDrive={() => void handleSyncToDrive()}
        onRestoreDrive={() => void handleRestoreFromDrive()}
        onReconnectGoogle={() => void handleSignInGoogle()}
      />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-x-hidden">
        {/* Top Bar */}
        <header
          className="flex shrink-0 items-center justify-between gap-2 px-3 py-2.5 sm:px-5"
          style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}
        >
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setSidebarMobileOpen(true)}
              aria-label="Open menu"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[#444746] hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10 md:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            {!sidebarDesktopOpen && (
              <button
                type="button"
                onClick={() => setSidebarDesktopOpen(true)}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="hidden h-10 w-10 items-center justify-center rounded-full text-[#444746] hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10 md:inline-flex"
              >
                <PanelLeftOpen className="h-5 w-5" />
              </button>
            )}

            <div className="flex items-center gap-2 px-1">
              <JimmyLogo size={22} />
              <span className="hidden text-lg font-medium tracking-tight sm:inline">Jimmy</span>
            </div>

            <ModelSelector
              models={availableModels}
              selectedModelId={activeModel?.id || ''}
              onSelectModel={(modelId) =>
                setByokSettings((prev) => ({ ...prev, selectedModelId: modelId }))
              }
            />
          </div>

          <div className="flex items-center gap-1.5">
            {isAdmin && kaggleStatus && kaggleStatus.state !== 'offline' && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[#E3E3E3] bg-[#F8FAFD] px-2.5 py-1 text-[11px] font-medium dark:border-[#3C4043] dark:bg-[#1E1F20]">
                <Cpu
                  className={`h-3.5 w-3.5 ${
                    kaggleStatus.state === 'online'
                      ? 'text-emerald-500'
                      : kaggleStatus.state === 'starting'
                        ? 'animate-pulse text-amber-500'
                        : 'animate-pulse text-rose-500'
                  }`}
                />
                <span className="hidden sm:inline">
                  {kaggleStatus.state === 'online'
                    ? kaggleStatus.gpuTier === 'dual-t4' ||
                      kaggleStatus.acceleratorTier === 'dual-t4' ||
                      kaggleStatus.notebookSlug === 'notebookcb51bda80e' ||
                      kaggleStatus.activeModel?.includes('32B')
                      ? 'GPU Online • 32B Dual-T4'
                      : 'GPU Online • 14B T4'
                    : kaggleStatus.state === 'starting'
                      ? kaggleStatus.stage || 'GPU Starting'
                      : 'Stopping'}
                </span>
                {kaggleStatus.state !== 'stopping' && (
                  <button
                    type="button"
                    disabled={stoppingKaggle}
                    onClick={() => {
                      if (!googleToken) return;
                      setStoppingKaggle(true);
                      stopKaggleGpu(googleToken)
                        .then((st) => setKaggleStatus(st))
                        .catch(() => {})
                        .finally(() => setStoppingKaggle(false));
                    }}
                    title="1-click Stop Kaggle GPU"
                    className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    <Square className="h-2.5 w-2.5" />
                    <span>Stop</span>
                  </button>
                )}
              </div>
            )}

            {sessionExpired && (
              <button
                type="button"
                onClick={() => void handleSignInGoogle()}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
              >
                Session expired — Reconnect Google
              </button>
            )}

            {!isOnline && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                <WifiOff className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Offline</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setByokOpen(true)}
              title="My API Keys & Models (BYOK)"
              className="hidden items-center gap-1 rounded-full border border-[#E3E3E3] px-2.5 py-1 text-[11px] font-medium hover:bg-black/5 dark:border-[#3C4043] dark:hover:bg-white/5 sm:inline-flex"
            >
              <KeyRound className="h-3 w-3 text-[#0B57D0] dark:text-[#A8C7FA]" />
              <span>{byokSettings.useByokMode || !isApproved ? 'BYOK' : 'Hosted'}</span>
            </button>

            {lastSyncedAt && (
              <button
                type="button"
                onClick={() => void handleSyncToDrive()}
                title="Synced to your Google Drive — click to sync again"
                className="hidden items-center gap-1.5 rounded-full border border-[#E3E3E3] px-2.5 py-1 text-[11px] text-emerald-600 hover:bg-black/5 dark:border-[#3C4043] dark:text-emerald-400 dark:hover:bg-white/5 sm:inline-flex"
              >
                <Cloud className="h-3.5 w-3.5" />
                <span>Drive Synced</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              title={resolvedDark ? 'Switch to Day Mode' : 'Switch to Night Mode'}
              aria-label="Toggle Day/Night theme"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#444746] hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10"
            >
              {resolvedDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                startNewChat(null);
              }}
              title="New chat"
              aria-label="New chat"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#444746] hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10 md:hidden"
            >
              <SquarePen className="h-4 w-4" />
            </button>

            <AccountMenu
              profile={userProfile}
              syncStatus={syncStatus}
              syncError={syncError}
              lastSyncedAt={lastSyncedAt}
              hasDriveClientId={Boolean(GOOGLE_CLIENT_ID)}
              onSignInGoogle={() => void handleSignInGoogle()}
              onSignOut={handleSignOut}
              onSyncDrive={() => void handleSyncToDrive()}
              onRestoreDrive={() => void handleRestoreFromDrive()}
              onOpenSettings={() => setByokOpen(true)}
            />
          </div>
        </header>

        {/* Messages or Welcome */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="jimmy-scroll flex-1 overflow-y-auto"
        >
          {!activeChat || activeChat.messages.length === 0 ? (
            <div className="flex min-h-full flex-col">
              <WelcomeScreen
                onSelectPrompt={(p) => handleSend(p, [])}
                showDriveLoginCard={
                  userProfile.mode === 'guest' &&
                  Boolean(GOOGLE_CLIENT_ID) &&
                  !driveCardDismissed
                }
                isSigningIn={syncStatus === 'syncing'}
                onSignInGoogle={() => void handleSignInGoogle()}
                onDismissDriveLogin={() => setDriveCardDismissed(true)}
              />
            </div>
          ) : (
            <div className="mx-auto w-full max-w-3xl space-y-6 px-4 pt-3 pb-8 sm:px-6">
              {activeChat.messages.map((msg) => (
                <ChatMessage
                  key={msg.id}
                  message={msg}
                  isStreaming={streamingMsgId === msg.id}
                  streamingStatus={streamingMsgId === msg.id ? streamingStatus : null}
                  isSpeaking={speakingMsgId === msg.id}
                  onRegenerate={
                    msg.role === 'assistant' ? () => handleRegenerate(msg.id) : undefined
                  }
                  onEditUserMessage={
                    msg.role === 'user' ? handleEditUserMessage : undefined
                  }
                  onToggleSpeak={msg.role === 'assistant' ? speakText : undefined}
                />
              ))}
            </div>
          )}
        </div>

        {/* Scroll to bottom pill */}
        {showScrollBottom && (
          <div className="pointer-events-none absolute right-0 bottom-28 left-0 flex justify-center">
            <button
              type="button"
              onClick={() => {
                autoScrollRef.current = true;
                scrollToBottom('smooth');
              }}
              aria-label="Scroll to bottom"
              className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full border border-[#E3E3E3] bg-white shadow-md transition-transform hover:scale-105 dark:border-[#3C4043] dark:bg-[#1E1F20]"
            >
              <ArrowDown className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Quota & Token Usage Pill */}
        {activeModel && (
          <UsageBar
            snapshot={usageByProvider[activeModel.provider]}
            providerLabel={activeModel.provider.toUpperCase()}
            contextTokens={contextTokens}
            lastTurnTokens={lastTurnTokens}
            isByokMode={activeModel.source === 'byok' || byokSettings.useByokMode || !isApproved}
          />
        )}

        {/* Composer */}
        <Composer
          onSend={handleSend}
          onStop={handleStop}
          isGenerating={streamingMsgId !== null}
          sendOnEnter={byokSettings.sendOnEnter}
        />
      </main>

      <ByokSettingsModal
        isOpen={byokOpen}
        onClose={() => setByokOpen(false)}
        settings={byokSettings}
        onUpdateSettings={setByokSettings}
        theme={theme}
        onChangeTheme={setTheme}
        onClearChats={clearAllChats}
        onSyncDrive={() => void handleSyncToDrive()}
        onRestoreDrive={() => void handleRestoreFromDrive()}
        isApprovedUser={isApproved}
      />

      {isAdmin && (
        <AdminPanelModal
          isOpen={adminOpen}
          onClose={() => {
            setAdminOpen(false);
            if (window.location.hash === '#/admin') {
              history.replaceState(null, '', window.location.pathname);
            }
          }}
          googleToken={googleToken}
          isAdmin={isAdmin}
          onConfigSaved={() => void refreshWorkerUser()}
        />
      )}
    </div>
  );
}

export default App;
