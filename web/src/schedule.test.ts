// Scheduled runs (api.md §44): E75's JSON at the edge, the words of a schedule's row, and the recorded server's E75 to E78.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Schedule, ScheduleEntry, Template } from './contract';
import { parseEvent, parseRunList, parseScheduleSaved, parseSchedules, parseScheduleSwitched } from './parse';
import {
  budgetLine, draftOf, entryTime, entryView, lastStatus, nextLine, pipelineScheduled, scheduleBody, scheduleOf, schedulable, scheduledWords, whenWords,
} from './schedule';
import { fixtureLaunchctl, fixtureScheduleFile, fixtureSchedules, nextFire, scheduleId, type ScheduleWorld } from './fixtureSchedules';
import { fixtureServer } from './fixtureSource';
import { newRunDraft } from './newRun';
import { localIsoTime } from './data';
import { scheduleLines } from './SchedulePanel';

const files = import.meta.glob('../fixtures/schedules/*.json', { query: '?raw', import: 'default', eager: true });
const recorded = (): Schedule[] => parseSchedules(JSON.parse(files['../fixtures/schedules/list.json'] as string));
const SHOP = '-Users-you-dev-shop';
const NOTES = '-Users-you-dev-notes';

describe('E75 at the edge (api.md §44.6)', () => {
  it('reads the recorded list (the backend\'s): four schedules, every last outcome, one on but not installed', () => {
    const list = recorded();
    expect(list.map((s) => s.id)).toEqual(['notes-update-docs-0600', 'notes-update-docs-0700', 'notes-update-docs-0730', 'notes-other-0800']);
    expect(list.map((s) => (s.last?.outcome === 'skipped' ? `skipped ${s.last.why}` : s.last?.outcome))).toEqual(['skipped off', 'skipped open', 'fired', 'failed']);
    expect(list.filter((s) => s.on && !s.installed).map((s) => s.id)).toEqual(['notes-other-0800']);
    // `facts` is the whole row; its `worktrees` are read (its `worktree` too, for an older server).
    expect(list[2].last?.facts?.worktrees).toEqual([{ project: null, branch: 'tako/scheduled-run', state: 'committed', files: ['docs/api.md'] }]);
    expect(list[0].last?.facts).toBeNull();
  });

  it('refuses a day pattern or a time the contract does not have', () => {
    const one = JSON.parse(files['../fixtures/schedules/list.json'] as string).schedules[0];
    expect(() => parseSchedules({ schedules: [{ ...one, days: 'mondays' }] })).toThrow(/days: expected one of weekdays, daily/);
    expect(() => parseSchedules({ schedules: [{ ...one, time: '7:00' }] })).toThrow(/time: expected HH:MM/);
  });

  it('reads E76 and E77 answers, launchctl\'s words included', () => {
    expect(parseScheduleSaved({ id: 'x', installed: false, error: 'launchctl bootstrap: 5: Input/output error' }))
      .toEqual({ id: 'x', installed: false, error: 'launchctl bootstrap: 5: Input/output error', warning: null });
    expect(parseScheduleSwitched({ on: false, installed: false })).toEqual({ on: false, installed: false, error: null });
  });

  it('reads `schedule` on run-started and on a row; a row without it was started by hand', () => {
    const started = parseEvent({ seq: 1, time: 't', type: 'run-started', schedule: { id: 'shop-update-docs-0700', when: 'weekdays 07:00' } });
    expect(scheduleOf([started])).toEqual({ id: 'shop-update-docs-0700', when: 'weekdays 07:00' });
    expect(scheduleOf([parseEvent({ seq: 1, time: 't', type: 'run-started' })])).toBeNull();
    const row = { id: 'r', pipeline: 'quick', state: 'finished', started: null, updated: null, cost: 0, problems: 0, imported: null, archived: null };
    expect(parseRunList({ runs: [row] }).runs[0].schedule).toBeNull();
    expect(parseRunList({ runs: [{ ...row, schedule: { id: 'a', when: 'daily 18:30' } }] }).runs[0].schedule).toEqual({ id: 'a', when: 'daily 18:30' });
  });
});

