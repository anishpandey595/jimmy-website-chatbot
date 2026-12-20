import { useEffect, useMemo, useRef, useState, type DragEvent, type RefObject } from 'react';
import {
  BookOpen,
  Briefcase,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Code2,
  Folder as FolderIconSvg,
  FolderInput,
  FolderPlus,
  KeyRound,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  User,
  Volume2,
  X,
} from 'lucide-react';
import type { SyncStatus } from '../hooks/useAppState';
import { groupChatsByDate } from '../services/chatGrouping';
import { resolveIndicatorDotState } from '../services/motionHelpers';
import {
  getUserInitial,
  isTargetInsideAnyContainer,
  resolveAvatarUrl,
} from '../services/uiHelpers';
import {
  SlidingHighlight,
  useSlidingHighlight,
  type SlidingHighlightController,
} from './SlidingHighlight';
import type {
  AuthSyncStatus,
  ChatSession,
  Folder,
  FolderColor,
  FolderIcon,
  UserProfile,
} from '../types';

interface SidebarProps {
  chats: ChatSession[];
  folders: Folder[];
  activeChatId: string | null;
  isOpen: boolean;
  profile: UserProfile;
  authSyncStatus: AuthSyncStatus;
  onCloseMobile: () => void;
  onCollapseDesktop: () => void;
  onSelectChat: (id: string) => void;
  onNewChat: (folderId?: string | null) => void;
  onRenameChat: (id: string, title: string) => void;
  onMoveChatToFolder: (chatId: string, folderId: string | null) => void;
  onTogglePinChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
  onCreateFolder: (name: string, color: FolderColor, icon: FolderIcon) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onToggleFolderCollapsed: (folderId: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onOpenSettingsTab: (tab: 'profile' | 'voice' | 'keys' | 'kaggle' | 'sync') => void;
  onOpenAdminPanel: () => void;
  isAdmin: boolean;
  resolvedDark: boolean;
  onToggleTheme: () => void;
  syncStatus: SyncStatus;
  sessionExpired?: boolean;
  lastSyncedAt: number | null;
  onSyncDrive: () => void;
  onRestoreDrive: () => void;
  onReconnectGoogle?: () => void;
}

const FOLDER_COLORS: Record<FolderColor, string> = {
  blue: 'text-indigo-500 dark:text-indigo-400',
  purple: 'text-violet-500 dark:text-violet-400',
  emerald: 'text-emerald-500 dark:text-emerald-400',
  amber: 'text-amber-500 dark:text-amber-400',
  rose: 'text-rose-500 dark:text-rose-400',
  slate: 'text-slate-500 dark:text-slate-400',
};

const FOLDER_DOTS: Record<FolderColor, string> = {
  blue: 'bg-indigo-500',
  purple: 'bg-violet-500',
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  slate: 'bg-slate-500',
};

function renderFolderIcon(icon: FolderIcon, colorClass: string) {
  const cls = `h-3.5 w-3.5 shrink-0 ${colorClass}`;
  switch (icon) {
    case 'code':
      return <Code2 className={cls} />;
    case 'book':
      return <BookOpen className={cls} />;
    case 'sparkles':
      return <Sparkles className={cls} />;
    case 'user':
      return <User className={cls} />;
    case 'briefcase':
      return <Briefcase className={cls} />;
    default:
      return <FolderIconSvg className={cls} />;
  }
}

function SidebarProfilePopover({
  profile,
  sessionExpired,
  syncStatus,
  resolvedDark,
  isAdmin,
  onToggleTheme,
  onReconnectGoogle,
  onSyncDrive,
  onRestoreDrive,
  onOpenSettingsTab,
  onOpenAdminPanel,
  onCloseMenu,
  onCloseMobile,
}: {
  profile: UserProfile;
  sessionExpired: boolean;
  syncStatus: SyncStatus;
  resolvedDark: boolean;
  isAdmin: boolean;
  onToggleTheme: () => void;
  onReconnectGoogle?: () => void;
  onSyncDrive: () => void;
  onRestoreDrive: () => void;
  onOpenSettingsTab: (tab: 'profile' | 'voice' | 'keys' | 'kaggle' | 'sync') => void;
  onOpenAdminPanel: () => void;
  onCloseMenu: () => void;
  onCloseMobile: () => void;
}) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const popHl = useSlidingHighlight(popoverRef);

