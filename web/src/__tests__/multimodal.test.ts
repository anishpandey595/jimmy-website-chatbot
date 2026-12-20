import { describe, expect, it } from 'vitest';
import {
  buildFallbackPollinationsUrl,
  clampImageDimensions,
  detectCreationIntent,
  validateAudioArtifact,
} from '../services/multimodal';
import { sanitizeMarkdownForPdf, toSafePdfFontText } from '../services/pdfExport';
import type { ImageAspectRatio } from '../types';

describe('multimodal intent detection, image clamping, PDF & audio', () => {
  it.each<[string, 'image' | 'pdf' | 'audio']>([
    ['generate a dog image', 'image'],
    ['create an image of a cyberpunk Tokyo street', 'image'],
    ['draw a cute cat illustration', 'image'],
    ['ek sunset ki image banao', 'image'],
    ['mountain ka photo bana do', 'image'],
    ['tasveer banao of a lotus flower', 'image'],
    ['create a pdf report on renewable energy', 'pdf'],
    ['generate a quarterly summary pdf', 'pdf'],
    ['ek project summary pdf banao', 'pdf'],
    ['make a pdf document for my resume', 'pdf'],
    ['generate audio saying welcome to AskJimmy', 'audio'],
    ['create a voice note for my team', 'audio'],
    ['convert this text into audio', 'audio'],
    ['ek welcome audio banao', 'audio'],
  ])('auto-detects creation intent for "%s" -> %s', (prompt, expectedMode) => {
    const res = detectCreationIntent(prompt, 'chat');
    expect(res.mode).toBe(expectedMode);
    expect(res.triggeredBy).toBe('auto');
  });

  it.each([
    'write Python code to generate a PDF report',
    'how do I generate an image using React and canvas?',
    'explain how text-to-speech audio generation works',
    'give me a Node.js script to create a PDF document',
    'compare jsPDF vs Puppeteer for PDF generation',
    'what is the best library to generate audio in JavaScript?',
    'debug my TypeScript function that creates an image',
    'show an example of generating a photo in Python',
    'fix my script that exports a PDF',
    'tutorial on creating AI artwork',
  ])('false-positive guard keeps coding/discussion prompt in chat mode: "%s"', (prompt) => {
    const res = detectCreationIntent(prompt, 'chat');
    expect(res.mode).toBe('chat');
    expect(res.triggeredBy).toBe('none');
  });

  it('explicit tool mode overrides coding guard when user clicks a creation chip', () => {
    const res = detectCreationIntent('write Python code to generate a PDF report', 'pdf');
    expect(res.mode).toBe('pdf');
    expect(res.triggeredBy).toBe('explicit');
  });

  it('empty prompt returns chat mode', () => {
    const res = detectCreationIntent('   ', 'chat');
    expect(res.mode).toBe('chat');
    expect(res.cleanedPrompt).toBe('');
  });

  it.each<[ImageAspectRatio, number, number]>([
    ['1:1', 768, 768],
    ['16:9', 768, 432],
    ['9:16', 432, 768],
  ])('clampImageDimensions(%s) === %dx%d and stays within 768x768 area', (ratio, w, h) => {
    const dims = clampImageDimensions(ratio);
    expect(dims).toEqual({ width: w, height: h });
    expect(dims.width * dims.height).toBeLessThanOrEqual(768 * 768);
  });

  it('buildFallbackPollinationsUrl encodes prompt, clamps dimensions, and sets nologo=true', () => {
    const res = buildFallbackPollinationsUrl('a golden retriever & sunset', '16:9', 42);
    expect(res.url).toContain('https://image.pollinations.ai/prompt/');
    expect(res.url).toContain(encodeURIComponent('a golden retriever & sunset'));
    expect(res.url).toContain('width=768&height=432');
    expect(res.url).toContain('seed=42');
    expect(res.url).toContain('nologo=true');
  });

  it('buildFallbackPollinationsUrl caps oversized prompts at 600 chars', () => {
    const longPrompt = 'sunset '.repeat(200);
    const res = buildFallbackPollinationsUrl(longPrompt, '1:1', 7);
    const encodedPart = res.url.split('/prompt/')[1].split('?')[0];
    expect(decodeURIComponent(encodedPart).length).toBeLessThanOrEqual(600);
  });

  it('sanitizeMarkdownForPdf parses headings, bullets, code fences, tables, and Devanagari text', () => {
    const md = [
      '# Main Title',
      '## Section 2',
      'Regular **bold** and `inline` text with [link](https://askjimmy.me).',
      '- Bullet one',
      '1. Numbered item',
      '| Col A | Col B |',
      '| --- | --- |',
      '| Val 1 | Val 2 |',
      '```ts',
      'const x = 42;',
      '```',
      'नमस्ते दुनिया',
    ].join('\n');

    const blocks = sanitizeMarkdownForPdf(md);
    expect(blocks.some((b) => b.kind === 'heading' && b.level === 1 && b.text === 'Main Title')).toBe(true);
    expect(blocks.some((b) => b.kind === 'heading' && b.level === 2 && b.text === 'Section 2')).toBe(true);
    expect(blocks.some((b) => b.kind === 'paragraph' && b.text.includes('bold') && b.text.includes('https://askjimmy.me'))).toBe(true);
    expect(blocks.filter((b) => b.kind === 'bullet')).toHaveLength(2);
    expect(blocks.filter((b) => b.kind === 'table-row')).toHaveLength(2);
    expect(blocks.some((b) => b.kind === 'code' && b.text === 'const x = 42;')).toBe(true);
    expect(blocks.some((b) => b.kind === 'paragraph' && b.text === 'नमस्ते दुनिया')).toBe(true);
  });

  it('sanitizeMarkdownForPdf handles empty input and unclosed code fences cleanly', () => {
    expect(sanitizeMarkdownForPdf('')).toEqual([]);
    const unclosed = sanitizeMarkdownForPdf('```python\nprint("hi")');
    expect(unclosed).toEqual([{ kind: 'code', text: 'print("hi")' }]);
  });

  it('toSafePdfFontText normalizes smart punctuation cleanly', () => {
    expect(toSafePdfFontText('“Hello” — it’s… • great')).toBe('"Hello" -- it\'s... - great');
  });

  it.each([
    [
      'valid audio artifact with blobKey',
      { id: 'a1', type: 'audio' as const, title: 'Clip', blobKey: 'a1', mimeType: 'audio/wav' },
      true,
    ],
    [
      'valid audio artifact with url',
      { id: 'a2', type: 'audio' as const, title: 'Clip 2', url: 'data:audio/wav;base64,UklGR', mimeType: 'audio/wav' },
      true,
    ],
    [
      'rejects wrong artifact type',
      { id: 'a3', type: 'image' as const, title: 'Not audio', url: 'https://x.com/a.jpg' },
      false,
    ],
    [
      'rejects missing url and blobKey',
      { id: 'a4', type: 'audio' as const, title: 'Empty', mimeType: 'audio/wav' },
      false,
    ],
    [
      'rejects non-audio mimeType',
      { id: 'a5', type: 'audio' as const, title: 'Bad mime', blobKey: 'a5', mimeType: 'image/png' },
      false,
    ],
    [
      'rejects blank title',
      { id: 'a6', type: 'audio' as const, title: '   ', blobKey: 'a6', mimeType: 'audio/wav' },
      false,
    ],
  ])('validateAudioArtifact: %s', (_name, art, expectedValid) => {
    expect(validateAudioArtifact(art).valid).toBe(expectedValid);
  });
});
