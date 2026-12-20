import { describe, expect, it } from 'vitest';
import { groupChatsByDate } from '../services/chatGrouping';
import {
  getUserInitial,
  isArtifactOpenInDrawer,
  resolveAvatarUrl,
  shouldAutoCollapseSidebarForDrawer,
  shouldShowTelemetryWarning,
} from '../services/uiHelpers';
import type { ChatSession } from '../types';

function makeChat(
  id: string,
  updatedAt: number,
  options: { pinned?: boolean; createdAt?: number; title?: string } = {}
): ChatSession {
  return {
    id,
    title: options.title || `Chat ${id}`,
    folderId: null,
    messages: [],
    createdAt: options.createdAt ?? updatedAt,
    updatedAt,
    ...(options.pinned ? { pinned: true } : {}),
  };
}

describe('chatGrouping (Sidebar Date Buckets)', () => {
  // Deterministic local timestamp: Wed Jan 15 2025 15:30:00 local time
  const NOW = new Date(2025, 0, 15, 15, 30, 0, 0).getTime();
  const startOfToday = new Date(2025, 0, 15, 0, 0, 0, 0).getTime();
  const oneMinBeforeMidnight = startOfToday - 60_000; // Yesterday 23:59
  const startOfYesterday = new Date(2025, 0, 14, 0, 0, 0, 0).getTime();
  const twoDaysAgo = new Date(2025, 0, 13, 12, 0, 0, 0).getTime();
  const startOf7DaysAgo = new Date(2025, 0, 9, 0, 0, 0, 0).getTime();
  const eightDaysAgo = new Date(2025, 0, 9, 0, 0, 0, 0).getTime() - 1;

  it('returns empty array when given no chats', () => {
    expect(groupChatsByDate([], NOW)).toEqual([]);
  });

  it('groups chats into Pinned, Today, Yesterday, Previous 7 Days, and Older cleanly', () => {
    const chats: ChatSession[] = [
      makeChat('old', eightDaysAgo),
      makeChat('week', twoDaysAgo),
      makeChat('yest', oneMinBeforeMidnight),
      makeChat('today', startOfToday + 1000),
      makeChat('pin', eightDaysAgo, { pinned: true }),
    ];

    const groups = groupChatsByDate(chats, NOW);
    expect(groups.map((g) => g.key)).toEqual([
      'pinned',
      'today',
      'yesterday',
      'previous_7_days',
      'older',
    ]);
    expect(groups.map((g) => g.label)).toEqual([
      'Pinned',
      'Today',
      'Yesterday',
      'Previous 7 Days',
      'Older',
    ]);
    expect(groups[0].chats.map((c) => c.id)).toEqual(['pin']);
    expect(groups[1].chats.map((c) => c.id)).toEqual(['today']);
    expect(groups[2].chats.map((c) => c.id)).toEqual(['yest']);
    expect(groups[3].chats.map((c) => c.id)).toEqual(['week']);
    expect(groups[4].chats.map((c) => c.id)).toEqual(['old']);
  });

  it.each([
    { label: 'exact start of today -> today', ts: startOfToday, expectedKey: 'today' },
    { label: '1ms before today midnight -> yesterday', ts: startOfToday - 1, expectedKey: 'yesterday' },
    { label: 'exact start of yesterday -> yesterday', ts: startOfYesterday, expectedKey: 'yesterday' },
    { label: '1ms before yesterday -> previous_7_days', ts: startOfYesterday - 1, expectedKey: 'previous_7_days' },
    { label: 'exact start of 7-day window -> previous_7_days', ts: startOf7DaysAgo, expectedKey: 'previous_7_days' },
    { label: '1ms before 7-day window -> older', ts: eightDaysAgo, expectedKey: 'older' },
    { label: 'slightly future timestamp -> today', ts: NOW + 60_000, expectedKey: 'today' },
    { label: 'zero timestamp -> older', ts: 0, expectedKey: 'older' },
    { label: 'NaN timestamp -> older', ts: Number.NaN, expectedKey: 'older' },
    { label: 'negative timestamp -> older', ts: -5000, expectedKey: 'older' },
  ])('boundary check: $label', ({ ts, expectedKey }) => {
    const groups = groupChatsByDate([makeChat('c1', ts, { createdAt: ts })], NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe(expectedKey);
  });

  it('falls back to createdAt when updatedAt is invalid', () => {
    const chat = makeChat('fallback', Number.NaN, { createdAt: startOfToday + 500 });
    const groups = groupChatsByDate([chat], NOW);
    expect(groups[0].key).toBe('today');
  });

  it('sorts descending by updatedAt and tie-breaks deterministically by id', () => {
    const chats = [
      makeChat('b', NOW - 1000),
      makeChat('a', NOW - 1000),
      makeChat('newest', NOW),
      makeChat('pin-old', eightDaysAgo, { pinned: true }),
      makeChat('pin-new', NOW - 5000, { pinned: true }),
    ];
    const groups = groupChatsByDate(chats, NOW);
    expect(groups[0].chats.map((c) => c.id)).toEqual(['pin-new', 'pin-old']);
    expect(groups[1].chats.map((c) => c.id)).toEqual(['newest', 'a', 'b']);
  });

  it('omits empty groups', () => {
    const groups = groupChatsByDate([makeChat('only-old', eightDaysAgo)], NOW);
    expect(groups.map((g) => g.key)).toEqual(['older']);
  });
});

describe('Telemetry Warning Threshold Logic', () => {
  it.each([
    {
      label: 'normal low usage stays hidden',
      input: { contextTokens: 154, contextLimitTokens: 32768, remainingReqs: 14400, limitReqs: 14400 },
      expectedShow: false,
      expectedReason: null,
    },
    {
      label: 'exact 75% context stays hidden',
      input: { contextTokens: 24576, contextLimitTokens: 32768, remainingReqs: 500, limitReqs: 1000 },
      expectedShow: false,
      expectedReason: null,
    },
    {
      label: 'context > 75% shows warning',
      input: { contextTokens: 25000, contextLimitTokens: 32768, remainingReqs: 500, limitReqs: 1000 },
      expectedShow: true,
      expectedReason: 'context',
    },
    {
      label: 'exact 15% quota remaining stays hidden',
      input: { contextTokens: 1000, contextLimitTokens: 32768, remainingReqs: 150, limitReqs: 1000 },
      expectedShow: false,
      expectedReason: null,
    },
    {
      label: 'quota < 15% remaining shows warning',
      input: { contextTokens: 1000, contextLimitTokens: 32768, remainingReqs: 140, limitReqs: 1000 },
      expectedShow: true,
      expectedReason: 'quota',
    },
    {
      label: '0 quota remaining shows low quota warning',
      input: { contextTokens: 100, contextLimitTokens: 32768, remainingReqs: 0, limitReqs: 1000 },
      expectedShow: true,
      expectedReason: 'quota',
    },
    {
      label: 'low quota takes precedence when both thresholds breach',
      input: { contextTokens: 30000, contextLimitTokens: 32768, remainingReqs: 10, limitReqs: 1000 },
      expectedShow: true,
      expectedReason: 'quota',
    },
    {
      label: 'BYOK mode without quota only checks context threshold',
      input: { contextTokens: 28000, contextLimitTokens: 32768 },
      expectedShow: true,
      expectedReason: 'context',
    },
    {
      label: 'handles zero/negative context safely',
      input: { contextTokens: -50, contextLimitTokens: 32768 },
      expectedShow: false,
      expectedReason: null,
    },
    {
      label: 'respects custom context limit',
      input: { contextTokens: 13000, contextLimitTokens: 16384 },
      expectedShow: true,
      expectedReason: 'context',
    },
  ])('$label', ({ input, expectedShow, expectedReason }) => {
    const result = shouldShowTelemetryWarning(input);
    expect(result.show).toBe(expectedShow);
    expect(result.reason).toBe(expectedReason);
  });
});

describe('Artifact Drawer Inline Collapse & Sidebar Auto-Collapse', () => {
  it.each([
    { artifactId: 'img-1', activeId: 'img-1', expected: true },
    { artifactId: 'img-1', activeId: 'img-2', expected: false },
    { artifactId: 'img-1', activeId: null, expected: false },
    { artifactId: 'img-1', activeId: undefined, expected: false },
    { artifactId: '', activeId: 'img-1', expected: false },
  ])('isArtifactOpenInDrawer($artifactId, $activeId) -> $expected', ({ artifactId, activeId, expected }) => {
    expect(isArtifactOpenInDrawer(artifactId, activeId)).toBe(expected);
  });

  it.each([
    { width: 390, expected: true },
    { width: 768, expected: true },
    { width: 1280, expected: true },
    { width: 1439, expected: true },
    { width: 1440, expected: false },
    { width: 1920, expected: false },
    { width: Number.NaN, expected: false },
  ])('shouldAutoCollapseSidebarForDrawer($width) -> $expected', ({ width, expected }) => {
    expect(shouldAutoCollapseSidebarForDrawer(width)).toBe(expected);
  });
});

describe('Google Avatar URL Sanitization & Fallback Initials', () => {
  it.each([
    {
      label: 'preserves valid Google https avatar URL',
      raw: 'https://lh3.googleusercontent.com/a/ACg8ocTest=s96-c',
      expected: 'https://lh3.googleusercontent.com/a/ACg8ocTest=s96-c',
    },
    {
      label: 'upgrades http Google avatar URL to https',
      raw: 'http://lh3.googleusercontent.com/a/ACg8ocTest=s96-c',
      expected: 'https://lh3.googleusercontent.com/a/ACg8ocTest=s96-c',
    },
    {
      label: 'upgrades protocol-relative Google URL',
      raw: '//lh3.googleusercontent.com/a/ACg8ocTest=s96-c',
      expected: 'https://lh3.googleusercontent.com/a/ACg8ocTest=s96-c',
    },
    {
      label: 'trims surrounding whitespace',
      raw: '  https://lh3.googleusercontent.com/a/photo.png  ',
      expected: 'https://lh3.googleusercontent.com/a/photo.png',
    },
    { label: 'rejects javascript: URI', raw: 'javascript:alert(1)', expected: null },
    { label: 'rejects non-Google http:// URI', raw: 'http://example.com/a.png', expected: null },
    { label: 'rejects data:text/html URI', raw: 'data:text/html,<h1>x</h1>', expected: null },
    { label: 'rejects malformed string', raw: 'not-a-url', expected: null },
    { label: 'returns null for empty string', raw: '', expected: null },
    { label: 'returns null for undefined', raw: undefined, expected: null },
    { label: 'returns null for null', raw: null, expected: null },
  ])('$label', ({ raw, expected }) => {
    expect(resolveAvatarUrl(raw)).toBe(expected);
  });

  it.each([
    { name: 'Anish Pandey', email: 'anish@gmail.com', expected: 'A' },
    { name: '', email: 'dev@example.com', expected: 'D' },
    { name: '   ', email: '  rohit@example.com', expected: 'R' },
    { name: undefined, email: undefined, expected: '?' },
  ])('getUserInitial("$name", "$email") -> "$expected"', ({ name, email, expected }) => {
    expect(getUserInitial(name, email)).toBe(expected);
  });
});
