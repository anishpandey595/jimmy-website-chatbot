import { useMemo, useState, type DragEvent } from 'react';
import {
  BookOpen,
  Briefcase,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudOff,
  Code2,
  Folder as FolderIconSvg,
  FolderInput,
  FolderPlus,
  MessageSquare,
  Moon,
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
  X,
} from 'lucide-react';
import type { SyncStatus } from '../hooks/useAppState';
import type { ChatSession, Folder, FolderColor, FolderIcon } from '../types';

interface SidebarProps {
  chats: ChatSession[];
  folders: Folder[];
  activeChatId: string | null;
  isOpen: boolean;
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
  onOpenUserSettings: () => void;
  onOpenAdminPanel: () => void;
  isAdmin: boolean;
  resolvedDark: boolean;
  onToggleTheme: () => void;
  syncStatus: SyncStatus;
  syncError: string | null;
  sessionExpired?: boolean;
  lastSyncedAt: number | null;
  hasDriveClientId: boolean;
  onSyncDrive: () => void;
  onRestoreDrive: () => void;
  onReconnectGoogle?: () => void;
}

const FOLDER_COLORS: Record<FolderColor, string> = {
  blue: 'text-blue-500 dark:text-[#A8C7FA]',
  purple: 'text-purple-500 dark:text-[#C58AF9]',
  emerald: 'text-emerald-500 dark:text-emerald-400',
  amber: 'text-amber-500 dark:text-amber-300',
  rose: 'text-rose-500 dark:text-rose-400',
  slate: 'text-slate-500 dark:text-slate-400',
};

const FOLDER_DOTS: Record<FolderColor, string> = {
  blue: 'bg-blue-500',
  purple: 'bg-purple-500',
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  slate: 'bg-slate-500',
};

