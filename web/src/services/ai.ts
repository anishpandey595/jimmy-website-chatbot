import {
  GOOGLE_CLIENT_ID,
  WORKER_URL,
  type ByokSettings,
  type ChatUsageMeta,
  type Message,
  type ModelDefinition,
} from '../types';
import { clearDriveToken, ensureValidGoogleToken } from './googleDrive';

const PROVIDER_LABELS: Record<string, string> = {
  gemini: 'Google Gemini',
  groq: 'Groq',
  nvidia: 'NVIDIA NIM',
  grok: 'xAI Grok',
  openrouter: 'OpenRouter',
  kaggle: 'Kaggle / Ollama Tunnel',
};

async function extractProviderErrorMessage(res: Response, providerLabel: string): Promise<string> {
  const errText = await res.text().catch(() => '');
  let detail = '';
  if (errText) {
    try {
      const parsed = JSON.parse(errText) as {
        error?: string | { message?: string };
        message?: string;
        detail?: string;
        title?: string;
      };
      if (typeof parsed.error === 'string') {
        detail = parsed.error;
      } else if (parsed.error && typeof parsed.error.message === 'string') {
        detail = parsed.error.message;
      } else {
        detail = parsed.message || parsed.detail || parsed.title || '';
      }
    } catch {
      detail = errText.slice(0, 250).trim();
    }
  }
  const suffix = detail ? `: ${detail.slice(0, 250)}` : res.statusText ? ` (${res.statusText})` : '';
  return `${providerLabel} HTTP ${res.status}${suffix}`;
}

function formatFetchError(err: unknown, provider: string, targetDesc?: string): Error {
  if (
    err instanceof TypeError ||
    (err instanceof Error && /failed to fetch|networkerror|load failed/i.test(err.message))
  ) {
    if (provider === 'kaggle') {
      return new Error(
        `Could not reach your Kaggle/Ollama tunnel (${targetDesc || 'check Tunnel URL'}). Verify the notebook cell is running, the tunnel URL is active, and OLLAMA_ORIGINS="*" is set.`
      );
    }
    if (provider === 'nvidia') {
      return new Error(
        `Could not reach the NVIDIA NIM proxy (${WORKER_URL || 'Worker'}). Check your internet connection and try again.`
      );
    }
    const label = PROVIDER_LABELS[provider] || provider;
    return new Error(
      `Network or CORS error while connecting to ${label}. Check your internet connection, VPN/ad-blocker, or API key.`
    );
  }
  return err instanceof Error ? err : new Error(String(err));
}

export interface StreamCallbacks {
  onStatus?: (status: string | null) => void;
  onChunk: (content: string, reasoning?: string) => void;
  onDone: (content: string, reasoning?: string, meta?: ChatUsageMeta) => void;
  onError: (error: Error) => void;
}

function buildGeminiContents(history: Message[]) {
  return history.map((msg) => {
    const parts: Array<Record<string, unknown>> = [];
    if (msg.content) parts.push({ text: msg.content });
    for (const att of msg.attachments || []) {
      const isNativeMedia =
        att.type.startsWith('image/') ||
        att.type.startsWith('audio/') ||
        att.type === 'application/pdf';
      if (isNativeMedia && att.dataUrl.includes(',')) {
        const base64 = att.dataUrl.split(',')[1];
        if (base64) parts.push({ inlineData: { mimeType: att.type, data: base64 } });
      } else if (att.textContent) {
        parts.push({ text: `\n\n[Attached File: ${att.name}]\n\`\`\`\n${att.textContent}\n\`\`\`` });
      }
    }
    return { role: msg.role === 'assistant' ? 'model' : 'user', parts };
  });
}

function buildOpenAIMessages(history: Message[], systemPrompt: string) {
  const messages: Array<Record<string, unknown>> = [];
  if (systemPrompt.trim()) {
    messages.push({ role: 'system', content: systemPrompt.trim() });
  }
  for (const msg of history) {
    const hasImages = msg.attachments?.some((a) => a.type.startsWith('image/'));
    if (hasImages && msg.role === 'user') {
      const contentParts: Array<Record<string, unknown>> = [];
      let text = msg.content || '';
      for (const att of msg.attachments || []) {
        if (att.type.startsWith('image/') && att.dataUrl) {
          contentParts.push({ type: 'image_url', image_url: { url: att.dataUrl } });
        } else if (att.textContent) {
          text += `\n\n[Attached File: ${att.name}]\n\`\`\`\n${att.textContent}\n\`\`\``;
        }
      }
      if (text) contentParts.unshift({ type: 'text', text });
      messages.push({ role: 'user', content: contentParts });
    } else {
      let text = msg.content || '';
      for (const att of msg.attachments || []) {
        if (att.textContent) {
          text += `\n\n[Attached File: ${att.name}]\n\`\`\`\n${att.textContent}\n\`\`\``;
        }
      }
      messages.push({ role: msg.role, content: text });
    }
  }
  return messages;
}

