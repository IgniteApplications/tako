import { describe, expect, it } from 'vitest';
import type { ClaudeUsage } from './contract';
import { localIsoTime } from './data';
import { asOf, dailyResumesAt, daysWords, isHigh, localWhen, newerUsage, paceRow, percent, usageRows } from './usage';

// Local times throughout: the page shows the reader's clock (api.md §20 sends the server's offset).
const now = new Date(2026, 10, 28, 10, 45); // Saturday 28 November 2026, 10:45
const at = (day: number, h: number, m: number) => localIsoTime(new Date(2026, 10, day, h, m));
const usage = (five: number, week: number): ClaudeUsage => ({
  fiveHour: { used: five, resetsAt: at(28, 12, 50) },
  sevenDay: { used: week, resetsAt: at(30, 22, 0) },
  seenAt: at(28, 10, 42),
});

describe('Claude usage words (api.md §20)', () => {
  it('a reset today shows HH:MM; another day its weekday and HH:MM; a time that does not read, nothing', () => {
    expect(localWhen(at(28, 12, 50), now)).toBe('12:50');
    expect(localWhen(at(28, 0, 5), now)).toBe('00:05');
    expect(localWhen(at(30, 22, 0), now)).toBe('Mon 22:00');
    expect(localWhen(at(29, 9, 0), now)).toBe('Sun 09:00');
    expect(localWhen('soon', now)).toBeNull();
  });

  it('one row per window: "5h 43% · resets 12:50", "week 76% · resets Mon 22:00"', () => {
    expect(usageRows(usage(0.43, 0.76), now).map((r) => r.text)).toEqual(['5h 43% · resets 12:50', 'week 76% · resets Mon 22:00']);
  });

  it('a window the reading lacks is left out; a missing reset time drops "resets"', () => {
    const u: ClaudeUsage = { fiveHour: null, sevenDay: { used: 0.5, resetsAt: null }, seenAt: at(28, 10, 42) };
    expect(usageRows(u, now).map((r) => r.text)).toEqual(['week 50%']);
  });

  it('amber at 80% and above, read from the percent shown', () => {
    expect([0.79, 0.795, 0.8, 1].map(isHigh)).toEqual([false, true, true, true]);
    expect(usageRows(usage(0.43, 0.8), now).map((r) => [r.label, r.high])).toEqual([['5h', false], ['week', true]]);
    expect([0, 0.434, 1.2].map(percent)).toEqual([0, 43, 100]);
  });

  it('the tooltip says how fresh the numbers are', () => {
    expect(asOf(usage(0.43, 0.76), now)).toBe("as of 10:42");
  });

  it('the newer reading wins; null (no reading) replaces any', () => {
    const old = usage(0.4, 0.7);
    const fresh = { ...usage(0.45, 0.7), seenAt: at(28, 10, 44) };
    expect(newerUsage(null, old)).toBe(old);
    expect(newerUsage(old, fresh)).toBe(fresh);
    expect(newerUsage(fresh, old)).toBe(fresh);
    expect(newerUsage(old, null)).toBeNull();
  });
});

describe('the daily budget row (api.md §32.7)', () => {
  const MON_FRI = ['mon', 'tue', 'wed', 'thu', 'fri'] as const;
  const paced = (week: number, allowed: number, perDay = 0.2): ClaudeUsage => ({
    ...usage(0.43, week), pace: { allowed, perDay, next: localIsoTime(new Date(2026, 11, 1, 0, 0)) },
  });
  const warn = { days: [...MON_FRI], mode: 'warn' as const };

  it('under: "daily budget: week 22% · 40% by tonight", its bar used ÷ allowed, not amber', () => {
    expect(paceRow(paced(0.22, 0.4), warn, now)).toMatchObject({ text: 'daily budget: week 22% · 40% by tonight', percent: 55, ahead: false });
  });

  it('over, warn: "· over"; over, pause: "new stages wait till" the time the card and run list show; both amber, the bar full', () => {
    expect(paceRow(paced(0.42, 0.4), warn, now)).toMatchObject({ text: 'daily budget: week 42% · 40% by tonight · over', percent: 100, ahead: true });
    expect(paceRow(paced(0.42, 0.4), { ...warn, mode: 'pause' }, now))
      .toMatchObject({ text: 'daily budget: week 42% · 40% by tonight · new stages wait till Tue 00:01', ahead: true });
    expect(dailyResumesAt(localIsoTime(new Date(2026, 11, 1, 0, 0)))).toBe(new Date(2026, 11, 1, 0, 1).toISOString());
    expect(paceRow(paced(0.4, 0.4), warn, now)?.ahead).toBe(true);
  });

  it('over is the server\'s used ≥ allowed on the raw numbers, not on the rounded percents (api.md §32.3 step 4)', () => {
    expect(paceRow(paced(0.196, 0.2), warn, now)).toMatchObject({ text: 'daily budget: week 20% · 20% by tonight', ahead: false });
    expect(paceRow(paced(0.2, 0.2), warn, now)?.ahead).toBe(true);
  });

  it('Sunday at 0%: nothing allowed yet and nothing used is under, not over', () => {
    expect(paceRow(paced(0, 0), { ...warn, mode: 'pause' }, now)).toMatchObject({ text: 'daily budget: week 0% · 0% by tonight', ahead: false });
  });

  it('no row when the mode is off, the reading has no pace, or no setting is known', () => {
    expect(paceRow(paced(0.2, 0.4), { ...warn, mode: 'off' }, now)).toBeNull();
    expect(paceRow({ ...usage(0.43, 0.2), pace: null }, warn, now)).toBeNull();
    expect(paceRow(usage(0.43, 0.2), warn, now)).toBeNull();
    expect(paceRow(paced(0.2, 0.4), null, now)).toBeNull();
  });

  it('the tooltip says what it is based on: the days, the share a day, carry-over, when it was read', () => {
    expect(paceRow(paced(0.2, 0.4), warn, now)?.title).toBe('weekdays, 20% a day; unused days carry over · as of 10:42');
    expect(daysWords(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])).toBe('every day');
    expect(daysWords(['fri', 'mon', 'wed'])).toBe('Mon, Wed, Fri');
  });
});
