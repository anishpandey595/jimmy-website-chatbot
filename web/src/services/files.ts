import * as pdfjsLib from 'pdfjs-dist';
import type { Attachment } from '../types';

// Configure PDF.js worker via CDN matching installed version for zero-config Vite bundling
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function extractPdfText(file: File): Promise<string> {
  try {
    const buffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
    const maxPages = Math.min(pdf.numPages, 25);
    const pages: string[] = [];

    for (let i = 1; i <= maxPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const strings = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .filter(Boolean);
      if (strings.length > 0) {
        pages.push(`[Page ${i}]\n${strings.join(' ')}`);
      }
    }
    return pages.join('\n\n').slice(0, 60000);
  } catch {
    return '';
  }
}

export async function processFileAttachment(file: File): Promise<Attachment | null> {
  if (file.size > 12 * 1024 * 1024) {
    return null;
  }

  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const mime = file.type || 'application/octet-stream';

  if (mime.startsWith('image/') || mime.startsWith('audio/')) {
    const dataUrl = await readAsDataUrl(file);
    return {
      id,
      name: file.name,
      type: mime,
      size: file.size,
      dataUrl,
    };
  }

  if (mime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    const [dataUrl, textContent] = await Promise.all([
      readAsDataUrl(file),
      extractPdfText(file),
    ]);
    return {
      id,
      name: file.name,
      type: 'application/pdf',
      size: file.size,
      dataUrl,
      textContent: textContent || '[PDF attached — visual/native PDF content]',
    };
  }

  // Plain text / code / markdown / json / csv
  const textContent = await file.text().catch(() => '');
  return {
    id,
    name: file.name,
    type: mime.startsWith('text/') ? mime : 'text/plain',
    size: file.size,
    dataUrl: '',
    textContent: textContent.slice(0, 60000),
  };
}