function renderFolderIcon(icon: FolderIcon, colorClass: string) {
  const cls = `h-4 w-4 shrink-0 ${colorClass}`;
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

export function Sidebar({
  chats,
  folders,
  activeChatId,
  isOpen,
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
  onOpenUserSettings,
  onOpenAdminPanel,
  isAdmin,
  resolvedDark,
  onToggleTheme,
  syncStatus,
  syncError,
  sessionExpired = false,
  lastSyncedAt,
  hasDriveClientId,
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

  const renderChatRow = (chat: ChatSession) => {
    const isActive = chat.id === activeChatId;
    const isEditing = editingChatId === chat.id;
    const isMoving = movingChatId === chat.id;

    return (
      <div key={chat.id} className="relative">
        <div
          draggable={!isEditing}
          onDragStart={(e) => handleDragStart(e, chat.id)}
          className={`group flex items-center gap-2 rounded-full px-3 py-1.5 text-sm transition-colors ${
            isActive
              ? 'bg-[#E8F0FE] font-medium text-[#0B57D0] dark:bg-[#282A2C] dark:text-[#A8C7FA]'
              : 'text-[#1F1F1F] hover:bg-black/5 dark:text-[#E3E3E3] dark:hover:bg-white/5'
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" />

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
                className="w-full bg-transparent text-sm outline-none"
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
                className="flex-1 truncate text-left text-[13.5px]"
              >
                {chat.title}
              </button>

              <div className="flex shrink-0 items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100">
                {folders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMovingChatId(isMoving ? null : chat.id)}
                    title="Move to folder"
                    className="rounded-full p-1 hover:bg-black/10 dark:hover:bg-white/10"
                  >
                    <FolderInput className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onTogglePinChat(chat.id)}
                  title={chat.pinned ? 'Unpin' : 'Pin'}
                  className={`rounded-full p-1 hover:bg-black/10 dark:hover:bg-white/10 ${
                    chat.pinned ? 'text-blue-500 dark:text-[#A8C7FA]' : ''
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
                  className="rounded-full p-1 hover:bg-black/10 dark:hover:bg-white/10"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteChat(chat.id)}
                  title="Delete"
                  className="rounded-full p-1 hover:bg-rose-500/15 hover:text-rose-500"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </>
          )}
        </div>

        {isMoving && (
          <div className="mx-2 mt-1 mb-2 rounded-xl border border-[#E3E3E3] bg-white p-1.5 text-xs shadow-md dark:border-[#3C4043] dark:bg-[#131314]">
            <div className="px-2 py-1 text-[10px] font-semibold text-[#5F6368] uppercase dark:text-[#9AA0A6]">
              Move to folder
            </div>
            <button
              type="button"
              onClick={() => {
                onMoveChatToFolder(chat.id, null);
                setMovingChatId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-black/5 dark:hover:bg-white/5"
            >
              <span>Recent (No folder)</span>
            </button>
            {folders.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  onMoveChatToFolder(chat.id, f.id);
                  setMovingChatId(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-black/5 dark:hover:bg-white/5"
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

  const sidebarContent = (
    <div
      className="flex h-full w-[285px] flex-col border-r border-[#E3E3E3] bg-[#F0F4F9] text-[#1F1F1F] dark:border-[#3C4043]/60 dark:bg-[#1E1F20] dark:text-[#E3E3E3]"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Top Row */}
      <div className="flex items-center justify-between px-3 pt-3 pb-2">
        <button
          type="button"
          onClick={() => {
            onNewChat(null);
            onCloseMobile();
          }}
          className="inline-flex flex-1 items-center gap-2.5 rounded-full bg-[#E8F0FE] px-4 py-2.5 text-sm font-medium text-[#0B57D0] transition-colors hover:bg-[#D3E3FD] dark:bg-[#282A2C] dark:text-[#E3E3E3] dark:hover:bg-[#333537]"
        >
          <Plus className="h-4 w-4" />
          <span>New Chat</span>
        </button>

        <button
          type="button"
          onClick={onCollapseDesktop}
          title="Collapse sidebar"
          aria-label="Collapse sidebar"
          className="ml-2 hidden h-10 w-10 items-center justify-center rounded-full text-[#444746] hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10 md:inline-flex"
        >
          <PanelLeftClose className="h-5 w-5" />
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          title="Close menu"
          aria-label="Close menu"
          className="ml-2 inline-flex h-10 w-10 items-center justify-center rounded-full text-[#444746] hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10 md:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Search */}
      <div className="px-3 py-1.5">
        <div className="flex items-center gap-2 rounded-full border border-[#E3E3E3] bg-white/80 px-3 py-1.5 text-sm dark:border-[#3C4043] dark:bg-[#131314]/70">
          <Search className="h-3.5 w-3.5 shrink-0 text-[#5F6368] dark:text-[#9AA0A6]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats..."
            className="w-full bg-transparent text-[16px] outline-none placeholder:text-[#5F6368] dark:placeholder:text-[#9AA0A6] md:text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[#5F6368] hover:text-[#1F1F1F] dark:text-[#9AA0A6] dark:hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Folders + Chats */}
      <div className="jimmy-scroll flex-1 overflow-y-auto px-2 py-2">
        {/* Folders Header */}
        <div className="mb-1 flex items-center justify-between px-2.5">
          <span className="text-[11px] font-semibold tracking-wider text-[#5F6368] uppercase dark:text-[#9AA0A6]">
            Folders
          </span>
          <button
            type="button"
            onClick={() => setShowNewFolder((s) => !s)}
            title="New folder"
            className="rounded-full p-1 text-[#5F6368] hover:bg-black/5 hover:text-[#1F1F1F] dark:text-[#9AA0A6] dark:hover:bg-white/10 dark:hover:text-white"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* New Folder Creator */}
        {showNewFolder && (
          <div className="mx-1 mb-3 rounded-2xl border border-[#E3E3E3] bg-white p-2.5 text-xs dark:border-[#3C4043] dark:bg-[#131314]">
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name (e.g. Coding)"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newFolderName.trim()) {
                  onCreateFolder(newFolderName, newFolderColor, newFolderIcon);
                  setNewFolderName('');
                  setShowNewFolder(false);
                }
              }}
              className="mb-2 w-full rounded-lg border border-[#E3E3E3] bg-transparent px-2.5 py-1.5 text-[16px] outline-none dark:border-[#3C4043] md:text-xs"
              autoFocus
            />
            <div className="mb-2 flex items-center justify-between">
              <div className="flex gap-1.5">
                {(Object.keys(FOLDER_DOTS) as FolderColor[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewFolderColor(c)}
                    className={`h-4 w-4 rounded-full ${FOLDER_DOTS[c]} ${
                      newFolderColor === c ? 'ring-2 ring-[#0B57D0] ring-offset-1 dark:ring-[#A8C7FA]' : ''
                    }`}
                  />
                ))}
              </div>
              <div className="flex gap-1">
                {(['folder', 'code', 'book', 'sparkles', 'briefcase'] as FolderIcon[]).map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => setNewFolderIcon(ic)}
                    className={`rounded-md p-1 ${
                      newFolderIcon === ic ? 'bg-[#E8F0FE] dark:bg-[#282A2C]' : ''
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
                className="rounded-full px-2.5 py-1 text-[11px] text-[#5F6368] hover:bg-black/5 dark:text-[#9AA0A6]"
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
                className="rounded-full bg-[#0B57D0] px-3 py-1 text-[11px] font-medium text-white dark:bg-[#A8C7FA] dark:text-[#062E6F]"
              >
                Create
              </button>
            </div>
          </div>
        )}

        {/* Custom Folders List */}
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
              className={`mb-1.5 rounded-xl transition-colors ${
                isDragTarget ? 'bg-[#E8F0FE] ring-1 ring-[#0B57D0] dark:bg-[#282A2C] dark:ring-[#A8C7FA]' : ''
              }`}
            >
              <div className="group flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/5">
                <button
                  type="button"
                  onClick={() => onToggleFolderCollapsed(folder.id)}
                  className="text-[#5F6368] dark:text-[#9AA0A6]"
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
                    className="flex-1 bg-transparent text-xs font-medium outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => onToggleFolderCollapsed(folder.id)}
                    className="flex-1 truncate text-left text-[13px] font-medium"
                  >
                    {folder.name}
                    <span className="ml-1.5 text-[11px] font-normal text-[#5F6368] dark:text-[#9AA0A6]">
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
                    className="rounded-full p-1 hover:bg-black/10 dark:hover:bg-white/10"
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
                    className="rounded-full p-1 hover:bg-black/10 dark:hover:bg-white/10"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteFolder(folder.id)}
                    title="Delete folder"
                    className="rounded-full p-1 hover:bg-rose-500/15 hover:text-rose-500"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div className="ml-3 space-y-0.5 border-l border-[#E3E3E3] pl-1.5 dark:border-[#3C4043]">
                  {folderChats.length === 0 ? (
                    <p className="px-3 py-1 text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
                      Drag a chat here
                    </p>
                  ) : (
                    folderChats.map(renderChatRow)
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Recent (Uncategorized) */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOverTarget('recent');
          }}
          onDragLeave={() => setDragOverTarget(null)}
          onDrop={(e) => handleDropOnFolder(e, null)}
          className={`mt-3 rounded-xl transition-colors ${
            dragOverTarget === 'recent' ? 'bg-[#E8F0FE]/60 dark:bg-[#282A2C]/60' : ''
          }`}
        >
          <div className="px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-[#5F6368] uppercase dark:text-[#9AA0A6]">
            Recent
          </div>
          {uncategorizedChats.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-[#5F6368] dark:text-[#9AA0A6]">
              {chats.length === 0 ? 'Your conversations appear here.' : 'No uncategorized chats.'}
            </p>
          ) : (
            <div className="space-y-0.5">{uncategorizedChats.map(renderChatRow)}</div>
          )}
        </div>
      </div>

      {/* Bottom Footer: Google Drive Sync, Theme, User Settings, Admin */}
      <div className="space-y-1 border-t border-[#E3E3E3] p-2.5 dark:border-[#3C4043]">
        {/* Google Drive Sync Card */}
        <div className="mb-1.5 rounded-2xl border border-[#E3E3E3] bg-white/70 p-2.5 text-xs dark:border-[#3C4043] dark:bg-[#131314]/70">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 truncate">
              {syncStatus === 'error' ? (
                <CloudOff className="h-4 w-4 shrink-0 text-rose-500" />
              ) : (
                <Cloud
                  className={`h-4 w-4 shrink-0 ${
                    syncStatus === 'synced' || lastSyncedAt
                      ? 'text-emerald-500'
                      : 'text-[#5F6368] dark:text-[#9AA0A6]'
                  }`}
                />
              )}
              <span className="truncate font-medium">
                {syncStatus === 'syncing'
                  ? 'Saving to Drive...'
                  : sessionExpired
                    ? 'Google Session Expired'
                    : syncStatus === 'error'
                      ? 'Drive Sync Error'
                      : syncStatus === 'synced' || lastSyncedAt
                        ? 'Synced to Drive'
                        : 'Google Drive Backup'}
              </span>
            </div>
            {sessionExpired && onReconnectGoogle ? (
              <button
                type="button"
                onClick={onReconnectGoogle}
                disabled={syncStatus === 'syncing'}
                title="1-hour Google session expired — click to reconnect"
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-500/30 disabled:opacity-50 dark:text-amber-300"
              >
                <RefreshCw className={`h-3 w-3 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                <span>Reconnect</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSyncDrive}
                disabled={syncStatus === 'syncing'}
                title={hasDriveClientId ? 'Sync to Jimmy_AI_Backups' : 'Configure Google Client ID in Settings'}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#E8F0FE] px-2.5 py-1 text-[11px] font-medium text-[#0B57D0] hover:bg-[#D3E3FD] disabled:opacity-50 dark:bg-[#282A2C] dark:text-[#A8C7FA]"
              >
                <RefreshCw className={`h-3 w-3 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                <span>Sync</span>
              </button>
            )}
          </div>
          {syncError && (
            <p className="mt-1 break-words text-[10px] leading-snug text-rose-500" title={syncError}>
              {syncError}
            </p>
          )}
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#5F6368] dark:text-[#9AA0A6]">
            <span>
              {lastSyncedAt
                ? `Last: ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : 'Local IndexedDB'}
            </span>
            <button
              type="button"
              onClick={onRestoreDrive}
              disabled={syncStatus === 'syncing'}
              className="underline hover:text-[#1F1F1F] dark:hover:text-white"
            >
              Restore
            </button>
          </div>
        </div>

        <div className={`grid gap-1 ${isAdmin ? 'grid-cols-3' : 'grid-cols-2'}`}>
          <button
            type="button"
            onClick={onToggleTheme}
            title={resolvedDark ? 'Switch to Day Mode' : 'Switch to Night Mode'}
            className="flex items-center justify-center gap-1.5 rounded-full py-2 text-xs hover:bg-black/5 dark:hover:bg-white/5"
          >
            {resolvedDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            <span>{resolvedDark ? 'Day' : 'Night'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenUserSettings();
              onCloseMobile();
            }}
            title="My API Keys & Settings (BYOK)"
            className="flex items-center justify-center gap-1.5 rounded-full py-2 text-xs hover:bg-black/5 dark:hover:bg-white/5"
          >
            <Settings className="h-4 w-4" />
            <span>BYOK Keys</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                onOpenAdminPanel();
                onCloseMobile();
              }}
              title="Admin Panel"
              className="flex items-center justify-center gap-1.5 rounded-full py-2 text-xs hover:bg-black/5 dark:hover:bg-white/5"
            >
              <ShieldCheck className="h-4 w-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
              <span>Admin</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside
        className={`hidden shrink-0 overflow-hidden transition-[width] duration-200 ease-out md:block ${
          isOpen ? 'w-[285px]' : 'w-0'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Smooth mobile slide-over drawer (<768px) */}
      <div
        className={`fixed inset-0 z-40 flex transition-opacity duration-200 md:hidden ${
          isOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
        aria-hidden={!isOpen}
      >
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-xs"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
        <div
          className={`relative z-10 h-full shadow-2xl transition-transform duration-200 ease-out ${
            isOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {sidebarContent}
        </div>
      </div>
    </>
  );
}
