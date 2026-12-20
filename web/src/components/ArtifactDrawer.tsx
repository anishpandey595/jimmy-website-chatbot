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
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-[#E3E3E3] bg-white shadow-2xl dark:border-[#3C4043] dark:bg-[#1E1F20] sm:static sm:w-[400px] lg:w-[440px]">
      <div className="flex items-center justify-between border-b border-[#E3E3E3] px-4 py-3 dark:border-[#3C4043]">
        <div className="flex min-w-0 items-center gap-2">
          {artifact.type === 'image' ? (
            <ImageIcon className="h-4 w-4 shrink-0 text-blue-500 dark:text-[#A8C7FA]" />
          ) : artifact.type === 'pdf' ? (
            <FileText className="h-4 w-4 shrink-0 text-rose-500 dark:text-rose-400" />
          ) : (
            <FileAudio className="h-4 w-4 shrink-0 text-emerald-500 dark:text-emerald-400" />
          )}
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              {artifact.title}
            </h3>
            <p className="text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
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
          className="rounded-full p-1.5 text-[#5F6368] hover:bg-black/5 dark:text-[#9AA0A6] dark:hover:bg-white/10"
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
                className="w-full rounded-2xl border border-[#E3E3E3] object-contain dark:border-[#3C4043]"
              />
            ) : (
              <div className="flex h-64 items-center justify-center rounded-2xl bg-[#F0F4F9] text-xs text-[#5F6368] dark:bg-[#131314] dark:text-[#9AA0A6]">
                Image stored locally on original device
              </div>
            )}
            {artifact.prompt && (
              <div className="rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] p-3 text-xs text-[#444746] dark:border-[#3C4043] dark:bg-[#131314] dark:text-[#C4C7C5]">
                <div className="mb-1 text-[10px] font-semibold uppercase text-[#5F6368] dark:text-[#9AA0A6]">
                  Prompt
                </div>
                {artifact.prompt}
              </div>
            )}
          </div>
        )}

        {artifact.type === 'pdf' && (
          <div className="rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] p-4 shadow-xs dark:border-[#3C4043] dark:bg-[#131314]">
            <div className="mb-3 border-b border-[#E3E3E3] pb-2 text-xs font-semibold text-[#0B57D0] dark:border-[#3C4043] dark:text-[#A8C7FA]">
              AskJimmy • Styled A4 Preview
            </div>
            <div className="jimmy-prose text-xs text-[#1F1F1F] dark:text-[#E3E3E3]">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {artifact.markdownSource || ''}
              </ReactMarkdown>
            </div>
          </div>
        )}

        {artifact.type === 'audio' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#E3E3E3] bg-[#F8FAFD] p-4 dark:border-[#3C4043] dark:bg-[#131314]">
              <div className="mb-2 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
                {artifact.voiceLabel || 'AskJimmy Neural Voice'}
              </div>
              {resolvedUrl ? (
                <audio controls src={resolvedUrl} className="w-full" />
              ) : (
                <p className="text-xs text-[#5F6368] dark:text-[#9AA0A6]">
                  Audio blob stored locally on original device.
                </p>
              )}
            </div>
            {artifact.prompt && (
              <div className="rounded-xl border border-[#E3E3E3] bg-[#F8FAFD] p-3 text-xs text-[#444746] dark:border-[#3C4043] dark:bg-[#131314] dark:text-[#C4C7C5]">
                {artifact.prompt}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 border-t border-[#E3E3E3] p-3 dark:border-[#3C4043]">
        {artifact.type === 'image' && onRegenerateImage && (
          <button
            type="button"
            onClick={() => onRegenerateImage(artifact)}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[#E3E3E3] px-4 py-2 text-xs font-medium hover:bg-black/5 dark:border-[#3C4043] dark:hover:bg-white/5"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Regenerate</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => void handleDownload()}
          disabled={exportingPdf || (artifact.type !== 'pdf' && !resolvedUrl)}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#0B57D0] px-4 py-2 text-xs font-medium text-white hover:bg-[#0842A0] disabled:opacity-50 dark:bg-[#A8C7FA] dark:text-[#062E6F] dark:hover:bg-[#8AB4F8]"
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
