import { describe, expect, it } from 'vitest';
import {
  parseThinkingContent,
  stripThinkingForOutput,
} from '../services/thinkingParser';

describe('thinkingParser (<think>...</think> & reasoning_content)', () => {
  describe('complete <think> blocks', () => {
    it.each([
      {
        label: 'standard single think block followed by answer',
        input: '<think>Analyze architecture first.</think>\n\nHere is the design.',
        expectedThinking: 'Analyze architecture first.',
        expectedAnswer: 'Here is the design.',
      },
      {
        label: 'think block with no newline before answer',
        input: '<think>Step 1: check types.</think>Done!',
        expectedThinking: 'Step 1: check types.',
        expectedAnswer: 'Done!',
      },
      {
        label: 'multiline think block with leading/trailing whitespace',
        input: '<think>\n  line one\n  line two\n</think>\n\n# Heading\nBody text.',
        expectedThinking: 'line one\n  line two',
        expectedAnswer: '# Heading\nBody text.',
      },
      {
        label: 'uppercase <THINK>...</THINK> tag',
        input: '<THINK>Deep reasoning</THINK>\nFinal answer.',
        expectedThinking: 'Deep reasoning',
        expectedAnswer: 'Final answer.',
      },
      {
        label: 'mixed case <Think>...</tHiNk> tag',
        input: '<Think>Plan</tHiNk>\nAnswer.',
        expectedThinking: 'Plan',
        expectedAnswer: 'Answer.',
      },
      {
        label: 'open tag with trailing space <think >',
        input: '<think >Trim me</think>\nResult.',
        expectedThinking: 'Trim me',
        expectedAnswer: 'Result.',
      },
      {
        label: 'multiple think blocks separated by prose',
        input: '<think>First thought</think>Part A.\n<think>Second thought</think>Part B.',
        expectedThinking: 'First thought\n\nSecond thought',
        expectedAnswer: 'Part A.\nPart B.',
      },
      {
        label: 'two consecutive think blocks',
        input: '<think>Alpha</think><think>Beta</think>\nGamma',
        expectedThinking: 'Alpha\n\nBeta',
        expectedAnswer: 'Gamma',
      },
      {
        label: 'answer only with no think tags',
        input: 'Just a normal markdown answer.\n\n- Item 1\n- Item 2',
        expectedThinking: '',
        expectedAnswer: 'Just a normal markdown answer.\n\n- Item 1\n- Item 2',
      },
      {
        label: 'Hinglish and Devanagari inside thoughts and answer',
        input:
          '<think>Pehle API design sochते हैं — डेटाबेस schema साफ रखना है।</think>\n\nनमस्ते! यह रहा clean SQL schema.',
        expectedThinking: 'Pehle API design sochते हैं — डेटाबेस schema साफ रखना है।',
        expectedAnswer: 'नमस्ते! यह रहा clean SQL schema.',
      },
      {
        label: 'similar tag <thinking> is not treated as <think>',
        input: 'XML example: <thinking>not stripped</thinking>',
        expectedThinking: '',
        expectedAnswer: 'XML example: <thinking>not stripped</thinking>',
      },
    ])('$label', ({ input, expectedThinking, expectedAnswer }) => {
      const result = parseThinkingContent(input, false);
      expect(result.thinking).toBe(expectedThinking);
      expect(result.answer).toBe(expectedAnswer);
      expect(result.isThinkingOpen).toBe(false);
      expect(result.hasThinking).toBe(expectedThinking.length > 0);
    });
  });

  describe('empty & whitespace-only think blocks', () => {
    it.each([
      { label: 'empty <think></think>', input: '<think></think>Clean reply.' },
      { label: 'spaces only', input: '<think>   </think>\nClean reply.' },
      { label: 'newlines and tabs only', input: '<think>\n\t\r\n  </think>\n\nClean reply.' },
      { label: 'only empty think block and nothing else', input: '<think></think>' },
    ])('ignores $label when closed', ({ input }) => {
      const result = parseThinkingContent(input, false);
      expect(result.thinking).toBe('');
      expect(result.hasThinking).toBe(false);
      expect(result.isThinkingOpen).toBe(false);
      expect(result.answer).not.toContain('<think>');
    });
  });

  describe('streaming unclosed <think> & partial tag flicker guards', () => {
    it.each([
      {
        label: 'unclosed <think> mid-thought while streaming',
        input: '<think>Evaluating database indexing strategies',
        expectedThinking: 'Evaluating database indexing strategies',
        expectedAnswer: '',
        expectedOpen: true,
        expectedHas: true,
      },
      {
        label: 'just opened <think> with no thought text yet',
        input: '<think>',
        expectedThinking: '',
        expectedAnswer: '',
        expectedOpen: true,
        expectedHas: true,
      },
      {
        label: 'second think block still open after first answer',
        input: '<think>Init</think>Working...\n<think>Verifying edge cases',
        expectedThinking: 'Init\n\nVerifying edge cases',
        expectedAnswer: 'Working...',
        expectedOpen: true,
        expectedHas: true,
      },
      {
        label: 'partial closing tag </thi held back while streaming',
        input: '<think>Almost done</thi',
        expectedThinking: 'Almost done',
        expectedAnswer: '',
        expectedOpen: true,
        expectedHas: true,
      },
      {
        label: 'partial closing tag </think held back while streaming',
        input: '<think>Final check</think',
        expectedThinking: 'Final check',
        expectedAnswer: '',
        expectedOpen: true,
        expectedHas: true,
      },
      {
        label: 'partial opening tag < held back while streaming',
        input: 'Intro <',
        expectedThinking: '',
        expectedAnswer: 'Intro',
        expectedOpen: false,
        expectedHas: false,
      },
      {
        label: 'partial opening tag <th held back while streaming',
        input: 'Intro <th',
        expectedThinking: '',
        expectedAnswer: 'Intro',
        expectedOpen: false,
        expectedHas: false,
      },
      {
        label: 'partial opening tag <think held back while streaming',
        input: '<think',
        expectedThinking: '',
        expectedAnswer: '',
        expectedOpen: false,
        expectedHas: false,
      },
    ])('$label', ({ input, expectedThinking, expectedAnswer, expectedOpen, expectedHas }) => {
      const result = parseThinkingContent(input, true);
      expect(result.thinking).toBe(expectedThinking);
      expect(result.answer).toBe(expectedAnswer);
      expect(result.isThinkingOpen).toBe(expectedOpen);
      expect(result.hasThinking).toBe(expectedHas);
    });

    it('auto-collapses an unclosed <think> once streaming stops', () => {
      const result = parseThinkingContent('<think>Interrupted reasoning trace', false);
      expect(result.thinking).toBe('Interrupted reasoning trace');
      expect(result.answer).toBe('');
      expect(result.isThinkingOpen).toBe(false);
      expect(result.hasThinking).toBe(true);
    });
  });

  describe('nested & malformed tags', () => {
    it.each([
      {
        label: 'nested <think> tags inside an outer think block',
        input: '<think>Outer <think>Inner</think> Still outer</think>\nFinal.',
        expectedThinking: 'Outer <think>Inner</think> Still outer',
        expectedAnswer: 'Final.',
      },
      {
        label: 'orphan closing </think> tag at start',
        input: '</think>\nClean answer.',
        expectedThinking: '',
        expectedAnswer: 'Clean answer.',
      },
      {
        label: 'orphan closing </think> tag mid-prose',
        input: 'Hello </think> world.',
        expectedThinking: '',
        expectedAnswer: 'Hello  world.',
      },
      {
        label: 'malformed unclosed attribute tag <think lang="en">',
        input: '<think lang="en">Working</think>\nDone.',
        expectedThinking: 'Working',
        expectedAnswer: 'Done.',
      },
    ])('$label', ({ input, expectedThinking, expectedAnswer }) => {
      const result = parseThinkingContent(input, false);
      expect(result.thinking).toBe(expectedThinking);
      expect(result.answer).toBe(expectedAnswer);
    });
  });

  describe('code blocks and inline code MUST preserve literal <think> tags', () => {
    it.each([
      {
        label: 'fenced backtick xml code block',
        input: 'Example:\n```xml\n<think>literal example</think>\n```\nDone.',
        expectedAnswerContains: '<think>literal example</think>',
      },
      {
        label: 'fenced markdown code block with unclosed <think>',
        input: 'Parser test:\n```markdown\n<think>unclosed sample\n```\nAfter.',
        expectedAnswerContains: '<think>unclosed sample',
      },
      {
        label: 'fenced tilde code block',
        input: 'Demo:\n~~~html\n<think>keep me</think>\n~~~\nEnd.',
        expectedAnswerContains: '<think>keep me</think>',
      },
      {
        label: 'four-backtick fence containing three-backtick example',
        input: '````md\n```xml\n<think>nested fence</think>\n```\n````\nTail.',
        expectedAnswerContains: '<think>nested fence</think>',
      },
      {
        label: 'inline single-backtick `<think>` mention',
        input: 'Models emit `<think>` and `</think>` tokens inline.',
        expectedAnswerContains: '`<think>` and `</think>`',
      },
      {
        label: 'inline double-backtick ``<think>demo</think>`` span',
        input: 'Use ``<think>demo</think>`` to illustrate tags.',
        expectedAnswerContains: '``<think>demo</think>``',
      },
      {
        label: 'real think block followed by code block explaining <think>',
        input:
          '<think>Explain parser safely</think>\n\n```ts\nconst tag = "<think>hello</think>";\n```',
        expectedThinking: 'Explain parser safely',
        expectedAnswerContains: 'const tag = "<think>hello</think>";',
      },
    ])('$label', ({ input, expectedAnswerContains, expectedThinking }) => {
      const result = parseThinkingContent(input, false);
      expect(result.thinking).toBe(expectedThinking || '');
      expect(result.answer).toContain(expectedAnswerContains);
    });
  });

  describe('external SSE reasoning_content merging', () => {
    it.each([
      {
        label: 'external reasoning only with completed answer',
        raw: 'Here is the final code.',
        external: 'Planned modules A and B.',
        streaming: false,
        expectedThinking: 'Planned modules A and B.',
        expectedAnswer: 'Here is the final code.',
        expectedOpen: false,
      },
      {
        label: 'external reasoning actively streaming with empty content',
        raw: '',
        external: 'Thinking through edge cases...',
        streaming: true,
        expectedThinking: 'Thinking through edge cases...',
        expectedAnswer: '',
        expectedOpen: true,
      },
      {
        label: 'deduplicates identical external reasoning and inline think block',
        raw: '<think>Same thought</think>\nAnswer.',
        external: 'Same thought',
        streaming: false,
        expectedThinking: 'Same thought',
        expectedAnswer: 'Answer.',
        expectedOpen: false,
      },
      {
        label: 'merges distinct external reasoning and inline think block',
        raw: '<think>Inline note</think>\nAnswer.',
        external: 'SSE note',
        streaming: false,
        expectedThinking: 'SSE note\n\nInline note',
        expectedAnswer: 'Answer.',
        expectedOpen: false,
      },
    ])('$label', ({ raw, external, streaming, expectedThinking, expectedAnswer, expectedOpen }) => {
      const result = parseThinkingContent(raw, streaming, external);
      expect(result.thinking).toBe(expectedThinking);
      expect(result.answer).toBe(expectedAnswer);
      expect(result.isThinkingOpen).toBe(expectedOpen);
      expect(result.hasThinking).toBe(true);
    });
  });

  describe('stripThinkingForOutput (TTS / PDF / Copy)', () => {
    it.each([
      {
        label: 'removes think monologue before TTS/PDF',
        input: '<think>Internal chain of thought about Hindi grammar.</think>\n\nNamaste! Aaj mausam accha hai.',
        expected: 'Namaste! Aaj mausam accha hai.',
      },
      {
        label: 'preserves code block containing literal <think> tags for PDF export',
        input: '<think>Draft code snippet</think>\n```xml\n<think>example</think>\n```',
        expected: '```xml\n<think>example</think>\n```',
      },
      {
        label: 'handles empty input gracefully',
        input: '',
        expected: '',
      },
      {
        label: 'handles unclosed think monologue safely',
        input: '<think>Secret scratchpad only',
        expected: '',
      },
    ])('$label', ({ input, expected }) => {
      expect(stripThinkingForOutput(input)).toBe(expected);
    });
  });
});
