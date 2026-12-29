export type Role = 'user' | 'assistant';

export type ProviderId = 'gemini' | 'groq' | 'nvidia' | 'grok' | 'kaggle' | 'openrouter' | 'custom';

export type CapabilityBadge =
  | 'Vision'
  | 'Reasoning'
  | 'Fast'
  | 'Audio'
  | 'PDF'
  | 'Code'
  | 'Uncensored';

export type ThemeMode = 'system' | 'light' | 'dark';

export type ArtifactType = 'image' | 'pdf' | 'audio';
export type ImageAspectRatio = '1:1' | '16:9' | '9:16';
export type ComposerToolMode = 'chat' | 'image' | 'pdf' | 'audio';

export type AuthSyncStatus =
  | 'initializing'
  | 'unauthenticated'
  | 'guest'
  | 'authenticated_syncing'
  | 'authenticated_synced'
  | 'reauth_required'
  | 'sync_error';

export interface MessageArtifact {
  id: string;
  type: ArtifactType;
  title: string;
  prompt?: string;
  url?: string;
  blobKey?: string;
  mimeType?: string;
  provider?: string;
  width?: number;
  height?: number;
  aspectRatio?: ImageAspectRatio;
  voiceId?: string;
  voiceLabel?: string;
  markdownSource?: string;
  createdAt: number;
}

export interface Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
  dataUrl: string;
  textContent?: string;
}

export interface Message {
  id: string;
  role: Role;
  content: string;
  reasoning?: string;
  attachments?: Attachment[];
  artifacts?: MessageArtifact[];
  createdAt: number;
  isError?: boolean;
  modelId?: string;
}

export type FolderColor = 'blue' | 'purple' | 'emerald' | 'amber' | 'rose' | 'slate';
export type FolderIcon = 'folder' | 'code' | 'book' | 'sparkles' | 'user' | 'briefcase';

export interface Folder {
  id: string;
  name: string;
  color: FolderColor;
  icon: FolderIcon;
  collapsed?: boolean;
  createdAt: number;
  updatedAt?: number;
}

export interface ChatSession {
  id: string;
  title: string;
  folderId: string | null;
  messages: Message[];
  createdAt: number;
  updatedAt: number;
  pinned?: boolean;
}

export type UserRole = 'super_admin' | 'admin' | 'user';

export interface ModelDefinition {
  id: string;
  name: string;
  provider: ProviderId;
  badges: CapabilityBadge[];
  enabled: boolean;
  source?: 'admin' | 'byok' | 'user_kaggle';
}

export interface UserProfile {
  mode: 'guest' | 'google';
  name: string;
  email?: string;
  picture?: string;
}

export interface WorkerMeResponse {
  email: string;
  name: string;
  picture?: string;
  role: UserRole;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
  approved: boolean;
  dailyLimit: number;
  usedToday: number;
  models: ModelDefinition[];
  defaultModelId: string;
  globalSystemPrompt: string;
}

export interface DirectoryUser {
  email: string;
  name: string;
  picture?: string;
  role: UserRole;
  firstSeenAt: number | null;
  lastSeenAt: number | null;
}

export interface AdminUsersResponse {
  superAdminEmail: string;
  delegatedAdmins: string[];
  users: DirectoryUser[];
}

export interface UserKagglePreset {
  id: string;
  modelId: string;
  label: string;
  summary: string;
  contextLength: string;
  accelerator: 'GPU T4 x2' | 'GPU T4';
  requireDualT4: boolean;
  badges: CapabilityBadge[];
}

export interface UserKaggleStatusResponse {
  connected: boolean;
  tunnelUrl: string;
  models: string[];
  activeModel: string;
  updatedAt: number | null;
  hasPairingToken: boolean;
  presets: UserKagglePreset[];
}

export interface UserKaggleCellResponse {
  ok: boolean;
  presetId: string;
  modelId: string;
  label: string;
  contextLength: string;
  requireDualT4: boolean;
  tokenRotated: boolean;
  tokenHint: string;
  script: string;
}

export interface ApprovedUserRule {
  email: string;
  allowedModels: string[];
  dailyLimit: number;
  allowKaggle?: boolean;
  note?: string;
}

export type KaggleGpuState = 'offline' | 'starting' | 'online' | 'stopping';
export type KaggleAcceleratorTier = 'single-t4' | 'dual-t4';
export type KaggleTierId = 'fast_14b' | 'uncensored_32b';

export interface KaggleNotebookConfig {
  fast14bSlug: string;
  dual32bSlug: string;
  fast14bModelId: string;
  dual32bModelId: string;
  idleTimeoutMinutes: number;
}

export interface KaggleAutoConnectCellResponse {
  ok: boolean;
  tier: KaggleTierId;
  gpuTier: KaggleAcceleratorTier;
  notebookSlug: string;
  modelId: string;
  idleTimeoutMinutes: number;
  runToken: string;
  authMode: 'register_token' | 'webhook_secret';
  script: string;
}

export interface KaggleGpuStatusResponse {
  state: KaggleGpuState;
  status?: KaggleGpuState;
  tier?: KaggleTierId;
  acceleratorTier?: KaggleAcceleratorTier;
  gpuTier?: KaggleAcceleratorTier;
  notebookSlug?: string | null;
  activeModel: string;
  uptimeSeconds: number;
  idleCountdownSeconds: number;
  idleTimeoutMinutes: number;
  lastHeartbeat: number | null;
  kernelSlug: string | null;
  stage?: string | null;
  kaggleKernelStatus?: string | null;
  tunnelUrl?: string | null;
  error: string | null;
}

