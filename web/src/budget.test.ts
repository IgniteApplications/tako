// Usage estimate and budget (api.md §23): the words, the fields, the pause from the log, the status row, the edge.
import { describe, expect, it } from 'vitest';
import type { ClaudeUsage, Estimate, RunSummary } from './contract';
import {
  budgetOf, budgetRefusal, budgetWords, dailyPauseText, estimateBasis, estimateLine, pauseOf, pauseText, raiseFrom, raisedBudget, PERCENT_PROBLEM, DOLLARS_PROBLEM,
  type BudgetPause, type DailyPause,
} from './budget';
import { needsYou, runStatus } from './status';
import { parseEstimate, parseEvent, parseRunList } from './parse';
import { localWhen } from './usage';
import { ev } from './fixtures.test-util';

const estimate = (over: Partial<Estimate> = {}): Estimate => ({
  cost: { low: 1.28, high: 4.1 }, fiveHour: { low: 0.03, high: 0.13 }, perDollar: 0.031, basis: 'history',
  stages: [{ block: 'fix', performer: 'backend-engineer', low: 0.62, high: 1.1, from: 'project', chat: false, model: null, effort: null, account: null }],
  loops: [], account: null, otherAccounts: [], ...over,
});
const usage = (used: number): ClaudeUsage => ({ fiveHour: { used, resetsAt: '2026-11-28T12:50:00+01:00' }, sevenDay: null, seenAt: '2026-11-28T10:41:07+01:00' });

describe('the estimate line (api.md §23.5)', () => {
  it('with history and the window known: the share, today\'s level, the dollars', () => {
    expect(estimateLine(estimate(), usage(0.43))).toBe('≈ 3–13% of your 5-hour window (now 43%) · about $1.28–4.10');
    expect(estimateLine(estimate(), null)).toBe('≈ 3–13% of your 5-hour window · about $1.28–4.10');
  });

  it('per_dollar unknown: dollars, and says the window share is unknown yet', () => {
    expect(estimateLine(estimate({ fiveHour: null, perDollar: null }), usage(0.43))).toBe('about $1.28–4.10 · window % unknown yet');
  });

  it('partly a guess names the performers without past runs; all a guess says so first', () => {
    const stages = [
      ...estimate().stages,
      { block: 'test', performer: 'qa-engineer', low: 0.45, high: 1.2, from: 'guess' as const, chat: false, model: null, effort: null, account: null },
    ];
    expect(estimateLine(estimate({ basis: 'partly-guess', stages }), null))
      .toBe('≈ 3–13% of your 5-hour window · about $1.28–4.10 · partly a guess: no past runs of qa-engineer');
    expect(estimateLine(estimate({ basis: 'guess', cost: { low: 1, high: 4 }, fiveHour: null, perDollar: null }), null))
      .toBe('A guess, no past runs to go by: about $1.00–4.00 · window % unknown yet');
  });

  it('a budget the run may reach, and a chat stage, are named', () => {
    const chat = estimate({ stages: [{ block: 'work', performer: 'claude', low: 0.5, high: 2, from: 'all', chat: true, model: null, effort: null, account: null }] });
    expect(estimateLine(estimate(), usage(0.6), { five_hour: 0.7 })).toBe('≈ 3–13% of your 5-hour window (now 60%) · about $1.28–4.10 · may pause at your budget');
    expect(estimateLine(estimate(), usage(0.5), { five_hour: 0.7 })).not.toContain('may pause');
    expect(estimateLine(estimate(), null, { cost: 4 })).toContain('· may pause at your budget');
    expect(estimateLine(chat, null)).toBe('≈ 3–13% of your 5-hour window · about $1.28–4.10 · plus what you talk');
  });

  it('the tooltip says what each number is based on', () => {
    const e = estimate({
      stages: [...estimate().stages, { block: 'test', performer: null, low: 0.5, high: 2, from: 'guess', chat: false, model: null, effort: null, account: null }],
      loops: [{ block: 'loop:1', low: 1, high: 2, max: 3, runs: 5 }, { block: 'loop:2', low: 1, high: 2, max: 3, runs: 0 }],
    });
    expect(estimateBasis(e).split('\n')).toEqual([
      'fix (backend-engineer): $0.62–1.10, past runs in this project',
      'test: $0.50–2.00, a guess',
      'loop:1: 1–2 rounds, from 5 past runs',
      'loop:2: 1–2 rounds, no past runs',
    ]);
  });
});