async function consumeSSE(
  res: Response,
  isGemini: boolean,
  callbacks: StreamCallbacks
) {
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Streaming is not supported in this browser.');

  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoning = '';
  let currentEvent = '';
  let meta: ChatUsageMeta | undefined;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        currentEvent = '';
        continue;
      }
      if (trimmed.startsWith('event:')) {
        currentEvent = trimmed.slice(6).trim();
        continue;
      }
      if (!trimmed.startsWith('data:')) continue;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr || jsonStr === '[DONE]') continue;
      try {
        const parsed = JSON.parse(jsonStr);
        if (currentEvent === 'jimmy_meta') {
          meta = parsed as ChatUsageMeta;
          continue;
        }
        if (isGemini) {
          const text = parsed?.candidates?.[0]?.content?.parts
            ?.map((p: { text?: string }) => p.text || '')
            .join('');
          if (text) {
            if (!content && !reasoning) callbacks.onStatus?.(null);
            content += text;
            callbacks.onChunk(content, reasoning || undefined);
          }
        } else {
          const delta = parsed?.choices?.[0]?.delta;
          const reasoningDelta =
            typeof delta?.reasoning_content === 'string'
              ? delta.reasoning_content
              : typeof delta?.reasoning === 'string'
                ? delta.reasoning
                : '';
          if (reasoningDelta) {
            if (!content && !reasoning) callbacks.onStatus?.(null);
            reasoning += reasoningDelta;
            callbacks.onChunk(content, reasoning);
          }
          if (typeof delta?.content === 'string') {
            if (!content && !reasoning) callbacks.onStatus?.(null);
            content += delta.content;
            callbacks.onChunk(content, reasoning || undefined);
          }
        }
      } catch {
        // Ignore partial SSE chunks
      }
    }
  }

  callbacks.onDone(content || '(No response returned)', reasoning || undefined, meta);
}