export interface ProviderCapConfig {
  dailyRequests: number;
  weeklyRequests: number;
  monthlyRequests: number;
  dailyTokens: number;
  weeklyTokens: number;
  monthlyTokens: number;
}

export interface UsageBucket {
  requests: number;
  tokens: number;
}

export interface LiveRateLimitSnapshot {
  source: 'live' | 'tracked';
  limitRequests?: number;
  remainingRequests?: number;
  resetRequests?: string;
  limitTokens?: number;
  remainingTokens?: number;
  resetTokens?: string;
  updatedAt: number;
}

export interface ProviderUsageSnapshot {
  provider: ProviderId;
  caps: ProviderCapConfig;
  user: { day: UsageBucket; week: UsageBucket; month: UsageBucket };
  providerTotal: { day: UsageBucket; week: UsageBucket; month: UsageBucket };
  liveHeaders: LiveRateLimitSnapshot;
  resets: {
    dayResetIso: string;
    weekResetIso: string;
    monthResetIso: string;
  };
}

export interface UsageResponse {
  providers: Record<string, ProviderUsageSnapshot>;
}

export interface ChatUsageMeta {
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
  rateLimits: ProviderUsageSnapshot;
}

export interface WorkerAdminConfigResponse {
  defaultModelId: string;
  globalSystemPrompt: string;
  kaggleBaseUrl: string;
  kaggleKeyConfigured: boolean;
  kaggleConfig?: KaggleNotebookConfig;
  providers: {
    gemini: { configured: boolean; last4: string };
    groq: { configured: boolean; last4: string };
    nvidia: { configured: boolean; last4: string };
    grok: { configured: boolean; last4: string };
  };
  models: ModelDefinition[];
  approvedUsers: ApprovedUserRule[];
  providerCaps?: Record<string, ProviderCapConfig>;
}

export interface ByokSettings {
  useByokMode: boolean;
  selectedModelId: string;
  sendOnEnter: boolean;
  autoSpeak: boolean;
  customSystemPrompt: string;
  keys: {
    gemini: string;
    groq: string;
    nvidia: string;
    grok: string;
    openrouter: string;
  };
  kaggleTunnelUrl: string;
  kaggleTunnelApiKey: string;
  kaggleModels: ModelDefinition[];
}

export const DEFAULT_BYOK_MODELS: ModelDefinition[] = [
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite (BYOK)', provider: 'gemini', badges: ['Fast', 'Vision', 'Audio', 'PDF'], enabled: true, source: 'byok' },
  { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B (BYOK)', provider: 'groq', badges: ['Reasoning', 'Code'], enabled: true, source: 'byok' },
  { id: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B (BYOK)', provider: 'groq', badges: ['Fast', 'Code'], enabled: true, source: 'byok' },
  { id: 'qwen/qwen3.8-27b', name: 'Qwen 3.8 27B (BYOK)', provider: 'groq', badges: ['Reasoning', 'Code'], enabled: true, source: 'byok' },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b', name: 'Nemotron 3 Ultra (BYOK)', provider: 'nvidia', badges: ['Reasoning', 'Code'], enabled: true, source: 'byok' },
  { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', name: 'Nemotron 3.5 Super VL (BYOK)', provider: 'nvidia', badges: ['Vision', 'Reasoning'], enabled: true, source: 'byok' },
  { id: 'grok-3-mini', name: 'Grok 3 Mini (BYOK)', provider: 'grok', badges: ['Fast', 'Reasoning'], enabled: true, source: 'byok' },
  { id: 'anthropic/claude-3.5-sonnet', name: 'Claude 3.5 Sonnet (OpenRouter)', provider: 'openrouter', badges: ['Code', 'Reasoning'], enabled: true, source: 'byok' },
];

export const DEFAULT_BYOK_SETTINGS: ByokSettings = {
  useByokMode: false,
  selectedModelId: 'gemini-3.5-flash-lite',
  sendOnEnter: true,
  autoSpeak: false,
  customSystemPrompt:
    'You are Jimmy, a helpful, accurate, and concise AI assistant. Use clean Markdown, LaTeX math ($...$ / $$...$$), and fenced code blocks when helpful.',
  keys: {
    gemini: '',
    groq: '',
    nvidia: '',
    grok: '',
    openrouter: '',
  },
  kaggleTunnelUrl: '',
  kaggleTunnelApiKey: 'ollama',
  kaggleModels: [],
};

export interface DriveBackupPayload {
  version: number;
  exportedAt: number;
  ownerEmail?: string;
  chats: ChatSession[];
  folders: Folder[];
  byokSettings: ByokSettings;
  deletedChatIds?: Record<string, number>;
  deletedFolderIds?: Record<string, number>;
}

export const GOOGLE_CLIENT_ID = (
  import.meta.env.VITE_GOOGLE_CLIENT_ID ||
  '908812051835-uc2helbt56acds298f91dn7gvc9tok5j.apps.googleusercontent.com'
).trim();

export const WORKER_URL = (import.meta.env.VITE_WORKER_URL || '').trim().replace(/\/+$/, '');
