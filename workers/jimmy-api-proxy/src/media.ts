export type AspectRatio = '1:1' | '16:9' | '9:16';

export function resolveClampedDimensions(aspectRatio: AspectRatio): { width: number; height: number } {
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

export function buildPollinationsUrl(prompt: string, aspectRatio: AspectRatio, seed?: number): {
  url: string;
  width: number;
  height: number;
  seed: number;
} {
  const { width, height } = resolveClampedDimensions(aspectRatio);
  const effectiveSeed = seed ?? Math.floor(Math.random() * 1_000_000_000);
  const encoded = encodeURIComponent(prompt.trim().slice(0, 600));
  return {
    url: `https://image.pollinations.ai/prompt/${encoded}?width=${width}&height=${height}&seed=${effectiveSeed}&nologo=true`,
    width,
    height,
    seed: effectiveSeed,
  };
}

async function tryNvidiaNimImage(
  apiKey: string,
  prompt: string,
  aspectRatio: AspectRatio,
  width: number,
  height: number
): Promise<{ url: string; model: string } | null> {
  const endpoints = [
    {
      model: 'black-forest-labs/flux.1-schnell',
      url: 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-schnell',
      body: {
        prompt,
        width,
        height,
        steps: 4,
        seed: Math.floor(Math.random() * 1_000_000),
      },
    },
    {
      model: 'stabilityai/stable-diffusion-3-medium',
      url: 'https://ai.api.nvidia.com/v1/genai/stabilityai/stable-diffusion-3-medium',
      body: {
        prompt,
        aspect_ratio: aspectRatio,
        steps: 24,
        cfg_scale: 5,
        seed: Math.floor(Math.random() * 1_000_000),
      },
    },
  ];

  for (const ep of endpoints) {
    try {
      const res = await fetch(ep.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(ep.body),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        image?: string;
        artifacts?: Array<{ base64?: string }>;
      };
      const b64 = data.image || data.artifacts?.[0]?.base64;
      if (b64) {
        return {
          url: `data:image/jpeg;base64,${b64}`,
          model: ep.model,
        };
      }
    } catch {
      continue;
    }
  }
  return null;
}

export async function handleGenerateImageRequest(
  request: Request,
  serverNvidiaKey: string,
  secHeaders: Record<string, string>
): Promise<Response> {
  const json = (data: unknown, status: number) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json', ...secHeaders },
    });

  let body: {
    prompt?: string;
    aspectRatio?: AspectRatio;
    byokNvidiaKey?: string;
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const prompt = (body.prompt || '').trim();
  if (!prompt) {
    return json({ error: 'Prompt is required.' }, 400);
  }

  const aspectRatio: AspectRatio =
    body.aspectRatio === '16:9' || body.aspectRatio === '9:16' ? body.aspectRatio : '1:1';
  const { width, height } = resolveClampedDimensions(aspectRatio);

  const effectiveNvidiaKey = (body.byokNvidiaKey || '').trim() || serverNvidiaKey.trim();

  // Tier 1: NVIDIA NIM FLUX / SD3 if key is available
  if (effectiveNvidiaKey) {
    const nimResult = await tryNvidiaNimImage(effectiveNvidiaKey, prompt, aspectRatio, width, height);
    if (nimResult) {
      return json(
        {
          url: nimResult.url,
          provider: 'nvidia-nim',
          model: nimResult.model,
          width,
          height,
        },
        200
      );
    }
  }

  // Tier 2: Guaranteed zero-key fallback to Pollinations Classic
  const fallback = buildPollinationsUrl(prompt, aspectRatio);
  return json(
    {
      url: fallback.url,
      provider: 'pollinations-classic',
      width: fallback.width,
      height: fallback.height,
      cooldownSec: 45,
    },
    200
  );
}
