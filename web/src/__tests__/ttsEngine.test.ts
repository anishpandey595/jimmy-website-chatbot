import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chunkTextForSpeech,
  clampTtsSpeed,
  fetchCloudTtsWav,
  getVoiceById,
  loadTtsSettings,
  rankBrowserVoices,
  sanitizeForSpeech,
  saveTtsSettings,
  TTS_VOICE_CATALOG,
  type BrowserVoiceLike,
} from '../services/tts';

describe('ttsEngine (3-tier Indian & Foreign TTS)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('catalog contains 4 Indian voices and 4 Foreign voices', () => {
    const indian = TTS_VOICE_CATALOG.filter((v) => v.region === 'indian');
    const foreign = TTS_VOICE_CATALOG.filter((v) => v.region === 'foreign');
    expect(indian).toHaveLength(4);
    expect(foreign).toHaveLength(4);
  });

  it.each(['in-en-f', 'in-en-m', 'in-hi-f', 'in-hi-m', 'us-en-f', 'us-en-m', 'uk-en-f', 'uk-en-m'])(
    'getVoiceById resolves preset %s',
    (id) => {
      expect(getVoiceById(id).id).toBe(id);
    }
  );

  it('getVoiceById falls back to default voice on unknown ID', () => {
    expect(getVoiceById('non-existent-voice').id).toBe('in-en-f');
  });

  it.each<[string, string]>([
    ['Hello **world** and _friends_!', 'Hello world and friends!'],
    ['```js\nconsole.log(1);\n``` Done.', 'code snippet omitted. Done.'],
    ['Use `npm run build` now.', 'Use npm run build now.'],
    ['Check [AskJimmy](https://askjimmy.me) today.', 'Check AskJimmy today.'],
    ['Visit https://example.com/path?a=1 for info.', 'Visit for info.'],
    ['| A | B |\n|---|---|\n| 1 | 2 |\nAfter table.', 'After table.'],
    ['Great work 🚀🔥✨!', 'Great work !'],
    ['नमस्ते! आज का मौसम बहुत अच्छा है।', 'नमस्ते! आज का मौसम बहुत अच्छा है।'],
    ['# Heading\n> Quote\n- Bullet item', 'Heading Quote Bullet item'],
  ])('sanitizeForSpeech cleans "%s"', (input, expected) => {
    expect(sanitizeForSpeech(input)).toBe(expected);
  });

  it('chunkTextForSpeech splits English & Hindi sentences within maxLen', () => {
    const text =
      'First sentence is here. Second sentence follows nicely! Third sentence asks a question? चौथा वाक्य हिंदी में है।';
    const chunks = chunkTextForSpeech(text, 60);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(60);
    }
  });

  it('chunkTextForSpeech cleanly splits oversized single words', () => {
    const giantWord = 'A'.repeat(120);
    const chunks = chunkTextForSpeech(giantWord, 40);
    expect(chunks).toEqual(['A'.repeat(40), 'A'.repeat(40), 'A'.repeat(40)]);
  });

  it('chunkTextForSpeech returns empty array for empty or whitespace text', () => {
    expect(chunkTextForSpeech('')).toEqual([]);
    expect(chunkTextForSpeech('   \n\t  ')).toEqual([]);
  });

  it.each<[string, BrowserVoiceLike[], string]>([
    [
      'in-en-f prefers Neerja Online (Natural) over legacy Ravi/Heera',
      [
        { name: 'Microsoft Ravi - English (India)', lang: 'en-IN', localService: true },
        { name: 'Microsoft Heera - English (India)', lang: 'en-IN', localService: true },
        { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN', localService: false },
      ],
      'Microsoft Neerja Online (Natural) - English (India)',
    ],
    [
      'in-hi-f prefers Swara Online (Natural) over legacy Kalpana/Hemant',
      [
        { name: 'Microsoft Kalpana - Hindi (India)', lang: 'hi-IN', localService: true },
        { name: 'Microsoft Hemant - Hindi (India)', lang: 'hi-IN', localService: true },
        { name: 'Microsoft Swara Online (Natural) - Hindi (India)', lang: 'hi-IN', localService: false },
      ],
      'Microsoft Swara Online (Natural) - Hindi (India)',
    ],
    [
      'us-en-f prefers Google US English over legacy Microsoft Zira & David',
      [
        { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true },
        { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true },
        { name: 'Google US English', lang: 'en-US', localService: false },
      ],
      'Google US English',
    ],
    [
      'uk-en-f prefers Sonia Online (Natural) over legacy Hazel/George',
      [
        { name: 'Microsoft Hazel - English (United Kingdom)', lang: 'en-GB', localService: true },
        { name: 'Microsoft George - English (United Kingdom)', lang: 'en-GB', localService: true },
        { name: 'Microsoft Sonia Online (Natural) - English (United Kingdom)', lang: 'en-GB', localService: false },
      ],
      'Microsoft Sonia Online (Natural) - English (United Kingdom)',
    ],
  ])('rankBrowserVoices: %s', (caseName, voices, expectedTop) => {
    const presetId = caseName.split(' ')[0];
    const ranked = rankBrowserVoices(voices, getVoiceById(presetId));
    expect(ranked[0].name).toBe(expectedTop);
  });

  it.each<[number, number]>([
    [0.1, 0.75],
    [0.74, 0.75],
    [0.75, 0.75],
    [1.0, 1.0],
    [1.25, 1.25],
    [1.5, 1.5],
    [2.5, 1.5],
    [Number.NaN, 1.0],
    [Number.POSITIVE_INFINITY, 1.0],
  ])('clampTtsSpeed(%s) === %s', (input, expected) => {
    expect(clampTtsSpeed(input)).toBe(expected);
  });

  it('persists and reloads TtsSettings cleanly from localStorage', () => {
    saveTtsSettings({ voiceId: 'in-hi-f', speed: 1.35, autoRead: true });
    expect(loadTtsSettings()).toEqual({ voiceId: 'in-hi-f', speed: 1.35, autoRead: true });
  });

  it('fetchCloudTtsWav returns null cleanly when Worker signals fallbackToBrowser', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'Content-Type': 'application/json' }),
        json: async () => ({ fallbackToBrowser: true, reason: 'rate limited' }),
      })
    );
    const res = await fetchCloudTtsWav('Hello world', { voiceId: 'in-en-f', speed: 1, autoRead: false });
    expect(res).toBeNull();
  });

  it('fetchCloudTtsWav returns null cleanly on network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const res = await fetchCloudTtsWav('Hello world', { voiceId: 'us-en-f', speed: 1, autoRead: false });
    expect(res).toBeNull();
  });
});