describe('the budget fields', () => {
  it('empty is no budget; a percent is a level of the window; dollars are this run\'s', () => {
    expect(budgetOf({ percent: '', dollars: '' })).toEqual({ budget: null, problem: null });
    expect(budgetOf({ percent: '70', dollars: '' })).toEqual({ budget: { five_hour: 0.7 }, problem: null });
    expect(budgetOf({ percent: '', dollars: '5' })).toEqual({ budget: { cost: 5 }, problem: null });
    expect(budgetOf({ percent: '85', dollars: '8.5' })).toEqual({ budget: { five_hour: 0.85, cost: 8.5 }, problem: null });
  });

  it('out of range says why and gives none', () => {
    expect(budgetOf({ percent: '120', dollars: '' })).toEqual({ budget: null, problem: PERCENT_PROBLEM });
    expect(budgetOf({ percent: '0', dollars: '' })).toEqual({ budget: null, problem: PERCENT_PROBLEM });
    expect(budgetOf({ percent: '', dollars: '-1' })).toEqual({ budget: null, problem: DOLLARS_PROBLEM });
  });

  it('the recorded server refuses a budget of the wrong shape as the server does', () => {
    expect(budgetRefusal(undefined)).toBeNull();
    expect(budgetRefusal({ five_hour: 0.7 })).toBeNull();
    expect(budgetRefusal({ five_hour: 70 })).toBe('budget: five_hour is a share of the window between 0 and 1, e.g. 0.7.');
    expect(budgetRefusal({})).toContain('give five_hour, cost or both');
  });
});

const windowPause: BudgetPause = {
  reason: 'budget', budget: { five_hour: 0.7 }, reached: { fiveHour: 0.72, seenAt: '2026-11-28T11:58:12+01:00' }, next: 'qa',
  resumesAt: '2026-11-28T12:51:00+01:00',
};
const costPause: BudgetPause = { reason: 'budget', budget: { cost: 5 }, reached: { cost: 5.12 }, next: 'qa', resumesAt: null };
const now = new Date('2026-11-28T12:00:00+01:00');
const at = localWhen('2026-11-28T12:51:00+01:00', now);

describe('a run paused at its budget', () => {
  it('the pause is folded from the log: a budget pause, a pause from E6, gone after a resume', () => {
    const paused = ev({
      seq: 2, type: 'run-paused', reason: 'budget', budget: { five_hour: 0.7 }, reached: { five_hour: 0.72, seen_at: '2026-11-28T11:58:12+01:00' }, next: 'qa',
      resumes_at: '2026-11-28T12:51:00+01:00',
    });
    const started = ev({ seq: 1, type: 'run-started', budget: { five_hour: 0.7 } });
    expect(pauseOf([started, paused])).toEqual(windowPause);
    expect(pauseOf([started, ev({ seq: 2, type: 'run-paused' })])).toEqual({ reason: 'you' });
    expect(pauseOf([started, paused, ev({ seq: 3, type: 'run-resumed', budget: null })])).toBeNull();
  });

  it('the card says what reached the budget, the stage not started, and whether it resumes by itself', () => {
    expect(pauseText(windowPause, 'qa', now))
      .toBe(`The 5-hour window is at 72%; this run's budget is 70%. The next stage, qa, has not started. It resumes on its own at ${at}, when the window resets.`);
    expect(pauseText(costPause, 'qa', now))
      .toBe('This run has cost $5.12; its budget is $5.00. The next stage, qa, has not started. It will not resume on its own.');
  });

  it('the raise starts 15 points or $3 above what was reached, keeps the other key, and refuses no amount', () => {
    expect(raiseFrom(windowPause)).toBe('87');
    expect(raiseFrom({ ...windowPause, reached: { fiveHour: 0.95 } })).toBe('100');
    expect(raiseFrom(costPause)).toBe('8.12');
    expect(raisedBudget({ ...windowPause, budget: { five_hour: 0.7, cost: 9 } }, '85')).toEqual({ five_hour: 0.85, cost: 9 });
    expect(raisedBudget(costPause, '8')).toEqual({ cost: 8 });
    expect(raisedBudget(windowPause, '')).toBeNull();
    expect(raisedBudget(windowPause, '150')).toBeNull();
  });

  it('the status row: needs you, readable without colour; resumes at a time, or the dollars', () => {
    expect(budgetWords(windowPause, now)).toBe(`budget reached · resumes ${at}`);
    const five = runStatus({ state: 'paused', waits: [], worktrees: [], problems: null, pause: windowPause }, undefined, now);
    expect(five).toEqual({ icon: '!', words: `waiting for you · budget reached · resumes ${at}`, needsYou: true, problem: false });
    expect(runStatus({ state: 'paused', waits: [], worktrees: [], problems: null, pause: costPause }, undefined, now).words)
      .toBe('waiting for you · budget reached ($5.12 of $5.00)');
    expect(needsYou({ state: 'paused', waits: [], worktrees: [], pause: windowPause })).toBe(true);
  });

  it('a pause from E6, and a run from before budgets (no pause known), read "paused" and do not need you', () => {
    for (const pause of [{ reason: 'you' as const }, null, undefined]) {
      expect(runStatus({ state: 'paused', waits: [], worktrees: [], problems: null, pause })).toEqual({ icon: '‖', words: 'paused', needsYou: false, problem: false });
      expect(needsYou({ state: 'paused', waits: [], worktrees: [], pause })).toBe(false);
    }
  });
});

