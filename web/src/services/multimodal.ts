import {
  WORKER_URL,
  type ComposerToolMode,
  type ImageAspectRatio,
  type MessageArtifact,
} from '../types';
import { saveMediaBlob } from './db';

export interface IntentDetectionResult {
  mode: ComposerToolMode;
  cleanedPrompt: string;
  triggeredBy: 'explicit' | 'auto' | 'none';
}

const CODE_OR_DISCUSSION_GUARD_RE =
  /\b(write|show|give|provide|explain|how\s+to|how\s+do|tutorial|example|code|script|function|snippet|library|package|python|javascript|typescript|node\.?js|react|html|css|java|c\+\+|rust|go|bash|sql|api|compare|difference|what\s+is|why\s+does|debug|fix\s+my)\b/i;

const IMAGE_INTENT_RE =
  /(?:\b(?:generate|create|make|draw|paint|render|design|produce)\s+(?:me\s+)?(?:an?\s+)?(?:[\w-]+\s+){0,4}(?:image|picture|photo|illustration|artwork|wallpaper|poster|logo|drawing|portrait)\b|\b(?:image|picture|photo|tasveer|chitra|pic)\s+(?:banao|bana\s*do|generate\s*karo|create\s*karo)\b|\b(?:ek|aik)\s+.{1,60}\b(?:ki|ka)\s+(?:image|photo|picture|tasveer)\s+(?:banao|bana\s*do)\b)/i;

const PDF_INTENT_RE =
  /(?:\b(?:create|generate|make|build|export|produce|prepare)\s+(?:me\s+)?(?:an?\s+)?(?:[\w-]+\s+){0,4}pdf\b|\bpdf\s+(?:banao|bana\s*do|generate\s*karo|create\s*karo|export\s*karo)\b|\b(?:ek|aik)\s+.{1,60}\bpdf\s+(?:banao|bana\s*do)\b)/i;

const AUDIO_INTENT_RE =
  /(?:\b(?:generate|create|make|produce|synthesize)\s+(?:me\s+)?(?:an?\s+)?(?:[\w-]+\s+){0,3}(?:audio|voice\s*note|speech|narration|mp3|wav)\b|\b(?:convert|turn)\s+(?:this|the\s+following)?\s*(?:text\s+)?(?:into|to)\s+(?:audio|speech|voice)\b|\b(?:audio|voice\s*note|awaaz)\s+(?:banao|bana\s*do|generate\s*karo)\b)/i;

export function detectCreationIntent(
  prompt: string,
  explicitMode: ComposerToolMode = 'chat'
): IntentDetectionResult {
  const trimmed = prompt.trim();
  if (explicitMode !== 'chat') {
    return { mode: explicitMode, cleanedPrompt: trimmed, triggeredBy: 'explicit' };
  }
  if (!trimmed) {
    return { mode: 'chat', cleanedPrompt: '', triggeredBy: 'none' };
  }

  // Strict false-positive guard: never hijack coding or explanatory questions
  if (CODE_OR_DISCUSSION_GUARD_RE.test(trimmed)) {
    return { mode: 'chat', cleanedPrompt: trimmed, triggeredBy: 'none' };
  }

  if (IMAGE_INTENT_RE.test(trimmed)) {
    return { mode: 'image', cleanedPrompt: trimmed, triggeredBy: 'auto' };
  }
  if (PDF_INTENT_RE.test(trimmed)) {
    return { mode: 'pdf', cleanedPrompt: trimmed, triggeredBy: 'auto' };
  }
  if (AUDIO_INTENT_RE.test(trimmed)) {
    return { mode: 'audio', cleanedPrompt: trimmed, triggeredBy: 'auto' };
  }

  return { mode: 'chat', cleanedPrompt: trimmed, triggeredBy: 'none' };
}

export function clampImageDimensions(aspectRatio: ImageAspectRatio): {
  width: number;
  height: number;
} {
  switch (aspectRatio) {
    case '16:9':
      return { width: 768, height: 432 };
    case '9:16':
      return { width: 432, height: 768 };
    case '1:1':
    default:
      return { width: 768, height: 768 };
  }
}

export function buildFallbackPollinationsUrl(
  prompt: string,
  aspectRatio: ImageAspectRatio = '1:1',
  seed?: number
): { url: string; width: number; height: number; seed: number } {
  const { width, height } = clampImageDimensions(aspectRatio);
  const safeSeed = seed ?? Math.floor(Math.random() * 1_000_000_000);
  const encoded = encodeURIComponent(prompt.trim().slice(0, 600));
  return {
    url: `https://image.pollinations.ai/prompt/${encoded}?width=${width}&height=${height}&seed=${safeSeed}&nologo=true`,
    width,
    height,
    seed: safeSeed,
  };
}

export async function generateImageArtifact(
  prompt: string,
  aspectRatio: ImageAspectRatio = '1:1',
  byokNvidiaKey?: string
): Promise<MessageArtifact> {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `img-${crypto.randomUUID()}`
      : `img-${Date.now()}`;

  const { width, height } = clampImageDimensions(aspectRatio);
  let url = '';
  let provider = 'pollinations-classic';
  let finalWidth = width;
  let finalHeight = height;

  if (WORKER_URL) {
    try {
      const res = await fetch(`${WORKER_URL}/api/generate-image`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          aspectRatio,
          byokNvidiaKey: byokNvidiaKey?.trim() || undefined,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          url?: string;
          provider?: string;
          width?: number;
          height?: number;
        };
        if (data.url) {
          url = data.url;
          provider = data.provider || 'nvidia-nim';
          finalWidth = data.width || width;
          finalHeight = data.height || height;
        }
      }
    } catch {
      // Fall through to Pollinations fallback
    }
  }

  if (!url) {
    const fb = buildFallbackPollinationsUrl(prompt, aspectRatio);
    url = fb.url;
    provider = 'pollinations-classic';
    finalWidth = fb.width;
    finalHeight = fb.height;
  }

  let blobKey: string | undefined;
  if (url.startsWith('data:')) {
    blobKey = id;
    await saveMediaBlob(blobKey, url, 'image/jpeg');
  }

  return {
    id,
    type: 'image',
    title: prompt.trim().slice(0, 60) || 'Generated Image',
    prompt: prompt.trim(),
    url,
    blobKey,
    mimeType: 'image/jpeg',
    provider,
    width: finalWidth,
    height: finalHeight,
    aspectRatio,
    createdAt: Date.now(),
  };
}

export function validateAudioArtifact(artifact: Partial<MessageArtifact>): {
  valid: boolean;
  reason?: string;
} {
  if (!artifact || artifact.type !== 'audio') {
    return { valid: false, reason: 'Artifact must have type "audio".' };
  }
  if (!artifact.id || !artifact.title?.trim()) {
    return { valid: false, reason: 'Audio artifact requires id and title.' };
  }
  const hasSource = Boolean(artifact.url || artifact.blobKey);
  if (!hasSource) {
    return { valid: false, reason: 'Audio artifact requires a playable url or IndexedDB blobKey.' };
  }
  if (artifact.mimeType && !artifact.mimeType.startsWith('audio/')) {
    return { valid: false, reason: 'Invalid audio MIME type.' };
  }
  return { valid: true };
}
