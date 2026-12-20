import type { ChatSession } from '../types';

export type ChatDateGroupKey =
  | 'pinned'
  | 'today'
  | 'yesterday'
  | 'previous_7_days'
  | 'older';

export interface ChatDateGroup {
  key: ChatDateGroupKey;
  label: string;
  chats: ChatSession[];
}

const GROUP_META: Array<{ key: ChatDateGroupKey; label: string }> = [
  { key: 'pinned', label: 'Pinned' },
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'previous_7_days', label: 'Previous 7 Days' },
  { key: 'older', label: 'Older' },
];

function getValidTimestamp(chat: ChatSession): number {
  const updated = Number(chat.updatedAt);
  if (Number.isFinite(updated) && updated > 0) return updated;
  const created = Number(chat.createdAt);
  if (Number.isFinite(created) && created > 0) return created;
  return 0;
}

function getLocalStartOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Groups chats into Pinned, Today, Yesterday, Previous 7 Days, and Older buckets
 * using local calendar-day boundaries. Deterministic when `now` is provided.
 */
export function groupChatsByDate(
  chats: ChatSession[],
  now: number = Date.now()
): ChatDateGroup[] {
  const safeNow = Number.isFinite(now) && now > 0 ? now : Date.now();
  const startOfToday = getLocalStartOfDay(safeNow);

  const startOfYesterdayDate = new Date(startOfToday);
  startOfYesterdayDate.setDate(startOfYesterdayDate.getDate() - 1);
  const startOfYesterday = startOfYesterdayDate.getTime();

  const startOf7DaysAgoDate = new Date(startOfToday);
  startOf7DaysAgoDate.setDate(startOf7DaysAgoDate.getDate() - 6);
  const startOf7DaysAgo = startOf7DaysAgoDate.getTime();

  const buckets: Record<ChatDateGroupKey, ChatSession[]> = {
    pinned: [],
    today: [],
    yesterday: [],
    previous_7_days: [],
    older: [],
  };

  for (const chat of chats) {
    if (chat.pinned) {
      buckets.pinned.push(chat);
      continue;
    }

    const ts = getValidTimestamp(chat);
    if (ts <= 0) {
      buckets.older.push(chat);
      continue;
    }

    if (ts >= startOfToday) {
      buckets.today.push(chat);
    } else if (ts >= startOfYesterday) {
      buckets.yesterday.push(chat);
    } else if (ts >= startOf7DaysAgo) {
      buckets.previous_7_days.push(chat);
    } else {
      buckets.older.push(chat);
    }
  }

  const sortDesc = (a: ChatSession, b: ChatSession) => {
    const diff = getValidTimestamp(b) - getValidTimestamp(a);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  };

  return GROUP_META.map(({ key, label }) => ({
    key,
    label,
    chats: buckets[key].sort(sortDesc),
  })).filter((g) => g.chats.length > 0);
}
