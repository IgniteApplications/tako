// The recorded server's stand-in for Usage.rakumod `pace` (api.md §32.3), so the fixtures answer E33 and E35 as the
// server would. Only the fixture server calls it: the UI shows the server's `pace` and never computes one.
import { WEEKDAYS, type DailyBudget, type UsagePace, type UsageWindow, type Weekday } from './contract';
import { localIsoTime } from './data';

const DAY_MS = 24 * 60 * 60 * 1000;
const round2 = (n: number) => Math.round(n * 100) / 100;
/** `getDay()` counts from Sunday; WEEKDAYS from Monday. */
const weekdayOf = (d: Date): Weekday => WEEKDAYS[(d.getDay() + 6) % 7];
/** The local midnight after `d`. */
function nextMidnight(d: Date): Date {
  const m = new Date(d);
  m.setHours(24, 0, 0, 0);
  return m;
}

/** The milliseconds of working days inside [from, to), by local calendar day. */
function workingMs(from: Date, to: Date, days: ReadonlySet<Weekday>): number {
  let total = 0;
  for (let t = from; t < to;) {
    const end = new Date(Math.min(nextMidnight(t).getTime(), to.getTime()));
    if (days.has(weekdayOf(t))) total += end.getTime() - t.getTime();
    t = end;
  }
  return total;
}

/** api.md §32.3: null without a weekly `resets_at` or when it is already past. */
export function fixturePace(week: UsageWindow | null, budget: DailyBudget, now: Date): UsagePace | null {
  const endMs = week?.resetsAt ? Date.parse(week.resetsAt) : NaN;
  if (Number.isNaN(endMs) || endMs <= now.getTime()) return null;
  const end = new Date(endMs);
  const start = new Date(endMs - 7 * DAY_MS);
  const days = new Set(budget.days);
  const work = workingMs(start, end, days);
  if (work === 0) return null;
  const tonight = new Date(Math.min(nextMidnight(now).getTime(), endMs));
  let next = nextMidnight(now);
  while (next < end && !days.has(weekdayOf(next))) next = nextMidnight(next);
  return {
    allowed: Math.min(1, round2(workingMs(start, tonight, days) / work)),
    perDay: round2(1 / days.size),
    next: localIsoTime(next < end ? next : end),
  };
}
