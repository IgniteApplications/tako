import { describe, expect, it } from 'vitest';
import { fold, runEnding } from './fold';
import { foldArchived } from './archive';
import { pauseOf } from './budget';
import { foldWorktree, quiet } from './worktree';
import { execState } from './subagents';
import { offersRunAgain, rerunBlocks, rerunRefusal, switchedOff, treeBefore, type GitFacts } from './rerun';
import { findBlock, loopsAround } from './graph';
import { blockHistory } from './history';
import { ev, recorded } from './fixtures.test-util';
import { parseGraph } from './parse';
import type { TakoEvent } from './contract';
import { liveSource, type Stream } from './data';
import { fixtureRerun, fixtureSource } from './fixtureSource';
import expected from '../fixtures/bugfix-rerun/expected.json';

const rerun = recorded('bugfix-rerun');
const upTo = (seq: number) => rerun.events.filter((e) => e.seq <= seq);
const TREE = '8c41e0d27a9b3f5e1c6d4a8b2e0f7c9d3a5b1e6f';
const clean: GitFacts = { handEdits: [], treeGone: false };
/** Appends lines after `events`, numbered on. */
const more = (events: readonly TakoEvent[], ...lines: Record<string, unknown>[]) =>
  [...events, ...lines.map((l, i) => ev({ seq: (events.at(-1)?.seq ?? 0) + i + 1, ...l }))];

describe('the shared fixture bugfix-rerun: fold.ts, worktree.ts, archive.ts against expected.json (api.md §30.8)', () => {
  for (const at of expected.after) {
    it(`after seq ${at.seq}: run ${at.run}, worktree ${at.worktree}, cost ${at.cost}`, () => {
      const events = upTo(at.seq);
      const run = fold(rerun.graph, events);
      expect(run.status).toBe(at.run);
      const blocks = Object.fromEntries([...run.blocks].map(([id, v]) => [
        id, { state: v.status, exec: v.exec, ...(findBlock(rerun.graph.blocks, id)?.kind === 'loop' ? { round: v.round } : {}) },
      ]));
      expect(blocks).toEqual(at.blocks);
      const cost = [...run.blocks.values()].reduce((sum, v) => sum + v.totals.cost, 0);
      expect(cost).toBeCloseTo(at.cost, 6);
      expect(foldWorktree(events)?.state).toBe(at.worktree);
      expect(foldArchived(events)).toBe(at.archived);
    });
  }
});

describe('run-rewound in the fold (api.md §30.1)', () => {
  it('keeps the earlier result and cost; clears the named blocks\' verdicts; the loop starts at round 1 again', () => {
    const before = fold(rerun.graph, upTo(30));
    const after = fold(rerun.graph, upTo(31));
    expect(after.blocks.get('fix')?.verdict).toBe(before.blocks.get('fix')?.verdict ?? null);
    expect(after.blocks.get('approve')?.verdict).toBeNull();
    expect(before.blocks.get('approve')?.verdict).toBe('rejected');
    expect(after.blocks.get('review')?.totals.cost).toBeCloseTo(0.31 + 0.27);
    expect(after.blocks.get('loop:1')?.lastRound).toBeNull();
    expect(fold(rerun.graph, upTo(32)).blocks.get('loop:1')?.round).toBe(1);
  });

  it('clears a pause: a run paused, then stopped, then run again is running', () => {
    const events = more(upTo(28), { type: 'run-paused' }, { type: 'run-stopped' }, { type: 'run-rewound', from: 'review', blocks: ['loop:1', 'review', 'qa', 'approve'], tree: TREE });
    expect(fold(rerun.graph, events).status).toBe('running');
    expect(pauseOf(events)).toBeNull();
  });

  it('a block stopped mid-work goes back to pending when named, and shows stopped no more', () => {
    const events = more(upTo(18), { type: 'run-stopped' }, { type: 'worktree-committed', commit: 'c', files: [] });
    expect(fold(rerun.graph, events).blocks.get('review')?.status).toBe('stopped');
    const again = more(events, { type: 'run-rewound', from: 'fix', blocks: ['loop:1', 'fix', 'review', 'qa', 'approve'], tree: 't' });
    expect(fold(rerun.graph, again).blocks.get('review')?.status).toBe('pending');
  });
});