export async function streamChatResponse(
  model: ModelDefinition,
  history: Message[],
  googleToken: string | null,
  globalSystemPrompt: string,
  byok: ByokSettings,
  signal: AbortSignal,
  callbacks: StreamCallbacks,
  personalKaggleUrl?: string | null
): Promise<void> {
  try {
    // 1. Admin-hosted model via Cloudflare Worker Proxy
    if (model.source !== 'byok' && model.source !== 'user_kaggle') {
      if (!WORKER_URL) {
        throw new Error('Worker URL is not configured. Switch to My API Keys (BYOK) mode.');
      }
      if (!googleToken) {
        throw new Error('Please Sign in with Google to use Jimmy AI hosted models.');
      }

      if (model.provider === 'kaggle') {
        callbacks.onStatus?.('Warming up GPU VRAM (~10-15s)...');
      }

      let activeToken = googleToken;
      if (GOOGLE_CLIENT_ID) {
        try {
          activeToken = await ensureValidGoogleToken(GOOGLE_CLIENT_ID);
        } catch {
          // Use existing token if silent refresh throws; 401 handler below will catch if invalid
        }
      }

      const isGemini = model.provider === 'gemini';
      const requestBody = JSON.stringify(
        isGemini
          ? {
              modelId: model.id,
              systemPrompt: globalSystemPrompt,
              geminiContents: buildGeminiContents(history),
            }
          : {
              modelId: model.id,
              messages: buildOpenAIMessages(history, globalSystemPrompt),
            }
      );

      const doChatFetch = (tok: string) =>
        fetch(`${WORKER_URL}/api/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tok}`,
          },
          body: requestBody,
          signal,
        });

      let res = await doChatFetch(activeToken);

      if (res.status === 401 && GOOGLE_CLIENT_ID) {
        clearDriveToken(false);
        const refreshed = await ensureValidGoogleToken(GOOGLE_CLIENT_ID, true);
        res = await doChatFetch(refreshed);
      }

      if ((res.status === 502 || res.status === 503) && !signal.aborted) {
        await new Promise((r) => setTimeout(r, 350));
        if (!signal.aborted) {
          res = await doChatFetch(activeToken);
        }
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error || `Worker error (${res.status})`);
      }

      await consumeSSE(res, isGemini, callbacks);
      return;
    }

    // 2. Direct Browser BYOK / Personal Kaggle Tunnel Streaming
    const sysPrompt = byok.customSystemPrompt || globalSystemPrompt;

    if (model.provider === 'gemini') {
      const apiKey = byok.keys.gemini.trim();
      if (!apiKey) throw new Error('Enter your personal Gemini API key in "My API Keys (BYOK)".');
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model.id
      )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
      const body: Record<string, unknown> = { contents: buildGeminiContents(history) };
      if (sysPrompt.trim()) body.systemInstruction = { parts: [{ text: sysPrompt.trim() }] };

      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal,
        });
      } catch (err) {
        if (signal.aborted) return;
        throw formatFetchError(err, 'gemini');
      }
      if (!res.ok) {
        throw new Error(await extractProviderErrorMessage(res, PROVIDER_LABELS.gemini));
      }
      await consumeSSE(res, true, callbacks);
      return;
    }

    let baseUrl = '';
    let apiKey = '';
    const extraHeaders: Record<string, string> = {};

    if (model.provider === 'groq') {
      baseUrl = 'https://api.groq.com/openai/v1';
      apiKey = byok.keys.groq.trim();
    } else if (model.provider === 'nvidia') {
      if (!WORKER_URL) {
        throw new Error('Worker URL is not configured for the NVIDIA NIM CORS proxy.');
      }
      baseUrl = `${WORKER_URL}/proxy/nvidia`;
      apiKey = byok.keys.nvidia.trim();
    } else if (model.provider === 'grok') {
      baseUrl = 'https://api.x.ai/v1';
      apiKey = byok.keys.grok.trim();
    } else if (model.provider === 'openrouter') {
      baseUrl = 'https://openrouter.ai/api/v1';
      apiKey = byok.keys.openrouter.trim();
    } else if (model.provider === 'kaggle') {
      baseUrl = (personalKaggleUrl || byok.kaggleTunnelUrl || '').trim().replace(/\/+$/, '');
      apiKey = byok.kaggleTunnelApiKey.trim() || 'ollama';
      extraHeaders['ngrok-skip-browser-warning'] = 'true';
      if (!baseUrl) {
        throw new Error(
          'Your personal Kaggle GPU is offline. Open Settings → My Kaggle GPU to run your Auto-Connect notebook or paste a tunnel URL.'
        );
      }
    }

    if (!baseUrl) throw new Error(`Missing Base URL for ${model.provider}.`);
    if (!apiKey && model.provider !== 'kaggle') {
      throw new Error(`Enter your personal ${model.provider.toUpperCase()} API key in BYOK Settings.`);
    }

    const providerLabel = PROVIDER_LABELS[model.provider] || model.provider;
    let res: Response;
    try {
      res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          ...extraHeaders,
        },
        body: JSON.stringify({
          model: model.id,
          messages: buildOpenAIMessages(history, sysPrompt),
          stream: true,
        }),
        signal,
      });
    } catch (err) {
      if (signal.aborted) return;
      throw formatFetchError(err, model.provider, baseUrl);
    }

    if (!res.ok) {
      throw new Error(await extractProviderErrorMessage(res, providerLabel));
    }

    await consumeSSE(res, false, callbacks);
  } catch (err) {
    if (signal.aborted) return;
    callbacks.onError(err instanceof Error ? err : new Error(String(err)));
  }
}

export async function fetchByokKaggleModels(
  tunnelUrl: string,
  apiKey = 'ollama'
): Promise<ModelDefinition[]> {
  const clean = tunnelUrl.trim().replace(/\/+$/, '');
  if (!clean.startsWith('https://')) {
    throw new Error('Tunnel URL must start with https://');
  }
  let res: Response;
  try {
    res = await fetch(`${clean}/models`, {
      headers: {
        Authorization: `Bearer ${apiKey.trim() || 'ollama'}`,
        'ngrok-skip-browser-warning': 'true',
      },
    });
  } catch (err) {
    throw formatFetchError(err, 'kaggle', clean);
  }
  if (!res.ok) {
    throw new Error(await extractProviderErrorMessage(res, PROVIDER_LABELS.kaggle));
  }
  const data = (await res.json()) as { data?: Array<{ id: string }> };
  return (data.data || [])
    .map((m) => m.id)
    .filter(Boolean)
    .map((id) => ({
      id,
      name: `${id} (Kaggle)`,
      provider: 'kaggle' as const,
      badges: ['Code', 'Reasoning'] as const,
      enabled: true,
      source: 'byok' as const,
    }))
    .map((m) => ({ ...m, badges: [...m.badges] }));
}
