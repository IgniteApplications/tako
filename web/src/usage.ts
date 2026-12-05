// Claude usage in the side column (api.md §20, §31, §32): plain functions from E33's `usage` to the words shown.
import { WEEKDAYS as DAY_KEYS, type ClaudeUsage, type DailyBudget, type UsageWindow, type Weekday } from './contract';

/** The page asks E35 this often while it is visible (api.md §31.3), with this `max_age` in seconds. */
export const USAGE_POLL_MS = 5 * 60_000;
export const USAGE_MAX_AGE = 300;

/** At this percent and above a window's bar turns amber. */
export const USAGE_HIGH = 80;

/** `used` (0 to 1) as the whole percent shown; the amber rule reads the same number, so 79.6% shows 80% and is amber. */
export const percent = (used: number): number => Math.min(100, Math.max(0, Math.round(used * 100)));
export const isHigh = (used: number): boolean => percent(used) >= USAGE_HIGH;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const pad = (n: number) => String(n).padStart(2, '0');

/** A moment in local time: today as HH:MM, another day as its weekday and HH:MM. Null for a time that does not read. */
export function localWhen(iso: string, now: Date): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === now.toDateString() ? time : `${WEEKDAYS[d.getDay()]} ${time}`;
}

export interface UsageRow { label: '5h' | 'week'; percent: number; high: boolean; text: string }

function row(label: UsageRow['label'], w: UsageWindow, now: Date): UsageRow {
  const resets = w.resetsAt === null ? null : localWhen(w.resetsAt, now);
  const p = percent(w.used);
  return { label, percent: p, high: isHigh(w.used), text: `${label} ${p}%${resets === null ? '' : ` · resets ${resets}`}` };
}

/** One row per window the reading has: "5h 43% · resets 12:50", "week 76% · resets Sat 22:00". */
export function usageRows(u: ClaudeUsage, now: Date): UsageRow[] {
  return [
    ...(u.fiveHour ? [row('5h', u.fiveHour, now)] : []),
    ...(u.sevenDay ? [row('week', u.sevenDay, now)] : []),
  ];
}

/** The tooltip: when the numbers were read (api.md §31.4). */
export const asOf = (u: ClaudeUsage, now: Date): string => `as of ${localWhen(u.seenAt, now) ?? u.seenAt}`;

// ---- The pace row (api.md §32.7) ----

export interface PaceRow { percent: number; ahead: boolean; text: string; title: string }

const DAY_NAMES: Record<Weekday, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
export const MON_FRI: readonly Weekday[] = DAY_KEYS.slice(0, 5);
export const dayName = (d: Weekday): string => DAY_NAMES[d];
const same = (a: readonly Weekday[], b: readonly Weekday[]) => a.length === b.length && a.every((d) => b.includes(d));

/** "weekdays", "every day", or the days: "Mon, Wed, Fri". The same words as a schedule's days (api.md §44.11). */
export function daysWords(days: readonly Weekday[]): string {
  if (same(days, MON_FRI)) return 'weekdays';
  if (same(days, DAY_KEYS)) return 'every day';
  return DAY_KEYS.filter((d) => days.includes(d)).map(dayName).join(', ');
}

/** When a daily budget pause lifts (api.md §32.5 `resumes_at`): one minute after the pace's `next`. Null when it does
 *  not read. The row, the card, the run list and a refused Start all show this one time. */
export function dailyResumesAt(next: string): string | null {
  const t = Date.parse(next);
  return Number.isNaN(t) ? null : new Date(t + 60_000).toISOString();
}

/** "The week is at 82%; the daily budget allows 31% by tonight." (api.md §32.5, §32.7). */
export const dailyWords = (used: number, allowed: number): string =>
  `The week is at ${percent(used)}%; the daily budget allows ${percent(allowed)}% by tonight.`;

/** The daily budget row, or null when `mode` is `off` or the reading has no pace. Its bar is `used` ÷ `allowed`; over it
 *  is amber and says "over", in `pause` mode until when new stages wait. */
export function paceRow(u: ClaudeUsage, budget: DailyBudget | null, now: Date): PaceRow | null {
  const pace = u.pace;
  if (budget === null || budget.mode === 'off' || !pace || !u.sevenDay) return null;
  const used = percent(u.sevenDay.used);
  const allowed = percent(pace.allowed);
  // The server's rule on its own numbers (api.md §32.3 step 4), never on the rounded percents: 19.6% of 20% is under. A
  // week at 0% is never over, not even on a day off where nothing is allowed yet.
  const ahead = u.sevenDay.used > 0 && u.sevenDay.used >= pace.allowed;
  const resumes = dailyResumesAt(pace.next);
  const till = resumes === null ? null : localWhen(resumes, now);
  const base = `daily budget: week ${used}% · ${allowed}% by tonight`;
  const text = !ahead ? base : budget.mode === 'pause' && till !== null ? `${base} · new stages wait till ${till}` : `${base} · over`;
  return {
    percent: allowed === 0 ? 100 : Math.min(100, Math.round((used / allowed) * 100)),
    ahead,
    text,
    title: `${daysWords(budget.days)}, ${percent(pace.perDay)}% a day; unused days carry over · ${asOf(u, now)}`,
  };
}

/** The reading to show: `next`, unless `prev` was seen later (an E33 read answered after a refresh is older). */
export function newerUsage(prev: ClaudeUsage | null, next: ClaudeUsage | null): ClaudeUsage | null {
  if (prev === null || next === null) return next;
  return Date.parse(prev.seenAt) > Date.parse(next.seenAt) ? prev : next;
}