describe('"has the run ended": one rule (api.md §30.1)', () => {
  const S = { type: 'run-stopped' };
  const F = { type: 'run-finished' };
  const R = { type: 'run-rewound', from: 'review', blocks: ['review'], tree: 't' };
  const C = { type: 'block-continued', block: 'fix', exec: 2, reason: 'chat' };
  it.each([
    ['stopped', [S], 'stopped'],
    ['stopped, then run again', [S, R], null],
    ['run again, then stopped', [S, R, S], 'stopped'],
    ['finished, then run again', [F, R], null],
    ['run again, then finished', [S, R, F], 'finished'],
    ['finished, then continued as a chat (E16)', [F, C], null],
    ['stopped, then a chat line: still stopped', [S, C], 'stopped'],
  ] as const)('%s', (_, lines, ending) => {
    const events = more([], ...lines);
    expect(runEnding(events)).toBe(ending);
  });

  it('the stream stays open after run-rewound and closes again once the run is quiet', () => {
    expect(quiet(upTo(30))).toBe(true);
    expect(quiet(upTo(31))).toBe(false);
  });

  it('a stage\'s cards work again after a rerun: the run is not over', () => {
    expect(execState(upTo(32), 'review', 3).working).toBe(true);
  });
});

describe('which blocks go back to pending (api.md §30.2)', () => {
  const off = switchedOff(rerun.events);
  it('bugfix from review in round 2: the loop, review, qa, approve; explain stays switched off', () => {
    expect(off).toEqual(new Set(['explain']));
    expect(rerunBlocks(rerun.graph, 'review', off)).toEqual(['loop:1', 'review', 'qa', 'approve']);
    expect(rerunBlocks(rerun.graph, 'fix', off)).toEqual(['loop:1', 'fix', 'review', 'qa', 'approve']);
    expect(rerunBlocks(rerun.graph, 'explain', new Set())).toEqual(['explain']);
  });

  //   loop:1 { a; parallel:1 { b; c }; loop:2 { d } }  then  fix (use) { fix/review }  then  gate
  const leaf = (id: string) => ({
    id, kind: 'stage', name: id, line: 1, optional: false, interactive: false,
    performer: { kind: 'agent', name: 'x', project: null }, inputs: [], task: null, when: null,
  });
  const test = { block: 'a', not: false, value: 'clean' };
  const nested = parseGraph({
    pipeline: 'nested', file: 'run.tako', line: 1, parameters: [],
    blocks: [
      { id: 'loop:1', kind: 'loop', name: null, line: 2, optional: false, until: test, max: 3, children: [
        leaf('a'),
        { id: 'parallel:1', kind: 'parallel', name: null, line: 4, optional: false, children: [leaf('b'), leaf('c')] },
        { id: 'loop:2', kind: 'loop', name: null, line: 7, optional: false, until: test, max: 2, children: [leaf('d')] },
      ] },
      { id: 'fix', kind: 'use', name: 'fix', line: 10, optional: false, pipeline: 'review', file: 'review.tako', inputs: [], when: null, children: [leaf('fix/review')] },
      { id: 'gate', kind: 'gate', name: 'gate', line: 11, optional: false, inputs: [], message: null, when: null },
    ],
  });
  it.each([
    ['in a parallel: the containers on the way up, the stage, its later sibling, everything after', 'b', ['loop:1', 'parallel:1', 'b', 'c', 'loop:2', 'd', 'fix', 'fix/review', 'gate']],
    ['a loop in a loop', 'd', ['loop:1', 'loop:2', 'd', 'fix', 'fix/review', 'gate']],
    ['in a use', 'fix/review', ['fix', 'fix/review', 'gate']],
  ])('%s', (_, stage, blocks) => {
    expect(rerunBlocks(nested, stage, new Set())).toEqual(blocks);
  });
  it('a switched-off block is left out', () => {
    expect(rerunBlocks(nested, 'a', new Set(['c', 'fix']))).toEqual(['loop:1', 'a', 'parallel:1', 'b', 'loop:2', 'd', 'gate']);
  });
});

