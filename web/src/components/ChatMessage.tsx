import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import rehypeSanitize from 'rehype-sanitize';
import {
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  FileDown,
  FileText,
  Pencil,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { loadMediaBlob } from '../services/db';
import { downloadPdfFromMarkdown } from '../services/pdfExport';
import { parseThinkingContent } from '../services/thinkingParser';
import type { Message, MessageArtifact } from '../types';
import { JimmyLogo } from './JimmyLogo';

interface ChatMessageProps {
  message: Message;
  isStreaming?: boolean;
  streamingStatus?: string | null;
  isSpeaking?: boolean;
  onRegenerate?: () => void;
  onEditUserMessage?: (messageId: string, newContent: string) => void;
  onToggleSpeak?: (messageId: string, text: string) => void;
  onOpenArtifact?: (artifact: MessageArtifact) => void;
  onRegenerateImage?: (artifact: MessageArtifact) => void;
}

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    const props = (node as { props?: { children?: ReactNode } }).props;
    return extractText(props?.children);
  }
  return '';
}

function CodeBlock({ className, children }: { className?: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const match = /language-([\w-]+)/.exec(className || '');
  const lang = match?.[1] || 'code';
  const rawCode = extractText(children).replace(/\n$/, '');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] dark:border-[#3C4043] dark:bg-[#1E1F20]">
      <div className="flex items-center justify-between border-b border-[#E3E3E3] bg-[#EFF3F8] px-3.5 py-1.5 text-xs text-[#5F6368] dark:border-[#3C4043] dark:bg-[#282A2C] dark:text-[#C4C7C5]">
        <span className="font-mono lowercase">{lang}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? 'Copied' : 'Copy Code'}</span>
        </button>
      </div>
      <pre className="jimmy-scroll overflow-x-auto p-3.5 text-[13px] leading-relaxed">
        <code className={className}>{children}</code>
      </pre>
    </div>
  );
}