describe('the words (api.md §44.11)', () => {
  const now = new Date(2026, 11, 4, 12, 0);

  it('a row: days and time, the budget, the next fire or nothing when off', () => {
    expect(whenWords('weekdays', '07:00')).toBe('weekdays 07:00');
    expect(budgetLine({ cost: 3 })).toBe('budget $3.00');
    expect(budgetLine({ five_hour: 0.7, cost: 5 })).toBe('budget 70% or $5.00');
    const monday = localIsoTime(new Date(2026, 11, 7, 7, 0));
    expect(nextLine({ on: true, next: monday }, now)).toBe('next: Mon 07:00 (or the first wake after)');
    expect(nextLine({ on: false, next: null }, now)).toBeNull();
    expect(scheduledWords({ id: 'a', when: 'weekdays 07:00' })).toBe('scheduled · weekdays 07:00');
  });

  it('each `last` of the table, Open run only where a run is named', () => {
    const t = '2026-12-03T07:00:09+01:00';
    const cases: [ScheduleEntry, string, string | null][] = [
      [{ time: t, outcome: 'skipped', why: 'open', run: 'r1', error: null }, 'skipped: last run still open', 'r1'],
      [{ time: t, outcome: 'skipped', why: 'daily-budget', run: null, error: 'The week is at 21%…' }, 'skipped: daily budget reached', null],
      [{ time: t, outcome: 'skipped', why: 'off', run: null, error: null }, 'skipped: schedule was off', null],
      [{ time: t, outcome: 'failed', error: 'There is no template "update-docs" in shop.' }, 'failed: There is no template "update-docs" in shop.', null],
      // E79 on a template that no longer works in its own worktree: E76's words, shown as they come.
      [
        { time: t, outcome: 'failed', error: '"update-docs" works in your main folder. A schedule starts only pipelines that work in their own worktree.' },
        'failed: "update-docs" works in your main folder. A schedule starts only pipelines that work in their own worktree.', null,
      ],
      [{ time: t, outcome: 'fired', run: 'r2' }, 'fired', 'r2'],
    ];
    for (const [entry, words, run] of cases) expect(entryView(entry, null)).toMatchObject({ words, run });
  });

  it('a fired run reads as its row does (status.ts), from `last.facts`', () => {
    const last = recorded()[2].last!;
    expect(lastStatus(last, now)?.words).toBe('waiting for you · result to merge');
    expect(entryView(last, lastStatus(last, now)).words).toBe('waiting for you · result to merge');
    expect(lastStatus({ ...last, facts: { state: 'finished', waits: [], worktrees: [{ project: null, branch: 'b', state: 'merged', files: ['x'] }], pause: null } }, now)?.words)
      .toBe('done · merged');
  });

  it('a history line carries its date: ten entries may span two weeks', () => {
    expect(entryTime(localIsoTime(new Date(2026, 11, 3, 7, 0, 9)))).toBe('Thu 3 Dec 07:00');
  });

  it('the form\'s lines: always three, the daily budget\'s fourth only in pause mode', () => {
    expect(scheduleLines('07:00', false)).toEqual([
      'Starts from your folder as it is then, uncommitted changes included.',
      'At 07:00 if your Mac is awake, otherwise once when it next wakes. Tako keeps the Mac awake while the run works; closing the lid still puts it to sleep.',
      'Skipped while its last run is still open: running, waiting for you, or with a result to merge.',
    ]);
    expect(scheduleLines('07:00', true).at(-1)).toBe("When your daily budget pauses new runs, that day's run is skipped.");
  });

  it('Schedule… only for a pipeline in its own worktree that parses; a row says its schedules that are on', () => {
    expect(schedulable({ tree: 'worktree', problem: null })).toBe(true);
    expect(schedulable({ tree: 'main', problem: null })).toBe(false);
    expect(schedulable({ tree: 'worktree', problem: 'line 2: …' })).toBe(false);
    const list = recorded();
    expect(pipelineScheduled(list, NOTES, 'update-docs')).toBe('scheduled · weekdays 07:00, weekdays 07:30'); // 06:00 is off
    expect(pipelineScheduled(list, SHOP, 'update-docs')).toBeNull();
  });
});

