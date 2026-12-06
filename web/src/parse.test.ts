import { describe, expect, it } from 'vitest';
import { ParseError, parseAllRuns, parseEvent, parseRunDetail, parseRunList, parseSessionImport, parseSessions, parseTemplateRenamed, parseUsageAnswer } from './parse';

describe('parse', () => {
  it('reads a block-waiting event with its choices', () => {
    const e = parseEvent({ seq: 22, time: 't', type: 'block-waiting', block: 'approve', exec: 1, reason: 'gate', choices: ['approve', 'reject'] });
    expect(e.type === 'block-waiting' && e.choices).toEqual(['approve', 'reject']);
  });

  it('refuses a state the contract does not have', () => {
    expect(() => parseRunDetail({ id: 'x', state: 'failed', graph: null, problems: [], events: [] })).toThrow(ParseError);
  });

  it('refuses an unknown choice and names where', () => {
    expect(() => parseEvent({ seq: 1, time: 't', type: 'block-waiting', block: 'a', reason: 'gate', choices: ['maybe'] })).toThrow(/choices\[0\]/);
  });

  it('accepts a run whose graph does not parse', () => {
    const d = parseRunDetail({
      id: 'x', state: 'ready', source: 'start x {}', graph: null, start: null, events: [],
      problems: [{ check: 'C3', file: 'run.tako', line: 13, block: 'fix', message: 'unknown agent' }],
    });
    expect(d.graph).toBeNull();
    expect(d.problems[0].check).toBe('C3');
    expect(d.source).toBe('start x {}');
  });

  it('refuses a run without its source text', () => {
    expect(() => parseRunDetail({ id: 'x', state: 'ready', graph: null, start: null, problems: [], events: [] })).toThrow(/source/);
  });

  it('reads E1 entry by entry: pipeline may be null, a malformed entry is skipped and named', () => {
    const ok = { id: 'a', pipeline: null, state: 'ready', waiting: [], started: null, updated: null, cost: 0, problems: 1 };
    const list = parseRunList({ runs: [ok, { ...ok, id: 7 }] });
    expect(list.runs.map((r) => [r.id, r.pipeline])).toEqual([['a', null]]);
    expect(list.unreadable).toEqual(['runs response.runs[1].id: expected a string']);
  });

  it('E1 `waits` (api.md §15.2): read with reason and tool; absent from an older server, no wait is known; a bad reason is named', () => {
    const row = { id: 'a', pipeline: 'p', state: 'waiting', started: 't', updated: 't', cost: 0, problems: 0, imported: null, worktree: null };
    const waits = [{ block: 'approve', reason: 'gate', tool: null }, { block: 'work', reason: 'tool', tool: 'Bash' }];
    expect(parseRunList({ runs: [{ ...row, waits }] }).runs[0].waits).toEqual(waits);
    expect(parseRunList({ runs: [row] }).runs[0].waits).toEqual([]);
    expect(parseRunList({ runs: [{ ...row, waits: [{ block: 'x', reason: 'nap', tool: null }] }] }).unreadable)
      .toEqual(['runs response.runs[0].waits[0].reason: expected one of gate, question, failure, permission, loop-limit, turn, tool']);
  });

  it('E33 (api.md §18.1): projects with History counts and E1 rows; a started run\'s problems may be null; a bad row is named, '
    + 'the rest are listed; a project without history is refused', () => {
    const row = { id: 'r', pipeline: 'p', state: 'running', waits: [], started: 't', updated: 't', cost: 0, problems: null, imported: null, worktree: null, archived: null };
    const p = { id: 'p', name: 'shop', path: '/x/shop', history: { runs: 2, pipelines: 1 } };
    const [one] = parseAllRuns({ projects: [{ ...p, runs: [row, { ...row, id: 'bad', state: 'nap' }] }] }).projects;
    expect(one.history).toEqual({ runs: 2, pipelines: 1 });
    expect(one.runs.map((r) => [r.id, r.problems])).toEqual([['r', null]]);
    expect(one.unreadable).toEqual(["all-runs response.projects[0].runs[1].state: expected one of ready, running, waiting, paused, finished, stopped"]);
    expect(parseAllRuns({ projects: [] })).toEqual({ projects: [], usage: null, dailyBudget: null, accounts: null, schedules: [], schedulesError: null });
    expect(() => parseAllRuns({ projects: [{ id: 'p', name: 'shop', path: '/x', runs: [] }] })).toThrow(/history/);
  });

  it('E33 `usage` (api.md §20): read with its windows; absent, null or unreadable it is null and the projects still list', () => {
    const usage = {
      five_hour: { used: 0.43, resets_at: '2026-11-28T12:50:00+01:00' },
      seven_day: { used: 0.76, resets_at: null },
      seen_at: '2026-11-28T10:41:00+01:00',
    };
    expect(parseAllRuns({ projects: [], usage }).usage).toEqual({
      fiveHour: { used: 0.43, resetsAt: '2026-11-28T12:50:00+01:00' },
      sevenDay: { used: 0.76, resetsAt: null },
      seenAt: '2026-11-28T10:41:00+01:00',
      pace: null,
    });
    expect(parseAllRuns({ projects: [], usage: { ...usage, five_hour: null } }).usage?.fiveHour).toBeNull();
    expect(parseAllRuns({ projects: [], usage: null }).usage).toBeNull();
    expect(parseAllRuns({ projects: [], usage: { ...usage, seen_at: 3 } })).toEqual({ projects: [], usage: null, dailyBudget: null, accounts: null, schedules: [], schedulesError: null });
  });

  it('E33 `pace` and `daily_budget` (api.md §32.4): read; unreadable they are null and the projects still list', () => {
    const usage = {
      five_hour: null, seven_day: { used: 0.22, resets_at: '2026-12-05T22:00:00+01:00' }, seen_at: '2026-11-30T15:02:00+01:00',
      pace: { allowed: 0.2, per_day: 0.2, next: '2026-12-01T00:00:00+01:00' },
    };
    const all = parseAllRuns({ projects: [], usage, daily_budget: { days: ['mon', 'tue', 'wed', 'thu', 'fri'], mode: 'warn' } });
    expect(all.usage?.pace).toEqual({ allowed: 0.2, perDay: 0.2, next: '2026-12-01T00:00:00+01:00' });
    expect(all.dailyBudget).toEqual({ days: ['mon', 'tue', 'wed', 'thu', 'fri'], mode: 'warn' });
    expect(parseAllRuns({ projects: [], usage: { ...usage, pace: null } }).usage?.pace).toBeNull();
    expect(parseAllRuns({ projects: [], usage, daily_budget: { days: ['monday'], mode: 'warn' } }).dailyBudget).toBeNull();
    expect(parseAllRuns({ projects: [], usage: { ...usage, pace: { allowed: 0.2 } } }).usage).toBeNull();
  });

  it('a daily budget pause (api.md §32.5): the event and an E1 row\'s `pause`', () => {
    const reached = { used: 0.21, allowed: 0.2, seen_at: '2026-11-30T16:19:40+01:00' };
    expect(parseEvent({
      seq: 44, time: 't', type: 'run-paused', reason: 'daily-budget', reached, next: 'test', resumes_at: '2026-12-01T00:01:00+01:00',
    })).toMatchObject({ reason: 'daily-budget', reached: { used: 0.21, allowed: 0.2, seenAt: '2026-11-30T16:19:40+01:00' }, next: 'test' });
    const row = parseRunList({ runs: [{
      id: 'r', pipeline: 'bugfix', state: 'paused', waits: [], started: null, updated: null, cost: 0, problems: 0, imported: null, worktree: null,
      pause: { reason: 'daily-budget', reached, next: 'test', resumes_at: '2026-12-01T00:01:00+01:00' },
    }] }).runs[0];
    expect(row.pause).toEqual({
      reason: 'daily-budget', reached: { used: 0.21, allowed: 0.2, seenAt: '2026-11-30T16:19:40+01:00' }, next: 'test', resumesAt: '2026-12-01T00:01:00+01:00',
    });
  });

  it('E35 answer (api.md §20, §31.2): `{"usage": …}`; a poll\'s `refreshed` and `why` are left out', () => {
    expect(parseUsageAnswer({ usage: { five_hour: null, seven_day: { used: 1, resets_at: null }, seen_at: 't' }, refreshed: false, why: 'fresh' }))
      .toEqual({ fiveHour: null, sevenDay: { used: 1, resetsAt: null }, seenAt: 't', pace: null });
    expect(() => parseUsageAnswer({ usage: { seen_at: 't', five_hour: { used: 'lots' } } })).toThrow('usage refresh response.usage.five_hour.used');
  });

  it('E1 from an older server, without imported or cost, still reads; a malformed imported is skipped and named', () => {
    const old = { id: 'a', pipeline: 'p', state: 'finished', waiting: [], started: 't', updated: 't', problems: 0 };
    const bad = { ...old, id: 'b', cost: null, imported: { session: 's', file: 'f' } };
    const list = parseRunList({ runs: [old, bad] });
    expect(list.runs.map((r) => [r.id, r.cost, r.imported])).toEqual([['a', null, null]]);
    expect(list.unreadable).toEqual(['runs response.runs[1].imported.at: expected a string']);
  });

  it('reads run-started with and without imported, and refuses an imported that is not an object', () => {
    const imported = { session: '5d0c2e91-7a4b', file: '~/.claude/projects/x.jsonl', at: '2026-11-25T15:40:00+01:00' };
    const e = parseEvent({ seq: 1, time: 't', type: 'run-started', conductor: 'session', imported });
    expect(e.type === 'run-started' && e.imported).toEqual(imported);
    const plain = parseEvent({ seq: 1, time: 't', type: 'run-started' });
    expect(plain.type === 'run-started' && plain.imported).toBeUndefined();
    expect(() => parseEvent({ seq: 1, time: 't', type: 'run-started', imported: 'yes' })).toThrow(/imported: expected an object/);
  });

  it('a problem about the whole file has no line', () => {
    const d = parseRunDetail({
      id: 'x', state: 'ready', source: '', graph: null, start: null, events: [],
      problems: [{ check: 'parse', file: 'run.tako', line: null, block: null, message: 'run.tako has no start' }],
    });
    expect(d.problems[0].line).toBeNull();
  });
});

