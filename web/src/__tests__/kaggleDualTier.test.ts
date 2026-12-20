import { describe, expect, it } from 'vitest';
import {
  CODING_DUAL_32B_MODEL,
  DEFAULT_DUAL_32B_MODEL,
  DEFAULT_DUAL_32B_SLUG,
  DEFAULT_FAST_14B_MODEL,
  DEFAULT_FAST_14B_SLUG,
  DUAL_T4_CONTEXT_LENGTH,
  generateKaggle32bAutoConnectCell,
  generateKaggleGpuScript,
  isDowngradedModelFor32b,
  isDualT4ModelId,
  isVerified32bPreset,
  matchTryCloudflareUrl,
  migrateDual32bModelId,
  normalizeKaggleSlug,
  resolveKaggleTierConfig,
  sanitizeKaggleModelId,
  SINGLE_T4_CONTEXT_LENGTH,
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
        label: 'uncensored_32b with coding preset selects Qwen3-Coder 30B-A3B Abliterated',
        input: { tier: 'uncensored_32b' as const, modelId: CODING_DUAL_32B_MODEL },
        expectedTier: 'uncensored_32b',
        expectedAccel: 'dual-t4',
        expectedSlug: 'jimmy-uncensored-32b',
        expectedModel: CODING_DUAL_32B_MODEL,
        expectedShape: 'GPU_T4_X2',
      },
      {
        label: 'legacy qwq-32b key migrates to Qwen3.8 27B Abliterated',
        input: { tier: 'uncensored_32b' as const, modelId: 'qwq-32b' },
        expectedTier: 'uncensored_32b',
        expectedAccel: 'dual-t4',
        expectedSlug: 'jimmy-uncensored-32b',
        expectedModel: 'huihui_ai/Qwen3.8-abliterated:27b',
        expectedShape: 'GPU_T4_X2',
      },
      {
        label: 'legacy qwen2.5-coder-32b key migrates to Qwen3-Coder 30B-A3B Abliterated',
        input: { tier: 'uncensored_32b' as const, modelId: 'qwen2.5-coder-32b' },
        expectedTier: 'uncensored_32b',
        expectedAccel: 'dual-t4',
        expectedSlug: 'jimmy-uncensored-32b',
        expectedModel: 'huihui_ai/qwen3-coder-abliterated:30b',
        expectedShape: 'GPU_T4_X2',
      },
      {
        label: 'legacy saved KV GGUF ID migrates gracefully to Qwen3.8 27B',
        input: {
          tier: 'uncensored_32b' as const,
          config: {
            dual32bModelId: 'hf.co/bartowski/huihui-ai_QwQ-32B-abliterated-GGUF:Q4_K_M',
          },
        },
        expectedTier: 'uncensored_32b',
        expectedAccel: 'dual-t4',
        expectedSlug: 'jimmy-uncensored-32b',
        expectedModel: 'huihui_ai/Qwen3.8-abliterated:27b',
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

  describe('Dual-T4 preset validation, legacy migration & model ID sanitization', () => {
    it('contains exactly the two verified 2026 Ollama Library Dual-T4 presets with Qwen3.8-27B default', () => {
      expect(VERIFIED_32B_PRESETS.map((p) => p.id)).toEqual([
        'huihui_ai/Qwen3.8-abliterated:27b',
        'huihui_ai/qwen3-coder-abliterated:30b',
      ]);
      expect(VERIFIED_32B_PRESETS.map((p) => p.key)).toEqual([
        'qwen38-27b',
        'qwen3-coder-30b',
      ]);
      expect(VERIFIED_32B_PRESETS[0].badges).toEqual(['Reasoning', 'Code', 'Vision', 'Uncensored']);
      expect(VERIFIED_32B_PRESETS[1].badges).toEqual(['Fast', 'Code', 'Uncensored']);
      expect(isVerified32bPreset(DEFAULT_DUAL_32B_MODEL)).toBe(true);
      expect(isVerified32bPreset(CODING_DUAL_32B_MODEL)).toBe(true);
      expect(isVerified32bPreset(DEFAULT_FAST_14B_MODEL)).toBe(false);
    });

    it.each([
      { raw: 'qwq-32b', expected: 'huihui_ai/Qwen3.8-abliterated:27b' },
      { raw: 'qwen38-27b', expected: 'huihui_ai/Qwen3.8-abliterated:27b' },
      {
        raw: 'hf.co/bartowski/huihui-ai_QwQ-32B-abliterated-GGUF:Q4_K_M',
        expected: 'huihui_ai/Qwen3.8-abliterated:27b',
      },
      { raw: 'qwen2.5-coder-32b', expected: 'huihui_ai/qwen3-coder-abliterated:30b' },
      { raw: 'qwen3-coder-30b', expected: 'huihui_ai/qwen3-coder-abliterated:30b' },
      {
        raw: 'hf.co/bartowski/Qwen2.5-Coder-32B-Instruct-abliterated-GGUF:Q4_K_M',
        expected: 'huihui_ai/qwen3-coder-abliterated:30b',
      },
      { raw: 'custom/my-32b-model:q4_k_m', expected: 'custom/my-32b-model:q4_k_m' },
      { raw: undefined, expected: 'huihui_ai/Qwen3.8-abliterated:27b' },
    ])('migrates legacy/shorthand Dual-T4 ID "$raw" -> "$expected"', ({ raw, expected }) => {
      expect(migrateDual32bModelId(raw)).toBe(expected);
    });

    it('detects 27B/30B/32B Dual-T4 models accurately without misclassifying 14B', () => {
      expect(isDualT4ModelId('huihui_ai/Qwen3.8-abliterated:27b')).toBe(true);
      expect(isDualT4ModelId('huihui_ai/qwen3-coder-abliterated:30b')).toBe(true);
      expect(isDualT4ModelId('some-org/model-32b:q4')).toBe(true);
      expect(isDualT4ModelId(DEFAULT_FAST_14B_MODEL)).toBe(false);
    });

    it.each(['bad model; rm -rf /', '$(whoami)', ''])(
      'rejects unsafe model ID "%s"',
      (unsafe) => {
        expect(() => sanitizeKaggleModelId(unsafe)).toThrow(/Invalid model ID/i);
      }
    );
  });

  describe('Generated Dual-T4 auto-connect script & 32K context invariants', () => {
    it('generates hardened Dual-T4 script with 32768 ctx, latest Ollama update, and all required flags', () => {
      const script = generateKaggle32bAutoConnectCell({
        webhookBaseUrl: 'https://jimmy-api-proxy.expenseflow-ai-proxy.workers.dev',
        registerToken: 'test-reg-token',
        runToken: 'run-uuid-123',
        modelId: CODING_DUAL_32B_MODEL,
        idleTimeoutMinutes: 20,
      });

      expect(DUAL_T4_CONTEXT_LENGTH).toBe('32768');
      expect(SINGLE_T4_CONTEXT_LENGTH).toBe('16384');
      expect(script).toContain('MODEL_ID = "huihui_ai/qwen3-coder-abliterated:30b"');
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
      expect(script).toContain('"OLLAMA_CONTEXT_LENGTH": "32768"');
      expect(script).toContain('https://ollama.com/install.sh');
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

    it('keeps 14B generated script untouched on jimmy-uncensored-gpu with 16384 ctx', () => {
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
      expect(script).toContain('"OLLAMA_CONTEXT_LENGTH": "16384"');
      expect(script).toContain(DEFAULT_FAST_14B_MODEL);
    });

    it('rejects non-Dual-T4 14B model IDs in generateKaggle32bAutoConnectCell and supports webhook_secret fallback', () => {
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
      expect(fallbackScript).toContain('MODEL_ID = "huihui_ai/Qwen3.8-abliterated:27b"');
      expect(fallbackScript).toContain('"OLLAMA_CONTEXT_LENGTH": "32768"');
      expect(fallbackScript).toContain('WEBHOOK_SECRET = "sec-only-test"');
      expect(fallbackScript).toContain('REGISTER_TOKEN = ""');
      expect(fallbackScript).toContain('REQUIRE_DUAL_T4 = True');
    });
  });
});
