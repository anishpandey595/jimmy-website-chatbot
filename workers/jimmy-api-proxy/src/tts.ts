export interface TtsVoicePreset {
  id: string;
  geminiVoice: string;
  groqVoice?: string;
  accentPrompt: string;
  isEnglish: boolean;
}

const VOICE_PRESETS: Record<string, TtsVoicePreset> = {
  'in-en-f': {
    id: 'in-en-f',
    geminiVoice: 'Aoede',
    groqVoice: 'tara',
    accentPrompt: 'Speak naturally and warmly in clear Indian English with a friendly conversational tone:',
    isEnglish: true,
  },
  'in-en-m': {
    id: 'in-en-m',
    geminiVoice: 'Puck',
    groqVoice: 'dan',
    accentPrompt: 'Speak clearly and naturally in crisp Indian English with a confident tone:',
    isEnglish: true,
  },
  'in-hi-f': {
    id: 'in-hi-f',
    geminiVoice: 'Kore',
    accentPrompt: 'Speak naturally and warmly in conversational Indian Hindi/Hinglish:',
    isEnglish: false,
  },
  'in-hi-m': {
    id: 'in-hi-m',
    geminiVoice: 'Charon',
    accentPrompt: 'Speak clearly and naturally in conversational Indian Hindi/Hinglish:',
    isEnglish: false,
  },
  'us-en-f': {
    id: 'us-en-f',
    geminiVoice: 'Aoede',
    groqVoice: 'tara',
    accentPrompt: 'Speak naturally and warmly in clear American English:',
    isEnglish: true,
  },
  'us-en-m': {
    id: 'us-en-m',
    geminiVoice: 'Fenrir',
    groqVoice: 'dan',
    accentPrompt: 'Speak clearly and naturally in American English:',
    isEnglish: true,
  },
  'uk-en-f': {
    id: 'uk-en-f',
    geminiVoice: 'Leda',
    groqVoice: 'tara',
    accentPrompt: 'Speak naturally and warmly in clear British English:',
    isEnglish: true,
  },
  'uk-en-m': {
    id: 'uk-en-m',
    geminiVoice: 'Orus',
    groqVoice: 'dan',
    accentPrompt: 'Speak clearly and crisply in British English:',
    isEnglish: true,
  },
};

const MAX_TTS_CHARS = 1200;

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Wraps raw 24kHz 16-bit mono LINEAR16 PCM bytes in a valid 44-byte RIFF/WAV header.
 */
export function wrapPcmAsWav(pcmBytes: Uint8Array, sampleRate = 24000, channels = 1, bitDepth = 16): Uint8Array {
  const byteRate = (sampleRate * channels * bitDepth) / 8;
  const blockAlign = (channels * bitDepth) / 8;
  const dataSize = pcmBytes.byteLength;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk1 size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  new Uint8Array(buffer, 44).set(pcmBytes);
  return new Uint8Array(buffer);
}

async function callGeminiTts(
  apiKey: string,
  text: string,
  preset: TtsVoicePreset
): Promise<Uint8Array | null> {
  const models = ['gemini-2.5-flash-preview-tts', 'gemini-3.1-flash-tts-preview'];

  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [{ text: `${preset.accentPrompt}\n\n${text}` }],
              },
            ],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: preset.geminiVoice,
                  },
                },
              },
            },
          }),
        }
      );

      if (!res.ok) continue;
      const data = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              inlineData?: { mimeType?: string; data?: string };
            }>;
          };
        }>;
      };

      const inline = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
      if (!inline?.data) continue;

      const rawBytes = base64ToUint8Array(inline.data);
      const mime = (inline.mimeType || '').toLowerCase();
      if (mime.includes('wav') || mime.includes('mpeg') || mime.includes('mp3')) {
        return rawBytes;
      }
      // Gemini returns audio/L16;codec=pcm;rate=24000
      const rateMatch = /rate=(\d+)/.exec(mime);
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
      return wrapPcmAsWav(rawBytes, sampleRate, 1, 16);
    } catch {
      continue;
    }
  }
  return null;
}

async function callGroqOrpheusTts(
  apiKey: string,
  text: string,
  preset: TtsVoicePreset
): Promise<Uint8Array | null> {
  if (!preset.isEnglish || !preset.groqVoice) return null;
  try {
    const res = await fetch('https://api.groq.com/openai/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'canopylabs/orpheus-v1-english',
        voice: preset.groqVoice,
        input: text,
        response_format: 'wav',
      }),
    });
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export async function handleTtsRequest(
  request: Request,
  geminiKey: string,
  groqKey: string,
  secHeaders: Record<string, string>
): Promise<Response> {
  let body: {
    text?: string;
    voiceId?: string;
    region?: 'indian' | 'foreign';
    speed?: number;
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...secHeaders },
    });
  }

  const text = (body.text || '').trim();
  if (!text) {
    return new Response(JSON.stringify({ error: 'Text is required.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...secHeaders },
    });
  }

  const clippedText = text.slice(0, MAX_TTS_CHARS);
  const voiceId = (body.voiceId || 'in-en-f').trim();
  const preset = VOICE_PRESETS[voiceId] || VOICE_PRESETS['in-en-f'];

  const byokGemini = (request.headers.get('X-Byok-Gemini-Key') || '').trim();
  const effectiveGeminiKey = byokGemini || geminiKey;

  // Tier 1: Official Gemini TTS (v1beta)
  if (effectiveGeminiKey) {
    const wav = await callGeminiTts(effectiveGeminiKey, clippedText, preset);
    if (wav && wav.byteLength > 44) {
      return new Response(wav, {
        status: 200,
        headers: {
          'Content-Type': 'audio/wav',
          'Cache-Control': 'no-store',
          'X-TTS-Provider': 'gemini',
          ...secHeaders,
        },
      });
    }
  }

  // Tier 2: Groq Orpheus TTS for English fallback
  if (groqKey && preset.isEnglish) {
    const wav = await callGroqOrpheusTts(groqKey, clippedText, preset);
    if (wav && wav.byteLength > 44) {
      return new Response(wav, {
        status: 200,
        headers: {
          'Content-Type': 'audio/wav',
          'Cache-Control': 'no-store',
          'X-TTS-Provider': 'groq',
          ...secHeaders,
        },
      });
    }
  }

  // Tier 3: Seamless browser fallback signal
  return new Response(
    JSON.stringify({
      fallbackToBrowser: true,
      reason: 'Cloud neural TTS unavailable or rate-limited; using browser natural voice.',
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json', ...secHeaders },
    }
  );
}
