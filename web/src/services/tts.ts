import { WORKER_URL } from '../types';

export type TtsRegion = 'indian' | 'foreign';
export type TtsEngineKind = 'cloud-neural' | 'browser-natural';

export interface TtsVoiceOption {
  id: string;
  label: string;
  subtitle: string;
  region: TtsRegion;
  lang: string;
  gender: 'female' | 'male';
  preferredBrowserNames: string[];
}

export interface TtsSettings {
  voiceId: string;
  speed: number;
  autoRead: boolean;
}

export const TTS_SETTINGS_KEY = 'jimmy_tts_settings_v1';

export const DEFAULT_TTS_SETTINGS: TtsSettings = {
  voiceId: 'in-en-f',
  speed: 1.0,
  autoRead: false,
};

export const TTS_VOICE_CATALOG: TtsVoiceOption[] = [
  // Indian Voices
  {
    id: 'in-en-f',
    label: 'Indian English Female',
    subtitle: 'Natural Warm',
    region: 'indian',
    lang: 'en-IN',
    gender: 'female',
    preferredBrowserNames: ['Neerja Online (Natural)', 'Neerja', 'Google हिन्दी', 'Google UK English Female'],
  },
  {
    id: 'in-en-m',
    label: 'Indian English Male',
    subtitle: 'Natural Crisp',
    region: 'indian',
    lang: 'en-IN',
    gender: 'male',
    preferredBrowserNames: ['Prabhat Online (Natural)', 'Prabhat', 'Google UK English Male'],
  },
  {
    id: 'in-hi-f',
    label: 'Hindi / Hinglish Female',
    subtitle: 'Swara-style',
    region: 'indian',
    lang: 'hi-IN',
    gender: 'female',
    preferredBrowserNames: ['Swara Online (Natural)', 'Swara', 'Google हिन्दी'],
  },
  {
    id: 'in-hi-m',
    label: 'Hindi / Hinglish Male',
    subtitle: 'Madhur-style',
    region: 'indian',
    lang: 'hi-IN',
    gender: 'male',
    preferredBrowserNames: ['Madhur Online (Natural)', 'Madhur', 'Google हिन्दी'],
  },
  // Foreign Voices
  {
    id: 'us-en-f',
    label: 'US English Female',
    subtitle: 'Ava-style',
    region: 'foreign',
    lang: 'en-US',
    gender: 'female',
    preferredBrowserNames: ['Ava Online (Natural)', 'Aria Online (Natural)', 'Jenny Online (Natural)', 'Google US English'],
  },
  {
    id: 'us-en-m',
    label: 'US English Male',
    subtitle: 'Andrew-style',
    region: 'foreign',
    lang: 'en-US',
    gender: 'male',
    preferredBrowserNames: ['Andrew Online (Natural)', 'Guy Online (Natural)', 'Brian Online (Natural)', 'Google US English'],
  },
  {
    id: 'uk-en-f',
    label: 'UK English Female',
    subtitle: 'Sonia-style',
    region: 'foreign',
    lang: 'en-GB',
    gender: 'female',
    preferredBrowserNames: ['Sonia Online (Natural)', 'Libby Online (Natural)', 'Google UK English Female'],
  },
  {
    id: 'uk-en-m',
    label: 'UK English Male',
    subtitle: 'Ryan-style',
    region: 'foreign',
    lang: 'en-GB',
    gender: 'male',
    preferredBrowserNames: ['Ryan Online (Natural)', 'Thomas Online (Natural)', 'Google UK English Male'],
  },
];

export function getVoiceById(voiceId: string): TtsVoiceOption {
  return TTS_VOICE_CATALOG.find((v) => v.id === voiceId) || TTS_VOICE_CATALOG[0];
}

export function clampTtsSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1.0;
  return Math.round(Math.min(1.5, Math.max(0.75, speed)) * 100) / 100;
}

