export interface PdfBlock {
  kind: 'heading' | 'paragraph' | 'bullet' | 'code' | 'table-row';
  level?: number;
  text: string;
}

/**
 * Normalizes Markdown text into structured printable blocks for jsPDF,
 * handling code fences, tables, headings, lists, and non-ASCII/Devanagari characters cleanly.
 */
export function sanitizeMarkdownForPdf(markdown: string): PdfBlock[] {
  const normalized = (markdown || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const blocks: PdfBlock[] = [];
  let inCodeFence = false;
  let codeLines: string[] = [];

  const cleanInline = (s: string): string =>
    s
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/_([^_]+)_/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      // Replace unsupported control chars while preserving printable Latin & Devanagari/Unicode
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .trim();

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (trimmed.startsWith('```')) {
      if (inCodeFence) {
        blocks.push({ kind: 'code', text: codeLines.join('\n') });
        codeLines = [];
        inCodeFence = false;
      } else {
        inCodeFence = true;
      }
      continue;
    }

    if (inCodeFence) {
      codeLines.push(rawLine);
      continue;
    }

    if (!trimmed) continue;

    // Skip markdown table separator rows like | --- | --- |
    if (/^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed)) {
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1].length,
        text: cleanInline(headingMatch[2]),
      });
      continue;
    }

    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const cells = trimmed
        .slice(1, -1)
        .split('|')
        .map((c) => cleanInline(c))
        .join('   |   ');
      if (cells) {
        blocks.push({ kind: 'table-row', text: cells });
      }
      continue;
    }

    const bulletMatch = /^([-*+]|\d+\.)\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      blocks.push({
        kind: 'bullet',
        text: `• ${cleanInline(bulletMatch[2])}`,
      });
      continue;
    }

    blocks.push({
      kind: 'paragraph',
      text: cleanInline(trimmed),
    });
  }

  if (inCodeFence && codeLines.length > 0) {
    blocks.push({ kind: 'code', text: codeLines.join('\n') });
  }

  return blocks;
}

/**
 * Ensures text is safe for standard PDF Type1 fonts (Helvetica/Courier)
 * while noting non-Latin scripts cleanly if needed.
 */
export function toSafePdfFontText(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014/g, '--')
    .replace(/\u2013/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '-');
}

export async function createStyledPdfBlob(
  title: string,
  markdown: string
): Promise<{ blob: Blob; dataUrl: string; pageCount: number }> {
  // Lazy-load jspdf so it is split into a separate async chunk
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 16;
  const maxWidth = pageWidth - marginX * 2;
  let y = 20;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 18) {
      doc.addPage();
      y = 20;
    }
  };

  // Header Banner
  doc.setFillColor(11, 87, 208);
  doc.rect(0, 0, pageWidth, 12, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('AskJimmy  •  AI Document', marginX, 8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(new Date().toLocaleDateString(), pageWidth - marginX, 8, { align: 'right' });

  // Title
  doc.setTextColor(25, 28, 32);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  const safeTitle = toSafePdfFontText(title.trim() || 'AskJimmy Document');
  const titleLines = doc.splitTextToSize(safeTitle, maxWidth) as string[];
  ensureSpace(titleLines.length * 7 + 6);
  doc.text(titleLines, marginX, y);
  y += titleLines.length * 7 + 3;

  doc.setDrawColor(220, 226, 234);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 7;

  const blocks = sanitizeMarkdownForPdf(markdown);

  for (const block of blocks) {
    if (block.kind === 'heading') {
      const fontSize = block.level === 1 ? 14 : block.level === 2 ? 12.5 : 11;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(fontSize);
      doc.setTextColor(11, 87, 208);
      const wrapped = doc.splitTextToSize(toSafePdfFontText(block.text), maxWidth) as string[];
      ensureSpace(wrapped.length * 6 + 4);
      y += 2;
      doc.text(wrapped, marginX, y);
      y += wrapped.length * 5.8 + 2.5;
    } else if (block.kind === 'code') {
      doc.setFont('courier', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(35, 39, 46);
      const wrapped = doc.splitTextToSize(toSafePdfFontText(block.text), maxWidth - 6) as string[];
      const boxHeight = wrapped.length * 4.2 + 5;
      ensureSpace(Math.min(boxHeight, 60));
      doc.setFillColor(244, 246, 250);
      doc.roundedRect(marginX, y - 3.5, maxWidth, Math.min(boxHeight, pageHeight - y - 16), 2, 2, 'F');
      for (const line of wrapped) {
        ensureSpace(5);
        doc.text(line, marginX + 3, y);
        y += 4.2;
      }
      y += 4;
    } else if (block.kind === 'table-row') {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(45, 49, 54);
      const wrapped = doc.splitTextToSize(toSafePdfFontText(block.text), maxWidth - 4) as string[];
      ensureSpace(wrapped.length * 5 + 2);
      doc.text(wrapped, marginX + 2, y);
      y += wrapped.length * 4.8 + 2;
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(31, 31, 31);
      const indent = block.kind === 'bullet' ? 3 : 0;
      const wrapped = doc.splitTextToSize(
        toSafePdfFontText(block.text),
        maxWidth - indent
      ) as string[];
      ensureSpace(wrapped.length * 5.2 + 2);
      doc.text(wrapped, marginX + indent, y);
      y += wrapped.length * 5.2 + 2.5;
    }
  }

  // Footer with page numbers
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120, 125, 132);
    doc.text(
      `Page ${p} of ${pageCount}  •  Generated by AskJimmy (askjimmy.me)`,
      pageWidth / 2,
      pageHeight - 8,
      { align: 'center' }
    );
  }

  const blob = doc.output('blob');
  const dataUrl = doc.output('datauristring');
  return { blob, dataUrl, pageCount };
}

export async function downloadPdfFromMarkdown(title: string, markdown: string): Promise<void> {
  const { blob } = await createStyledPdfBlob(title, markdown);
  const url = URL.createObjectURL(blob);
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'askjimmy-document';
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
