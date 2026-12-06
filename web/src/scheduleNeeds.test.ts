// A schedule that needs you (api.md §46.1, §46.3, ADR-045): the one rule over every row of §46.1's table and over E33
// as t/61 records it (fixtures/all-runs-schedules.json, all-runs-schedules-error.json), and the words of its line.
import { describe, expect, it } from 'vitest';
import type { AllRunsSchedule, ScheduleEntry } from './contract';
import { parseAllRuns, parseSchedules } from './parse';
import { scheduleNeedsYou } from './status';
import { scheduleFileStatus, scheduleNeedsStatus } from './schedule';

const files = import.meta.glob('../fixtures/all-runs-schedules*.json', { query: '?raw', import: 'default', eager: true });
const recorded = (name: string) => {
  const text = files[`../fixtures/${name}`];
  if (typeof text !== 'string') throw new Error(`no fixture ${name}`);
  return parseAllRuns(JSON.parse(text), name);
};

const at = '2026-12-09T07:00:05+01:00';
const s = (over: Partial<AllRunsSchedule>): AllRunsSchedule => ({
  id: 'shop-update-docs-0700', project: '-Users-you-dev-shop', pipeline: 'update-docs', days: 'weekdays', time: '07:00',
  on: true, installed: true, budgetPauses: true, last: null, ...over,
});
const failed: ScheduleEntry = { time: at, outcome: 'failed', error: 'There is no template "update-docs" in shop.' };
const skipped = (why: 'open' | 'daily-budget' | 'off'): ScheduleEntry => ({ time: at, outcome: 'skipped', why, run: why === 'open' ? 'r1' : null, error: null });

describe('scheduleNeedsYou: every row of api.md §46.1', () => {
  it('on: not installed, last failed, last skipped for the daily budget need you', () => {
    expect(scheduleNeedsYou(s({ installed: false }))).toBe(true);
    expect(scheduleNeedsYou(s({ last: failed }))).toBe(true);
    expect(scheduleNeedsYou(s({ last: skipped('daily-budget') }))).toBe(true);
  });

  it('a daily-budget skip needs you only while that budget pauses: warn or off clear it, pause again shows it (§46.6 #6)', () => {
    expect(scheduleNeedsYou(s({ last: skipped('daily-budget'), budgetPauses: false }))).toBe(false);
    expect(scheduleNeedsYou(s({ last: skipped('daily-budget'), budgetPauses: true }))).toBe(true);
    // The other reasons do not ask the budget.
    expect(scheduleNeedsYou(s({ last: failed, budgetPauses: false }))).toBe(true);
    expect(scheduleNeedsYou(s({ installed: false, budgetPauses: false }))).toBe(true);
  });

  it('on: fired, skipped open or off, not run yet do not', () => {
    expect(scheduleNeedsYou(s({ last: { time: at, outcome: 'fired', run: 'r1' } }))).toBe(false);
    expect(scheduleNeedsYou(s({ last: skipped('open') }))).toBe(false);
    expect(scheduleNeedsYou(s({ last: skipped('off') }))).toBe(false);
    expect(scheduleNeedsYou(s({}))).toBe(false);
  });

  it('off: never, whatever `last` or `installed` says', () => {
    for (const last of [failed, skipped('daily-budget'), null]) expect(scheduleNeedsYou(s({ on: false, installed: false, last }))).toBe(false);
  });
});

