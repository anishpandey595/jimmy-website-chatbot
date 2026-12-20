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
      className="mx-auto w-full max-w-3xl px-3 pt-2 sm:px-6"
      style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      <div
        className={`rounded-[28px] border px-3 py-2 shadow-sm transition-colors ${
          isDragging
            ? 'border-[#0B57D0] bg-[#E8F0FE]/60 dark:border-[#A8C7FA] dark:bg-[#282A2C]'
            : 'border-[#E3E3E3] bg-[#F0F4F9] focus-within:border-[#0B57D0]/50 focus-within:bg-white dark:border-[#3C4043] dark:bg-[#1E1F20] dark:focus-within:border-[#A8C7FA]/50 dark:focus-within:bg-[#232426]'
        }`}
      >
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2 px-1 pt-1">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="relative flex items-center gap-2 rounded-xl border border-[#E3E3E3] bg-white p-1.5 pr-7 text-xs dark:border-[#3C4043] dark:bg-[#282A2C]"
              >
                {att.type.startsWith('image/') ? (
                  <img src={att.dataUrl} alt={att.name} className="h-10 w-10 rounded-lg object-cover" />
                ) : att.type.startsWith('audio/') ? (
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#F0F4F9] dark:bg-[#1E1F20]">
                    <FileAudio className="h-4 w-4 text-emerald-500" />
                  </div>
                ) : (
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#F0F4F9] dark:bg-[#1E1F20]">
                    <FileText className="h-4 w-4 text-rose-500" />
                  </div>
                )}
                <span className="max-w-[120px] truncate text-[#1F1F1F] dark:text-[#E3E3E3]">
                  {att.name}
                </span>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                  aria-label={`Remove ${att.name}`}
                  className="absolute right-1.5 top-1.5 rounded-full p-0.5 text-[#5F6368] hover:bg-black/10 dark:text-[#9AA0A6] dark:hover:bg-white/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-end gap-1.5 sm:gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,audio/*,.pdf,.txt,.md,.json,.csv,.py,.ts,.tsx,.js,.jsx,.html,.css"
            onChange={handleFileSelect}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Attach image, audio, PDF, or code"
            aria-label="Attach file"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#444746] transition-colors hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10"
          >
            <Plus className="h-5 w-5" />
          </button>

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
                    : 'Ask Jimmy anything, or drop files...'
            }
            rows={1}
            className="jimmy-scroll max-h-[180px] min-h-[40px] flex-1 resize-none bg-transparent py-2 text-[16px] leading-6 text-[#1F1F1F] placeholder-[#5F6368] outline-none dark:text-[#E3E3E3] dark:placeholder-[#9AA0A6]"
          />

          {speechSupported && (
            <button
              type="button"
              onClick={toggleVoice}
              title={isListening ? 'Stop listening' : 'Voice input'}
              aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${
                isListening
                  ? 'animate-pulse bg-rose-500/15 text-rose-500'
                  : 'text-[#444746] hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10'
              }`}
            >
              {isListening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
          )}

          {isGenerating ? (
            <button
              type="button"
              onClick={onStop}
              title="Stop generating"
              aria-label="Stop generating"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1F1F1F] text-white transition-transform active:scale-95 dark:bg-[#E3E3E3] dark:text-[#131314]"
            >
              <Square className="h-4 w-4 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!canSend}
              title="Send message"
              aria-label="Send message"
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-all ${
                canSend
                  ? 'bg-[#0B57D0] text-white hover:bg-[#0842A0] active:scale-95 dark:bg-[#A8C7FA] dark:text-[#062E6F] dark:hover:bg-[#8AB4F8]'
                  : 'cursor-not-allowed text-[#5F6368]/40 dark:text-[#9AA0A6]/40'
              }`}
            >
              <ArrowUp className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Creation Tool Chips */}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-[#E3E3E3]/70 pt-1.5 dark:border-[#3C4043]/70">
          <button
            type="button"
            onClick={() => setToolMode(activeToolMode === 'image' ? 'chat' : 'image')}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              activeToolMode === 'image'
                ? 'bg-[#0B57D0] text-white dark:bg-[#A8C7FA] dark:text-[#062E6F]'
                : 'text-[#444746] hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            <span>Create Image</span>
          </button>

          {activeToolMode === 'image' && (
            <div className="inline-flex items-center gap-0.5 rounded-full border border-[#E3E3E3] bg-white p-0.5 dark:border-[#3C4043] dark:bg-[#131314]">
              {(['1:1', '16:9', '9:16'] as const).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => setAspectRatio(ratio)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                    aspectRatio === ratio
                      ? 'bg-[#E8F0FE] text-[#0B57D0] dark:bg-[#282A2C] dark:text-[#A8C7FA]'
                      : 'text-[#5F6368] hover:text-[#1F1F1F] dark:text-[#9AA0A6] dark:hover:text-[#E3E3E3]'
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
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              activeToolMode === 'pdf'
                ? 'bg-rose-600 text-white dark:bg-rose-400 dark:text-[#1F1F1F]'
                : 'text-[#444746] hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Create PDF</span>
          </button>

          <button
            type="button"
            onClick={() => setToolMode(activeToolMode === 'audio' ? 'chat' : 'audio')}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              activeToolMode === 'audio'
                ? 'bg-emerald-600 text-white dark:bg-emerald-400 dark:text-[#1F1F1F]'
                : 'text-[#444746] hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10'
            }`}
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>Create Audio</span>
          </button>
        </div>
      </div>

      <p className="mt-1.5 text-center text-[11px] text-[#5F6368] dark:text-[#8E918F]">
        Zero-server local storage • Jimmy can make mistakes
      </p>
    </div>
  );
}
