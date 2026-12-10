import { describe, expect, it } from 'vitest';
import { NOT_A_START, appendEvents, fold, foldName, foldUpdated, movesRun, waitingBlocks } from './fold';
import { ev, recorded } from './fixtures.test-util';
import { parseGraph } from './parse';
import type { TakoEvent } from './contract';

const bugfix = recorded('bugfix-tkt-1234');
const quick = recorded('quick-readme-typo');

const upTo = (seq: number) => fold(bugfix.graph, bugfix.events.filter((e) => e.seq <= seq));
const status = (run: ReturnType<typeof fold>, id: string) => run.blocks.get(id)?.status;

describe('fold: bugfix-tkt-1234', () => {
  it('ends with the approve gate waiting for approve or reject', () => {
    const run = fold(bugfix.graph, bugfix.events);
    expect(run.status).toBe('waiting');
    const approve = run.blocks.get('approve');
    expect(approve?.status).toBe('waiting');
    expect(approve?.wait?.reason).toBe('gate');
    expect(approve?.wait?.seq).toBe(22);
    expect(approve?.wait?.choices).toEqual(['approve', 'reject']);
  });

  it('shows the loop done in round 2 of 3 and the switched-off stage skipped', () => {
    const run = fold(bugfix.graph, bugfix.events);
    expect(status(run, 'loop:1')).toBe('done');
    expect(run.blocks.get('loop:1')?.round).toBe(2);
    expect(['fix', 'review', 'qa'].map((id) => status(run, id))).toEqual(['done', 'done', 'done']);
    expect(status(run, 'explain')).toBe('skipped');
  });

  it('sums cost, duration and tokens over every block-finished of a block', () => {
    const fix = fold(bugfix.graph, bugfix.events).blocks.get('fix');
    expect(fix?.totals.cost).toBeCloseTo(1.12 + 0.94);
    expect(fix?.totals.duration).toBe(449 + 595);
    expect(fix?.totals.tokens).toBe(48210 + 4120 + 39770 + 3380);
  });

  it('a question makes the stage, its loop and the run wait', () => {
    const run = upTo(4);
    expect(status(run, 'fix')).toBe('waiting');
    expect(run.blocks.get('fix')?.wait?.reason).toBe('question');
    expect(status(run, 'loop:1')).toBe('waiting');
    expect(run.blocks.get('loop:1')?.round).toBe(1);
    expect(run.status).toBe('waiting');
  });

  it('an answer keeps the block waiting until the runner moves it', () => {
    const answered = upTo(5).blocks.get('fix');
    expect(answered?.status).toBe('waiting');
    expect(answered?.wait).toBeNull();
    expect(answered?.answered?.choice).toBe('answer');
    const continued = upTo(6).blocks.get('fix');
    expect(continued?.status).toBe('running');
    expect(continued?.answered).toBeNull();
  });

  it('loop-round puts every block inside the loop back to pending', () => {
    expect(status(upTo(11), 'qa')).toBe('done');
    const run = upTo(12);
    expect(['fix', 'review', 'qa'].map((id) => status(run, id))).toEqual(['pending', 'pending', 'pending']);
    expect(status(run, 'loop:1')).toBe('pending');
    expect(run.blocks.get('loop:1')?.round).toBe(2);
    expect(status(run, 'explain')).toBe('skipped');
  });

  it('a running block remembers when its latest block-started was written', () => {
    expect(upTo(13).blocks.get('fix')?.startedAt).toBe('2026-11-25T09:28:52+01:00');
    expect(upTo(3).blocks.get('fix')?.startedAt).toBe('2026-11-25T09:14:02+01:00');
    expect(upTo(2).blocks.get('fix')?.startedAt).toBeNull();
  });

  it('a turn-limit failure keeps the block running through its retry', () => {
    expect(status(upTo(13), 'fix')).toBe('running');
    expect(status(upTo(14), 'fix')).toBe('running');
    expect(upTo(14).status).toBe('running');
    expect(status(upTo(15), 'fix')).toBe('running');
    expect(status(upTo(16), 'fix')).toBe('done');
  });

  it('approving the gate: waiting with the answer, then done when the runner finishes it', () => {
    const answered = [...bugfix.events, ev({ seq: 23, type: 'human-answered', block: 'approve', exec: 1, waiting: 22, choice: 'approve' })];
    const run = fold(bugfix.graph, answered);
    expect(status(run, 'approve')).toBe('waiting');
    expect(run.blocks.get('approve')?.wait).toBeNull();
    expect(run.blocks.get('approve')?.answered?.choice).toBe('approve');
    const finished = fold(bugfix.graph, [...answered, ev({ seq: 24, type: 'block-finished', block: 'approve', exec: 1 })]);
    expect(status(finished, 'approve')).toBe('done');
  });

  it('an answer to another wait does not clear the open one', () => {
    const run = fold(bugfix.graph, [...bugfix.events, ev({ seq: 23, type: 'human-answered', block: 'approve', waiting: 4, choice: 'approve' })]);
    expect(run.blocks.get('approve')?.wait?.seq).toBe(22);
  });
});