describe('over E33 as t/61 records it (api.md §46.4)', () => {
  it('three need you: the failed one, the daily-budget skip, the one not installed; in E33\'s order', () => {
    const all = recorded('all-runs-schedules.json');
    expect(all.schedulesError).toBeNull();
    // The six cases of §46.4 (and t/61's two more: skipped off, not run yet) are all there.
    expect(all.schedules.length).toBeGreaterThanOrEqual(6);
    expect(all.schedules.filter(scheduleNeedsYou).map((x) => x.id)).toEqual(['notes-update-docs-0730', 'notes-gone-0900', 'notes-update-docs-1000']);
    // `failed` then `fired`, and off with `last` `failed`: not counted.
    const by = (id: string) => all.schedules.find((x) => x.id === id);
    expect(by('notes-changelog-0800')?.last?.outcome).toBe('fired');
    expect(by('notes-gone-0600')).toMatchObject({ on: false, last: { outcome: 'failed' } });
    // A daily-budget skip whose budget is now warn: not counted.
    expect(all.schedules.filter(scheduleNeedsYou)).toHaveLength(3);
    expect(by('notes-changelog-0745')).toMatchObject({ on: true, installed: true, budgetPauses: false, last: { outcome: 'skipped', why: 'daily-budget' } });
    expect(by('notes-update-docs-0730')).toMatchObject({ budgetPauses: true, last: { outcome: 'skipped', why: 'daily-budget' } });
  });

  it('a server before `budget_pauses` (missing, or not a boolean): read as true, so its daily-budget skip still counts', () => {
    const entry = { id: 'a', project: 'p', pipeline: 'x', days: 'daily', time: '07:00', on: true, installed: true, last: { time: at, outcome: 'skipped', why: 'daily-budget', run: null, error: null } };
    for (const extra of [{}, { budget_pauses: 'no' }, { budget_pauses: null }]) {
      const [one] = parseAllRuns({ projects: [], schedules: [{ ...entry, ...extra }] }).schedules;
      expect(one).toMatchObject({ id: 'a', budgetPauses: true });
      expect(scheduleNeedsYou(one)).toBe(true);
    }
    const [off] = parseAllRuns({ projects: [], schedules: [{ ...entry, budget_pauses: false }] }).schedules;
    expect(scheduleNeedsYou(off)).toBe(false);
    // E75 reads it the same way.
    const e75 = { ...entry, parameters: {}, skipped: [], budget: { cost: 1 }, next: null, history: [], last: { ...entry.last, facts: null } };
    expect(parseSchedules({ schedules: [e75] })[0].budgetPauses).toBe(true);
    expect(parseSchedules({ schedules: [{ ...e75, budget_pauses: false }] })[0].budgetPauses).toBe(false);
  });

  it('the line of each, in §46.3\'s words', () => {
    const all = recorded('all-runs-schedules.json');
    const words = all.schedules.filter(scheduleNeedsYou).map((x) => scheduleNeedsStatus(x, 'notes', new Date('2030-01-01T12:00:00Z')));
    expect(words.every((w) => w.icon === '!' && w.needsYou)).toBe(true);
    expect(words.map((w) => w.words)).toEqual([
      expect.stringMatching(/^waiting for you · schedule update-docs · notes · skipped [A-Z][a-z]{2} \d\d:\d\d: daily budget reached$/),
      expect.stringMatching(/^waiting for you · schedule gone · notes · failed [A-Z][a-z]{2} \d\d:\d\d: There is no template "gone" in notes\.$/),
      'waiting for you · schedule update-docs · notes · not installed',
    ]);
  });

  it('a schedules.json that does not read counts once, in the server\'s words', () => {
    const all = recorded('all-runs-schedules-error.json');
    expect(all.schedules).toEqual([]);
    expect(all.schedulesError).toEqual(expect.any(String));
    expect(scheduleFileStatus(all.schedulesError ?? '').words).toBe(`waiting for you · schedules: ${all.schedulesError}`);
  });

  it('a server before §46: no schedules, no error', () => {
    expect(parseAllRuns({ projects: [] })).toMatchObject({ schedules: [], schedulesError: null });
  });

  it('malformed: the runs still read; a bad entry drops alone, the others still count', () => {
    const good = { id: 'a', project: 'p', pipeline: 'x', days: 'daily', time: '07:00', on: true, installed: false, last: null };
    const newer = { ...good, id: 'b', installed: true, last: { time: at, outcome: 'skipped', why: 'account' } };
    expect(parseAllRuns({ projects: [], schedules: null, schedules_error: 5 })).toMatchObject({ projects: [], schedules: [], schedulesError: null });
    expect(parseAllRuns({ projects: [], schedules: 'x' }).schedules).toEqual([]);
    expect(parseAllRuns({ projects: [], schedules: [newer, 3, good] }).schedules.map((x) => x.id)).toEqual(['a']);
  });
});

describe('scheduleNeedsStatus: §46.3\'s example', () => {
  // The time is local: shown with its weekday when it is not today.
  const now = new Date('2026-12-14T12:00:00');
  const wed = new Date(at);
  const when = `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][wed.getDay()]} ${String(wed.getHours()).padStart(2, '0')}:${String(wed.getMinutes()).padStart(2, '0')}`;

  it('failed; skipped, daily budget; not installed (also when the last fire failed: Install again comes first)', () => {
    expect(scheduleNeedsStatus(s({ last: failed }), 'shop', now).words)
      .toBe(`waiting for you · schedule update-docs · shop · failed ${when}: There is no template "update-docs" in shop.`);
    expect(scheduleNeedsStatus(s({ last: skipped('daily-budget') }), 'shop', now).words)
      .toBe(`waiting for you · schedule update-docs · shop · skipped ${when}: daily budget reached`);
    expect(scheduleNeedsStatus(s({ installed: false, last: failed }), 'shop', now).words).toBe('waiting for you · schedule update-docs · shop · not installed');
  });
});