export function loadTtsSettings(): TtsSettings {
  try {
    const raw = localStorage.getItem(TTS_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_TTS_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<TtsSettings>;
    return {
      voiceId: getVoiceById(parsed.voiceId || DEFAULT_TTS_SETTINGS.voiceId).id,
      speed: clampTtsSpeed(parsed.speed ?? DEFAULT_TTS_SETTINGS.speed),
      autoRead: Boolean(parsed.autoRead),
    };
  } catch {
    return { ...DEFAULT_TTS_SETTINGS };
  }
}

export function saveTtsSettings(settings: TtsSettings): void {
  try {
    const clean: TtsSettings = {
      voiceId: getVoiceById(settings.voiceId).id,
      speed: clampTtsSpeed(settings.speed),
      autoRead: Boolean(settings.autoRead),
    };
    localStorage.setItem(TTS_SETTINGS_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Strips fenced code blocks, inline code, Markdown formatting, raw URLs, tables, and emojis
 * while preserving English and Hindi Devanagari text cleanly for natural TTS.
 */
export function sanitizeForSpeech(markdown: string): string {
  if (!markdown) return '';
  return markdown
    // Replace fenced code blocks with spoken placeholder
    .replace(/```[\s\S]*?```/g, ' code snippet omitted. ')
    // Replace markdown tables (lines starting & ending with |)
    .replace(/^\|.*\|$/gm, ' ')
    // Replace markdown images with alt text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    // Replace markdown links [text](url) with just text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    // Strip bare URLs
    .replace(/https?:\/\/\S+/gi, ' ')
    // Strip inline backticks but keep spoken word inside
    .replace(/`([^`]+)`/g, '$1')
    // Strip markdown heading/emphasis/blockquote/list markers
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[\s]*[-*+]\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)/g, '')
    // Strip LaTeX delimiters
    .replace(/\$\$[\s\S]*?\$\$/g, ' math expression. ')
    .replace(/\$([^$]+)\$/g, '$1')
    // Strip emojis & pictographs while preserving ASCII + Latin + Devanagari (\u0900-\u097F)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '')
    // Collapse whitespace
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Splits speech text on sentence boundaries (English & Hindi danda `।`) into chunks <= maxLen,
 * cleanly breaking oversized single words when needed.
 */
export function chunkTextForSpeech(text: string, maxLen = 450): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const limit = Math.max(20, Math.floor(maxLen));

  const sentences = cleaned
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';

  const flush = () => {
    if (current.trim()) {
      chunks.push(current.trim());
      current = '';
    }
  };

  const pushLongSegment = (segment: string) => {
    const words = segment.split(' ');
    for (const word of words) {
      if (word.length > limit) {
        flush();
        for (let i = 0; i < word.length; i += limit) {
          chunks.push(word.slice(i, i + limit));
        }
        continue;
      }
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= limit) {
        current += ' ' + word;
      } else {
        flush();
        current = word;
      }
    }
  };

  for (const sentence of sentences) {
    if (sentence.length > limit) {
      pushLongSegment(sentence);
    } else if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= limit) {
      current += ' ' + sentence;
    } else {
      flush();
      current = sentence;
    }
  }
  flush();

  return chunks;
}

export interface BrowserVoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
}

const LEGACY_SAPI5_RE = /\b(david|zira|ravi|heera|mark|hazel|george|susan|helena|kalpana|hemant)\b/i;
const NATURAL_VOICE_RE = /(online\s*\(natural\)|natural|neural|google)/i;

/**
 * Ranks available browser SpeechSynthesis voices for a target preset.
 * Strongly prefers `Online (Natural)` / `Neural` / `Google` voices and down-ranks legacy SAPI5 voices.
 */
export function rankBrowserVoices<T extends BrowserVoiceLike>(
  voices: T[],
  preset: TtsVoiceOption
): T[] {
  const targetLang = preset.lang.toLowerCase();
  const baseLang = targetLang.split('-')[0];

  const scoreVoice = (v: T): number => {
    let score = 0;
    const name = v.name || '';
    const lang = (v.lang || '').toLowerCase();

    if (lang === targetLang) score += 40;
    else if (lang.startsWith(baseLang)) score += 20;
    else score -= 30;

    if (preset.preferredBrowserNames.some((p) => name.toLowerCase().includes(p.toLowerCase()))) {
      score += 60;
    }
    if (NATURAL_VOICE_RE.test(name)) {
      score += 50;
    }
    if (name.toLowerCase().includes('online (natural)')) {
      score += 25;
    }
    if (LEGACY_SAPI5_RE.test(name)) {
      score -= 80;
    }
    if (v.localService === false) {
      score += 10;
    }
    return score;
  };

  return [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a));
}

// ---------------- Playback Engine ----------------

let activeAudioEl: HTMLAudioElement | null = null;
let activePlaybackToken = 0;

export function stopAllSpeech(): void {
  activePlaybackToken += 1;
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.src = '';
    } catch {
      // Ignore
    }
    activeAudioEl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
}

export async function fetchCloudTtsWav(
  text: string,
  settings: TtsSettings,
  byokGeminiKey?: string
): Promise<{ blob: Blob; provider: string } | null> {
  if (!WORKER_URL) return null;
  const preset = getVoiceById(settings.voiceId);
  try {
    const res = await fetch(`${WORKER_URL}/api/tts`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(byokGeminiKey?.trim() ? { 'X-Byok-Gemini-Key': byokGeminiKey.trim() } : {}),
      },
      body: JSON.stringify({
        text,
        voiceId: preset.id,
        region: preset.region,
        speed: clampTtsSpeed(settings.speed),
      }),
    });
    if (!res.ok) return null;
    const ct = res.headers.get('Content-Type') || '';
    if (ct.includes('audio/')) {
      const blob = await res.blob();
      if (blob.size > 44) {
        return {
          blob,
          provider: res.headers.get('X-TTS-Provider') || 'cloud-neural',
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Failed to read audio blob'));
    reader.readAsDataURL(blob);
  });
}

function speakChunkWithBrowser(
  chunk: string,
  settings: TtsSettings,
  token: number
): Promise<void> {
  return new Promise((resolve) => {
    if (
      token !== activePlaybackToken ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window)
    ) {
      resolve();
      return;
    }
    const preset = getVoiceById(settings.voiceId);
    const voices = window.speechSynthesis.getVoices();
    const ranked = rankBrowserVoices(voices, preset);
    const utt = new SpeechSynthesisUtterance(chunk);
    utt.lang = preset.lang;
    utt.rate = clampTtsSpeed(settings.speed);
    if (ranked[0]) {
      utt.voice = ranked[0];
    }
    utt.onend = () => resolve();
    utt.onerror = () => resolve();
    window.speechSynthesis.speak(utt);
  });
}

function playWavBlob(blob: Blob, speed: number, token: number): Promise<void> {
  return new Promise((resolve) => {
    if (token !== activePlaybackToken) {
      resolve();
      return;
    }
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.playbackRate = clampTtsSpeed(speed);
    activeAudioEl = audio;
    const cleanup = () => {
      if (activeAudioEl === audio) activeAudioEl = null;
      URL.revokeObjectURL(url);
      resolve();
    };
    audio.onended = cleanup;
    audio.onerror = cleanup;
    void audio.play().catch(cleanup);
  });
}

export async function speakMessage(
  markdown: string,
  settings: TtsSettings,
  callbacks?: {
    onEngine?: (engine: TtsEngineKind) => void;
    onEnd?: () => void;
  },
  byokGeminiKey?: string
): Promise<void> {
  stopAllSpeech();
  const token = activePlaybackToken;
  const clean = sanitizeForSpeech(markdown);
  const chunks = chunkTextForSpeech(clean, 450);
  if (chunks.length === 0) {
    callbacks?.onEnd?.();
    return;
  }

  let useBrowserFallback = false;

  for (const chunk of chunks) {
    if (token !== activePlaybackToken) break;

    if (!useBrowserFallback) {
      const cloud = await fetchCloudTtsWav(chunk, settings, byokGeminiKey);
      if (token !== activePlaybackToken) break;
      if (cloud) {
        callbacks?.onEngine?.('cloud-neural');
        await playWavBlob(cloud.blob, settings.speed, token);
        continue;
      }
      useBrowserFallback = true;
    }

    callbacks?.onEngine?.('browser-natural');
    await speakChunkWithBrowser(chunk, settings, token);
  }

  if (token === activePlaybackToken) {
    callbacks?.onEnd?.();
  }
}