describe('the form\'s body (E76)', () => {
  const t: Template = {
    name: 'quick', source: 'shipped', purpose: '', task: 'task', context: 'context', tree: 'worktree', problem: null, account: null, priority: null, todos: [],
    parameters: [
      { name: 'task', kind: 'text', default: null }, { name: 'context', kind: 'text', default: '' },
      { name: 'builder', kind: 'agent', default: 'claude' }, { name: 'verify', kind: 'text', default: 'make verify' },
    ],
    optional: [{ name: 'review', interactive: false }],
  };

  it('New run\'s parameters and switched-off blocks, the days, the time, the budget; `id` when editing', () => {
    const draft = { ...newRunDraft(t, ['claude']), skipped: ['review'] };
    draft.values.task = 'Lint.';
    expect(scheduleBody(SHOP, t, draft, { days: 'daily', time: '18:30' }, { cost: 2 }, null)).toEqual({
      project: SHOP, pipeline: 'quick', parameters: { task: 'Lint.', builder: 'claude', verify: 'make verify' }, skipped: ['review'],
      days: 'daily', time: '18:30', budget: { cost: 2 },
    });
    expect(scheduleBody(SHOP, t, draft, { days: 'daily', time: '18:30' }, { cost: 2 }, 'shop-quick-1830').id).toBe('shop-quick-1830');
  });

  it('Edit fills the form from the schedule', () => {
    const d = draftOf(t, { parameters: { task: 'Lint.', verify: 'npm test' }, skipped: ['review', 'gone'] }, newRunDraft(t, ['claude']));
    expect(d.values).toMatchObject({ task: 'Lint.', verify: 'npm test', builder: 'claude' });
    expect(d.skipped).toEqual(['review']);
  });
});