  return (
    <div
      ref={popoverRef}
      role="menu"
      onMouseLeave={popHl.clearHighlight}
      className="liquid-glass-panel liquid-glass-enter absolute right-2 bottom-16 left-2 z-[60] origin-bottom rounded-xl p-1.5 text-xs"
    >
      <SlidingHighlight style={popHl.pillStyle} variant="menu" className="rounded-lg" />

      <button
        type="button"
        {...popHl.bindItem}
        onClick={() => {
          onToggleTheme();
          onCloseMenu();
        }}
        className="relative z-10 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] transition-colors"
      >
        {resolvedDark ? (
          <Sun className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        ) : (
          <Moon className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        )}
        <span>{resolvedDark ? 'Switch to Day Mode' : 'Switch to Night Mode'}</span>
      </button>

      {profile.mode === 'google' && (
        <>
          {sessionExpired && onReconnectGoogle ? (
            <button
              type="button"
              {...popHl.bindItem}
              onClick={() => {
                onReconnectGoogle();
                onCloseMenu();
              }}
              className="relative z-10 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-amber-600 transition-colors dark:text-amber-300"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Reconnect Google</span>
            </button>
          ) : (
            <button
              type="button"
              {...popHl.bindItem}
              onClick={() => {
                onSyncDrive();
                onCloseMenu();
              }}
              disabled={syncStatus === 'syncing'}
              className="relative z-10 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] transition-colors disabled:opacity-50"
            >
              <Cloud className={`h-3.5 w-3.5 text-[var(--text-muted)] ${syncStatus === 'syncing' ? 'animate-pulse' : ''}`} />
              <span>Sync to Drive</span>
            </button>
          )}
          <button
            type="button"
            {...popHl.bindItem}
            onClick={() => {
              onRestoreDrive();
              onCloseMenu();
            }}
            disabled={syncStatus === 'syncing'}
            className="relative z-10 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] transition-colors disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <span>Restore from Drive</span>
          </button>
        </>
      )}

      <div
        onMouseEnter={popHl.clearHighlight}
        className="relative z-10 my-1 border-t border-[var(--border-subtle)]"
      />

      <button
        type="button"
        {...popHl.bindItem}
        onClick={() => {
          onOpenSettingsTab('voice');
          onCloseMenu();
          onCloseMobile();
        }}
        className="relative z-10 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] transition-colors"
      >
        <Volume2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        <span>Voice &amp; Speech</span>
      </button>

      <button
        type="button"
        {...popHl.bindItem}
        onClick={() => {
          onOpenSettingsTab('kaggle');
          onCloseMenu();
          onCloseMobile();
        }}
        className="relative z-10 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] transition-colors"
      >
        <Sparkles className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        <span>My Kaggle GPU</span>
      </button>

      <button
        type="button"
        {...popHl.bindItem}
        onClick={() => {
          onOpenSettingsTab('keys');
          onCloseMenu();
          onCloseMobile();
        }}
        className="relative z-10 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] transition-colors"
      >
        <KeyRound className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        <span>API Keys (BYOK)</span>
      </button>

      <button
        type="button"
        {...popHl.bindItem}
        onClick={() => {
          onOpenSettingsTab('profile');
          onCloseMenu();
          onCloseMobile();
        }}
        className="relative z-10 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] transition-colors"
      >
        <Settings className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        <span>Settings</span>
      </button>

      {isAdmin && (
        <button
          type="button"
          {...popHl.bindItem}
          onClick={() => {
            onOpenAdminPanel();
            onCloseMenu();
            onCloseMobile();
          }}
          className="relative z-10 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left font-medium text-[var(--accent-text)] transition-colors"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Admin Panel</span>
        </button>
      )}
    </div>
  );
}

