import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  Menu,
  PanelLeftOpen,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { AccountMenu } from './components/AccountMenu';
import { AdminPanelModal } from './components/AdminPanelModal';
import { ArtifactDrawer } from './components/ArtifactDrawer';
import { ChatMessage } from './components/ChatMessage';
import { Composer } from './components/Composer';
import { JimmyLogo } from './components/JimmyLogo';
import { LoginGate } from './components/LoginGate';
import { ModelSelector } from './components/ModelSelector';
import {
  ProfileSettingsModal,
  type ProfileSettingsTab,
} from './components/ProfileSettingsModal';
import { Sidebar } from './components/Sidebar';
import { WelcomeScreen } from './components/WelcomeScreen';
import { useAppState } from './hooks/useAppState';
import { useTheme } from './hooks/useTheme';
import { streamChatResponse } from './services/ai';
import { getAuthSyncBadge, shouldShowLoginGate } from './services/authSyncState';
import { saveMediaBlob } from './services/db';
import {
  detectCreationIntent,
  generateImageArtifact,
} from './services/multimodal';
import { stripThinkingForOutput } from './services/thinkingParser';
import {
  resolveAdminVisibility,
  resolveHeaderConnectionBadge,
  shouldAutoCollapseSidebarForDrawer,
  shouldShowTelemetryWarning,
} from './services/uiHelpers';
import {
  blobToDataUrl,
  fetchCloudTtsWav,
  getVoiceById,
  loadTtsSettings,
  sanitizeForSpeech,
  saveTtsSettings,
  speakMessage,
  stopAllSpeech,
  type TtsEngineKind,
  type TtsSettings,
} from './services/tts';
import { fetchKaggleStatus, fetchUsage, stopKaggleGpu } from './services/workerApi';
import {
  GOOGLE_CLIENT_ID,
  type Attachment,
  type ComposerToolMode,
  type ImageAspectRatio,
  type KaggleGpuStatusResponse,
  type Message,
  type MessageArtifact,
  type ProviderUsageSnapshot,
} from './types';