describe('which tree is put back (api.md §30.3)', () => {
  it('the first block-started since the stage last went back to pending: round 2\'s, not round 1\'s', () => {
    expect(treeBefore(rerun.graph, upTo(30), 'review')).toBe(TREE);
    expect(treeBefore(rerun.graph, upTo(31), 'review')).toBeNull();
    expect(treeBefore(rerun.graph, rerun.events, 'review')).toBe(TREE);
  });
  it('an afresh after a failure starts again on the failed attempt\'s leftovers: its tree is not the one', () => {
    const events = more(upTo(18), { type: 'block-failed', block: 'review', exec: 2 }, { type: 'block-started', block: 'review', exec: 3, round: 2, tree: 'later' });
    expect(treeBefore(rerun.graph, events, 'review')).toBe(TREE);
  });
});

describe('E54\'s checks, in order (api.md §30.5)', () => {
  const stopped = upTo(30);
  const refusal = (events: readonly TakoEvent[], body: Record<string, unknown>, git: GitFacts = clean, graph = rerun.graph) =>
    rerunRefusal(graph, events, body, git);

  it('passes the stopped bugfix from review, and from fix', () => {
    expect(refusal(stopped, { block: 'review', text: 'Check the retry queue too.' })).toBeNull();
    expect(refusal(stopped, { block: 'fix' })).toBeNull();
  });
  it('400: not a stage of the graph, or not the shape', () => {
    expect(refusal(stopped, { block: 'approve' })).toEqual({ status: 400, error: 'approve is not a stage of bugfix.' });
    expect(refusal(stopped, { block: 'nope' })?.status).toBe(400);
    expect(refusal(stopped, { block: 'review', force: 'yes' })?.status).toBe(400);
  });
  it('409: a waiting run is stopped first', () => {
    expect(refusal(rerun.events, { block: 'review' })?.error).toBe('Run is waiting. Stop it first, then run again from a stage.');
  });
  it('409: Just Claude and imported runs have no worktree', () => {
    const solo = recorded('solo-done');
    expect(rerunRefusal(solo.graph, solo.events, { block: 'work' }, clean)?.error)
      .toBe("Run again needs the run's own worktree; this run worked in your main folder.");
  });
  it('409: a run in several repositories', () => {
    const [started, ...rest] = stopped;
    const multi = [ev({ ...started.raw, projects: { 'shop-web': '/Users/you/dev/shop-web' } }), ...rest];
    expect(refusal(multi, { block: 'review' })?.error).toBe('This run works in several repositories. Run again works only in a run with one.');
  });
  it('409: the worktree is gone, or not committed yet', () => {
    expect(refusal(more(stopped, { type: 'worktree-merged', into: 'main', onto: 'a', commit: 'b' }), { block: 'review' })?.error)
      .toBe('The worktree of this run is gone: it was merged.');
    expect(refusal(more(stopped, { type: 'worktree-discarded' }), { block: 'review' })?.error).toBe('The worktree of this run is gone: it was discarded.');
    expect(refusal(upTo(29), { block: 'review' })?.error).toBe('The worktree of this run is not committed yet. Wait for the stop to end, then run again.');
  });
  it('409: put in History by hand; restored, it passes', () => {
    const archived = more(stopped, { type: 'run-archived' });
    expect(refusal(archived, { block: 'review' })?.error).toBe('Restore it from History first.');
    expect(refusal(more(archived, { type: 'run-restored' }), { block: 'review' })).toBeNull();
  });
  it('409: the stage never started since it went back to pending, or git removed its snapshot', () => {
    const early = more(upTo(13), { type: 'run-stopped' }, { type: 'worktree-committed', commit: 'c', files: [] });
    expect(refusal(early, { block: 'qa' })?.error).toBe('The stage qa never started here. Run again from a stage that ran.');
    expect(refusal(stopped, { block: 'review' }, { handEdits: [], treeGone: true })?.error)
      .toBe('The snapshot from before review is gone (git removed it). Start a new run instead.');
  });
  it('409: a block before the stage did not finish (a chat continued, then stopped)', () => {
    const finished = more(rerun.events,
      { type: 'human-answered', block: 'approve', exec: 2, waiting: 37, choice: 'approve' },
      { type: 'block-finished', block: 'approve', exec: 2, verdict: 'approved' },
      { type: 'worktree-committed', commit: 'c1', files: [] },
      { type: 'run-finished' },
    );
    expect(refusal(finished, { block: 'review' })).toBeNull();
    const chat = more(finished, { type: 'block-continued', block: 'fix', exec: 2, reason: 'chat', turn: 2 }, { type: 'run-stopped' }, { type: 'worktree-committed', commit: 'c2', files: [] });
    expect(refusal(chat, { block: 'review' })?.error).toBe('Block fix did not finish. Run again from it, or from a stage before it.');
  });
  it('409: a gate before the stage was rejected and no loop tests it', () => {
    const leaf = (id: string) => ({
      id, kind: 'stage', name: id, line: 1, optional: false, interactive: false,
      performer: { kind: 'agent', name: 'x', project: null }, inputs: [], task: null, when: null,
    });
    const graph = parseGraph({
      pipeline: 'p', file: 'run.tako', line: 1, parameters: [],
      blocks: [leaf('a'), { id: 'g', kind: 'gate', name: 'g', line: 2, optional: false, inputs: [], message: null, when: null }, leaf('b')],
    });
    const events = more([],
      { type: 'run-started' }, { type: 'worktree-created', path: '/w', branch: 'tako/p', base: 'b', head: null, setup: [] },
      { type: 'block-started', block: 'a', exec: 1, tree: 't1' }, { type: 'block-finished', block: 'a', exec: 1 },
      { type: 'block-started', block: 'g', exec: 1 }, { type: 'block-finished', block: 'g', exec: 1, verdict: 'rejected' },
      { type: 'block-started', block: 'b', exec: 1, tree: 't2' }, { type: 'block-finished', block: 'b', exec: 1 },
      { type: 'run-stopped', reason: 'gate rejected' }, { type: 'worktree-committed', commit: 'c', files: [] },
    );
    expect(rerunRefusal(graph, events, { block: 'b' }, clean)?.error).toBe('The gate g was rejected. Run again from a stage before it.');
    expect(rerunRefusal(graph, events, { block: 'a' }, clean)).toBeNull();
  });
  it('409 with dirty_worktree for hand edits; force passes', () => {
    const git = { handEdits: ['README.md'], treeGone: false };
    expect(refusal(stopped, { block: 'review' }, git)).toEqual({
      status: 409,
      error: 'You changed files in the worktree after the run ended: README.md. They are lost if you run again. Merge to keep them, or run again anyway.',
      dirtyWorktree: ['README.md'],
    });
    expect(refusal(stopped, { block: 'review', force: true }, git)).toBeNull();
  });
});