describe('Claude Code sessions (api.md §22)', () => {
  it('reads E36, a session without a start time too', () => {
    const s = parseSessions({
      total: 73,
      sessions: [{ id: 'a', short: 'a', started: null, updated: '2026-11-20T10:15:00+01:00', message: '', calls: 0, imported: ['r1'] }],
    });
    expect(s.total).toBe(73);
    expect(s.sessions[0]).toEqual({ id: 'a', short: 'a', started: null, updated: '2026-11-20T10:15:00+01:00', message: '', calls: 0, imported: ['r1'] });
    expect(() => parseSessions({ total: 1, sessions: [{ id: 'a' }] })).toThrow(ParseError);
  });

  it('reads E37\'s 200', () => {
    const r = { template: 't', imported: 'd-t-imported', ready: 'd-t', calls: 5, parallels: 1, missing: 0 };
    expect(parseSessionImport(r)).toEqual(r);
    expect(() => parseSessionImport({ ...r, ready: null })).toThrow(ParseError);
  });
});

describe('renames (api.md §27)', () => {
  it('reads run-renamed with a name or null; a name that is not a text is refused', () => {
    const e = parseEvent({ seq: 12, time: 't', type: 'run-renamed', name: 'Discount field, second try' });
    expect(e.type === 'run-renamed' && e.name).toBe('Discount field, second try');
    const reset = parseEvent({ seq: 13, time: 't', type: 'run-renamed', name: null });
    expect(reset.type === 'run-renamed' && reset.name).toBeNull();
    expect(() => parseEvent({ seq: 14, time: 't', type: 'run-renamed', name: 3 })).toThrow(/name/);
  });

  it('an E1 row carries `name`; a server before §27 sends none: null', () => {
    const row = { id: 'r', pipeline: 'solo', state: 'ready', started: null, updated: null, cost: 0, problems: 0, imported: null, worktrees: [] };
    expect(parseRunList({ runs: [{ ...row, name: 'Mine' }], archived: 0 }).runs[0].name).toBe('Mine');
    expect(parseRunList({ runs: [row], archived: 0 }).runs[0].name).toBeNull();
  });

  it('E43\'s answer needs still_named', () => {
    const file = { name: 'b', file: '.tako/b.tako', source: 'repository', editable: true, version: 'v', text: 't', graph: null, problems: [] };
    expect(parseTemplateRenamed({ ...file, still_named: { runs: ['r'], templates: [] } }).stillNamed).toEqual({ runs: ['r'], templates: [] });
    expect(() => parseTemplateRenamed(file)).toThrow(/still_named/);
  });
});