describe('fold: run state', () => {
  it('is ready with no events, every block pending', () => {
    const run = fold(bugfix.graph, []);
    expect(run.status).toBe('ready');
    expect([...run.blocks.values()].every((b) => b.status === 'pending')).toBe(true);
  });

  it('is paused until resumed, and stopped for good', () => {
    const base = bugfix.events.filter((e) => e.seq <= 3);
    const paused = [...base, ev({ seq: 4, type: 'run-paused' })];
    expect(fold(bugfix.graph, paused).status).toBe('paused');
    const resumed = [...paused, ev({ seq: 5, type: 'run-resumed' })];
    expect(fold(bugfix.graph, resumed).status).toBe('running');
    expect(fold(bugfix.graph, [...resumed, ev({ seq: 6, type: 'run-stopped' })]).status).toBe('stopped');
  });

  it('quick-readme-typo is finished with both blocks done', () => {
    const run = fold(quick.graph, quick.events);
    expect(run.status).toBe('finished');
    expect(status(run, 'build')).toBe('done');
    expect(status(run, 'check')).toBe('done');
    expect(run.blocks.get('build')?.totals).toEqual({ cost: 0.38, duration: 146, tokens: 18630 + 1490 });
    expect(run.blocks.get('check')?.totals).toEqual({ cost: 0, duration: 41, tokens: 0 });
  });
});