describe('a run paused at the daily budget (api.md §32.5)', () => {
  const daily: DailyPause = {
    reason: 'daily-budget', reached: { used: 0.21, allowed: 0.2, seenAt: '2026-11-30T16:19:40+01:00' }, next: 'test', resumesAt: '2026-12-01T00:01:00+01:00',
  };
  // Monday 16:30 and Tuesday 00:01 in the machine's own time zone, so the card reads "Tue 00:01" wherever it runs.
  const monday = new Date(2026, 10, 30, 16, 30);
  const tonight: DailyPause = { ...daily, resumesAt: new Date(2026, 11, 1, 0, 1).toISOString() };

  it('is folded from the log, gone after run-resumed', () => {
    const paused = ev({
      seq: 44, type: 'run-paused', reason: 'daily-budget', reached: { used: 0.21, allowed: 0.2, seen_at: '2026-11-30T16:19:40+01:00' }, next: 'test',
      resumes_at: '2026-12-01T00:01:00+01:00',
    });
    expect(pauseOf([paused])).toEqual(daily);
    expect(pauseOf([paused, ev({ seq: 45, type: 'run-resumed', daily_budget: false })])).toBeNull();
  });

  it('needs you: "waiting for you · daily budget reached · resumes Tue 00:01"; the card says why and when', () => {
    expect(runStatus({ state: 'paused', waits: [], worktrees: [], problems: null, pause: tonight }, undefined, monday))
      .toEqual({ icon: '!', words: 'waiting for you · daily budget reached · resumes Tue 00:01', needsYou: true, problem: false });
    expect(needsYou({ state: 'paused', waits: [], worktrees: [], pause: tonight })).toBe(true);
    expect(dailyPauseText(tonight, 'test', monday))
      .toBe('The week is at 21%; the daily budget allows 20% by tonight. The next stage, test, has not started. It resumes on its own Tue 00:01.');
    const later = { ...daily, resumesAt: new Date(2026, 10, 30, 23, 1).toISOString() };
    expect(dailyPauseText(later, 'test', monday)).toMatch(/ It resumes on its own at 23:01\.$/);
  });
});

describe('the edge (api.md §23.3, §23.4)', () => {
  it('reads budget fields on run-started, run-paused and run-resumed; an old pause has none', () => {
    const started = parseEvent({ seq: 1, time: 't', type: 'run-started', budget: { five_hour: 0.7, other: 1 } });
    expect(started.type === 'run-started' && started.budget).toEqual({ five_hour: 0.7 });
    const old = parseEvent({ seq: 2, time: 't', type: 'run-paused' });
    expect(old.type === 'run-paused' && [old.reason, old.budget, old.resumesAt]).toEqual([undefined, undefined, undefined]);
    const cleared = parseEvent({ seq: 3, time: 't', type: 'run-resumed', budget: null });
    expect(cleared.type === 'run-resumed' && cleared.budget).toBeNull();
    const kept = parseEvent({ seq: 4, time: 't', type: 'run-resumed', reason: 'window reset' });
    expect(kept.type === 'run-resumed' && kept.budget).toBeUndefined();
  });

  it('an E1 row\'s pause; a row from before budgets has none', () => {
    const row = { id: 'r', pipeline: 'bugfix', state: 'paused', waits: [], started: 't', updated: 't', cost: 1, problems: null, imported: null };
    const list = parseRunList({
      runs: [
        row,
        { ...row, id: 'b', pause: { reason: 'budget', budget: { cost: 5 }, reached: { cost: 5.12 }, resumes_at: null } },
        { ...row, id: 'y', pause: { reason: 'you' } },
      ],
    });
    expect(list.runs.map((r: RunSummary) => r.pause)).toEqual([
      null, { reason: 'budget', budget: { cost: 5 }, reached: { cost: 5.12 }, next: null, resumesAt: null }, { reason: 'you' },
    ]);
  });

  it('reads E38\'s answer', () => {
    expect(parseEstimate({
      cost: { low: 1.28, high: 4.1 }, five_hour: null, per_dollar: null, basis: 'partly-guess',
      stages: [{ block: 'fix', performer: 'backend-engineer', low: 0.62, high: 1.1, from: 'project', chat: false, model: null, effort: null, account: null }],
      loops: [{ block: 'loop:1', low: 1, high: 2, max: 3, runs: 5 }],
    })).toEqual({
      cost: { low: 1.28, high: 4.1 }, fiveHour: null, perDollar: null, basis: 'partly-guess',
      stages: [{ block: 'fix', performer: 'backend-engineer', low: 0.62, high: 1.1, from: 'project', chat: false, model: null, effort: null, account: null }],
      loops: [{ block: 'loop:1', low: 1, high: 2, max: 3, runs: 5 }], account: null, otherAccounts: [],
    });
    expect(() => parseEstimate({ cost: { low: 1, high: 2 }, basis: 'maybe', stages: [], loops: [] })).toThrow();
  });
});
