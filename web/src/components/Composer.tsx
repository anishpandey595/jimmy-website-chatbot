import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowUp,
  FileAudio,
  FileText,
  Image as ImageIcon,
  Mic,
  MicOff,
  Plus,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { processFileAttachment } from '../services/files';
import type { TelemetryWarningResult } from '../services/uiHelpers';
import type { Attachment, ComposerToolMode, ImageAspectRatio } from '../types';

interface ComposerProps {
  onSend: (
    text: string,
    attachments: Attachment[],
    toolMode?: ComposerToolMode,
    aspectRatio?: ImageAspectRatio
  ) => void;
  onStop: () => void;
  isGenerating: boolean;
  sendOnEnter: boolean;
  toolMode?: ComposerToolMode;
  onChangeToolMode?: (mode: ComposerToolMode) => void;
  telemetryWarning?: TelemetryWarningResult | null;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function Composer({
  onSend,
  onStop,
  isGenerating,
  sendOnEnter,
  toolMode: externalToolMode,
  onChangeToolMode,
  telemetryWarning,
}: ComposerProps) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [isListening, setIsListening] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [internalToolMode, setInternalToolMode] = useState<ComposerToolMode>('chat');
  const [aspectRatio, setAspectRatio] = useState<ImageAspectRatio>('1:1');

  const activeToolMode = externalToolMode ?? internalToolMode;
  const setToolMode = (next: ComposerToolMode) => {
    setInternalToolMode(next);
    onChangeToolMode?.(next);
  };

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition
    );

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [text]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const addFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const results = await Promise.all(files.slice(0, 4).map(processFileAttachment));
    const valid = results.filter((a): a is Attachment => a !== null);
    if (valid.length > 0) {
      setAttachments((prev) => [...prev, ...valid].slice(0, 4));
    }
  };

  const handleSubmit = () => {
    if (isGenerating) return;
    const trimmed = text.trim();
    if (!trimmed && attachments.length === 0) return;
    onSend(trimmed, attachments, activeToolMode, aspectRatio);
    setText('');
    setAttachments([]);
    if (activeToolMode !== 'chat') {
      setToolMode('chat');
    }
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && sendOnEnter) {
      const isTouch = window.matchMedia('(pointer: coarse)').matches;
      if (!isTouch) {
        e.preventDefault();
        handleSubmit();
      }
    }
  };

  const handleFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    await addFiles(files);
    e.target.value = '';
  };

  const handlePaste = async (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const files = items
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((f): f is File => f !== null);
    if (files.length > 0) {
      e.preventDefault();
      await addFiles(files);
    }
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer?.files || []);
    await addFiles(files);
  };

  const toggleVoice = () => {
    if (!speechSupported) return;
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const SpeechCtor = ((window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as new () => SpeechRecognitionInstance;

    const recognition = new SpeechCtor();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    const baseText = text ? `${text.trimEnd()} ` : '';
    recognition.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      setText(baseText + transcript);
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);

    recognitionRef.current = recognition;
    setIsListening(true);
    recognition.start();
  };

  const canSend = (text.trim().length > 0 || attachments.length > 0) && !isGenerating;

  return (
    <div
      className="mx-auto w-full max-w-3xl px-3 pt-1.5 sm:px-6"
      style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      {/* Inline warning pill ONLY when context > 75% or remaining quota < 15% */}
      {telemetryWarning?.show && (
        <div className="mb-2 flex justify-center">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-3 w-3 shrink-0" />
            <span>{telemetryWarning.message}</span>
          </div>
        </div>
      )}

      {/* One Unified Floating Command Composer Card */}
      <div
        className={`rounded-2xl border bg-[var(--bg-surface)] px-3 pt-2.5 pb-2 shadow-sm transition-all duration-150 ${
          isDragging
            ? 'border-[var(--accent)] ring-2 ring-[var(--accent-ring)]'
            : 'border-[var(--border-subtle)] focus-within:border-[var(--accent)]/60 focus-within:ring-1 focus-within:ring-[var(--accent-ring)]'
        }`}
      >
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="relative flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1.5 pr-7 text-xs"
              >
                {att.type.startsWith('image/') ? (
                  <img
                    src={att.dataUrl}
                    alt={att.name}
                    className="h-9 w-9 rounded-lg object-cover"
                  />
                ) : att.type.startsWith('audio/') ? (
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--bg-subtle)]">
                    <FileAudio className="h-4 w-4 text-emerald-500" />
                  </div>
                ) : (
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--bg-subtle)]">
                    <FileText className="h-4 w-4 text-rose-500" />
                  </div>
                )}
                <span className="max-w-[120px] truncate text-[var(--text-primary)]">
                  {att.name}
                </span>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                  aria-label={`Remove ${att.name}`}
                  className="absolute top-1 right-1 rounded-full p-0.5 text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,audio/*,.pdf,.txt,.md,.json,.csv,.py,.ts,.tsx,.js,.jsx,.html,.css"
          onChange={handleFileSelect}
          className="hidden"
        />

        {/* Auto-growing prompt input */}
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={
            activeToolMode === 'image'
              ? 'Describe the image to generate...'
              : activeToolMode === 'pdf'
                ? 'Describe the PDF report or document to create...'
                : activeToolMode === 'audio'
                  ? 'Enter text or topic to generate downloadable audio...'
                  : 'Message Jimmy, or drop files...'
          }
          rows={1}
          className="jimmy-scroll max-h-[180px] min-h-[36px] w-full resize-none bg-transparent px-1 py-1 text-[16px] leading-6 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none sm:text-[14.5px]"
        />

        {/* Integrated Single Toolbar Inside the Card */}
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach image, audio, PDF, or code"
              aria-label="Attach file"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-all duration-150 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] active:scale-[0.94]"
            >
              <Plus className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setToolMode(activeToolMode === 'image' ? 'chat' : 'image')}
              className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-all duration-150 active:scale-[0.97] ${
                activeToolMode === 'image'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Image</span>
            </button>

            {activeToolMode === 'image' && (
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
                {(['1:1', '16:9', '9:16'] as const).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAspectRatio(ratio)}
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium transition-all duration-150 active:scale-[0.96] ${
                      aspectRatio === ratio
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => setToolMode(activeToolMode === 'pdf' ? 'chat' : 'pdf')}
              className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-all duration-150 active:scale-[0.97] ${
                activeToolMode === 'pdf'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">PDF</span>
            </button>

            <button
              type="button"
              onClick={() => setToolMode(activeToolMode === 'audio' ? 'chat' : 'audio')}
              className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-all duration-150 active:scale-[0.97] ${
                activeToolMode === 'audio'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Audio</span>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {speechSupported && (
              <button
                type="button"
                onClick={toggleVoice}
                title={isListening ? 'Stop listening' : 'Voice input'}
                aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-all duration-150 active:scale-[0.94] ${
                  isListening
                    ? 'animate-pulse bg-rose-500/15 text-rose-500'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
            )}

            {isGenerating ? (
              <button
                type="button"
                onClick={onStop}
                title="Stop generating"
                aria-label="Stop generating"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--text-primary)] text-[var(--bg-canvas)] transition-transform active:scale-95"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!canSend}
                title="Send message"
                aria-label="Send message"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-all duration-150 ${
                  canSend
                    ? 'bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] active:scale-[0.94]'
                    : 'cursor-not-allowed bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                }`}
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      <p className="mt-1.5 text-center text-[11px] text-[var(--text-muted)]">
        Local-first privacy • Jimmy can make mistakes
      </p>
    </div>
  );
}