export function App() {
  const {
    chats,
    folders,
    activeChat,
    activeChatId,
    activeScope,
    setActiveChatId,
    googleToken,
    workerUser,
    userKaggleStatus,
    refreshUserKaggleStatus,
    availableModels,
    byokSettings,
    setByokSettings,
    userProfile,
    syncStatus,
    authSyncStatus,
    serverAuthEnabled,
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
    handleContinueAsGuest,
    handleSignInGoogle,
    handleReconnectGoogle,
    handleSignOut,
    handleSyncToDrive,
    handleRestoreFromDrive,
    handleResetDriveBackup,
    exportLocalBackupPayload,
    importLocalBackupPayload,
    refreshWorkerUser,
    generateId,
  } = useAppState();

  const { theme, setTheme, resolvedDark, toggleTheme } = useTheme();

  const { isAdmin, isSuperAdmin } = resolveAdminVisibility(workerUser);
  const isApproved = Boolean(workerUser?.approved);

  const [sidebarDesktopOpen, setSidebarDesktopOpen] = useState(true);
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);
  const [profileHubOpen, setProfileHubOpen] = useState(false);
  const [profileHubTab, setProfileHubTab] = useState<ProfileSettingsTab>('profile');
  const [driveCardDismissed, setDriveCardDismissed] = useState(false);
  const [composerToolMode, setComposerToolMode] = useState<ComposerToolMode>('chat');
  const [activeArtifact, setActiveArtifact] = useState<MessageArtifact | null>(null);
  const [adminOpen, setAdminOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname === '/admin' || window.location.hash === '#/admin';
  });

  const [ttsSettings, setTtsSettings] = useState<TtsSettings>(() => loadTtsSettings());
  const [activeTtsEngine, setActiveTtsEngine] = useState<TtsEngineKind>('cloud-neural');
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

  const openProfileHub = useCallback((tab: ProfileSettingsTab = 'profile') => {
    setProfileHubTab(tab);
    setProfileHubOpen(true);
  }, []);

  const handleUpdateTtsSettings = useCallback((next: TtsSettings) => {
    setTtsSettings(next);
    saveTtsSettings(next);
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onHashChange = () => {
      if (window.location.hash === '#/admin' || window.location.pathname === '/admin') {
        setAdminOpen(true);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSidebarDesktopOpen(true);
        setSidebarMobileOpen(true);
        setTimeout(() => {
          const searchInput = document.querySelector<HTMLInputElement>(
            'input[placeholder*="Search"]'
          );
          searchInput?.focus();
        }, 50);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        stopAllSpeech();
        setSpeakingMsgId(null);
        startNewChat(null);
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [startNewChat]);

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

  const openArtifactWithLayout = useCallback((artifact: MessageArtifact) => {
    setActiveArtifact(artifact);
    if (
      typeof window !== 'undefined' &&
      shouldAutoCollapseSidebarForDrawer(window.innerWidth)
    ) {
      setSidebarDesktopOpen(false);
    }
  }, []);

  const activeTelemetryWarning = useMemo(() => {
    if (!activeModel) return null;
    const isByok =
      activeModel.source === 'byok' || byokSettings.useByokMode || !isApproved;
    const snap = !isByok ? usageByProvider[activeModel.provider] : undefined;
    const limitReqs = snap
      ? snap.liveHeaders?.limitRequests || snap.caps.dailyRequests || 1000
      : undefined;
    const remainingReqs =
      snap && typeof limitReqs === 'number'
        ? typeof snap.liveHeaders?.remainingRequests === 'number'
          ? Math.max(0, snap.liveHeaders.remainingRequests)
          : Math.max(0, limitReqs - snap.providerTotal.day.requests)
        : undefined;
    const contextLimitTokens =
      activeModel.provider === 'kaggle' &&
      /(?:27b|30b|32b|qwen3\.8|qwen3-coder)/i.test(activeModel.id)
        ? 32768
        : 32768;
    return shouldShowTelemetryWarning({
      contextTokens,
      contextLimitTokens,
      remainingReqs,
      limitReqs,
    });
  }, [activeModel, byokSettings.useByokMode, isApproved, usageByProvider, contextTokens]);

  const stopSpeaking = useCallback(() => {
    stopAllSpeech();
    setSpeakingMsgId(null);
  }, []);

  const speakText = useCallback(
    (msgId: string, text: string) => {
      if (speakingMsgId === msgId) {
        stopSpeaking();
        return;
      }
      setSpeakingMsgId(msgId);
      void speakMessage(
        text,
        ttsSettings,
        {
          onEngine: (eng) => setActiveTtsEngine(eng),
          onEnd: () => setSpeakingMsgId((curr) => (curr === msgId ? null : curr)),
        },
        byokSettings.keys.gemini
      );
    },
    [speakingMsgId, stopSpeaking, ttsSettings, byokSettings.keys.gemini]
  );

  const runAssistantStream = useCallback(
    async (
      chatId: string,
      history: Message[],
      assistantMsgId: string,
      options?: { pdfTitle?: string; systemSuffix?: string }
    ) => {
      if (!activeModel) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStreamingMsgId(assistantMsgId);
      setStreamingStatus(
        options?.pdfTitle
          ? 'Drafting structured PDF document...'
          : activeModel.provider === 'kaggle'
            ? 'Warming up GPU VRAM (~10-15s)...'
            : null
      );
      autoScrollRef.current = true;

      const baseSysPrompt =
        workerUser?.globalSystemPrompt ||
        'You are Jimmy, a helpful, accurate, and concise AI assistant.';
      const sysPrompt = options?.systemSuffix
        ? `${baseSysPrompt}\n\n${options.systemSuffix}`
        : baseSysPrompt;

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
            const cleanFullText = stripThinkingForOutput(fullText) || fullText;
            let pdfArtifact: MessageArtifact | undefined;
            if (options?.pdfTitle && cleanFullText.trim()) {
              pdfArtifact = {
                id: `pdf-${generateId()}`,
                type: 'pdf',
                title: options.pdfTitle,
                markdownSource: cleanFullText,
                mimeType: 'application/pdf',
                createdAt: Date.now(),
              };
            }
            updateMessage(chatId, assistantMsgId, (m) => ({
              ...m,
              content: fullText,
              reasoning,
              ...(pdfArtifact ? { artifacts: [...(m.artifacts || []), pdfArtifact] } : {}),
            }));
            if (pdfArtifact) {
              openArtifactWithLayout(pdfArtifact);
            }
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
            if ((ttsSettings.autoRead || byokSettings.autoSpeak) && cleanFullText.trim()) {
              speakText(assistantMsgId, cleanFullText);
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
        },
        activeModel.source === 'user_kaggle' ? userKaggleStatus?.tunnelUrl || null : null
      );
    },
    [
      activeModel,
      byokSettings,
      generateId,
      googleToken,
      scrollToBottom,
      speakText,
      ttsSettings.autoRead,
      updateMessage,
      workerUser?.globalSystemPrompt,
    ]
  );

  const runImageGeneration = useCallback(
    async (
      chatId: string,
      assistantMsgId: string,
      prompt: string,
      aspectRatio: ImageAspectRatio
    ) => {
      setStreamingMsgId(assistantMsgId);
      setStreamingStatus('Generating image...');
      try {
        const artifact = await generateImageArtifact(
          prompt,
          aspectRatio,
          byokSettings.keys.nvidia
        );
        updateMessage(chatId, assistantMsgId, (m) => ({
          ...m,
          content: `Generated image for: **${prompt}**`,
          artifacts: [artifact],
        }));
        setActiveArtifact(artifact);
      } catch (err) {
        updateMessage(chatId, assistantMsgId, (m) => ({
          ...m,
          content: err instanceof Error ? err.message : 'Image generation failed.',
          isError: true,
        }));
      } finally {
        setStreamingStatus(null);
        setStreamingMsgId(null);
      }
    },
    [byokSettings.keys.nvidia, updateMessage]
  );

  const runAudioGeneration = useCallback(
    async (chatId: string, assistantMsgId: string, prompt: string) => {
      setStreamingMsgId(assistantMsgId);
      setStreamingStatus('Synthesizing natural audio...');
      try {
        const cleanText = sanitizeForSpeech(prompt);
        const voice = getVoiceById(ttsSettings.voiceId);
        const cloud = await fetchCloudTtsWav(cleanText, ttsSettings, byokSettings.keys.gemini);
        if (cloud) {
          setActiveTtsEngine('cloud-neural');
          const dataUrl = await blobToDataUrl(cloud.blob);
          const id = `aud-${generateId()}`;
          await saveMediaBlob(id, dataUrl, 'audio/wav');
          const artifact: MessageArtifact = {
            id,
            type: 'audio',
            title: cleanText.slice(0, 54) || 'Generated Audio',
            prompt: cleanText,
            url: dataUrl,
            blobKey: id,
            mimeType: 'audio/wav',
            provider: cloud.provider,
            voiceId: voice.id,
            voiceLabel: `${voice.label} (${voice.subtitle})`,
            createdAt: Date.now(),
          };
          updateMessage(chatId, assistantMsgId, (m) => ({
            ...m,
            content: `Generated downloadable audio (${voice.label}):`,
            artifacts: [artifact],
          }));
          setActiveArtifact(artifact);
        } else {
          setActiveTtsEngine('browser-natural');
          updateMessage(chatId, assistantMsgId, (m) => ({
            ...m,
            content: `Cloud audio synthesis is currently busy. Playing via your browser's natural voice instead:\n\n> ${cleanText}`,
          }));
          speakText(assistantMsgId, cleanText);
        }
      } catch (err) {
        updateMessage(chatId, assistantMsgId, (m) => ({
          ...m,
          content: err instanceof Error ? err.message : 'Audio generation failed.',
          isError: true,
        }));
      } finally {
        setStreamingStatus(null);
        setStreamingMsgId(null);
      }
    },
    [byokSettings.keys.gemini, generateId, speakText, ttsSettings, updateMessage]
  );

  const handleSend = useCallback(
    (
      text: string,
      attachments: Attachment[],
      toolMode: ComposerToolMode = 'chat',
      aspectRatio: ImageAspectRatio = '1:1'
    ) => {
      stopSpeaking();
      const intent = detectCreationIntent(text, toolMode);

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

      if (intent.mode === 'image') {
        void runImageGeneration(targetChatId, assistantMsg.id, intent.cleanedPrompt, aspectRatio);
        return;
      }

      if (intent.mode === 'audio') {
        void runAudioGeneration(targetChatId, assistantMsg.id, intent.cleanedPrompt);
        return;
      }

      const currentHistory = activeChat ? [...activeChat.messages, userMsg] : [userMsg];
      if (intent.mode === 'pdf') {
        const pdfTitle = intent.cleanedPrompt.slice(0, 64) || 'AskJimmy Report';
        void runAssistantStream(targetChatId, currentHistory, assistantMsg.id, {
          pdfTitle,
          systemSuffix:
            'Format this response as a well-structured, clean Markdown document with clear headings, bullet points, and tables where helpful so it exports beautifully as a styled A4 PDF.',
        });
        return;
      }

      void runAssistantStream(targetChatId, currentHistory, assistantMsg.id);
    },
    [
      activeChat,
      activeChatId,
      activeModel?.id,
      ensureChatAndAddMessage,
      generateId,
      runAssistantStream,
      runAudioGeneration,
      runImageGeneration,
      stopSpeaking,
    ]
  );

  const handleRegenerateImage = useCallback(
    (artifact: MessageArtifact) => {
      if (!activeChat || streamingMsgId || !artifact.prompt) return;
      const assistantMsg: Message = {
        id: generateId(),
        role: 'assistant',
        content: '',
        createdAt: Date.now(),
        modelId: activeModel?.id,
      };
      ensureChatAndAddMessage(assistantMsg, activeChat.id);
      void runImageGeneration(
        activeChat.id,
        assistantMsg.id,
        artifact.prompt,
        artifact.aspectRatio || '1:1'
      );
    },
    [activeChat, activeModel?.id, ensureChatAndAddMessage, generateId, runImageGeneration, streamingMsgId]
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

  // Sleek <400ms startup splash while checking HttpOnly session cookie
  if (authSyncStatus === 'initializing') {
    return (
      <div className="flex h-dvh w-full flex-col items-center justify-center gap-3 bg-white text-[#1F1F1F] dark:bg-[#131314] dark:text-[#E3E3E3]">
        <JimmyLogo size={42} animate />
        <div className="text-sm font-medium text-[#5F6368] dark:text-[#9AA0A6]">
          Starting AskJimmy...
        </div>
      </div>
    );
  }

  // First-visit Standalone AskJimmy Login Gate
  if (shouldShowLoginGate(authSyncStatus)) {
    return (
      <LoginGate
        onContinueWithGoogle={() => void handleSignInGoogle()}
        onContinueAsGuest={handleContinueAsGuest}
        isLoading={syncStatus === 'syncing'}
        errorMessage={syncError}
      />
    );
  }

  const syncBadge = getAuthSyncBadge(authSyncStatus);

  const isSidebarOpen =
    typeof window !== 'undefined' && window.innerWidth >= 768
      ? sidebarDesktopOpen
      : sidebarMobileOpen;

  const connectionBadge = resolveHeaderConnectionBadge({
    isOnline,
    isAdmin,
    adminKaggleState: kaggleStatus?.state ?? null,
    adminKaggleGpuTier: kaggleStatus?.gpuTier || kaggleStatus?.acceleratorTier || null,
    adminKaggleActiveModel: kaggleStatus?.activeModel || null,
    adminKaggleStage: kaggleStatus?.stage || null,
    userKaggleConnected: Boolean(userKaggleStatus?.connected),
    activeModelSource: activeModel?.source,
    activeModelProvider: activeModel?.provider,
    isByokMode:
      byokSettings.useByokMode ||
      activeModel?.source === 'byok' ||
      (userProfile.mode === 'google' && !isApproved),
    isHostedConnected: Boolean(userProfile.mode === 'google' && googleToken && isApproved),
  });

  const handleConnectionBadgeClick = () => {
    if (connectionBadge.action === 'admin_gpu') {
      setAdminOpen(true);
    } else if (connectionBadge.action === 'user_kaggle') {
      openProfileHub('kaggle');
    } else if (connectionBadge.action === 'keys') {
      openProfileHub('keys');
    }
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <Sidebar
        chats={chats}
        folders={folders}
        activeChatId={activeChatId}
        isOpen={isSidebarOpen}
        profile={userProfile}
        authSyncStatus={authSyncStatus}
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
        onOpenSettingsTab={(tab) => openProfileHub(tab)}
        onOpenAdminPanel={() => setAdminOpen(true)}
        isAdmin={isAdmin}
        resolvedDark={resolvedDark}
        onToggleTheme={toggleTheme}
        syncStatus={syncStatus}
        sessionExpired={authSyncStatus === 'reauth_required'}
        lastSyncedAt={lastSyncedAt}
        onSyncDrive={() => void handleSyncToDrive()}
        onRestoreDrive={() => void handleRestoreFromDrive()}
        onReconnectGoogle={() => void handleReconnectGoogle()}
      />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-x-hidden">
        {/* Strict 4-Element Obsidian Top Header */}
        <header
          className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 sm:px-5"
          style={{ paddingTop: 'env(safe-area-inset-top)' }}
        >
          {/* Left: Toggle + Wordmark + ModelSelector */}
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarMobileOpen(true)}
              aria-label="Open menu"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            {!sidebarDesktopOpen && (
              <button
                type="button"
                onClick={() => setSidebarDesktopOpen(true)}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:inline-flex"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            )}

            <div className="hidden items-center gap-1.5 pr-1 sm:flex">
              <JimmyLogo size={18} />
              <span className="text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
                AskJimmy
              </span>
            </div>

            <ModelSelector
              models={availableModels}
              selectedModelId={activeModel?.id || ''}
              onSelectModel={(modelId) =>
                setByokSettings((prev) => ({ ...prev, selectedModelId: modelId }))
              }
              usageSnapshot={activeModel ? usageByProvider[activeModel.provider] : undefined}
              contextTokens={contextTokens}
              lastTurnTokens={lastTurnTokens}
              isByokMode={
                !activeModel ||
                activeModel.source === 'byok' ||
                byokSettings.useByokMode ||
                !isApproved
              }
            />
          </div>

          {/* Right: Sleek Connection Status Pill + 1-Click Admin Button (admins only) + Profile Avatar */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-primary)]">
              <button
                type="button"
                onClick={handleConnectionBadgeClick}
                title={connectionBadge.title}
                disabled={connectionBadge.action === 'none'}
                className={`inline-flex items-center gap-1.5 ${
                  connectionBadge.action === 'none' ? 'cursor-default' : 'cursor-pointer hover:opacity-80'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${connectionBadge.dotClass}`}
                />
                <span className="hidden sm:inline">{connectionBadge.label}</span>
                <span className="sm:hidden">{connectionBadge.shortLabel}</span>
              </button>
              {connectionBadge.showStopButton && (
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
                  className="ml-0.5 inline-flex items-center gap-1 rounded-md bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  <Square className="h-2 w-2 fill-current" />
                  <span>Stop</span>
                </button>
              )}
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setAdminOpen(true)}
                title={isSuperAdmin ? 'Open Admin Panel (Super Admin)' : 'Open Admin Panel'}
                aria-label="Open Admin Panel"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--accent-soft)] px-2.5 text-[11px] font-medium text-[var(--accent-text)] transition-colors hover:border-[var(--accent)]/50"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Admin</span>
              </button>
            )}

            {syncBadge.showReconnect && (
              <button
                type="button"
                onClick={() => void handleReconnectGoogle()}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 text-[11px] font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
              >
                <AlertCircle className="h-3 w-3" />
                <span className="hidden sm:inline">Reconnect</span>
              </button>
            )}

            <AccountMenu
              profile={userProfile}
              authSyncStatus={authSyncStatus}
              onOpenProfileHub={() => openProfileHub('profile')}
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
                profile={userProfile}
                onSelectPrompt={(p) => handleSend(p, [])}
                onSelectTool={(mode) => setComposerToolMode(mode)}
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
            <div className="mx-auto w-full max-w-3xl space-y-6 px-4 pt-5 pb-8 sm:px-6">
              {activeChat.messages.map((msg, idx) => {
                const isLastAssistant =
                  msg.role === 'assistant' && idx === activeChat.messages.length - 1;
                return (
                  <ChatMessage
                    key={msg.id}
                    message={msg}
                    isStreaming={streamingMsgId === msg.id}
                    streamingStatus={streamingMsgId === msg.id ? streamingStatus : null}
                    isSpeaking={speakingMsgId === msg.id}
                    isLatestAssistant={isLastAssistant}
                    activeArtifactId={activeArtifact?.id ?? null}
                    onRegenerate={
                      msg.role === 'assistant' ? () => handleRegenerate(msg.id) : undefined
                    }
                    onEditUserMessage={
                      msg.role === 'user' ? handleEditUserMessage : undefined
                    }
                    onToggleSpeak={msg.role === 'assistant' ? speakText : undefined}
                    onOpenArtifact={openArtifactWithLayout}
                    onRegenerateImage={handleRegenerateImage}
                  />
                );
              })}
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
              className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-md transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <ArrowDown className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Unified Floating Command Composer (no persistent telemetry HUD above) */}
        <Composer
          onSend={handleSend}
          onStop={handleStop}
          isGenerating={streamingMsgId !== null}
          sendOnEnter={byokSettings.sendOnEnter}
          toolMode={composerToolMode}
          onChangeToolMode={setComposerToolMode}
          telemetryWarning={activeTelemetryWarning}
        />
      </main>

      {/* Collapsible Artifact Preview Drawer */}
      <ArtifactDrawer
        artifact={activeArtifact}
        onClose={() => setActiveArtifact(null)}
        onRegenerateImage={handleRegenerateImage}
      />

      {/* Unified 4-Tab Profile & Settings Hub */}
      <ProfileSettingsModal
        isOpen={profileHubOpen}
        initialTab={profileHubTab}
        onClose={() => setProfileHubOpen(false)}
        profile={userProfile}
        googleToken={googleToken}
        authSyncStatus={authSyncStatus}
        syncError={syncError}
        lastSyncedAt={lastSyncedAt}
        isAdmin={isAdmin}
        isApprovedUser={isApproved}
        settings={byokSettings}
        onUpdateSettings={setByokSettings}
        userKaggleStatus={userKaggleStatus}
        onRefreshUserKaggleStatus={() => refreshUserKaggleStatus(undefined, true)}
        ttsSettings={ttsSettings}
        onUpdateTtsSettings={handleUpdateTtsSettings}
        activeTtsEngine={activeTtsEngine}
        theme={theme}
        onChangeTheme={setTheme}
        onSignInGoogle={() => void handleSignInGoogle()}
        onSignOut={() => {
          stopSpeaking();
          abortRef.current?.abort();
          setStreamingMsgId(null);
          setStreamingStatus(null);
          setActiveArtifact(null);
          setUsageByProvider({});
          setKaggleStatus(null);
          setLastTurnTokens(0);
          setAdminOpen(false);
          setProfileHubOpen(false);
          void handleSignOut();
        }}
        onSyncDrive={() => void handleSyncToDrive()}
        onRestoreDrive={() => void handleRestoreFromDrive()}
        onClearChats={clearAllChats}
        onResetDriveBackup={handleResetDriveBackup}
        activeScope={activeScope}
        onExportJsonBackup={exportLocalBackupPayload}
        onImportJsonBackup={importLocalBackupPayload}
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
          isSuperAdmin={isSuperAdmin}
          serverAuthEnabled={serverAuthEnabled}
          onConfigSaved={() => void refreshWorkerUser()}
        />
      )}
    </div>
  );
}

export default App;