export function Sidebar({
  chats,
  folders,
  activeChatId,
  isOpen,
  profile,
  authSyncStatus,
  onCloseMobile,
  onCollapseDesktop,
  onSelectChat,
  onNewChat,
  onRenameChat,
  onMoveChatToFolder,
  onTogglePinChat,
  onDeleteChat,
  onCreateFolder,
  onRenameFolder,
  onToggleFolderCollapsed,
  onDeleteFolder,
  onOpenSettingsTab,
  onOpenAdminPanel,
  isAdmin,
  resolvedDark,
  onToggleTheme,
  syncStatus,
  sessionExpired = false,
  lastSyncedAt,
  onSyncDrive,
  onRestoreDrive,
  onReconnectGoogle,
}: SidebarProps) {
  const [query, setQuery] = useState('');
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [editChatTitle, setEditChatTitle] = useState('');
  const [movingChatId, setMovingChatId] = useState<string | null>(null);

  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderColor, setNewFolderColor] = useState<FolderColor>('blue');
  const [newFolderIcon, setNewFolderIcon] = useState<FolderIcon>('folder');

  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState('');
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [imgError, setImgError] = useState(false);
  // Separate refs for desktop and mobile instances so the hidden mobile mount
  // NEVER overwrites the desktop ref and breaks popover button clicks!
  const desktopMenuRef = useRef<HTMLDivElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const desktopChatListRef = useRef<HTMLDivElement>(null);
  const mobileChatListRef = useRef<HTMLDivElement>(null);
  const desktopChatHl = useSlidingHighlight(desktopChatListRef);
  const mobileChatHl = useSlidingHighlight(mobileChatListRef);

  const avatarUrl = resolveAvatarUrl(profile.picture);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (
        !isTargetInsideAnyContainer(e.target, [
          desktopMenuRef.current,
          mobileMenuRef.current,
        ])
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const filteredChats = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchingFolderIds = new Set(
      q ? folders.filter((f) => f.name.toLowerCase().includes(q)).map((f) => f.id) : []
    );
    const list = q
      ? chats.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            (c.folderId && matchingFolderIds.has(c.folderId)) ||
            c.messages.some((m) => m.content.toLowerCase().includes(q))
        )
      : chats;
    return [...list].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }, [chats, folders, query]);

  const visibleFolders = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return folders;
    return folders.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        filteredChats.some((c) => c.folderId === f.id)
    );
  }, [folders, filteredChats, query]);

  const uncategorizedChats = useMemo(
    () => filteredChats.filter((c) => !c.folderId || !folders.some((f) => f.id === c.folderId)),
    [filteredChats, folders]
  );

  const groupedChats = useMemo(
    () => groupChatsByDate(uncategorizedChats),
    [uncategorizedChats]
  );

  const handleDragStart = (e: DragEvent, chatId: string) => {
    e.dataTransfer.setData('text/jimmy-chat-id', chatId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropOnFolder = (e: DragEvent, folderId: string | null) => {
    e.preventDefault();
    setDragOverTarget(null);
    const chatId = e.dataTransfer.getData('text/jimmy-chat-id');
    if (chatId) {
      onMoveChatToFolder(chatId, folderId);
    }
  };

  const syncSubline = (() => {
    if (profile.mode !== 'google') return 'Local storage';
    if (syncStatus === 'syncing') return 'Syncing to Drive...';
    if (sessionExpired || authSyncStatus === 'reauth_required') return 'Reconnect Google';
    if (syncStatus === 'error') return 'Sync error';
    if (lastSyncedAt) {
      return `Synced ${new Date(lastSyncedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })}`;
    }
    return 'Drive connected';
  })();

  const syncDotClass =
    profile.mode !== 'google'
      ? 'bg-slate-400'
      : syncStatus === 'syncing'
        ? 'bg-amber-400 animate-pulse'
        : sessionExpired || authSyncStatus === 'reauth_required' || syncStatus === 'error'
          ? 'bg-rose-500'
          : 'bg-emerald-500';

  const renderChatRow = (chat: ChatSession, chatHl: SlidingHighlightController) => {
    const isActive = chat.id === activeChatId;
    const isEditing = editingChatId === chat.id;
    const isMoving = movingChatId === chat.id;
    const dotState = resolveIndicatorDotState({
      isActive,
      isHovered: chatHl.hoveredKey === chat.id,
    });
    const dotClass =
      dotState === 'active'
        ? 'bg-[var(--accent)] scale-100 opacity-100'
        : dotState === 'hover'
          ? 'bg-[var(--text-secondary)] scale-100 opacity-75'
          : 'bg-transparent scale-0 opacity-0';

    return (
      <div key={chat.id} className="relative z-10">
        <div
          draggable={!isEditing}
          onDragStart={(e) => handleDragStart(e, chat.id)}
          {...(!isEditing ? chatHl.bindKeyedItem(chat.id) : {})}
          className={`group flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
            isActive
              ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent-text)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {isEditing ? (
            <div className="flex flex-1 items-center gap-1">
              <input
                type="text"
                value={editChatTitle}
                onChange={(e) => setEditChatTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    onRenameChat(chat.id, editChatTitle);
                    setEditingChatId(null);
                  }
                  if (e.key === 'Escape') setEditingChatId(null);
                }}
                onBlur={() => {
                  if (editChatTitle.trim()) onRenameChat(chat.id, editChatTitle);
                  setEditingChatId(null);
                }}
                autoFocus
                className="w-full bg-transparent text-[13px] text-[var(--text-primary)] outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  onRenameChat(chat.id, editChatTitle);
                  setEditingChatId(null);
                }}
                className="p-0.5 text-emerald-500"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  onSelectChat(chat.id);
                  onCloseMobile();
                }}
                className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left"
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full transition-all duration-150 ${dotClass}`}
                />
                {chat.pinned && (
                  <Pin className="h-2.5 w-2.5 shrink-0 text-[var(--accent-text)]" />
                )}
                <span className="truncate">{chat.title}</span>
              </button>

              <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
                {folders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMovingChatId(isMoving ? null : chat.id)}
                    title="Move to folder"
                    className="rounded-md p-1 text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                  >
                    <FolderInput className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onTogglePinChat(chat.id)}
                  title={chat.pinned ? 'Unpin' : 'Pin'}
                  className={`rounded-md p-1 hover:bg-black/10 dark:hover:bg-white/10 ${
                    chat.pinned ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Pin className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingChatId(chat.id);
                    setEditChatTitle(chat.title);
                  }}
                  title="Rename"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteChat(chat.id)}
                  title="Delete"
                  className="rounded-md p-1 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-500"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </>
          )}
        </div>

        {isMoving && (
          <div className="mx-1 mt-1 mb-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5 text-xs shadow-lg">
            <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Move to folder
            </div>
            <button
              type="button"
              onClick={() => {
                onMoveChatToFolder(chat.id, null);
                setMovingChatId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
            >
              <span>No folder (Date history)</span>
            </button>
            {folders.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  onMoveChatToFolder(chat.id, f.id);
                  setMovingChatId(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              >
                {renderFolderIcon(f.icon, FOLDER_COLORS[f.color])}
                <span className="truncate">{f.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderSidebarContent = (
    instanceMenuRef: typeof desktopMenuRef,
    instanceChatListRef: RefObject<HTMLDivElement | null>,
    chatHl: SlidingHighlightController
  ) => (
    <div
      className="flex h-full w-[268px] flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-primary)]"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Top Action Row */}
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <button
          type="button"
          onClick={() => {
            onNewChat(null);
            onCloseMobile();
          }}
          className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-3 text-[13px] font-medium text-white transition-colors hover:bg-[var(--accent-hover)]"
        >
          <Plus className="h-4 w-4" />
          <span>New Chat</span>
        </button>

        <button
          type="button"
          onClick={onCollapseDesktop}
          title="Collapse sidebar"
          aria-label="Collapse sidebar"
          className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:inline-flex"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          title="Close menu"
          aria-label="Close menu"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Search */}
      <div className="px-3 pb-2">
        <div className="flex h-8 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs focus-within:border-[var(--accent)]/60">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats..."
            className="w-full bg-transparent text-[16px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] md:text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Folders + Date-Grouped Chat History */}
      <div
        ref={instanceChatListRef}
        onMouseLeave={chatHl.clearHighlight}
        className="jimmy-scroll relative flex-1 overflow-y-auto px-2 py-1"
      >
        <SlidingHighlight style={chatHl.pillStyle} variant="sidebar" className="rounded-lg" />

        {/* Folders Section */}
        {(folders.length > 0 || showNewFolder) && (
          <div className="relative z-10 mb-3">
            <div
              onMouseEnter={chatHl.clearHighlight}
              className="mb-1 flex items-center justify-between px-2"
            >
              <span className="text-[11px] font-medium tracking-wider text-[var(--text-muted)] uppercase">
                Folders
              </span>
              <button
                type="button"
                onClick={() => setShowNewFolder((s) => !s)}
                title="New folder"
                className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </div>

            {showNewFolder && (
              <div className="mx-1 mb-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-xs">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Folder name..."
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newFolderName.trim()) {
                      onCreateFolder(newFolderName, newFolderColor, newFolderIcon);
                      setNewFolderName('');
                      setShowNewFolder(false);
                    }
                  }}
                  className="mb-2 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[16px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)] md:text-xs"
                  autoFocus
                />
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex gap-1.5">
                    {(Object.keys(FOLDER_DOTS) as FolderColor[]).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNewFolderColor(c)}
                        className={`h-3.5 w-3.5 rounded-full ${FOLDER_DOTS[c]} ${
                          newFolderColor === c ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-surface)]' : ''
                        }`}
                      />
                    ))}
                  </div>
                  <div className="flex gap-0.5">
                    {(['folder', 'code', 'book', 'sparkles', 'briefcase'] as FolderIcon[]).map((ic) => (
                      <button
                        key={ic}
                        type="button"
                        onClick={() => setNewFolderIcon(ic)}
                        className={`rounded-md p-1 ${
                          newFolderIcon === ic ? 'bg-[var(--accent-soft)]' : ''
                        }`}
                      >
                        {renderFolderIcon(ic, FOLDER_COLORS[newFolderColor])}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowNewFolder(false)}
                    className="rounded-lg px-2.5 py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!newFolderName.trim()) return;
                      onCreateFolder(newFolderName, newFolderColor, newFolderIcon);
                      setNewFolderName('');
                      setShowNewFolder(false);
                    }}
                    className="rounded-lg bg-[var(--accent)] px-3 py-1 text-[11px] font-medium text-white hover:bg-[var(--accent-hover)]"
                  >
                    Create
                  </button>
                </div>
              </div>
            )}

            {visibleFolders.map((folder) => {
              const folderChats = filteredChats.filter((c) => c.folderId === folder.id);
              const isDragTarget = dragOverTarget === folder.id;
              const isExpanded = query.trim().length > 0 ? true : !folder.collapsed;
              return (
                <div
                  key={folder.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverTarget(folder.id);
                  }}
                  onDragLeave={() => setDragOverTarget(null)}
                  onDrop={(e) => handleDropOnFolder(e, folder.id)}
                  className={`mb-1 rounded-lg transition-colors ${
                    isDragTarget ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]' : ''
                  }`}
                >
                  <div
                    onMouseEnter={chatHl.clearHighlight}
                    className="group flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] hover:bg-[var(--bg-surface-hover)]"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleFolderCollapsed(folder.id)}
                      className="text-[var(--text-muted)]"
                    >
                      {!isExpanded ? (
                        <ChevronRight className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {renderFolderIcon(folder.icon, FOLDER_COLORS[folder.color])}

                    {editingFolderId === folder.id ? (
                      <input
                        type="text"
                        value={editFolderName}
                        onChange={(e) => setEditFolderName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            onRenameFolder(folder.id, editFolderName);
                            setEditingFolderId(null);
                          }
                          if (e.key === 'Escape') setEditingFolderId(null);
                        }}
                        onBlur={() => {
                          if (editFolderName.trim()) onRenameFolder(folder.id, editFolderName);
                          setEditingFolderId(null);
                        }}
                        autoFocus
                        className="flex-1 bg-transparent text-xs font-medium text-[var(--text-primary)] outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => onToggleFolderCollapsed(folder.id)}
                        className="flex-1 truncate text-left text-[13px] font-medium text-[var(--text-primary)]"
                      >
                        {folder.name}
                        <span className="ml-1.5 text-[11px] font-normal text-[var(--text-muted)]">
                          {folderChats.length}
                        </span>
                      </button>
                    )}

                    <div className="flex shrink-0 items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => {
                          onNewChat(folder.id);
                          onCloseMobile();
                        }}
                        title="New chat in folder"
                        className="rounded-md p-1 text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFolderId(folder.id);
                          setEditFolderName(folder.name);
                        }}
                        title="Rename folder"
                        className="rounded-md p-1 text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteFolder(folder.id)}
                        title="Delete folder"
                        className="rounded-md p-1 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-500"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="ml-3 space-y-0.5 border-l border-[var(--border-subtle)] pl-1.5">
                      {folderChats.length === 0 ? (
                        <p className="px-2.5 py-1 text-[11px] text-[var(--text-muted)]">
                          Drop a chat here
                        </p>
                      ) : (
                        folderChats.map((chat) => renderChatRow(chat, chatHl))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* If no folders exist yet, show compact "+ Folder" trigger next to first section */}
        {folders.length === 0 && !showNewFolder && (
          <div
            onMouseEnter={chatHl.clearHighlight}
            className="relative z-10 mb-1 flex justify-end px-2"
          >
            <button
              type="button"
              onClick={() => setShowNewFolder(true)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <FolderPlus className="h-3 w-3" />
              <span>New folder</span>
            </button>
          </div>
        )}

        {/* Date-Grouped Uncategorized History */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOverTarget('recent');
          }}
          onDragLeave={() => setDragOverTarget(null)}
          onDrop={(e) => handleDropOnFolder(e, null)}
          className={`space-y-4 rounded-xl transition-colors ${
            dragOverTarget === 'recent' ? 'bg-[var(--accent-soft)]' : ''
          }`}
        >
          {groupedChats.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
              {chats.length === 0 ? 'Your conversations appear here.' : 'No matching chats.'}
            </p>
          ) : (
            groupedChats.map((group) => (
              <div key={group.key} className="relative z-10">
                <div
                  onMouseEnter={chatHl.clearHighlight}
                  className="px-2.5 pb-1 text-[11px] font-medium tracking-wider text-[var(--text-muted)] uppercase"
                >
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {group.chats.map((chat) => renderChatRow(chat, chatHl))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Single Sleek Bottom Profile & Settings Row */}
      <div ref={instanceMenuRef} className="relative border-t border-[var(--border-subtle)] p-2">
        {menuOpen && (
          <SidebarProfilePopover
            profile={profile}
            sessionExpired={sessionExpired}
            syncStatus={syncStatus}
            resolvedDark={resolvedDark}
            isAdmin={isAdmin}
            onToggleTheme={onToggleTheme}
            onReconnectGoogle={onReconnectGoogle}
            onSyncDrive={onSyncDrive}
            onRestoreDrive={onRestoreDrive}
            onOpenSettingsTab={onOpenSettingsTab}
            onOpenAdminPanel={onOpenAdminPanel}
            onCloseMenu={() => setMenuOpen(false)}
            onCloseMobile={onCloseMobile}
          />
        )}

        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
        >
          <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full">
              {profile.mode === 'google' && avatarUrl && !imgError ? (
                <img
                  src={avatarUrl}
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  alt={profile.name}
                  className="h-full w-full object-cover"
                />
              ) : profile.mode === 'google' ? (
                <span className="text-xs font-semibold text-[var(--accent-text)]">
                  {getUserInitial(profile.name, profile.email)}
                </span>
              ) : (
                <User className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              )}
            </span>
            <span
              aria-hidden="true"
              className={`absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-sidebar)] ${syncDotClass}`}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
              {profile.mode === 'google' ? profile.name : 'Guest'}
            </div>
            <div className="truncate text-[11px] text-[var(--text-muted)]">{syncSubline}</div>
          </div>
          <MoreHorizontal className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside
        className={`hidden shrink-0 transition-[width] duration-200 ease-out md:block ${
          isOpen ? 'w-[268px] overflow-visible' : 'w-0 overflow-hidden'
        }`}
      >
        {renderSidebarContent(desktopMenuRef, desktopChatListRef, desktopChatHl)}
      </aside>

      {/* Mobile slide-over drawer (<768px) */}
      <div
        className={`fixed inset-0 z-40 flex transition-opacity duration-200 md:hidden ${
          isOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
        aria-hidden={!isOpen}
      >
        <div
          className="fixed inset-0 bg-black/55"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
        <div
          className={`relative z-10 h-full shadow-2xl transition-transform duration-200 ease-out ${
            isOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {renderSidebarContent(mobileMenuRef, mobileChatListRef, mobileChatHl)}
        </div>
      </div>
    </>
  );
}