describe('the recorded server (api.md §44.12)', () => {
  beforeEach(() => {
    fixtureLaunchctl.fails = null;
  });

  it('next fire: Friday 08:00 weekdays gives Monday 07:00; daily before and after the time', () => {
    expect(nextFire('weekdays', '07:00', new Date(2026, 11, 4, 8, 0))).toEqual(new Date(2026, 11, 7, 7, 0));
    expect(nextFire('daily', '07:00', new Date(2026, 11, 4, 6, 59))).toEqual(new Date(2026, 11, 4, 7, 0));
    expect(nextFire('daily', '07:00', new Date(2026, 11, 4, 7, 0))).toEqual(new Date(2026, 11, 5, 7, 0));
  });

  it('ids: project name, pipeline, hhmm, lower-case, -2 on a clash', () => {
    expect(scheduleId('Shop Web', 'update-docs', '07:00', new Set())).toBe('shop-web-update-docs-0700');
    expect(scheduleId('shop', 'quick', '18:30', new Set(['shop-quick-1830']))).toBe('shop-quick-1830-2');
  });

  const world = (): ScheduleWorld => {
    const quick: Template = {
      name: 'quick', source: 'shipped', purpose: '', task: 'task', context: null, tree: 'worktree', problem: null, account: null, priority: null, todos: [],
      parameters: [{ name: 'task', kind: 'text', default: null }], optional: [],
    };
    return {
      project: (id) => {
        if (id !== SHOP) throw Object.assign(new Error(`There is no project ${id}.`), { status: 404 });
        return { id: SHOP, name: 'shop' } as never;
      },
      templates: () => [quick, { ...quick, name: 'solo', tree: 'main' }, { ...quick, name: 'broken', problem: 'line 2: no' }],
      facts: async () => null,
    };
  };
  const body = { project: SHOP, pipeline: 'quick', parameters: { task: 'Lint.' }, skipped: [], days: 'weekdays' as const, time: '07:00', budget: { cost: 1 } };

  it('E76 refuses as §44.7 says, in its words', async () => {
    const api = fixtureSchedules([], world());
    await expect(api.save({ ...body, budget: {} })).rejects.toThrow('A schedule needs a budget: a share of the 5-hour window, dollars, or both.');
    await expect(api.save({ ...body, days: 'monthly' as never })).rejects.toThrow('days: weekdays or daily.');
    await expect(api.save({ ...body, time: '7am' })).rejects.toThrow('time: HH:MM, 24-hour, like 07:00.');
    await expect(api.save({ ...body, pipeline: 'solo' })).rejects.toThrow('"solo" works in your main folder. A schedule starts only pipelines that work in their own worktree.');
    await expect(api.save({ ...body, pipeline: 'broken' })).rejects.toThrow('Run has problems: line 2: no');
  });

  it('E76 creates one on, replaces it with `id` keeping `on`; a failing launchctl saves it not installed', async () => {
    const list: Schedule[] = [];
    const api = fixtureSchedules(list, world(), () => new Date(2026, 11, 4, 8, 0));
    expect(await api.save(body)).toEqual({ id: 'shop-quick-0700', installed: true, error: null, warning: null });
    await api.switch('shop-quick-0700', false);
    expect(await api.save({ ...body, id: 'shop-quick-0700', time: '09:00' })).toMatchObject({ id: 'shop-quick-0700', installed: false });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ on: false, time: '09:00' });
    fixtureLaunchctl.fails = 'launchctl bootstrap: 5: Input/output error';
    expect(await api.switch('shop-quick-0700', true)).toEqual({ on: true, installed: false, error: 'launchctl bootstrap: 5: Input/output error' });
    expect((await api.list())[0].next).toBe(localIsoTime(new Date(2026, 11, 4, 9, 0)));
  });

  it('E77 off gives no `next`; E78 removes it; an unknown id is a 404', async () => {
    const api = fixtureSchedules(recorded(), { ...world(), project: (id) => ({ id, name: 'notes' }) as never });
    await api.switch('notes-update-docs-0700', false);
    expect((await api.list()).find((s) => s.id === 'notes-update-docs-0700')).toMatchObject({ on: false, installed: false, next: null });
    await api.remove('notes-update-docs-0700');
    expect((await api.list()).map((s) => s.id)).not.toContain('notes-update-docs-0700');
    await expect(api.remove('notes-update-docs-0700')).rejects.toMatchObject({ status: 404, message: 'There is no schedule notes-update-docs-0700.' });
  });

  it('the dev server\'s E76 refuses where Run would, in E11\'s words; a 409 on a broken file in its words', async () => {
    const server = fixtureServer();
    const TAKO = '-Users-you-dev-Tako';
    const body = { project: TAKO, pipeline: 'rate-limiter', parameters: { task: 'Check.' }, skipped: [], days: 'weekdays' as const, time: '07:00', budget: { cost: 1 } };
    const run = await server.createRun(TAKO, { template: 'rate-limiter', parameters: { task: 'Check.' }, skipped: [] }).then(() => '', (e: Error) => e.message);
    expect(run).toMatch(/^Run has problems: /);
    await expect(server.schedules.save(body)).rejects.toMatchObject({ status: 400, message: run });
    fixtureScheduleFile.broken = 'schedules.json is not valid JSON; fix or delete it first.';
    try {
      await expect(server.schedules.list()).rejects.toMatchObject({ status: 409, message: 'schedules.json is not valid JSON; fix or delete it first.' });
    } finally {
      fixtureScheduleFile.broken = null;
    }
  });

  it('the dev server\'s `budget_pauses` (E33 and E75) follows the daily budget\'s mode: pause true, warn false (api.md §46.2)', async () => {
    const server = fixtureServer();
    const pauses = async () => [
      ...(await server.allRuns()).schedules.map((s) => s.budgetPauses), ...(await server.schedules.list()).map((s) => s.budgetPauses),
    ];
    const days = ['mon', 'tue', 'wed', 'thu', 'fri'] as const;
    expect(new Set(await pauses())).toEqual(new Set([false]));
    await server.saveDailyBudget({ days: [...days], mode: 'pause' });
    expect(new Set(await pauses())).toEqual(new Set([true]));
    await server.saveDailyBudget({ days: [...days], mode: 'off' });
    expect(new Set(await pauses())).toEqual(new Set([false]));
  });

  it('the dev server lists the scheduled run with its mark, and E75 words its last as its row reads now', async () => {
    const server = fixtureServer();
    const row = (await server.runs(NOTES).listRuns()).runs.find((r) => r.id === 'scheduled-run');
    expect(row?.schedule).toEqual({ id: 'notes-update-docs-0730', when: 'weekdays 07:30' });
    const fired = (await server.schedules.list()).find((s) => s.id === 'notes-update-docs-0730');
    expect(fired?.last?.facts?.worktrees[0]).toMatchObject({ state: 'committed', files: ['docs/api.md'] });
    // Discarded here, E75 words it as the row now reads.
    await server.runs(NOTES).discard('scheduled-run');
    const after = (await server.schedules.list()).find((s) => s.id === 'notes-update-docs-0730');
    expect(lastStatus(after!.last!)?.words).toBe('done · discarded');
  });
});
