import { useEffect, useState } from 'react';
import { Download, FileAudio, FileText, Image as ImageIcon, RefreshCw, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { loadMediaBlob } from '../services/db';
import { downloadPdfFromMarkdown } from '../services/pdfExport';
import type { MessageArtifact } from '../types';

interface ArtifactDrawerProps {
  artifact: MessageArtifact | null;
  onClose: () => void;
  onRegenerateImage?: (artifact: MessageArtifact) => void;
}

export function ArtifactDrawer({ artifact, onClose, onRegenerateImage }: ArtifactDrawerProps) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    let active = true;
    if (!artifact) {
      setResolvedUrl(null);
      return;
    }
    if (artifact.url) {
      setResolvedUrl(artifact.url);
      return;
    }
    if (artifact.blobKey) {
      void loadMediaBlob(artifact.blobKey).then((rec) => {
        if (active) setResolvedUrl(rec?.dataUrl || null);
      });
    } else {
      setResolvedUrl(null);
    }
    return () => {
      active = false;
    };
  }, [artifact]);

  if (!artifact) return null;

  const handleDownload = async () => {
    if (artifact.type === 'pdf') {
      setExportingPdf(true);
      try {
        await downloadPdfFromMarkdown(artifact.title, artifact.markdownSource || '');
      } finally {
        setExportingPdf(false);
      }
      return;
    }
    if (!resolvedUrl) return;
    const a = document.createElement('a');
    a.href = resolvedUrl;
    const ext = artifact.type === 'audio' ? 'wav' : 'jpg';
    const slug = artifact.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'artifact';
    a.download = `${slug}.${ext}`;
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shadow-2xl sm:static sm:w-[400px] sm:shadow-none lg:w-[460px]">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          {artifact.type === 'image' ? (
            <ImageIcon className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
          ) : artifact.type === 'pdf' ? (
            <FileText className="h-4 w-4 shrink-0 text-rose-500" />
          ) : (
            <FileAudio className="h-4 w-4 shrink-0 text-emerald-500" />
          )}
          <div className="min-w-0">
            <h3 className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
              {artifact.title}
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              {artifact.type === 'image'
                ? `${artifact.width || 768}×${artifact.height || 768} • ${artifact.provider || 'AI Image'}`
                : artifact.type === 'pdf'
                  ? 'Styled A4 PDF Document'
                  : artifact.voiceLabel || 'Generated Audio'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close preview drawer"
          className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="jimmy-scroll flex-1 overflow-y-auto p-4">
        {artifact.type === 'image' && (
          <div className="space-y-3">
            {resolvedUrl ? (
              <img
                src={resolvedUrl}
                alt={artifact.title}
                className="w-full rounded-xl border border-[var(--border-subtle)] object-contain"
              />
            ) : (
              <div className="flex h-64 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-muted)]">
                Image stored locally on original device
              </div>
            )}
            {artifact.prompt && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs text-[var(--text-secondary)]">
                <div className="mb-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  Prompt
                </div>
                {artifact.prompt}
              </div>
            )}
          </div>
        )}

        {artifact.type === 'pdf' && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="mb-3 border-b border-[var(--border-subtle)] pb-2 text-xs font-semibold text-[var(--accent-text)]">
              AskJimmy • Styled A4 Preview
            </div>
            <div className="jimmy-prose text-xs">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {artifact.markdownSource || ''}
              </ReactMarkdown>
            </div>
          </div>
        )}

        {artifact.type === 'audio' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
                {artifact.voiceLabel || 'AskJimmy Neural Voice'}
              </div>
              {resolvedUrl ? (
                <audio controls src={resolvedUrl} className="w-full" />
              ) : (
                <p className="text-xs text-[var(--text-muted)]">
                  Audio blob stored locally on original device.
                </p>
              )}
            </div>
            {artifact.prompt && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs text-[var(--text-secondary)]">
                {artifact.prompt}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 border-t border-[var(--border-subtle)] p-3">
        {artifact.type === 'image' && onRegenerateImage && (
          <button
            type="button"
            onClick={() => onRegenerateImage(artifact)}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Regenerate</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => void handleDownload()}
          disabled={exportingPdf || (artifact.type !== 'pdf' && !resolvedUrl)}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5" />
          <span>
            {exportingPdf
              ? 'Generating PDF...'
              : artifact.type === 'pdf'
                ? 'Download .pdf'
                : artifact.type === 'audio'
                  ? 'Download .wav'
                  : 'Download Image'}
          </span>
        </button>
      </div>
    </aside>
  );
}