describe('where the panel offers "Run again from here"', () => {
  const stage = (id: string) => findBlock(rerun.graph.blocks, id)!;
  it('a stage that ran, of a finished or stopped pipeline run', () => {
    expect(offersRunAgain(rerun.graph, upTo(30), stage('review'), 'stopped', false)).toBe(true);
    expect(offersRunAgain(rerun.graph, upTo(30), stage('review'), 'finished', false)).toBe(true);
  });
  it('not while it runs or waits, not on a gate or a loop, not on a stage that never ran, not on an imported run', () => {
    expect(offersRunAgain(rerun.graph, rerun.events, stage('review'), 'waiting', false)).toBe(false);
    expect(offersRunAgain(rerun.graph, upTo(30), stage('approve'), 'stopped', false)).toBe(false);
    expect(offersRunAgain(rerun.graph, upTo(30), stage('loop:1'), 'stopped', false)).toBe(false);
    expect(offersRunAgain(rerun.graph, upTo(30), stage('explain'), 'stopped', false)).toBe(false);
    expect(offersRunAgain(rerun.graph, upTo(30), stage('review'), 'stopped', true)).toBe(false);
  });
  it('not on a run in several repositories, nor on one put in History by hand; restored, it is offered again', () => {
    const [started, ...rest] = upTo(30);
    const multi = [ev({ ...started.raw, projects: { 'shop-web': '/Users/you/dev/shop-web' } }), ...rest];
    expect(offersRunAgain(rerun.graph, multi, stage('review'), 'stopped', false)).toBe(false);
    const archived = more(upTo(30), { type: 'run-archived' });
    expect(offersRunAgain(rerun.graph, archived, stage('review'), 'stopped', false)).toBe(false);
    expect(offersRunAgain(rerun.graph, more(archived, { type: 'run-restored' }), stage('review'), 'stopped', false)).toBe(true);
  });
  it('not on a run whose worktree was merged or discarded', () => {
    const merged = more(upTo(30), { type: 'worktree-merged', into: 'main', onto: 'a', commit: 'b' });
    expect(offersRunAgain(rerun.graph, merged, stage('review'), 'stopped', false)).toBe(false);
    expect(offersRunAgain(rerun.graph, more(upTo(30), { type: 'worktree-discarded' }), stage('review'), 'stopped', false)).toBe(false);
  });
  it('not on Just Claude: it works in the main folder', () => {
    const solo = recorded('solo-done');
    expect(offersRunAgain(solo.graph, solo.events, solo.graph.blocks[0], 'finished', false)).toBe(false);
  });
});

