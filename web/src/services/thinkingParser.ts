export interface ParsedThinkingResult {
  /** Extracted internal reasoning / thinking text (joined cleanly if multiple blocks). */
  thinking: string;
  /** Visible final answer with <think>...</think> blocks removed. */
  answer: string;
  /** True while an unclosed <think> tag is actively streaming. */
  isThinkingOpen: boolean;
  /** True if at least one non-empty <think> block or external reasoning string exists, or a <think> block is actively open. */
  hasThinking: boolean;
}

const OPEN_TAG_RE = /^<think(?:\s[^>]*)?>/i;
const CLOSE_TAG_RE = /^<\/think\s*>/i;

const OPEN_TAG_LITERAL = '<think>';
const CLOSE_TAG_LITERAL = '</think>';

function matchTrailingPartialTag(text: string, literal: string): number {
  const lower = text.toLowerCase();
  const maxLen = Math.min(literal.length - 1, lower.length);
  for (let len = maxLen; len >= 1; len--) {
    const suffix = lower.slice(lower.length - len);
    if (literal.startsWith(suffix)) {
      // Avoid suppressing legitimate '<' followed by whitespace? No, '<' alone is the start of '<think>'
      return len;
    }
  }
  return 0;
}

function normalizeAnswerSpacing(raw: string): string {
  // Collapse excessive blank lines left behind where a <think>...</think> block was removed,
  // without altering spacing inside content or code blocks unnecessarily.
  return raw
    .replace(/^\s+/, '')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
}

/**
 * Extracts `<think>...</think>` blocks from assistant text while strictly preserving literal
 * `<think>` / `</think>` occurrences inside fenced Markdown code blocks (``` / ~~~) and inline code spans (`...`).
 *
 * Also supports:
 * - Unclosed `<think>` tags during live streaming (zero flicker via partial-tag holdback)
 * - Multiple `<think>` blocks in one response
 * - Nested / malformed tags and stray orphan `</think>` tags
 * - Empty / whitespace-only `<think></think>` blocks (ignored when closed)
 * - Optional external `reasoning` string (e.g., SSE `delta.reasoning_content` / `delta.reasoning`)
 */
