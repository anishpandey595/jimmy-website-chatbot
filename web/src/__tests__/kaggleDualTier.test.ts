import { describe, expect, it } from 'vitest';
import {
  CODING_DUAL_32B_MODEL,
  DEFAULT_DUAL_32B_MODEL,
  DEFAULT_DUAL_32B_SLUG,
  DEFAULT_FAST_14B_MODEL,
  DEFAULT_FAST_14B_SLUG,
  generateKaggle32bAutoConnectCell,
  generateKaggleGpuScript,
  isDowngradedModelFor32b,
  isVerified32bPreset,
  matchTryCloudflareUrl,
  normalizeKaggleSlug,
  resolveKaggleTierConfig,
  sanitizeKaggleModelId,
  VERIFIED_32B_PRESETS,
} from '../../../workers/jimmy-api-proxy/src/kaggleScript';

describe('Kaggle Dual-Tier Automation (14B untouched + dedicated 32B)', () => {
  describe('14B vs 32B tier resolution', () => {
    it.each([
      {
        label: 'defaults to fast_14b when omitted',
        input: {},
        expectedTier: 'fast_14b',
        expectedAccel: 'single-t4',
        expectedSlug: DEFAULT_FAST_14B_SLUG,
        expectedModel: DEFAULT_FAST_14B_MODEL,
        expectedShape: 'NvidiaTeslaT4',
      },
      {
        label: 'explicit fast_14b keeps jimmy-uncensored-gpu untouched',
        input: { tier: 'fast_14b' as const, acceleratorTier: 'single-t4' as const },
        expectedTier: 'fast_14b',
        expectedAccel: 'single-t4',
        expectedSlug: 'jimmy-uncensored-gpu',
        expectedModel: DEFAULT_FAST_14B_MODEL,
        expectedShape: 'NvidiaTeslaT4',
      },
      {
        label: 'explicit uncensored_32b routes to jimmy-uncensored-32b and Dual-T4',
        input: { tier: 'uncensored_32b' as const },
        expectedTier: 'uncensored_32b',
        expectedAccel: 'dual-t4',
        expectedSlug: DEFAULT_DUAL_32B_SLUG,
        expectedModel: DEFAULT_DUAL_32B_MODEL,
        expectedShape: 'GPU_T4_X2',
      },
      {
        label: 'dual-t4 acceleratorTier without tier routes to uncensored_32b',
        input: { acceleratorTier: 'dual-t4' as const },
        expectedTier: 'uncensored_32b',
        expectedAccel: 'dual-t4',
        expectedSlug: 'jimmy-uncensored-32b',
        expectedModel: DEFAULT_DUAL_32B_MODEL,
        expectedShape: 'GPU_T4_X2',
      },
      {
        label: 'uncensored_32b with coding preset selects Qwen2.5-Coder-32B',
        input: { tier: 'uncensored_32b' as const, modelId: CODING_DUAL_32B_MODEL },
        expectedTier: 'uncensored_32b',
        expectedAccel: 'dual-t4',
        expectedSlug: 'jimmy-uncensored-32b',
        expectedModel: CODING_DUAL_32B_MODEL,
        expectedShape: 'GPU_T4_X2',
      },
      {
        label: 'custom saved slugs override defaults per tier independently',
        input: {
          tier: 'uncensored_32b' as const,
          config: {
            fast14bSlug: 'my-fast-14b',
            dual32bSlug: 'my-dedicated-32b',
          },
        },
        expectedTier: 'uncensored_32b',
        expectedAccel: 'dual-t4',
        expectedSlug: 'my-dedicated-32b',
        expectedModel: DEFAULT_DUAL_32B_MODEL,
        expectedShape: 'GPU_T4_X2',
      },
    ])('$label', ({ input, expectedTier, expectedAccel, expectedSlug, expectedModel, expectedShape }) => {
      const resolved = resolveKaggleTierConfig(input);
      expect(resolved).toEqual({
        tierId: expectedTier,
        acceleratorTier: expectedAccel,
        notebookSlug: expectedSlug,
        modelId: expectedModel,
        machineShape: expectedShape,
      });
    });

    it.each([
      DEFAULT_FAST_14B_MODEL,
      'hf.co/bartowski/Qwen2.5-Coder-14B-Instruct-abliterated-GGUF:Q4_K_M',
      'hf.co/mradermacher/DeepSeek-R1-Distill-Qwen-14B-abliterated-GGUF:Q4_K_M',
      'qwen2.5:7b',
      'llama3:8b',
    ])('refuses silent downgrade to non-32B model (%s) on uncensored_32b tier', (badModel) => {
      expect(isDowngradedModelFor32b(badModel)).toBe(true);
      expect(() =>
        resolveKaggleTierConfig({ tier: 'uncensored_32b', modelId: badModel })
      ).toThrow(/Refusing to run non-32B model/i);
    });
  });

  describe('Kaggle slug normalization & sanitization', () => {
    it.each([
      { raw: undefined, fallback: 'jimmy-uncensored-gpu', expected: 'jimmy-uncensored-gpu' },
      { raw: '', fallback: 'jimmy-uncensored-32b', expected: 'jimmy-uncensored-32b' },
      { raw: '  anishpandey595/jimmy-uncensored-32b  ', fallback: 'fallback', expected: 'jimmy-uncensored-32b' },
      { raw: 'JIMMY-32B-NODE', fallback: 'fallback', expected: 'jimmy-32b-node' },
      { raw: 'notebookcb51bda80e', fallback: 'fallback', expected: 'notebookcb51bda80e' },
    ])('normalizes valid slug "$raw" -> "$expected"', ({ raw, fallback, expected }) => {
      expect(normalizeKaggleSlug(raw, fallback)).toBe(expected);
    });

    it.each(['ab', '-bad-start', 'bad slug!', 'owner/bad$slug', '../etc'])(
      'rejects invalid slug "%s"',
      (invalidSlug) => {
        expect(() => normalizeKaggleSlug(invalidSlug, 'fallback')).toThrow(/Invalid Kaggle notebook slug/i);
      }
    );
  });

  describe('trycloudflare.com regex filter (blocks api.trycloudflare.com)', () => {
    it.each([
      {
        line: 'INF |  https://quiet-river-meadow-alpha.trycloudflare.com  |',
        expected: 'https://quiet-river-meadow-alpha.trycloudflare.com',
      },
      {
        line: 'Your quick Tunnel has been created! Visit it at: https://fast-cobalt-123.trycloudflare.com',
        expected: 'https://fast-cobalt-123.trycloudflare.com',
      },
      {
        line: 'ERR failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": context deadline exceeded',
        expected: null,
      },
      {
        line: 'https://api.trycloudflare.com/v1/register',
        expected: null,
      },
      {
        line: 'https://singleword.trycloudflare.com',
        expected: null,
      },
      {
        line: 'https://evil.example.com/v1',
        expected: null,
      },
    ])('matches "$line" -> $expected', ({ line, expected }) => {
      expect(matchTryCloudflareUrl(line)).toBe(expected);
    });
  });

  describe('32B preset validation & model ID sanitization', () => {
    it('contains exactly the two verified 32B uncensored GGUF presets with QwQ-32B default', () => {
      expect(VERIFIED_32B_PRESETS.map((p) => p.id)).toEqual([
        'hf.co/bartowski/huihui-ai_QwQ-32B-abliterated-GGUF:Q4_K_M',
        'hf.co/bartowski/Qwen2.5-Coder-32B-Instruct-abliterated-GGUF:Q4_K_M',
      ]);
      expect(isVerified32bPreset(DEFAULT_DUAL_32B_MODEL)).toBe(true);
      expect(isVerified32bPreset(CODING_DUAL_32B_MODEL)).toBe(true);
      expect(isVerified32bPreset(DEFAULT_FAST_14B_MODEL)).toBe(false);
    });

    it.each(['bad model; rm -rf /', '$(whoami)', ''])(
      'rejects unsafe model ID "%s"',
      (unsafe) => {
        expect(() => sanitizeKaggleModelId(unsafe)).toThrow(/Invalid model ID/i);
      }
    );
  });

  describe('Generated 32B auto-connect script & committed files invariants', () => {
    it('generates hardened 32B script with all required flags, stages, and Dual-T4 checks', () => {
      const script = generateKaggle32bAutoConnectCell({
        webhookBaseUrl: 'https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev',
        registerToken: 'test-reg-token',
        runToken: 'run-uuid-123',
        modelId: CODING_DUAL_32B_MODEL,
        idleTimeoutMinutes: 20,
      });

      expect(script).toContain('NOTEBOOK_SLUG = "jimmy-uncensored-32b"');
      expect(script).toContain('GPU_TIER = "dual-t4"');
      expect(script).toContain('TIER_ID = "uncensored_32b"');
      expect(script).toContain('TPU v5e-8');
      expect(script).toContain('nvidia-smi');
      expect(script).toContain('"OLLAMA_HOST": "0.0.0.0:11434"');
      expect(script).toContain('"OLLAMA_ORIGINS": "*"');
      expect(script).toContain('"OLLAMA_MODELS": "/tmp/ollama_models"');
      expect(script).toContain('"OLLAMA_FLASH_ATTENTION": "1"');
      expect(script).toContain('"OLLAMA_KV_CACHE_TYPE": "q8_0"');
      expect(script).toContain('"OLLAMA_CONTEXT_LENGTH": "16384"');
      expect(script).toContain('--protocol');
      expect(script).toContain('--http-host-header');
      expect(script).toContain('localhost:11434');
      expect(script).toContain('cloudflared-linux-amd64.deb');
      expect(script).toContain('(?!api\\.)');
      expect(script).toContain('"installing"');
      expect(script).toContain('"pulling_32b"');
      expect(script).toContain('"tunneling"');
      expect(script).toContain('"online"');
      expect(script).toContain('X-Kaggle-Register-Token');
      expect(script).toContain('http://127.0.0.1:11434/v1/models');
      expect(script).toContain('run-uuid-123');
    });

    it('keeps 14B generated script backward-compatible on jimmy-uncensored-gpu', () => {
      const script = generateKaggleGpuScript({
        modelId: DEFAULT_FAST_14B_MODEL,
        idleTimeoutMinutes: 15,
        webhookBaseUrl: 'https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev',
        webhookSecret: 'sec-placeholder',
        runToken: 'run-14b-1',
        gpuTier: 'single-t4',
      });
      expect(script).toContain('NOTEBOOK_SLUG = "jimmy-uncensored-gpu"');
      expect(script).toContain('GPU_TIER = "single-t4"');
      expect(script).toContain('REQUIRE_DUAL_T4 = False');
      expect(script).toContain(DEFAULT_FAST_14B_MODEL);
    });

    it('rejects non-32B model IDs in generateKaggle32bAutoConnectCell and supports webhook_secret fallback', () => {
      expect(() =>
        generateKaggle32bAutoConnectCell({
          webhookBaseUrl: 'https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev',
          registerToken: 'test-reg-token',
          runToken: 'run-bad-14b',
          modelId: DEFAULT_FAST_14B_MODEL,
        })
      ).toThrow(/Refusing to run non-32B model/i);

      const fallbackScript = generateKaggle32bAutoConnectCell({
        webhookBaseUrl: 'https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev',
        webhookSecret: 'sec-only-test',
        runToken: 'run-fallback-1',
      });
      expect(fallbackScript).toContain('MODEL_ID = "hf.co/bartowski/huihui-ai_QwQ-32B-abliterated-GGUF:Q4_K_M"');
      expect(fallbackScript).toContain('WEBHOOK_SECRET = "sec-only-test"');
      expect(fallbackScript).toContain('REGISTER_TOKEN = ""');
      expect(fallbackScript).toContain('REQUIRE_DUAL_T4 = True');
    });
  });
});