describe('E54 over HTTP (api.md §30.5)', () => {
  const P = '-Users-you-dev-shop';
  const RUNS = `/api/projects/${P}/runs`;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('POSTs block, note and force to /rerun; a 409 keeps the server\'s words and names the hand edits', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const answers = [
      json({ error: 'You changed files in the worktree after the run ended: README.md. They are lost if you run again. Merge to keep them, or run again anyway.', dirty_worktree: ['README.md'] }, 409),
      json({ seq: 31 }),
      json({ error: 'Restore it from History first.' }, 409),
    ];
    const s = liveSource(P, (url, init) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return Promise.resolve(answers.shift()!);
    });
    await expect(s.rerun('bugfix-rerun', { block: 'review', text: 'Check the retry queue too.' })).rejects.toMatchObject({ status: 409, dirtyWorktree: ['README.md'] });
    await s.rerun('bugfix-rerun', { block: 'review', text: 'Check the retry queue too.', force: true });
    await expect(s.rerun('bugfix-rerun', { block: 'review' })).rejects.toMatchObject({ status: 409, message: 'Restore it from History first.', dirtyWorktree: null });
    expect(calls).toEqual([
      { url: `${RUNS}/bugfix-rerun/rerun`, body: { block: 'review', text: 'Check the retry queue too.' } },
      { url: `${RUNS}/bugfix-rerun/rerun`, body: { block: 'review', text: 'Check the retry queue too.', force: true } },
      { url: `${RUNS}/bugfix-rerun/rerun`, body: { block: 'review' } },
    ]);
  });

  it('the stream opened again after E54 stays open past run-rewound, and closes after the next run-stopped', () => {
    const urls: string[] = [];
    const stream = {
      onmessage: null as Stream['onmessage'], onerror: null as Stream['onerror'], onopen: null as Stream['onopen'],
      readyState: 1, closed: false, close() { stream.closed = true; },
    };
    const s = liveSource(P, undefined, (url) => { urls.push(url); return stream; });
    s.follow('bugfix-rerun', 30, () => {}, () => {});
    expect(urls).toEqual([`${RUNS}/bugfix-rerun/events?after=30`]);
    const send = (line: object) => stream.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ time: 't', ...line }) }));
    send({ seq: 31, type: 'run-rewound', from: 'review', blocks: ['review'], tree: TREE });
    send({ seq: 32, type: 'block-started', block: 'review', exec: 3, tree: TREE });
    expect(stream.closed).toBe(false);
    send({ seq: 33, type: 'run-stopped' });
    expect(stream.closed).toBe(true);
  });
});