function ArtifactCard({
  artifact,
  onOpenArtifact,
  onRegenerateImage,
}: {
  artifact: MessageArtifact;
  onOpenArtifact?: (artifact: MessageArtifact) => void;
  onRegenerateImage?: (artifact: MessageArtifact) => void;
}) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(artifact.url || null);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [audioRate, setAudioRate] = useState(1);

  useEffect(() => {
    let active = true;
    if (artifact.url) {
      setResolvedUrl(artifact.url);
      return;
    }
    if (artifact.blobKey) {
      void loadMediaBlob(artifact.blobKey).then((rec) => {
        if (active && rec?.dataUrl) setResolvedUrl(rec.dataUrl);
      });
    }
    return () => {
      active = false;
    };
  }, [artifact.url, artifact.blobKey]);

  if (artifact.type === 'image') {
    return (
      <div className="my-3 overflow-hidden rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] dark:border-[#3C4043] dark:bg-[#1E1F20]">
        <div className="relative bg-black/5 dark:bg-black/30">
          {!imgLoaded && resolvedUrl && (
            <div className="h-64 w-full animate-pulse bg-[#E8F0FE]/60 dark:bg-[#282A2C]" />
          )}
          {resolvedUrl ? (
            <img
              src={resolvedUrl}
              alt={artifact.title}
              onLoad={() => setImgLoaded(true)}
              onClick={() => onOpenArtifact?.(artifact)}
              className={`max-h-[420px] w-full cursor-zoom-in object-contain ${imgLoaded ? 'block' : 'hidden'}`}
            />
          ) : (
            <div className="flex h-40 items-center justify-center text-xs text-[#5F6368] dark:text-[#9AA0A6]">
              Image available on device where generated
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs">
          <span className="truncate text-[#5F6368] dark:text-[#9AA0A6]">
            {artifact.width || 768}×{artifact.height || 768} • {artifact.provider || 'AI Image'}
          </span>
          <div className="flex items-center gap-1.5">
            {onOpenArtifact && (
              <button
                type="button"
                onClick={() => onOpenArtifact(artifact)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Preview</span>
              </button>
            )}
            {onRegenerateImage && (
              <button
                type="button"
                onClick={() => onRegenerateImage(artifact)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Regenerate</span>
              </button>
            )}
            {resolvedUrl && (
              <a
                href={resolvedUrl}
                download={`${artifact.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36) || 'image'}.jpg`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-full bg-[#0B57D0] px-2.5 py-1 text-white hover:bg-[#0842A0] dark:bg-[#A8C7FA] dark:text-[#062E6F]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download</span>
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (artifact.type === 'pdf') {
    return (
      <div className="my-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] p-3.5 dark:border-[#3C4043] dark:bg-[#1E1F20]">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400">
            <FileText className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
              {artifact.title}
            </div>
            <div className="text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
              Styled A4 PDF Document
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {onOpenArtifact && (
            <button
              type="button"
              onClick={() => onOpenArtifact(artifact)}
              className="inline-flex items-center gap-1 rounded-full border border-[#E3E3E3] px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-[#3C4043] dark:hover:bg-white/10"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Preview</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void downloadPdfFromMarkdown(artifact.title, artifact.markdownSource || '')}
            className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download .pdf</span>
          </button>
        </div>
      </div>
    );
  }

  // Audio artifact
  return (
    <div className="my-3 space-y-2.5 rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] p-3.5 dark:border-[#3C4043] dark:bg-[#1E1F20]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileAudio className="h-4 w-4 text-emerald-500" />
          <span className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
            {artifact.voiceLabel || 'Generated Audio'}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <select
            value={audioRate}
            onChange={(e) => setAudioRate(Number(e.target.value))}
            aria-label="Audio playback speed"
            className="rounded-full border border-[#E3E3E3] bg-white px-2 py-0.5 text-[11px] dark:border-[#3C4043] dark:bg-[#131314]"
          >
            <option value={0.75}>0.75x</option>
            <option value={1}>1x</option>
            <option value={1.25}>1.25x</option>
            <option value={1.5}>1.5x</option>
          </select>
          {resolvedUrl && (
            <a
              href={resolvedUrl}
              download={`${artifact.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36) || 'audio'}.wav`}
              className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
            >
              <Download className="h-3 w-3" />
              <span>.wav</span>
            </a>
          )}
        </div>
      </div>
      {resolvedUrl ? (
        <audio
          controls
          src={resolvedUrl}
          ref={(el) => {
            if (el) el.playbackRate = audioRate;
          }}
          className="h-9 w-full"
        />
      ) : (
        <p className="text-xs text-[#5F6368] dark:text-[#9AA0A6]">
          Audio blob stored locally on original device.
        </p>
      )}
    </div>
  );
}

export function ChatMessage({
  message,
  isStreaming = false,
  streamingStatus,
  isSpeaking = false,
  onRegenerate,
  onEditUserMessage,
  onToggleSpeak,
  onOpenArtifact,
  onRegenerateImage,
}: ChatMessageProps) {
  const [copied, setCopied] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(message.content);
  const [thinkExpanded, setThinkExpanded] = useState(false);
  const prevThinkingOpenRef = useRef(false);

  const parsedAssistant = useMemo(
    () =>
      message.role === 'assistant' && !message.isError
        ? parseThinkingContent(message.content, isStreaming, message.reasoning)
        : {
            thinking: '',
            answer: message.content,
            isThinkingOpen: false,
            hasThinking: false,
          },
    [message.role, message.isError, message.content, message.reasoning, isStreaming]
  );

  // Auto-collapse the Thinking accordion the moment </think> closes and the final answer begins
  useEffect(() => {
    if (prevThinkingOpenRef.current && !parsedAssistant.isThinkingOpen) {
      setThinkExpanded(false);
    }
    prevThinkingOpenRef.current = parsedAssistant.isThinkingOpen;
  }, [parsedAssistant.isThinkingOpen]);

  const cleanAnswer = parsedAssistant.answer;

  const handleExportPdf = async () => {
    if (!cleanAnswer.trim() || exportingPdf) return;
    setExportingPdf(true);
    try {
      const firstLine = cleanAnswer.split('\n')[0]?.replace(/^#+\s*/, '').slice(0, 60) || 'AskJimmy Response';
      await downloadPdfFromMarkdown(firstLine, cleanAnswer);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(cleanAnswer);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore
    }
  };

  const handleSaveEdit = () => {
    const trimmed = editValue.trim();
    if (!trimmed) return;
    setIsEditing(false);
    if (trimmed !== message.content && onEditUserMessage) {
      onEditUserMessage(message.id, trimmed);
    }
  };

  if (message.role === 'user') {
    return (
      <div className="group flex flex-col items-end">
        {message.attachments && message.attachments.length > 0 && (
          <div className="mb-2 flex max-w-[85%] flex-wrap justify-end gap-2">
            {message.attachments.map((att) =>
              att.type.startsWith('image/') ? (
                <img
                  key={att.id}
                  src={att.dataUrl}
                  alt={att.name}
                  className="max-h-48 rounded-2xl border border-[#E3E3E3] object-cover dark:border-[#3C4043]"
                />
              ) : att.type.startsWith('audio/') ? (
                <div
                  key={att.id}
                  className="flex items-center gap-2 rounded-xl border border-[#E3E3E3] bg-[#F0F4F9] px-3 py-2 text-xs text-[#1F1F1F] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#E3E3E3]"
                >
                  <FileAudio className="h-4 w-4 text-emerald-500" />
                  <span className="max-w-[160px] truncate">{att.name}</span>
                </div>
              ) : (
                <div
                  key={att.id}
                  className="flex items-center gap-2 rounded-xl border border-[#E3E3E3] bg-[#F0F4F9] px-3 py-2 text-xs text-[#1F1F1F] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#E3E3E3]"
                >
                  <FileText className="h-4 w-4 text-rose-500" />
                  <span className="max-w-[180px] truncate">{att.name}</span>
                </div>
              )
            )}
          </div>
        )}

        {isEditing ? (
          <div className="w-full max-w-xl rounded-2xl border border-[#0B57D0] bg-[#F0F4F9] p-3 dark:border-[#A8C7FA] dark:bg-[#1E1F20]">
            <textarea
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              rows={3}
              className="w-full resize-none bg-transparent text-[16px] leading-relaxed text-[#1F1F1F] outline-none dark:text-[#E3E3E3]"
              autoFocus
            />
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditValue(message.content);
                  setIsEditing(false);
                }}
                className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium text-[#5F6368] hover:bg-black/5 dark:text-[#C4C7C5] dark:hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                className="rounded-full bg-[#0B57D0] px-3.5 py-1 text-xs font-medium text-white hover:bg-[#0842A0] dark:bg-[#A8C7FA] dark:text-[#062E6F] dark:hover:bg-[#8AB4F8]"
              >
                Update &amp; Send
              </button>
            </div>
          </div>
        ) : (
          <div className="flex max-w-[88%] items-start gap-2 sm:max-w-[78%]">
            {onEditUserMessage && (
              <button
                type="button"
                onClick={() => {
                  setEditValue(message.content);
                  setIsEditing(true);
                }}
                title="Edit prompt"
                className="mt-2 rounded-full p-1.5 text-[#5F6368] opacity-0 transition-opacity hover:bg-black/5 group-hover:opacity-100 focus:opacity-100 dark:text-[#9AA0A6] dark:hover:bg-white/10"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
            <div className="rounded-3xl rounded-tr-md bg-[#E8F0FE] px-4 py-2.5 text-[15px] leading-relaxed text-[#1F1F1F] dark:bg-[#282A2C] dark:text-[#E3E3E3]">
              <p className="whitespace-pre-wrap break-words">{message.content}</p>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="group flex items-start gap-3 sm:gap-4">
      <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F0F4F9] dark:bg-[#1E1F20]">
        <JimmyLogo size={18} animate={isStreaming} />
      </div>

      <div className="min-w-0 flex-1">
        {message.isError ? (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            {message.content}
          </div>
        ) : (
          <div className="jimmy-prose text-[#1F1F1F] dark:text-[#E3E3E3]">
            {parsedAssistant.hasThinking && (
              <div className="mb-3">
                <button
                  type="button"
                  onClick={() => setThinkExpanded((v) => !v)}
                  aria-expanded={thinkExpanded}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E3E3E3] bg-[#F8FAFD] px-3 py-1 text-xs font-medium text-[#5F6368] transition-colors hover:bg-[#EFF3F8] hover:text-[#1F1F1F] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#9AA0A6] dark:hover:bg-[#282A2C] dark:hover:text-[#E3E3E3]"
                >
                  <Sparkles
                    className={`h-3.5 w-3.5 text-purple-500 dark:text-[#C58AF9] ${
                      parsedAssistant.isThinkingOpen ? 'animate-pulse' : ''
                    }`}
                  />
                  <span className={parsedAssistant.isThinkingOpen ? 'animate-pulse' : ''}>
                    {parsedAssistant.isThinkingOpen ? 'Thinking...' : 'Thought process'}
                  </span>
                  <ChevronRight
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      thinkExpanded ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                {thinkExpanded && (
                  <div className="jimmy-scroll mt-2 max-h-72 overflow-y-auto rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap text-[#444746] dark:border-[#3C4043] dark:bg-[#1E1F20] dark:text-[#C4C7C5]">
                    {parsedAssistant.thinking || 'Reasoning in progress...'}
                  </div>
                )}
              </div>
            )}
            {cleanAnswer ? (
              <ReactMarkdown
                remarkPlugins={[remarkGfm, remarkMath]}
                rehypePlugins={[rehypeSanitize, rehypeHighlight, rehypeKatex]}
                components={{
                  pre({ children }) {
                    return <>{children}</>;
                  },
                  code({ className, children, ...props }) {
                    const isBlock = Boolean(className) || String(children).includes('\n');
                    if (isBlock) {
                      return <CodeBlock className={className}>{children}</CodeBlock>;
                    }
                    return (
                      <code className={className} {...props}>
                        {children}
                      </code>
                    );
                  },
                }}
              >
                {cleanAnswer}
              </ReactMarkdown>
            ) : !parsedAssistant.isThinkingOpen ? (
              <span className="inline-flex items-center gap-1.5 text-sm text-[#5F6368] dark:text-[#9AA0A6]">
                <span className="h-2 w-2 animate-bounce rounded-full bg-blue-500 [animation-delay:-0.3s]" />
                <span className="h-2 w-2 animate-bounce rounded-full bg-purple-500 [animation-delay:-0.15s]" />
                <span className="h-2 w-2 animate-bounce rounded-full bg-rose-500" />
                {streamingStatus && (
                  <span className="ml-2 text-xs text-[#5F6368] dark:text-[#9AA0A6]">
                    {streamingStatus}
                  </span>
                )}
              </span>
            ) : null}

            {message.artifacts && message.artifacts.length > 0 && (
              <div className="mt-2 space-y-2">
                {message.artifacts.map((art) => (
                  <ArtifactCard
                    key={art.id}
                    artifact={art}
                    onOpenArtifact={onOpenArtifact}
                    onRegenerateImage={onRegenerateImage}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {!isStreaming && cleanAnswer && (
          <div className="mt-2 flex flex-wrap items-center gap-1 text-[#5F6368] dark:text-[#9AA0A6]">
            <button
              type="button"
              onClick={handleCopyMessage}
              title="Copy response"
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-colors hover:bg-black/5 hover:text-[#1F1F1F] dark:hover:bg-white/10 dark:hover:text-[#E3E3E3]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportPdf()}
              disabled={exportingPdf}
              title="Export response as styled PDF"
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-colors hover:bg-black/5 hover:text-[#1F1F1F] disabled:opacity-50 dark:hover:bg-white/10 dark:hover:text-[#E3E3E3]"
            >
              <FileDown className="h-3.5 w-3.5" />
              <span>{exportingPdf ? 'Exporting...' : 'Export PDF'}</span>
            </button>

            {onToggleSpeak && (
              <button
                type="button"
                onClick={() => onToggleSpeak(message.id, cleanAnswer)}
                title={isSpeaking ? 'Stop reading' : 'Read aloud'}
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-colors hover:bg-black/5 hover:text-[#1F1F1F] dark:hover:bg-white/10 dark:hover:text-[#E3E3E3]"
              >
                {isSpeaking ? (
                  <>
                    <VolumeX className="h-3.5 w-3.5 text-blue-500" />
                    <span>Stop</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>Listen</span>
                  </>
                )}
              </button>
            )}

            {onRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                title="Regenerate response"
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-colors hover:bg-black/5 hover:text-[#1F1F1F] dark:hover:bg-white/10 dark:hover:text-[#E3E3E3]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Regenerate</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