export function parseThinkingContent(
  rawText: string,
  isStreaming = false,
  externalReasoning?: string
): ParsedThinkingResult {
  const text = rawText || '';
  const thinkBlocks: string[] = [];
  let answer = '';
  let currentThink = '';
  let thinkDepth = 0;

  // Code tracking when outside <think>
  let atLineStart = true;
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let inlineCodeTickLen = 0;

  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    // Inside an open <think> block: scan for nested <think> or closing </think>
    if (thinkDepth > 0) {
      if (ch === '<') {
        const slice = text.slice(i);
        const closeMatch = CLOSE_TAG_RE.exec(slice);
        if (closeMatch) {
          thinkDepth -= 1;
          i += closeMatch[0].length;
          if (thinkDepth === 0) {
            const trimmedThink = currentThink.trim();
            if (trimmedThink) {
              thinkBlocks.push(trimmedThink);
            }
            currentThink = '';
            // Treat subsequent text as starting fresh after the think block;
            // trim immediate leading newlines right after </think> so the answer sits cleanly.
            if (answer.length === 0) {
              while (i < text.length && (text[i] === '\r' || text[i] === '\n')) {
                i += 1;
              }
            }
            atLineStart = true;
          } else {
            currentThink += closeMatch[0];
          }
          continue;
        }
        const openMatch = OPEN_TAG_RE.exec(slice);
        if (openMatch) {
          thinkDepth += 1;
          currentThink += openMatch[0];
          i += openMatch[0].length;
          continue;
        }
      }
      currentThink += ch;
      i += 1;
      continue;
    }

    // Inside a fenced code block (``` or ~~~) — never parse <think> tags here!
    if (fenceChar !== null) {
      if (atLineStart) {
        let j = i;
        let spaces = 0;
        while (j < text.length && text[j] === ' ' && spaces < 4) {
          j += 1;
          spaces += 1;
        }
        if (spaces < 4 && text[j] === fenceChar) {
          let run = 0;
          while (j + run < text.length && text[j + run] === fenceChar) {
            run += 1;
          }
          let k = j + run;
          while (k < text.length && (text[k] === ' ' || text[k] === '\t')) {
            k += 1;
          }
          const endsLine = k >= text.length || text[k] === '\n' || text[k] === '\r';
          if (run >= fenceLen && endsLine) {
            const endPos = k < text.length ? k : text.length;
            answer += text.slice(i, endPos);
            i = endPos;
            fenceChar = null;
            fenceLen = 0;
            atLineStart = false;
            continue;
          }
        }
      }
      answer += ch;
      atLineStart = ch === '\n';
      i += 1;
      continue;
    }

    // Inside an inline code span (`...`) — never parse <think> tags here!
    if (inlineCodeTickLen > 0) {
      if (ch === '`') {
        let run = 0;
        while (i + run < text.length && text[i + run] === '`') {
          run += 1;
        }
        answer += text.slice(i, i + run);
        i += run;
        if (run === inlineCodeTickLen) {
          inlineCodeTickLen = 0;
        }
        atLineStart = false;
        continue;
      }
      answer += ch;
      atLineStart = ch === '\n';
      i += 1;
      continue;
    }

    // Check for fenced code block start at beginning of line
    if (atLineStart) {
      let j = i;
      let spaces = 0;
      while (j < text.length && text[j] === ' ' && spaces < 4) {
        j += 1;
        spaces += 1;
      }
      const marker = text[j];
      if (spaces < 4 && (marker === '`' || marker === '~')) {
        let run = 0;
        while (j + run < text.length && text[j + run] === marker) {
          run += 1;
        }
        if (run >= 3) {
          // For backtick fences, info string must not contain backticks (CommonMark)
          let lineEnd = j + run;
          let infoHasBacktick = false;
          while (lineEnd < text.length && text[lineEnd] !== '\n' && text[lineEnd] !== '\r') {
            if (marker === '`' && text[lineEnd] === '`') {
              infoHasBacktick = true;
              break;
            }
            lineEnd += 1;
          }
          if (!infoHasBacktick) {
            fenceChar = marker;
            fenceLen = run;
            answer += text.slice(i, lineEnd);
            i = lineEnd;
            atLineStart = false;
            continue;
          }
        }
      }
    }

    // Check for inline code span start
    if (ch === '`') {
      let run = 0;
      while (i + run < text.length && text[i + run] === '`') {
        run += 1;
      }
      // Only enter inline code span if there's a matching closing tick run later (avoid broken unclosed tick swallowing rest of message)
      const rest = text.slice(i + run);
      const hasCloser = findMatchingBacktickRun(rest, run);
      if (hasCloser) {
        inlineCodeTickLen = run;
      }
      answer += text.slice(i, i + run);
      i += run;
      atLineStart = false;
      continue;
    }

    // Check for <think> opening or orphan </think> closing tags
    if (ch === '<') {
      const slice = text.slice(i);
      const openMatch = OPEN_TAG_RE.exec(slice);
      if (openMatch) {
        thinkDepth = 1;
        currentThink = '';
        i += openMatch[0].length;
        // Trim a newline separating two segments only lightly
        if (answer.length > 0 && !answer.endsWith('\n') && !answer.endsWith(' ')) {
          // Preserve separation when a think block sits between two chunks of prose
          const nextClose = slice.slice(openMatch[0].length).search(/<\/think\s*>/i);
          if (nextClose !== -1) {
            const afterCloseIdx = i + nextClose;
            const afterCloseSlice = text.slice(afterCloseIdx);
            const afterCloseMatch = CLOSE_TAG_RE.exec(afterCloseSlice);
            if (afterCloseMatch) {
              const nextChar = text[afterCloseIdx + afterCloseMatch[0].length];
              if (nextChar && nextChar !== '\n' && nextChar !== '\r' && nextChar !== ' ') {
                answer += '\n\n';
              }
            }
          }
        }
        continue;
      }
      const closeMatch = CLOSE_TAG_RE.exec(slice);
      if (closeMatch) {
        // Strip stray orphan </think> tag so raw markup never leaks
        i += closeMatch[0].length;
        continue;
      }
    }

    answer += ch;
    atLineStart = ch === '\n';
    i += 1;
  }

  let isThinkingOpen = false;
  if (thinkDepth > 0) {
    let trailingThink = currentThink;
    if (isStreaming) {
      const partialClose = matchTrailingPartialTag(trailingThink, CLOSE_TAG_LITERAL);
      if (partialClose > 0) {
        trailingThink = trailingThink.slice(0, trailingThink.length - partialClose);
      }
      isThinkingOpen = true;
    }
    const trimmedOpen = trailingThink.trim();
    if (trimmedOpen) {
      thinkBlocks.push(trimmedOpen);
    }
  } else if (isStreaming && fenceChar === null && inlineCodeTickLen === 0) {
    // Prevent raw partial `<think` flicker while live streaming
    const partialOpen = matchTrailingPartialTag(answer, OPEN_TAG_LITERAL);
    const partialClose = matchTrailingPartialTag(answer, CLOSE_TAG_LITERAL);
    const holdback = Math.max(partialOpen, partialClose);
    if (holdback > 0) {
      answer = answer.slice(0, answer.length - holdback);
    }
  }

  // Merge external SSE reasoning_content / reasoning if present
  const cleanExternal = (externalReasoning || '').trim();
  const mergedBlocks: string[] = [];
  if (cleanExternal) {
    mergedBlocks.push(cleanExternal);
  }
  for (const block of thinkBlocks) {
    if (block && block !== cleanExternal) {
      mergedBlocks.push(block);
    }
  }

  const thinking = mergedBlocks.join('\n\n').trim();
  const cleanAnswer = normalizeAnswerSpacing(answer);
  const hasThinking = isThinkingOpen || thinking.length > 0;

  // If external reasoning is actively streaming with no answer content yet, treat as thinking-open
  if (isStreaming && cleanExternal && !cleanAnswer && thinkDepth === 0) {
    isThinkingOpen = true;
  }

  return {
    thinking,
    answer: cleanAnswer,
    isThinkingOpen,
    hasThinking,
  };
}

function findMatchingBacktickRun(rest: string, targetLen: number): boolean {
  let idx = 0;
  while (idx < rest.length) {
    if (rest[idx] === '`') {
      let run = 0;
      while (idx + run < rest.length && rest[idx + run] === '`') {
        run += 1;
      }
      if (run === targetLen) return true;
      idx += run;
    } else {
      idx += 1;
    }
  }
  return false;
}

/**
 * Strips `<think>...</think>` blocks for Copy, Export PDF, and Listen (TTS) so internal
 * reasoning monologue is never read aloud or exported into final documents.
 */
export function stripThinkingForOutput(rawText: string): string {
  return parseThinkingContent(rawText, false).answer;
}