describe('the recorded server answers E54 (api.md §30.5)', () => {
  it('quick-worktree from build: run-rewound with the blocks and the tree, then build starts again as execution 2 on that tree', async () => {
    const s = fixtureSource();
    await s.rerun('quick-worktree', { block: 'build', text: '  Keep the line short.  ' });
    const { events } = await s.loadRun('quick-worktree');
    expect(events.slice(8).map((e) => e.raw)).toMatchObject([
      { seq: 9, type: 'run-rewound', from: 'build', blocks: ['build', 'check'], tree: '77e1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9', text: 'Keep the line short.' },
      { seq: 10, type: 'block-started', block: 'build', exec: 2, performer: 'claude', tree: '77e1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9' },
    ]);
    expect(events[9].raw).not.toHaveProperty('round');
    expect((await s.loadRun('quick-worktree')).state).toBe('running');
    expect(foldWorktree(events)?.state).toBe('open');
  });

  it('refuses as the server does, writing nothing: a run block, a waiting run, hand edits until force', async () => {
    const s = fixtureSource();
    const count = async (id: string) => (await s.loadRun(id)).events.length;
    await expect(s.rerun('quick-worktree', { block: 'check' })).rejects.toMatchObject({ status: 400, message: 'check is not a stage of quick.' });
    await expect(s.rerun('bugfix-tkt-1234', { block: 'review' })).rejects.toMatchObject({
      status: 409, message: 'Run is waiting. Stop it first, then run again from a stage.',
    });
    fixtureRerun.handEdits.set('quick-worktree', ['README.md']);
    try {
      await expect(s.rerun('quick-worktree', { block: 'build' })).rejects.toMatchObject({ status: 409, dirtyWorktree: ['README.md'] });
      expect(await count('quick-worktree')).toBe(8);
      await s.rerun('quick-worktree', { block: 'build', force: true });
      expect(await count('quick-worktree')).toBe(10);
      expect((await s.loadRun('quick-worktree')).events[8].raw).not.toHaveProperty('text');
    } finally {
      fixtureRerun.handEdits.clear();
    }
  });
});

describe('earlier executions stay in the history (api.md §30, history.ts)', () => {
  const groups = (id: string) => blockHistory(findBlock(rerun.graph.blocks, id)!, rerun.events, loopsAround(rerun.graph, id));
  it('review: round 1, round 2, then "run again 1, round 1" opened by the note; each with its execution', () => {
    const g = groups('review');
    expect(g.map((x) => [x.label, x.exec])).toEqual([['round 1', 1], ['round 2', 2], ['run again 1, round 1', 3]]);
    expect(g[2].lines.map((l) => l.text)).toEqual([
      'you ran it again from here: Check the retry queue too, not only ReminderJob.', 'started · /code-review', 'finished: pass · 1m 47s · $0.29',
    ]);
  });
  it('a block after it: "run again 1", no note; a block before it keeps its rounds only', () => {
    expect(groups('approve').map((x) => x.label)).toEqual(['attempt 1', 'run again 1']);
    expect(groups('qa').map((x) => x.label)).toEqual(['round 1', 'round 2', 'run again 1, round 1']);
    expect(groups('fix').map((x) => x.label)).toEqual(['round 1', 'round 2']);
  });
});

describe('which refusals clear by themselves', () => {
  it('the server\'s code decides: busy yes, any other code no, whatever the words', async () => {
    const { clearsByItself } = await import('./rerun');
    expect(clearsByItself('busy', 'Another process holds the run.')).toBe(true);
    expect(clearsByItself('busy', 'Some new words.')).toBe(true);
    expect(clearsByItself('gone', 'The worktree of this run is not committed yet.')).toBe(false);
  });
  it('a server without the code: a held lock and a stop still ending by their words; the others no', async () => {
    const { clearsByItself } = await import('./rerun');
    expect(clearsByItself(null, 'Another process holds runner.lock (a tako run in a terminal).')).toBe(true);
    expect(clearsByItself(null, 'The worktree of this run is not committed yet. Wait for the stop to end, then run again.')).toBe(true);
    expect(clearsByItself(null, 'The snapshot from before review is gone (git removed it). Start a new run instead.')).toBe(false);
    expect(clearsByItself(null, 'Restore it from History first.')).toBe(false);
    expect(clearsByItself(null, 'This run works in several repositories. Run again works only in a run with one.')).toBe(false);
  });
  it('the recorded server sends code busy for a stop still ending, as the server does; over HTTP the code is read', async () => {
    expect(rerunRefusal(rerun.graph, upTo(29), { block: 'review' }, clean)?.code).toBe('busy');
    expect(rerunRefusal(rerun.graph, more(upTo(30), { type: 'worktree-discarded' }), { block: 'review' }, clean)?.code).toBeUndefined();
    const s = liveSource('p', () => Promise.resolve(new Response(JSON.stringify({ error: 'Another process holds the run.', code: 'busy' }), {
      status: 409, headers: { 'Content-Type': 'application/json' },
    })));
    await expect(s.rerun('r', { block: 'review' })).rejects.toMatchObject({ status: 409, code: 'busy' });
  });
});