describe('appendEvents', () => {
  it('ignores any seq it already has', () => {
    const have = bugfix.events.slice(0, 3);
    const out = appendEvents(have, [bugfix.events[1], bugfix.events[2], bugfix.events[3]]);
    expect(out.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
  });
});

// A hand-written graph the fixtures do not cover: a parallel and a loop inside a loop, and a `use` with prefixed ids.
//   loop:1 { a; parallel:1 { b; c }; loop:2 { d } }  then  fix (use) { fix/review }  then  gate
const leaf = (id: string) => ({
  id, kind: 'stage', name: id, line: 1, optional: false, interactive: false,
  performer: { kind: 'agent', name: 'x', project: null }, inputs: [], task: null, when: null,
});
const test = { block: 'a', not: false, value: 'clean' };
const nestedGraph = parseGraph({
  pipeline: 'nested', file: 'run.tako', line: 1, parameters: [],
  blocks: [
    { id: 'loop:1', kind: 'loop', name: null, line: 2, optional: false, until: test, max: 3, children: [
      leaf('a'),
      { id: 'parallel:1', kind: 'parallel', name: null, line: 4, optional: false, children: [leaf('b'), leaf('c')] },
      { id: 'loop:2', kind: 'loop', name: null, line: 7, optional: false, until: test, max: 2, children: [leaf('d')] },
    ] },
    { id: 'fix', kind: 'use', name: 'fix', line: 10, optional: false, pipeline: 'review', file: 'pipelines/review.tako', inputs: [], when: null, children: [leaf('fix/review')] },
    { id: 'gate', kind: 'gate', name: 'gate', line: 11, optional: false, inputs: [], message: null, when: null },
  ],
});

/** Numbers the lines from 1, as the log does. */
const log = (...lines: Record<string, unknown>[]) => lines.map((l, i) => ev({ seq: i + 1, ...l }));
const S = (block: string, exec = 1) => ({ type: 'block-started', block, exec });
const F = (block: string, exec = 1) => ({ type: 'block-finished', block, exec });
const W = (block: string, reason: string, choices: string[], exec = 1) => ({ type: 'block-waiting', block, exec, reason, choices });
const A = (block: string, waiting: number, choice: string) => ({ type: 'human-answered', block, waiting, choice });

describe('fold: hand-written sequences', () => {
  const st = (events: ReturnType<typeof log>, id: string) => fold(nestedGraph, events).blocks.get(id)?.status;

  it('a block-skipped right after run-started skips the block; the run is running', () => {
    const events = log({ type: 'run-started' }, { type: 'block-skipped', block: 'gate', reason: 'switched off' });
    expect(st(events, 'gate')).toBe('skipped');
    expect(fold(nestedGraph, events).status).toBe('running');
  });

  it('waiting on a failure, then skipped by the human: skipped, and its container counts it as finished', () => {
    const events = log(
      { type: 'run-started' },
      S('fix/review'), { type: 'block-failed', block: 'fix/review', exec: 1, class: 'cannot-start', detail: 'no agent' },
      W('fix/review', 'failure', ['retry', 'afresh', 'skip']),
    );
    expect(st(events, 'fix/review')).toBe('waiting');
    expect(st(events, 'fix')).toBe('waiting');
    expect(fold(nestedGraph, events).status).toBe('waiting');
    const skipped = log(...events.map((e) => e.raw), A('fix/review', 4, 'skip'), { type: 'block-skipped', block: 'fix/review' });
    expect(st(skipped, 'fix/review')).toBe('skipped');
    expect(st(skipped, 'fix')).toBe('done');
  });

  it('afresh: exec 2 replaces exec 1 and the block runs again, then is done', () => {
    const events = log(
      { type: 'run-started' }, S('gate'), { type: 'block-failed', block: 'gate', exec: 1, class: 'process-died', detail: '' },
      W('gate', 'failure', ['retry', 'afresh', 'skip']), A('gate', 4, 'afresh'), S('gate', 2),
    );
    const v = fold(nestedGraph, events).blocks.get('gate');
    expect(v?.status).toBe('running');
    expect(v?.wait).toBeNull();
    expect(v?.answered).toBeNull();
    expect(st(log(...events.map((e) => e.raw), F('gate', 2)), 'gate')).toBe('done');
  });

  it('loop-limit: the loop waits with its blocks done; another round puts them back to pending', () => {
    const round = [S('a'), F('a'), S('b'), S('c'), F('b'), F('c'), S('d'), F('d')];
    const atLimit = log({ type: 'run-started' }, ...round, W('loop:1', 'loop-limit', ['another-round', 'accept']));
    const run = fold(nestedGraph, atLimit);
    expect(run.blocks.get('loop:1')?.status).toBe('waiting');
    expect(run.blocks.get('loop:1')?.wait?.reason).toBe('loop-limit');
    expect(run.status).toBe('waiting');
    const another = log(...atLimit.map((e) => e.raw), A('loop:1', 10, 'another-round'), { type: 'loop-round', block: 'loop:1', round: 4 });
    const after = fold(nestedGraph, another);
    expect(['loop:1', 'a', 'parallel:1', 'b', 'c', 'loop:2', 'd'].map((id) => after.blocks.get(id)?.status))
      .toEqual(['pending', 'pending', 'pending', 'pending', 'pending', 'pending', 'pending']);
    expect(after.blocks.get('loop:1')?.wait).toBeNull();
    expect(after.blocks.get('loop:1')?.round).toBe(4);
    const accepted = log(...atLimit.map((e) => e.raw), A('loop:1', 10, 'accept'), F('loop:1'));
    expect(st(accepted, 'loop:1')).toBe('done');
  });

  it('an outer loop-round resets the inner loop round; an inner loop-round leaves the outer alone', () => {
    const inner = log({ type: 'run-started' }, S('a'), F('a'), S('d'), F('d'), { type: 'loop-round', block: 'loop:2', round: 2 });
    const r1 = fold(nestedGraph, inner);
    expect(r1.blocks.get('loop:2')?.round).toBe(2);
    expect(r1.blocks.get('loop:1')?.round).toBe(1);
    expect(r1.blocks.get('a')?.status).toBe('done');
    const outer = log(...inner.map((e) => e.raw), { type: 'loop-round', block: 'loop:1', round: 2 }, S('a', 2));
    const r2 = fold(nestedGraph, outer);
    expect(r2.blocks.get('loop:1')?.round).toBe(2);
    expect(r2.blocks.get('loop:2')?.round).toBeNull();
    expect(r2.blocks.get('d')?.status).toBe('pending');
  });

  it('a parallel in a loop: one branch waits while the other runs, so the run is running, not waiting', () => {
    const events = log({ type: 'run-started' }, S('b'), S('c'), W('b', 'question', ['answer']));
    const run = fold(nestedGraph, events);
    expect(run.blocks.get('parallel:1')?.status).toBe('waiting');
    expect(run.blocks.get('loop:1')?.status).toBe('waiting');
    expect(run.status).toBe('running');
    expect(fold(nestedGraph, log(...events.map((e) => e.raw), F('c'))).status).toBe('waiting');
  });

  it('paused wins over waiting; stopped and finished stay final even if a late block event follows', () => {
    const waiting = log({ type: 'run-started' }, S('gate'), W('gate', 'gate', ['approve', 'reject']), { type: 'run-paused' });
    expect(fold(nestedGraph, waiting).status).toBe('paused');
    const stopped = log(...waiting.map((e) => e.raw), { type: 'run-stopped' }, F('gate'));
    expect(fold(nestedGraph, stopped).status).toBe('stopped');
    const finished = log({ type: 'run-started' }, { type: 'run-finished' }, S('a'));
    expect(fold(nestedGraph, finished).status).toBe('finished');
  });
});

describe('fold: what the screen says besides the state', () => {
  it('a limit-wait keeps the block running and marks it until its next event; the run stays running', () => {
    const until = '2026-11-25T14:00:00+01:00';
    const waiting = log({ type: 'run-started' }, S('a'), { type: 'limit-wait', block: 'a', exec: 1, until });
    const run = fold(nestedGraph, waiting);
    expect(run.blocks.get('a')).toMatchObject({ status: 'running', limitWait: { type: 'limit-wait', until } });
    expect(run.status).toBe('running');
    const next = log(...waiting.map((e) => e.raw), { type: 'block-finished', block: 'a', exec: 1 });
    expect(fold(nestedGraph, next).blocks.get('a')?.limitWait).toBeNull();
    const other = log(...waiting.map((e) => e.raw), S('b'));
    expect(fold(nestedGraph, other).blocks.get('a')?.limitWait).not.toBeNull(); // another block's event leaves it
    const stopped = log(...waiting.map((e) => e.raw), { type: 'run-stopped' });
    expect(fold(nestedGraph, stopped).blocks.get('a')).toMatchObject({ status: 'stopped', limitWait: null });
  });

  it('keeps the latest verdict, and a loop remembers what ended its last round', () => {
    const run = fold(bugfix.graph, bugfix.events);
    expect(run.blocks.get('qa')?.verdict).toBe('clean');
    expect(run.blocks.get('fix')?.verdict).toBeNull();
    expect(run.blocks.get('loop:1')?.lastRound).toEqual({ round: 1, verdict: 'blocking' });
    expect(upTo(11).blocks.get('qa')?.verdict).toBe('blocking');
    expect(upTo(12).blocks.get('qa')?.verdict).toBeNull(); // back to pending for round 2
  });

  it('names the agent block-started started, not the parameter', () => {
    expect(fold(bugfix.graph, []).blocks.get('fix')?.performer).toBeNull();
    expect(upTo(3).blocks.get('fix')?.performer).toBe('backend-engineer');
    expect(fold(quick.graph, quick.events).blocks.get('check')?.performer).toBe('make verify');
  });

  it('after run-stopped, what was running or waiting shows as stopped and cannot be answered', () => {
    const events = log(
      { type: 'run-started' }, S('a'), F('a'), S('b'), S('c'), W('b', 'question', ['answer']), { type: 'run-stopped' },
    );
    const run = fold(nestedGraph, events);
    expect(run.status).toBe('stopped');
    expect(['a', 'b', 'c', 'parallel:1', 'loop:1', 'gate'].map((id) => run.blocks.get(id)?.status))
      .toEqual(['done', 'stopped', 'stopped', 'stopped', 'stopped', 'pending']);
    expect(run.blocks.get('b')?.wait).toBeNull();
  });

  it('waitingBlocks names the block that waits, not the containers around it', () => {
    expect(waitingBlocks(bugfix.graph, fold(bugfix.graph, bugfix.events)).map((b) => b.id)).toEqual(['approve']);
    expect(waitingBlocks(bugfix.graph, upTo(4)).map((b) => b.id)).toEqual(['fix']);
    const atLimit = log({ type: 'run-started' }, S('a'), F('a'), W('loop:1', 'loop-limit', ['another-round', 'accept']));
    expect(waitingBlocks(nestedGraph, fold(nestedGraph, atLimit)).map((b) => b.id)).toEqual(['loop:1']);
  });
});

describe('fold: an imported run (api.md §8.1)', () => {
  const imp = recorded('2026-11-24-rate-limiter-imported');

  it('folds unchanged: the calls with a result are done, the one without is stopped, and nothing waits', () => {
    const run = fold(imp.graph, imp.events);
    expect(run.status).toBe('stopped');
    expect(['plan-the-limit', 'review-token-bucket', 'sketch-limit-message', 'parallel:1', 'write-limit-tests'].map((id) => run.blocks.get(id)?.status))
      .toEqual(['done', 'done', 'done', 'done', 'stopped']);
    expect(waitingBlocks(imp.graph, run)).toEqual([]);
    expect(run.blocks.get('plan-the-limit')?.totals).toEqual({ cost: 0, duration: 745, tokens: 0 });
  });

  it('with every result it ends finished', () => {
    const allDone = imp.events.filter((e) => e.seq < 9);
    const run = fold(imp.graph, [...allDone, ev({ seq: 9, type: 'block-finished', block: 'write-limit-tests', exec: 1, duration: 414 }), ev({ seq: 10, type: 'run-finished' })]);
    expect(run.status).toBe('finished');
    expect([...run.blocks.values()].every((b) => b.status === 'done')).toBe(true);
  });
});

describe('appendEvents after a reconnect', () => {
  it('drops a replayed tail and keeps order, so nothing is doubled', () => {
    const have = bugfix.events.slice(0, 20);
    const replay = bugfix.events.slice(18); // seq 19..22 sent again after a reconnect
    expect(appendEvents(have, replay).map((e) => e.seq)).toEqual(bugfix.events.map((e) => e.seq));
  });
});

describe('fold: a chat (api.md §10)', () => {
  const solo = recorded('solo-chat');
  const at = (seq: number, more: TakoEvent[] = []) => fold(solo.graph, [...solo.events.filter((e) => e.seq <= seq), ...more]);

  it('a turn wait: the stage waits for your turn, the run waits, its cost is the sum of its turns', () => {
    const run = fold(solo.graph, solo.events);
    const work = run.blocks.get('work');
    expect(run.status).toBe('waiting');
    expect(work?.status).toBe('waiting');
    expect(work?.wait?.reason).toBe('turn');
    expect(work?.chat).toBe(true);
    expect(work?.totals.cost).toBeCloseTo(0.042 + 0.118);
  });

  it('a tool wait: the stage waits on the tool request; the answer keeps it waiting until block-continued', () => {
    expect(at(6).blocks.get('work')?.wait?.reason).toBe('tool');
    expect(at(6).blocks.get('work')?.wait?.tool).toBe('Bash');
    expect(at(7).blocks.get('work')?.answered?.choice).toBe('allow');
    expect(at(8).blocks.get('work')?.status).toBe('running');
  });

  it('block-interrupted: still running, marked as stopping, until the turn wait', () => {
    const stopping = at(5, [ev({ seq: 6, type: 'block-interrupted', block: 'work', exec: 1 })]).blocks.get('work');
    expect(stopping?.status).toBe('running');
    expect(stopping?.interrupted).toBe(true);
    const waiting = at(5, [
      ev({ seq: 6, type: 'block-interrupted', block: 'work', exec: 1 }),
      ev({ seq: 7, type: 'block-waiting', block: 'work', exec: 1, reason: 'turn', turn: 2, choices: ['answer', 'accept'] }),
    ]).blocks.get('work');
    expect(waiting?.status).toBe('waiting');
    expect(waiting?.interrupted).toBe(false);
  });

  it('Done closes the chat and finishes the run; E16 opens the finished run again until the next run-finished', () => {
    const done = [
      ev({ seq: 10, type: 'human-answered', block: 'work', exec: 1, waiting: 9, choice: 'accept' }),
      ev({ seq: 11, type: 'block-finished', block: 'work', exec: 1, duration: 210 }),
      ev({ seq: 12, type: 'run-finished' }),
    ];
    const finished = at(9, done);
    expect(finished.status).toBe('finished');
    expect(finished.blocks.get('work')?.chat).toBe(false);
    const again = at(9, [...done, ev({ seq: 13, type: 'block-continued', block: 'work', exec: 1, reason: 'chat', turn: 3, message: 'One more' })]);
    expect(again.status).toBe('running');
    expect(again.blocks.get('work')?.status).toBe('running');
    expect(again.blocks.get('work')?.chat).toBe(true);
    const closed = at(9, [...done, ev({ seq: 13, type: 'block-continued', block: 'work', exec: 1, reason: 'chat', turn: 3 }),
      ev({ seq: 14, type: 'block-finished', block: 'work', exec: 1 }), ev({ seq: 15, type: 'run-finished' })]);
    expect(closed.status).toBe('finished');
  });

  it('an older run without chat events folds as before: no block is a chat', () => {
    const run = fold(quick.graph, quick.events);
    expect(run.status).toBe('finished');
    expect([...run.blocks.values()].every((b) => !b.chat && !b.interrupted)).toBe(true);
  });
});

describe('run-renamed (api.md §27.1)', () => {
  const shared = import.meta.glob('../fixtures/not-a-start.json', { query: '?raw', import: 'default', eager: true });
  const notAStart = (): string[] => {
    const text = shared['../fixtures/not-a-start.json'];
    if (typeof text !== 'string') throw new Error('no fixture not-a-start.json');
    const v: unknown = JSON.parse(text);
    if (typeof v !== 'object' || v === null || !('types' in v) || !Array.isArray(v.types)) throw new Error('not-a-start.json: no types');
    return v.types.map(String);
  };

  it('the "not a start" list is the shared fixture\'s, the one the server tests too (web/fixtures/not-a-start.json)', () => {
    expect([...NOT_A_START]).toEqual(notAStart());
    for (const type of notAStart()) {
      const more = type === 'run-renamed' ? { name: 'x' } : type === 'run-todo' ? { op: 'add', todo: 't-1', text: 'x' } : {};
      expect(movesRun(ev({ seq: 1, type, ...more }))).toBe(false);
    }
    expect(movesRun(ev({ seq: 1, type: 'run-started' }))).toBe(true);
    expect(movesRun(ev({ seq: 1, type: 'run-ticket', ticket: null }))).toBe(true);
  });

  it('a ready run renamed stays ready, every block pending', () => {
    const run = fold(bugfix.graph, [ev({ seq: 1, type: 'run-renamed', name: 'Mail twice' }), ev({ seq: 2, type: 'run-renamed', name: null })]);
    expect(run.status).toBe('ready');
    expect([...run.blocks.values()].every((b) => b.status === 'pending')).toBe(true);
  });

  it('changes no block and no state of a started run', () => {
    const renamed = [...bugfix.events, ev({ seq: 99, type: 'run-renamed', name: 'Mail twice' })];
    expect(fold(bugfix.graph, renamed)).toEqual(fold(bugfix.graph, bugfix.events));
  });

  it('foldName: the last run-renamed wins, null goes back to the default; none: null', () => {
    const { events } = recorded('solo-linear-ticket');
    const after = (seq: number) => foldName(events.filter((e) => e.seq <= seq));
    expect(after(6)).toBeNull();
    expect(after(7)).toBe('Discount field, second try');
    expect(after(8)).toBeNull();
    expect(foldName([])).toBeNull();
  });

  it('foldUpdated: a rename is not activity, the time of the last other event stays; none, null', () => {
    const { events } = recorded('solo-linear-ticket');
    expect(foldUpdated(events)).toBe('2026-11-29T10:07:02+01:00'); // run-stopped, not the renames after it
    expect(foldUpdated(events.filter((e) => e.seq <= 5))).toBe('2026-11-29T10:06:20+01:00');
    expect(foldUpdated([ev({ seq: 1, type: 'run-renamed', name: 'x' })])).toBeNull();
    expect(foldUpdated([])).toBeNull();
  });
});
