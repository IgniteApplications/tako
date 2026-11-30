// The recorded server's pace (api.md §32.3), so E33 and E35 answer as Usage.rakumod would.
import { describe, expect, it } from 'vitest';
import { localIsoTime } from './data';
import { fixturePace } from './fixturePace';
import type { DailyBudget } from './contract';

// Local times: the week runs Sat 28 Nov 22:00 → Sat 5 Dec 22:00 (Mon 30 Nov … Fri 4 Dec).
const at = (month: number, day: number, h: number, m = 0) => new Date(2026, month, day, h, m);
const week = { used: 0.3, resetsAt: localIsoTime(at(11, 5, 22)) };
const monFri: DailyBudget = { days: ['mon', 'tue', 'wed', 'thu', 'fri'], mode: 'warn' };
const allDays: DailyBudget = { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], mode: 'warn' };

describe('fixturePace', () => {
  it('Mon–Fri: 20% by Monday night, 40% by Tuesday night; the next rise is the next working day\'s 00:00', () => {
    expect(fixturePace(week, monFri, at(10, 30, 15))).toEqual({ allowed: 0.2, perDay: 0.2, next: localIsoTime(at(11, 1, 0)) });
    expect(fixturePace(week, monFri, at(11, 1, 9))?.allowed).toBe(0.4);
  });

  it('on a day off it stays where the last working day left it; with no working day left, `next` is the reset', () => {
    expect(fixturePace(week, monFri, at(10, 29, 12))).toEqual({ allowed: 0, perDay: 0.2, next: localIsoTime(at(10, 30, 0)) });
    expect(fixturePace(week, monFri, at(11, 5, 12))).toEqual({ allowed: 1, perDay: 0.2, next: week.resetsAt });
  });

  it('all 7 days: the window\'s own hours, its first evening counting two hours of seven days', () => {
    expect(fixturePace(week, allDays, at(10, 28, 23))?.allowed).toBe(0.01);
    expect(fixturePace(week, allDays, at(10, 30, 9))).toEqual({ allowed: 0.3, perDay: 0.14, next: localIsoTime(at(11, 1, 0)) });
  });

  it('no `resets_at`, or a reset already past: no pace', () => {
    expect(fixturePace({ used: 0.3, resetsAt: null }, monFri, at(10, 30, 9))).toBeNull();
    expect(fixturePace(week, monFri, at(11, 6, 9))).toBeNull();
    expect(fixturePace(null, monFri, at(10, 30, 9))).toBeNull();
  });
});
