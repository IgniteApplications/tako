import { describe, expect, it } from 'vitest';
import type { LiveMessage, TakoEvent } from './contract';
import { parseEvent } from './parse';
import { Refused, Stale, SERVER_DOWN, connect, connectTimeout, liveServer, liveSource, type Stream } from './data';
import { fixtureServer, fixtureSource } from './fixtureSource';
import { quiet } from './worktree';
import { needsYou } from './status';
import allRunsJson from '../fixtures/all-runs.json';
import workingText from '../fixtures/quit/working.json?raw';
import stoppingText from '../fixtures/quit/stopping.json?raw';
import spendWeek from '../fixtures/spend/week.json';

const P = '-Users-me-shop';
const RUNS = `/api/projects/${P}/runs`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('fixtureSource', () => {
  it('lists the recorded runs and loads one with its graph, events and run.tako', async () => {
    const s = fixtureSource();
    // E1's order (api.md §15.2): needs you (a gate, a result to merge), then ready, then the rest (a chat on "your turn").
    // The runs in History are left out and counted (api.md §17.3).
    const list = await s.listRuns();
    expect(list.runs.map((r) => r.id)).toEqual([
      'bugfix-tkt-1234', 'bugfix-rerun', 'budget-paused', 'quick-worktree', 'bugfix-tkt-1288', 'bugfix-tkt-1300', '2026-11-25-rate-limiter', 'solo-chat',
      '2026-11-24-rate-limiter-imported',
    ]);
    expect(list.archived).toBe(5);
    expect(list.runs.every((r) => r.archived === null)).toBe(true);
    const run = await s.loadRun('bugfix-tkt-1234');
    expect(run.graph?.pipeline).toBe('bugfix');
    expect(run.events).toHaveLength(22);
    expect(run.source.split('\n')[17]).toContain('gate approve');
    expect(run.start?.values.find((v) => v.name === 'builder')?.value).toBe('backend-engineer');
  });

  it('answers a gate as the server and runner would: human-answered, the gate finished with its verdict, the run finished', async () => {
    const s = fixtureSource();
    const seen: TakoEvent[] = [];
    s.follow('bugfix-tkt-1234', 22, (e) => seen.push(e), () => {});
    await s.answer('bugfix-tkt-1234', { waiting: 22, choice: 'approve' });
    expect(seen.map((e) => [e.seq, e.type])).toEqual([[23, 'human-answered'], [24, 'block-finished'], [25, 'run-finished']]);
    expect(seen[0]).toMatchObject({ type: 'human-answered', block: 'approve', waiting: 22, choice: 'approve' });
    expect(seen[1]).toMatchObject({ block: 'approve', exec: 1, verdict: 'approved' });
    await expect(s.answer('bugfix-tkt-1234', { waiting: 22, choice: 'reject' })).rejects.toThrow('no longer waiting');
  });

  it('a rejected gate finishes as rejected, and the run stops: no loop around it tests it (runner.md R1)', async () => {
    const s = fixtureSource();
    const seen: TakoEvent[] = [];
    s.follow('bugfix-tkt-1234', 22, (e) => seen.push(e), () => {});
    await s.answer('bugfix-tkt-1234', { waiting: 22, choice: 'reject', text: 'Wrong file.' });
    expect(seen.map((e) => e.type)).toEqual(['human-answered', 'block-finished', 'run-stopped']);
    expect(seen[1]).toMatchObject({ type: 'block-finished', block: 'approve', verdict: 'rejected' });
    expect(seen[2].raw).toMatchObject({ reason: 'gate rejected' });
    expect((await s.listRuns()).runs.find((r) => r.id === 'bugfix-tkt-1234')?.state).toBe('stopped');
  });

  it('reads a recorded output and diff (E9, E10), and null for a result that is not there', async () => {
    const s = fixtureSource();
    expect(await s.blockFile('bugfix-tkt-1234', 'fix', 2, 'diff')).toMatch(/^diff --git/);
    expect(await s.blockFile('bugfix-tkt-1234', 'qa', 2, 'output')).toContain('clean');
    expect(await s.blockFile('bugfix-tkt-1234', 'qa', 2, 'diff')).toBeNull();
  });

  it('starts a ready run as the server would: run-started with the values, block-skipped per switch, its worktree; then E2 shows the values', async () => {
    const s = fixtureSource();
    expect((await s.loadRun('bugfix-tkt-1288')).state).toBe('ready');
    const seen: TakoEvent[] = [];
    s.follow('bugfix-tkt-1288', 0, (e) => seen.push(e), () => {});
    await s.start('bugfix-tkt-1288', { parameters: { ticket: 'TKT-1288', context: 'c', builder: 'qa-engineer' }, skipped: ['explain'] });
    expect(seen.map((e) => [e.seq, e.type])).toEqual([[1, 'run-started'], [2, 'block-skipped'], [3, 'worktree-created']]);
    expect(seen[2]).toMatchObject({ branch: 'tako/bugfix-tkt-1288' });
    expect(seen[0].raw).toMatchObject({ pipeline: 'bugfix', parameters: { builder: 'qa-engineer' }, skipped: ['explain'], conductor: 'tako' });
    expect(seen[1]).toMatchObject({ block: 'explain', reason: 'switched off' });
    const run = await s.loadRun('bugfix-tkt-1288');
    expect(run.state).toBe('running');
    expect(run.start?.values.find((v) => v.name === 'builder')).toMatchObject({ value: 'qa-engineer', kind: 'name', line: 5 });
    await expect(s.start('bugfix-tkt-1288', { parameters: {}, skipped: [] })).rejects.toThrow('Run is already running.');
  });

  it('refuses to start without a parameter that has no default, in the words of check C12', async () => {
    await expect(fixtureSource().start('bugfix-tkt-1288', { parameters: { ticket: 't', builder: 'b' }, skipped: [] }))
      .rejects.toThrow('the parameter "context" has no default and is not given');
  });

  it('pauses, resumes and stops as the server would: one event each, refused when the state does not allow it', async () => {
    const s = fixtureSource();
    const seen: TakoEvent[] = [];
    s.follow('bugfix-tkt-1234', 22, (e) => seen.push(e), () => {});
    await s.control('bugfix-tkt-1234', 'pause');
    await expect(s.control('bugfix-tkt-1234', 'pause')).rejects.toThrow('Run is paused; pause needs a run that is running or waiting.');
    await s.control('bugfix-tkt-1234', 'resume');
    await s.control('bugfix-tkt-1234', 'stop');
    await expect(s.control('bugfix-tkt-1234', 'stop')).rejects.toThrow('Run is stopped;');
    expect(seen.map((e) => e.type)).toEqual(['run-paused', 'run-resumed', 'run-stopped']);
  });

  it('E20 to E22 as the server answers them: 404 without a worktree, refused (409) unless the result is committed; merged, then removed', async () => {
    const s = fixtureSource();
    // bugfix-tkt-1234 was recorded before worktrees: it has none (api.md §19.12, 404).
    await expect(s.mergeCheck('bugfix-tkt-1234')).rejects.toMatchObject({ status: 404 });
    await expect(s.discard('bugfix-tkt-1234')).rejects.toMatchObject({ status: 404, message: 'Run bugfix-tkt-1234 has no worktree; it worked in the main folder.' });
    expect(await s.runDiff('bugfix-tkt-1234')).toBeNull();
    expect(await s.runDiff('quick-worktree')).toContain('diff --git a/README.md b/README.md');
    expect((await s.mergeCheck('quick-worktree')).can).toBe(true);
    await s.merge('quick-worktree');
    const run = await s.loadRun('quick-worktree');
    expect(run.events.slice(-2).map((e) => e.raw)).toMatchObject([
      { seq: 9, type: 'worktree-merged', into: 'main', onto: 'd41f0c3a6e2b8f1d4c7a9e0b3f5d2c8a1e6b4f7d', commit: '0b6e95d17c3a2f8e4d1b6c9a0e5f3d7b2c8a4e1f' },
      { seq: 10, type: 'worktree-removed' },
    ]);
    // Merged: nothing is left to do, so it is in History by itself (api.md §17.1), with its worktree as it is now.
    expect((await s.listRuns()).runs.find((r) => r.id === 'quick-worktree')).toBeUndefined();
    const gone = (await s.listArchived()).runs.find((r) => r.id === 'quick-worktree');
    expect(gone?.worktrees).toEqual([{ project: null, branch: 'tako/quick-worktree', state: 'merged', files: ['README.md'] }]);
    expect(gone?.archived).toEqual({ at: run.events.at(-1)?.time, by: 'auto' });
    await expect(s.merge('quick-worktree')).rejects.toMatchObject({ status: 409 });
  });

  it('refuses a choice the wait does not offer', async () => {
    await expect(fixtureSource().answer('bugfix-tkt-1234', { waiting: 22, choice: 'skip' })).rejects.toThrow('not a choice');
  });

  it('E1 ?archived=1: only the runs in History, newest first, each with its archived (api.md §17.3)', async () => {
    const list = await fixtureSource().listArchived();
    expect(list.runs.map((r) => [r.id, r.archived?.by])).toEqual([
      ['bugfix-tkt-1280', 'user'], ['bugfix-tkt-1295', 'user'], ['quick-readme-typo', 'auto'], ['quick-merged', 'auto'], ['solo-done', 'auto'],
    ]);
    expect(list.runs.map((r) => r.state)).toEqual(['ready', 'stopped', 'finished', 'finished', 'finished']);
  });

  it('E31 archive and restore as the server answers them: the refusals of §17.2, then one event each', async () => {
    const s = fixtureSource();
    await expect(s.archive('bugfix-tkt-1234')).rejects.toMatchObject({ status: 409, message: 'Run bugfix-tkt-1234 is still waiting. Stop it first.' });
    await expect(s.archive('quick-worktree')).rejects.toMatchObject({
      status: 409, message: 'Run quick-worktree has a result to merge. Merge or discard it — either sends it to History.',
    });
    await expect(s.archive('quick-readme-typo')).rejects.toMatchObject({ status: 409, message: 'Run quick-readme-typo is already in History.' });
    await expect(s.restore('bugfix-tkt-1288')).rejects.toMatchObject({ status: 409, message: 'Run bugfix-tkt-1288 is not in History.' });

    await s.archive('bugfix-tkt-1288');
    expect((await s.loadRun('bugfix-tkt-1288')).events.map((e) => e.type)).toEqual(['run-archived']);
    expect((await s.loadRun('bugfix-tkt-1288')).state).toBe('ready'); // still ready
    expect((await s.listRuns()).runs.some((r) => r.id === 'bugfix-tkt-1288')).toBe(false);
    expect((await s.listRuns()).archived).toBe(6);
    await expect(s.start('bugfix-tkt-1288', { parameters: {}, skipped: [] }))
      .rejects.toMatchObject({ status: 409, message: 'Run bugfix-tkt-1288 is in History. Restore it first.' });

    // A run whose run.tako does not parse is archived too: E31 writes only its log.
    await s.archive('bugfix-tkt-1300');
    expect((await s.loadRun('bugfix-tkt-1300')).archived?.by).toBe('user');

    // Restoring a run in History by itself writes run-restored too; it stays in the list from then on.
    await s.restore('quick-readme-typo');
    expect((await s.loadRun('quick-readme-typo')).events.at(-1)?.type).toBe('run-restored');
    expect((await s.listRuns()).runs.find((r) => r.id === 'quick-readme-typo')?.archived).toBeNull();
  });

  it('E33 never lists a run in History: a gate approved in the main tree ends the run, which leaves E1 and E33 by itself', async () => {
    const server = fixtureServer();
    const s = server.runs('-Users-you-dev-Tako');
    const waiting = async () => (await server.allRuns()).projects.flatMap((p) => p.runs.filter(needsYou).map((r) => r.id));
    expect(await waiting()).toContain('bugfix-tkt-1234');
    await s.answer('bugfix-tkt-1234', { waiting: 22, choice: 'approve' });
    expect(await waiting()).not.toContain('bugfix-tkt-1234');
    expect((await s.listArchived()).runs.map((r) => r.id)).toContain('bugfix-tkt-1234');
    const inHistory = new Set((await s.listArchived()).runs.map((r) => r.id));
    expect((await waiting()).filter((id) => inHistory.has(id))).toEqual([]);
  });
});

describe('connect', () => {
  it('falls back to the fixtures when no backend answers', async () => {
    const s = await connect(() => Promise.reject(new TypeError('connection refused')));
    expect(s.kind).toBe('fixtures');
  });

  it('falls back to the fixtures when the dev proxy finds no backend', async () => {
    const s = await connect(() => Promise.resolve(new Response('proxy error', { status: 502 })));
    expect(s.kind).toBe('fixtures');
  });

  it('in production says the server is not reachable instead of using the fixtures', async () => {
    await expect(connect(() => Promise.reject(new TypeError('connection refused')), false)).rejects.toThrow(SERVER_DOWN);
    await expect(connect(() => Promise.resolve(new Response('proxy error', { status: 502 })), false)).rejects.toThrow(SERVER_DOWN);
  });

  it('waits 1.5 s for the server in development, 10 s in production', () => {
    expect(connectTimeout(true)).toBe(1500);
    expect(connectTimeout(false)).toBe(10_000);
  });

  it('uses the live API when /api/projects answers', async () => {
    const s = await connect(() => Promise.resolve(json({ projects: [] })));
    expect(s.kind).toBe('live');
  });
});

/** An EventSource stand-in the test drives by hand. */
function fakeStream() {
  const stream = {
    onmessage: null as Stream['onmessage'], onerror: null as Stream['onerror'], onopen: null as Stream['onopen'],
    readyState: 1, closed: false, close() { stream.closed = true; },
  };
  return stream;
}

describe('liveSource', () => {
  it('follows from the last seq it has and closes after run-finished', () => {
    const urls: string[] = [];
    const stream = fakeStream();
    const s = liveSource(P, undefined, (url) => { urls.push(url); return stream; });
    const seen: TakoEvent[] = [];
    s.follow('quick-readme-typo', 5, (e) => seen.push(e), () => {});
    expect(urls).toEqual([`${RUNS}/quick-readme-typo/events?after=5`]);
    stream.onmessage?.(new MessageEvent('message', {
      data: '{"seq":6,"time":"2026-11-25T08:43:18+01:00","type":"run-finished","duration":187,"cost":0.38}',
    }));
    expect(seen.map((e) => e.type)).toEqual(['run-finished']);
    expect(stream.closed).toBe(true);
  });

  it('POSTs E4 with the values and switches as JSON, and reports the server refusal', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const s = liveSource(P, (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(json({ error: 'Run is already running.' }, 409));
    });
    await expect(s.start('bugfix-tkt-1288', { parameters: { ticket: 'TKT-1288' }, skipped: ['explain'] })).rejects.toThrow('Run is already running.');
    expect(calls[0].url).toBe(`${RUNS}/bugfix-tkt-1288/start`);
    expect(calls[0].init?.method).toBe('POST');
    expect(new Headers(calls[0].init?.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ parameters: { ticket: 'TKT-1288' }, skipped: ['explain'] });
  });

  it('POSTs E5 as JSON and reports the server refusal', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const s = liveSource(P, (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(json({ error: 'Block approve is no longer waiting.' }, 409));
    });
    await expect(s.answer('bugfix-tkt-1234', { waiting: 22, choice: 'approve' })).rejects.toThrow('no longer waiting');
    expect(calls[0].url).toBe(`${RUNS}/bugfix-tkt-1234/answer`);
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.body).toBe('{"waiting":22,"choice":"approve"}');
  });

  it('POSTs E6 to E8 with an empty body and reports the server refusal', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const s = liveSource(P, (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(url.endsWith('/stop') ? json({ seq: 23 }) : json({ error: 'Run is paused; pause needs a run that is running or waiting.' }, 409));
    });
    await s.control('bugfix-tkt-1234', 'stop');
    await expect(s.control('bugfix-tkt-1234', 'pause')).rejects.toThrow('Run is paused; pause needs a run that is running or waiting.');
    expect(calls.map((c) => [c.url, c.init?.method, c.init?.body])).toEqual([
      [`${RUNS}/bugfix-tkt-1234/stop`, 'POST', '{}'],
      [`${RUNS}/bugfix-tkt-1234/pause`, 'POST', '{}'],
    ]);
  });

  it('reads E9 and E10 with the block id percent-encoded; 404 means there is none', async () => {
    const urls: string[] = [];
    const s = liveSource(P, (url) => {
      urls.push(url);
      return Promise.resolve(url.endsWith('/diff')
        ? new Response('diff --git a/x b/x', { status: 200, headers: { 'Content-Type': 'text/plain' } })
        : json({ error: 'Block fix/review has no output for execution 1.' }, 404));
    });
    expect(await s.blockFile('bugfix-tkt-1234', 'fix/review', 1, 'diff')).toBe('diff --git a/x b/x');
    expect(await s.blockFile('bugfix-tkt-1234', 'fix/review', 1, 'output')).toBeNull();
    expect(urls).toEqual([
      `${RUNS}/bugfix-tkt-1234/blocks/fix%2Freview/1/diff`,
      `${RUNS}/bugfix-tkt-1234/blocks/fix%2Freview/1/output`,
    ]);
  });

  it('with a worktree, the stream stays open after run-stopped until worktree-committed (api.md §3)', () => {
    const stream = fakeStream();
    const s = liveSource(P, undefined, () => stream);
    const held: TakoEvent[] = [];
    s.follow('r', 2, (e) => held.push(e), () => {}, () => quiet(held));
    const send = (line: object) => stream.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ time: 't', ...line }) }));
    // What came before `after`: run-started and worktree-created, as E2 returned them.
    held.push(
      ...[{ seq: 1, type: 'run-started' }, { seq: 2, type: 'worktree-created', path: '/p', branch: 'tako/r', base: 'b', head: null, setup: [] }]
        .map((l) => parseEvent({ time: 't', ...l })),
    );
    send({ seq: 3, type: 'run-stopped' });
    expect(stream.closed).toBe(false);
    send({ seq: 4, type: 'worktree-committed', commit: 'c', files: [] });
    expect(stream.closed).toBe(true);
  });

  it('E22 refused with dirty_worktree names the files; `force` goes only when asked for', async () => {
    const bodies: unknown[] = [];
    const s = liveSource(P, (_url, init) => {
      bodies.push(init?.body);
      return Promise.resolve(bodies.length === 1
        ? json({ error: 'The worktree has changes made by hand: a.md.', dirty_worktree: ['a.md'] }, 409)
        : json({ seq: 9 }));
    });
    await expect(s.discard('r')).rejects.toMatchObject({ status: 409, dirtyWorktree: ['a.md'] });
    await s.discard('r', true);
    expect(bodies).toEqual(['{}', '{"force":true}']);
  });

  it('reads E19 and E20, POSTs E21 and E22 with an empty body; refused, the server\'s words', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const s = liveSource(P, (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/diff')) return Promise.resolve(json({ error: 'Run r has no result yet.' }, 404));
      if (init?.method !== 'POST') return Promise.resolve(json({ into: 'main', conflicts: ['README.md'], dirty: [], run: null, applied: false, can: false }));
      return Promise.resolve(url.endsWith('/discard')
        ? json({ seq: 9 })
        : json({ error: "The run's change conflicts with main in: README.md.", conflicts: ['README.md'] }, 409));
    });
    expect(await s.runDiff('r')).toBeNull();
    expect(await s.mergeCheck('r')).toEqual({ into: 'main', busyGit: null, conflicts: ['README.md'], dirty: [], run: null, applied: false, can: false, runProject: null });
    await expect(s.merge('r')).rejects.toMatchObject({ status: 409, message: "The run's change conflicts with main in: README.md." });
    await s.discard('r');
    expect(calls.map((c) => [c.url, c.init?.method ?? 'GET', c.init?.body])).toEqual([
      [`${RUNS}/r/diff`, 'GET', undefined],
      [`${RUNS}/r/merge`, 'GET', undefined],
      [`${RUNS}/r/merge`, 'POST', '{}'],
      [`${RUNS}/r/discard`, 'POST', '{}'],
    ]);
  });

  it('a garbage line stops the stream and says so, instead of dropping the event and leaving a gap', () => {
    const stream = fakeStream();
    const s = liveSource(P, undefined, () => stream);
    const seen: TakoEvent[] = [];
    const problems: (string | null)[] = [];
    s.follow('bugfix-tkt-1234', 22, (e) => seen.push(e), (p) => problems.push(p));
    expect(() => stream.onmessage?.(new MessageEvent('message', { data: '{"seq":23,"time":"2026-11-25T10:0' }))).not.toThrow();
    expect(seen).toEqual([]);
    expect(stream.closed).toBe(true);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^Live updates stopped/);
  });

  it('a dropped connection is reported while EventSource reconnects, and cleared when it is back', () => {
    const stream = fakeStream();
    const s = liveSource(P, undefined, () => stream);
    const problems: (string | null)[] = [];
    s.follow('bugfix-tkt-1234', 22, () => {}, (p) => problems.push(p));
    stream.readyState = 0; // CONNECTING: the browser retries with Last-Event-ID
    stream.onerror?.(new Event('error'));
    stream.readyState = 1;
    stream.onopen?.(new Event('open'));
    stream.readyState = 2; // CLOSED: the browser gave up
    stream.onerror?.(new Event('error'));
    expect(problems.map((p) => p?.split(':')[0] ?? null)).toEqual([
      'Lost the live connection to the server', null, 'Live updates stopped',
    ]);
  });
});

describe('liveServer', () => {
  it('lists projects, reads templates and posts a new run under the project; a 409 keeps its status', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const s = liveServer((url, init) => {
      calls.push({ url, init });
      if (url === '/api/projects') return Promise.resolve(json({ projects: [{ id: P, name: 'shop', path: '/Users/me/shop', source: 'claude', used: null }] }));
      if (url.endsWith('/templates')) return Promise.resolve(json({ templates: [], agents: ['claude'] }));
      return Promise.resolve(json({ error: 'shop already has a running run: r1. Wait, pause or stop it first.', run: 'r1' }, 409));
    });
    expect((await s.listProjects()).map((p) => p.name)).toEqual(['shop']);
    expect((await s.templates(P)).agents).toEqual(['claude']);
    const refused = await s.createRun(P, { template: 'solo', parameters: { task: 'x' }, skipped: [] }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(Refused);
    expect(refused).toMatchObject({ status: 409, run: 'r1', message: 'shop already has a running run: r1. Wait, pause or stop it first.' });
    expect(calls.map((c) => [c.url, c.init?.method ?? 'GET'])).toEqual([
      ['/api/projects', 'GET'], [`/api/projects/${P}/templates`, 'GET'], [`/api/projects/${P}/runs`, 'POST'],
    ]);
    expect(s.runs(P)).toBe(s.runs(P));
  });

  it('a GET refused with a body that is not JSON (a proxy\'s 502) says "Error <status>: <statusText>"', async () => {
    const s = liveServer(() => Promise.resolve(new Response('<html>Bad Gateway</html>', { status: 502, statusText: 'Bad Gateway', headers: { 'Content-Type': 'text/html' } })));
    const refused = await s.spend('week').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(Refused);
    expect(refused).toMatchObject({ status: 502, message: 'Error 502: Bad Gateway' });
  });

  it('E74: GET /api/spend with the range, read at the edge; a 400 in the server\'s words (api.md §43.6)', async () => {
    const urls: string[] = [];
    const s = liveServer((url) => {
      urls.push(url);
      return Promise.resolve(url.endsWith('=year') ? json({ error: 'range: one of week, today, 30d, all.' }, 400) : json(spendWeek));
    });
    expect((await s.spend('week')).tako.cost).toBe(33.2);
    const refused = await s.spend('year' as 'week').catch((e: unknown) => e);
    expect(refused).toMatchObject({ status: 400, message: 'range: one of week, today, 30d, all.' });
    expect(urls).toEqual(['/api/spend?range=week', '/api/spend?range=year']);
  });

  it('E56: a space goes as %20 and a + as %2B, unicode as UTF-8 (api.md §35.2)', async () => {
    const urls: string[] = [];
    const s = liveServer((url) => {
      urls.push(url);
      return Promise.resolve(json({ path: '/Users/you/My Repos', more: false, folders: [] }));
    });
    await s.folders({ path: '~/My Repos', prefix: 'c++ é', repos: true });
    expect(urls).toEqual(['/api/folders?path=%7E%2FMy%20Repos&prefix=c%2B%2B%20%C3%A9&repos=1']);
  });

  it('E33: one GET /api/all-runs, read as the recorded answer (api.md §18.1)', async () => {
    const urls: string[] = [];
    const s = liveServer((url) => {
      urls.push(url);
      return Promise.resolve(json(allRunsJson));
    });
    expect((await s.allRuns()).projects.map((p) => [p.name, p.runs.length])).toEqual([['Tako', 2], ['blog', 2], ['shop', 0]]);
    expect(urls).toEqual(['/api/all-runs']);
  });

  it('E35: POST /api/usage/refresh with `{}` as JSON (api.md §20, §37.4); a 409 or 500 throws the server\'s words', async () => {
    const calls: [string, string | undefined, unknown][] = [];
    const answers = [
      json({ usage: { five_hour: { used: 0.44, resets_at: null }, seven_day: null, seen_at: 't' } }),
      json({ error: 'A usage refresh is already running. Wait for it to finish.' }, 409),
      json({ error: 'Claude Code not found ("claude"). Install it, or start Tako with --claude.' }, 500),
    ];
    const s = liveServer((url, init) => {
      calls.push([url, init?.method, init?.body]);
      return Promise.resolve(answers.shift()!);
    });
    expect(await s.refreshUsage()).toEqual({ fiveHour: { used: 0.44, resetsAt: null }, sevenDay: null, seenAt: 't', pace: null });
    await expect(s.refreshUsage()).rejects.toMatchObject({ status: 409, message: 'A usage refresh is already running. Wait for it to finish.' });
    await expect(s.refreshUsage()).rejects.toMatchObject({ status: 500, message: expect.stringContaining('Claude Code not found') });
    expect(calls).toEqual([0, 1, 2].map(() => ['/api/usage/refresh', 'POST', '{}']));
  });

  it('E35 poll: `{"max_age": 300}` as JSON (api.md §31.2); E55: POST /api/usage/daily-budget, a 400 throws the server\'s words', async () => {
    const calls: [string, unknown][] = [];
    const signals: (AbortSignal | null | undefined)[] = [];
    const answers = [
      json({ usage: { five_hour: null, seven_day: null, seen_at: 't' }, refreshed: false, why: 'fresh' }),
      json({ daily_budget: { days: ['mon', 'sat'], mode: 'pause' } }),
      json({ error: 'mode: one of warn, pause, off.' }, 400),
    ];
    const s = liveServer((url, init) => {
      calls.push([url, init?.body]);
      signals.push(init?.signal);
      return Promise.resolve(answers.shift()!);
    });
    expect(await s.refreshUsage(300)).toEqual({ fiveHour: null, sevenDay: null, seenAt: 't', pace: null });
    // A poll gives up after one turn: a hung one never blocks the next.
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(await s.saveDailyBudget({ days: ['mon', 'sat'], mode: 'pause' })).toEqual({ days: ['mon', 'sat'], mode: 'pause' });
    await expect(s.saveDailyBudget({ days: ['mon'], mode: 'warn' })).rejects.toMatchObject({ status: 400, message: 'mode: one of warn, pause, off.' });
    expect(calls).toEqual([
      ['/api/usage/refresh', '{"max_age":300}'],
      ['/api/usage/daily-budget', '{"days":["mon","sat"],"mode":"pause"}'],
      ['/api/usage/daily-budget', '{"days":["mon"],"mode":"warn"}'],
    ]);
  });

  it('frameworks: E24, E15 with ?framework=, and E23 (a 400 keeps the server\'s words)', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const project = { id: P, name: 'shop', path: '/Users/me/shop', source: 'claude', used: null, framework: 'default' };
    const s = liveServer((url, init) => {
      calls.push({ url, init });
      if (url === '/api/frameworks') return Promise.resolve(json({ frameworks: [] }));
      if (url.includes('/templates')) return Promise.resolve(json({ templates: [], agents: ['claude'] }));
      const body: unknown = JSON.parse(String(init?.body));
      if (typeof body === 'object' && body !== null && 'framework' in body && body.framework === 'ful') {
        return Promise.resolve(json({ error: 'There is no framework "ful".' }, 400));
      }
      return Promise.resolve(json({ project }));
    });
    expect(await s.frameworks()).toEqual([]);
    await s.templates(P, 'default');
    expect((await s.setFramework(P, 'default')).framework).toBe('default');
    await expect(s.setFramework(P, 'ful')).rejects.toMatchObject({ status: 400, message: 'There is no framework "ful".' });
    expect(calls.map((c) => [c.url, c.init?.method ?? 'GET'])).toEqual([
      ['/api/frameworks', 'GET'], [`/api/projects/${P}/templates?framework=default`, 'GET'],
      [`/api/projects/${P}/framework`, 'POST'], [`/api/projects/${P}/framework`, 'POST'],
    ]);
  });

  it('E34 "Remove from list": a POST with `{}` as JSON (api.md §37.4); 409 throws the server\'s words; E13 reads `label`, else the name', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const s = liveServer((url, init) => {
      calls.push({ url, init });
      if (url === `/api/projects/${P}/hide`) return Promise.resolve(json({ hidden: P }));
      return Promise.resolve(json({ error: 'shop has runs that are running, waiting or paused (r). Stop them or let them finish, then remove it from the list.' }, 409));
    });
    await s.hideProject(P);
    await expect(s.hideProject('-Users-me-blog')).rejects.toMatchObject({ status: 409, message: expect.stringContaining('running, waiting or paused (r)') });
    expect(calls.map((c) => [c.url, c.init?.method, c.init?.body, new Headers(c.init?.headers).get('content-type')])).toEqual([
      [`/api/projects/${P}/hide`, 'POST', '{}', 'application/json'], ['/api/projects/-Users-me-blog/hide', 'POST', '{}', 'application/json'],
    ]);
  });

  it('a busy 409 carries `run_project` beside `run` (api.md §11.2); an older server leaves it null', async () => {
    const busy = { error: "Claude is working in shop-web's main tree (r). Wait for its turn to end, or press Stop.", run: 'r' };
    let answer: unknown = { ...busy, run_project: '-Users-me-shop-web' };
    const s = liveServer(() => Promise.resolve(json(answer, 409)));
    await expect(s.createRun(P, { template: 'solo', parameters: { task: 't' }, skipped: [] }))
      .rejects.toMatchObject({ status: 409, run: 'r', runProject: '-Users-me-shop-web' });
    answer = busy;
    await expect(s.createRun(P, { template: 'solo', parameters: { task: 't' }, skipped: [] })).rejects.toMatchObject({ run: 'r', runProject: null });
  });

  it('follows a stage\'s live text from `after`, numbered by the SSE id', () => {
    const urls: string[] = [];
    const stream = fakeStream();
    const s = liveServer(undefined, (url) => { urls.push(url); return stream; });
    const seen: LiveMessage[] = [];
    s.runs(P).liveText('bugfix-tkt-1234', 'fix/review', 2, 5, (m) => seen.push(m));
    expect(urls).toEqual([`${RUNS}/bugfix-tkt-1234/blocks/fix%2Freview/2/live?after=5`]);
    stream.onmessage?.(new MessageEvent('message', { data: '{"parts":[{"text":"I\'ll fix the handler."},{"tool":"Edit"}]}', lastEventId: '17' }));
    expect(seen).toEqual([{ id: 17, parts: [{ text: "I'll fix the handler." }, { tool: 'Edit' }] }]);
  });

  it('a chat\'s live text: deltas, turns and what each tool is about', () => {
    const stream = fakeStream();
    const s = liveServer(undefined, () => stream);
    const seen: LiveMessage[] = [];
    s.runs(P).liveText('solo-chat', 'work', 1, 0, (m) => seen.push(m));
    stream.onmessage?.(new MessageEvent('message', { data: '{"delta":"All 12 ","turn":2}', lastEventId: '60' }));
    stream.onmessage?.(new MessageEvent('message', { data: '{"parts":[{"tool":"Bash","about":"npm test"}],"turn":2}', lastEventId: '61' }));
    expect(seen).toEqual([{ id: 60, turn: 2, delta: 'All 12 ' }, { id: 61, turn: 2, parts: [{ tool: 'Bash', about: 'npm test' }] }]);
  });

  it('POSTs E16 and E17 to the block, reads a turn\'s diff with ?turn=, and names E18 for an attachment', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const s = liveSource(P, (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(url.includes('/diff')
        ? new Response('', { status: 200, headers: { 'Content-Type': 'text/plain' } })
        : json({ seq: 31 }));
    });
    await s.chat('bugfix-tkt-1234', 'fix/review', { text: 'Also rename it.', mode: 'acceptEdits' });
    await s.interrupt('solo-chat', 'work');
    await s.blockFile('solo-chat', 'work', 1, 'diff', 2);
    // A multi-repo chat's other tree (api.md §19.6): ?project=<handle>, a turn's or the whole execution's.
    await s.blockFile('solo-chat', 'work', 1, 'diff', 2, 'shop-web');
    await s.blockFile('solo-chat', 'work', 1, 'diff', undefined, 'shop-web');
    expect(calls.map((c) => [c.url, c.init?.method ?? 'GET', c.init?.body])).toEqual([
      [`${RUNS}/bugfix-tkt-1234/blocks/fix%2Freview/chat`, 'POST', '{"text":"Also rename it.","mode":"acceptEdits"}'],
      [`${RUNS}/solo-chat/blocks/work/interrupt`, 'POST', '{}'],
      [`${RUNS}/solo-chat/blocks/work/1/diff?turn=2`, 'GET', undefined],
      [`${RUNS}/solo-chat/blocks/work/1/diff?turn=2&project=shop-web`, 'GET', undefined],
      [`${RUNS}/solo-chat/blocks/work/1/diff?project=shop-web`, 'GET', undefined],
    ]);
    expect(s.attachmentUrl('solo-chat', '1-login error.png')).toBe(`${RUNS}/solo-chat/attachments/1-login%20error.png`);
  });
});

describe('History over HTTP (api.md §17)', () => {
  it('E1 counts History and ?archived=1 lists it; E31 POSTs archive and restore; a refusal keeps the server\'s words', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const s = liveSource(P, (url, init) => {
      calls.push({ url, init });
      if (url === RUNS) return Promise.resolve(json({ runs: [], archived: 3 }));
      if (url === `${RUNS}?archived=1`) {
        return Promise.resolve(json({ runs: [{
          id: 'r1', pipeline: 'quick', state: 'finished', waits: [], started: null, updated: null, cost: 0.2, problems: 0, imported: null,
          worktree: { branch: 'tako/r1', state: 'merged', files: [] }, archived: { at: '2026-11-27T09:30:12+01:00', by: 'auto' },
        }] }));
      }
      if (url.endsWith('/r2/archive')) return Promise.resolve(json({ error: 'Run r2 has a result to merge. Merge or discard it — either sends it to History.', result: true }, 409));
      return Promise.resolve(json({ seq: 9 }));
    });
    expect((await s.listRuns()).archived).toBe(3);
    expect((await s.listArchived()).runs[0].archived).toEqual({ at: '2026-11-27T09:30:12+01:00', by: 'auto' });
    await s.archive('r1');
    await s.restore('r1');
    await expect(s.archive('r2')).rejects.toMatchObject({ status: 409, message: 'Run r2 has a result to merge. Merge or discard it — either sends it to History.' });
    expect(calls.map((c) => [c.url, c.init?.method ?? 'GET', c.init?.body])).toEqual([
      [RUNS, 'GET', undefined], [`${RUNS}?archived=1`, 'GET', undefined],
      [`${RUNS}/r1/archive`, 'POST', '{}'], [`${RUNS}/r1/restore`, 'POST', '{}'], [`${RUNS}/r2/archive`, 'POST', '{}'],
    ]);
  });

  it('E15 gains archived; E32 POSTs archive by name and restore by file name', async () => {
    const calls: string[] = [];
    const s = liveServer((url) => {
      calls.push(url);
      if (url.endsWith('/templates')) {
        return Promise.resolve(json({ templates: [], agents: ['claude'], archived: [{ name: 'review-fix', file: '.tako/archive/review-fix.2.tako', purpose: 'p' }] }));
      }
      if (url.endsWith('/restore')) return Promise.resolve(json({ error: 'There is a .tako/review-fix.tako already. Archive it first, or rename its pipeline in Text.' }, 409));
      return Promise.resolve(json({ file: '.tako/archive/review-fix.2.tako', names: ['review-fix'] }));
    });
    expect((await s.templates(P)).archived).toEqual([{ name: 'review-fix', file: '.tako/archive/review-fix.2.tako', purpose: 'p' }]);
    expect(await s.archiveTemplate(P, 'review-fix')).toEqual({ file: '.tako/archive/review-fix.2.tako', names: ['review-fix'] });
    await expect(s.restoreTemplate(P, 'review-fix.2.tako')).rejects.toMatchObject({ status: 409, message: /There is a .tako\/review-fix.tako already/ });
    expect(calls).toEqual([
      `/api/projects/${P}/templates`, `/api/projects/${P}/templates/review-fix/archive`, `/api/projects/${P}/archive/review-fix.2.tako/restore`,
    ]);
  });
});

describe('fixtureServer', () => {
  it('E34 as the server answers it: 409 for the --repo folder and while a run is live; removed, E13 and E33 leave it out until E14', async () => {
    const s = fixtureServer();
    const SHOP = '-Users-you-dev-shop';
    await expect(s.hideProject('-Users-you-dev-Tako')).rejects.toMatchObject({ status: 409, message: 'Tako was started on Tako (--repo), so it stays in the list.' });
    await expect(s.hideProject(SHOP)).rejects.toMatchObject({
      status: 409,
      message: 'shop has runs that are running, waiting or paused (2026-11-27-solo-add-the-discount-field). Stop them or let them finish, then remove it from the list.',
    });
    await s.runs(SHOP).control('2026-11-27-solo-add-the-discount-field', 'stop');
    await s.hideProject(SHOP);
    expect((await s.listProjects()).map((p) => p.id)).not.toContain(SHOP);
    expect((await s.allRuns()).projects.map((p) => p.id)).not.toContain(SHOP);
    await expect(s.hideProject(SHOP)).rejects.toMatchObject({ status: 404 });
    expect((await s.addProject('~/dev/shop')).id).toBe(SHOP);
    expect((await s.listProjects()).map((p) => p.id)).toContain(SHOP);
    expect((await s.allRuns()).projects.map((p) => p.id)).toContain(SHOP);
  });

  it('E13 rows carry `label`; a busy 409 and E20 name the busy run\'s project (run_project)', async () => {
    const s = fixtureServer();
    expect((await s.listProjects()).map((p) => p.label)).toEqual(['Tako', 'shop', 'shop-web', 'notes', 'blog']);
    const busy = await s.createRun('-Users-you-dev-shop-web', { template: 'solo', parameters: { task: 'Fix the cart CSS' }, skipped: [] });
    await expect(s.createRun('-Users-you-dev-shop', { template: 'solo', parameters: { task: 't' }, skipped: [], projects: ['-Users-you-dev-shop-web'] }))
      .rejects.toMatchObject({ status: 409, run: busy, runProject: '-Users-you-dev-shop-web' });
  });

  it('E32: an own pipeline moves to .tako/archive/ (.N when taken) and leaves E15; Restore brings it back or says why not', async () => {
    const s = fixtureServer();
    const T = '-Users-you-dev-Tako';
    const names = async () => (await s.templates(T, 'full')).templates.map((t) => t.name);
    expect((await s.templates(T, 'full')).archived.map((a) => a.file)).toEqual(['.tako/archive/review-fix.2.tako', '.tako/archive/review-fix.tako']);
    await expect(s.archiveTemplate(T, 'bugfix')).rejects.toMatchObject({
      status: 409, message: 'The template "bugfix" is shipped with Tako and is not a file of this project; only .tako/ files go to History.',
    });
    await expect(s.restoreTemplate(T, 'review-fix.tako')).rejects.toMatchObject({
      status: 409, message: 'There is a .tako/review-fix.tako already. Archive it first, or rename its pipeline in Text.',
    });
    expect(await s.archiveTemplate(T, 'review-fix')).toEqual({ file: '.tako/archive/review-fix.3.tako', names: ['review-fix'] });
    expect(await names()).not.toContain('review-fix');
    expect(await s.archiveTemplate(T, 'rate-limiter')).toEqual({ file: '.tako/archive/rate-limiter.tako', names: ['rate-limiter'] });
    expect(await names()).not.toContain('rate-limiter');
    await expect(s.template(T, 'rate-limiter')).rejects.toMatchObject({ status: 404 });
    expect(await s.restoreTemplate(T, 'rate-limiter.tako')).toEqual({ file: '.tako/rate-limiter.tako', names: ['rate-limiter'] });
    expect(await s.restoreTemplate(T, 'review-fix.2.tako')).toEqual({ file: '.tako/review-fix.tako', names: ['review-fix'] });
    expect(await names()).toEqual(expect.arrayContaining(['rate-limiter', 'review-fix']));
    await expect(s.restoreTemplate(T, 'nothing.tako')).rejects.toMatchObject({ status: 404 });
  });

  it('creates and starts a run as E11 would: refused without a task, else run-started in the project\'s list', async () => {
    const s = fixtureServer();
    await expect(s.createRun('-Users-you-dev-Tako', { template: 'solo', parameters: { task: ' ' }, skipped: [] }))
      .rejects.toMatchObject({ status: 400, message: 'The task "task" is empty.' });
    const id = await s.createRun('-Users-you-dev-Tako', { template: 'solo', parameters: { task: 'Fix the typo' }, skipped: [] });
    expect(id).toMatch(/-solo-fix-the-typo$/);
    const run = await s.runs('-Users-you-dev-Tako').loadRun(id);
    expect(run.state).toBe('running');
    // solo's stage is a chat: turn 1 begins with the task (api.md §10.1).
    expect(run.events.map((e) => e.type)).toEqual(['run-started', 'block-started']);
    expect(run.events[1].raw).toMatchObject({ block: 'work', turn: 1, mode: 'manual' });
    await expect(s.createRun('-Users-you-dev-Tako', { template: 'solo', parameters: { task: 'Again' }, skipped: [] }))
      .rejects.toMatchObject({ status: 409 });
  });
});

describe('renames over HTTP (api.md §27)', () => {
  it('E42 POSTs the name (null resets) and reads its seq; a 400 and a 409 throw the server\'s words', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const answers = [json({ seq: 12 }), json({ seq: null }), json({ error: "A run's name is one line of at most 80 characters." }, 400)];
    const s = liveSource(P, (url, init) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return Promise.resolve(answers.shift() ?? json({}, 500));
    });
    await s.rename('r1', 'Discount field, second try');
    await s.rename('r1', null);
    await expect(s.rename('r1', 'x'.repeat(81))).rejects.toMatchObject({ status: 400, message: "A run's name is one line of at most 80 characters." });
    expect(calls.map((c) => [c.url, c.body])).toEqual([
      [`${RUNS}/r1/rename`, { name: 'Discount field, second try' }], [`${RUNS}/r1/rename`, { name: null }],
      [`${RUNS}/r1/rename`, { name: 'x'.repeat(81) }],
    ]);
  });

  it('E43 POSTs version and name, and reads E27 with still_named; a 409 with the file is Stale, another 409 says why', async () => {
    const file = { name: 'build-and-check', file: '.tako/build-and-check.tako', source: 'repository', editable: true, version: 'v2', text: 't', graph: null, problems: [] };
    const answers = [
      json({ ...file, still_named: { runs: ['2026-11-29-review-fix-login'], templates: ['feature-x'] } }),
      json({ error: 'The file changed on disk; nothing was renamed.', version: 'v3', text: 'u', graph: null, problems: [] }, 409),
      json({ error: 'There is already a template "bugfix" (shipped). Pick another name.' }, 409),
    ];
    const urls: string[] = [];
    const s = liveServer((url, init) => {
      urls.push(`${url} ${String(init?.body)}`);
      return Promise.resolve(answers.shift() ?? json({}, 500));
    });
    expect(await s.renameTemplate(P, 'review-fix', { version: 'v1', name: 'build-and-check' })).toMatchObject({
      name: 'build-and-check', version: 'v2', stillNamed: { runs: ['2026-11-29-review-fix-login'], templates: ['feature-x'] },
    });
    await expect(s.renameTemplate(P, 'review-fix', { version: 'v1', name: 'x' })).rejects.toBeInstanceOf(Stale);
    const other = await s.renameTemplate(P, 'review-fix', { version: 'v1', name: 'bugfix' }).catch((e: unknown) => e);
    expect(other).not.toBeInstanceOf(Stale);
    expect(other).toMatchObject({ status: 409, message: 'There is already a template "bugfix" (shipped). Pick another name.' });
    expect(urls[0]).toBe(`/api/projects/${P}/templates/review-fix/rename {"version":"v1","name":"build-and-check"}`);
  });
});

describe('fixtureServer: renames (api.md §27)', () => {
  const T = '-Users-you-dev-Tako';
  const SHOP = '-Users-you-dev-shop';

  it('E42 writes one run-renamed, trimmed, empty is null; unchanged writes nothing; too long or two lines is a 400; E33 rows carry the name', async () => {
    const s = fixtureServer();
    const runs = s.runs(SHOP);
    const id = 'solo-linear-ticket';
    const count = async () => (await runs.loadRun(id)).events.length;
    const before = await count();
    await runs.rename(id, '  Discount field  ');
    expect((await runs.loadRun(id)).events.at(-1)?.raw).toMatchObject({ type: 'run-renamed', name: 'Discount field' });
    await runs.rename(id, 'Discount field');
    expect(await count()).toBe(before + 1);
    const row = async () => (await s.allRuns()).projects.find((p) => p.id === SHOP)?.runs.find((r) => r.id === id);
    expect((await row())?.name).toBe('Discount field');
    await expect(runs.rename(id, 'x'.repeat(81))).rejects.toMatchObject({ status: 400 });
    await expect(runs.rename(id, 'two\nlines')).rejects.toMatchObject({ status: 400 });
    await runs.rename(id, '');
    expect((await runs.loadRun(id)).events.at(-1)?.raw).toMatchObject({ type: 'run-renamed', name: null });
    expect((await row())?.name).toBeNull();
  });

  it('a ready run renamed stays ready and still starts (E4)', async () => {
    const s = fixtureServer();
    const runs = s.runs(T);
    const ready = (await runs.listRuns()).runs.find((r) => r.state === 'ready' && r.problems === 0);
    if (!ready) throw new Error('no ready run recorded');
    await runs.rename(ready.id, 'Mine');
    expect((await runs.listRuns()).runs.find((r) => r.id === ready.id)).toMatchObject({ state: 'ready', name: 'Mine' });
  });

  it('E43 renames line and file, lists what still names the old name; shipped is a 409, a taken name a 409, an old version Stale', async () => {
    const s = fixtureServer();
    const f = await s.template(T, 'review-fix');
    await expect(s.renameTemplate(T, 'bugfix', { version: 'x', name: 'mine' })).rejects.toMatchObject({
      status: 409, message: 'The template "bugfix" is shipped with Tako. Copy it under the new name: New pipeline from it.',
    });
    await expect(s.renameTemplate(T, 'review-fix', { version: f.version, name: 'bugfix' })).rejects.toMatchObject({
      status: 409, message: 'There is already a template "bugfix" (shipped). Pick another name.',
    });
    await expect(s.renameTemplate(T, 'review-fix', { version: f.version, name: 'Bad_Name' })).rejects.toMatchObject({ status: 400 });
    await expect(s.renameTemplate(T, 'review-fix', { version: 'old', name: 'build-and-check' })).rejects.toBeInstanceOf(Stale);
    const renamed = await s.renameTemplate(T, 'review-fix', { version: f.version, name: 'build-and-check' });
    expect(renamed).toMatchObject({ name: 'build-and-check', file: '.tako/build-and-check.tako', stillNamed: { runs: [], templates: [] } });
    expect(renamed.text).toMatch(/^pipeline build-and-check\(/m);
    const names = (await s.templates(T, 'full')).templates.map((t) => t.name);
    expect(names).toContain('build-and-check');
    expect(names).not.toContain('review-fix');
    await expect(s.template(T, 'review-fix')).rejects.toMatchObject({ status: 404 });
  });
});

describe('Quit Tako and "Tako is stopped" over HTTP (api.md §37)', () => {
  const working: unknown = JSON.parse(workingText);
  const stopping: unknown = JSON.parse(stoppingText);

  it('E57: `{}` first; a 409 answers the work, `force` sends `{"force": true}`, and the 202 tells `watch`', async () => {
    const bodies: unknown[] = [];
    const s = liveServer((url, init) => {
      expect(url).toBe('/api/quit');
      expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
      bodies.push(JSON.parse(String(init?.body)));
      return Promise.resolve(bodies.length === 1 ? json(working, 409) : json(stopping, 202));
    });
    const heard: string[] = [];
    s.watch((x) => heard.push(x));
    expect(await s.quit(false)).toEqual({
      stopping: false,
      message: 'Claude is working in 2 runs: shop · 2026-12-02-fix-login (review), Tako · bugfix-tkt-1300 (fix). Quit anyway?',
      working: [
        { runProject: '-Users-you-dev-shop', run: '2026-12-02-fix-login', block: 'review' },
        { runProject: '-Users-you-dev-Tako', run: 'bugfix-tkt-1300', block: 'fix' },
      ],
    });
    expect(await s.quit(true)).toEqual({ stopping: true });
    expect(bodies).toEqual([{}, { force: true }]);
    expect(heard).toEqual(['up', 'up', 'quit']);
  });

  it('E57\'s 409 row names only the run when the server knows no block (`block: null`)', async () => {
    const s = liveServer(() => Promise.resolve(json({ error: 'Claude is working in 1 run: shop · r. Quit anyway?', working: [{ run_project: 'shop', run: 'r', block: null }] }, 409)));
    expect(await s.quit(false)).toMatchObject({ stopping: false, working: [{ runProject: 'shop', run: 'r', block: null }] });
  });

  it('E57 refused otherwise (403) throws the server\'s words', async () => {
    const s = liveServer(() => Promise.resolve(json({ error: 'A POST from another site is refused.' }, 403)));
    await expect(s.quit(false)).rejects.toMatchObject({ status: 403, message: 'A POST from another site is refused.' });
  });

  it('a request that meets no server is `down` and throws "Tako is stopped."; a timeout is neither; the dev proxy\'s 502 is `down`', async () => {
    const answers: (() => Promise<Response>)[] = [
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
      () => Promise.resolve(new Response('', { status: 502, headers: { 'Content-Type': 'text/plain' } })),
      () => Promise.resolve(json({ error: 'Linear could not be reached; the key was not saved.' }, 502)),
    ];
    const s = liveServer(() => answers.shift()!());
    const heard: string[] = [];
    const unwatch = s.watch((x) => heard.push(x));
    await expect(s.listProjects()).rejects.toThrow('Tako is stopped.');
    await expect(s.listProjects()).rejects.toThrow('timed out');
    await expect(s.listProjects()).rejects.toThrow();
    await expect(s.saveLinearKey('k')).rejects.toMatchObject({ status: 502 });
    unwatch();
    expect(heard).toEqual(['down', 'down', 'up']);
  });

  it('E58 is held at /api/presence; its open and error reach `watch`', () => {
    const opened: Stream[] = [];
    const urls: string[] = [];
    const s = liveServer(() => Promise.reject(new Error('no fetch')), (url) => {
      urls.push(url);
      const stream: Stream = { onmessage: null, onerror: null, onopen: null, readyState: 0, close: () => {} };
      opened.push(stream);
      return stream;
    });
    const heard: string[] = [];
    s.watch((x) => heard.push(x));
    const release = s.holdPresence();
    expect(urls).toEqual(['/api/presence']);
    opened[0].onopen?.(new Event('open'));
    opened[0].onerror?.(new Event('error'));
    expect(heard).toEqual(['up', 'down']);
    release();
  });

  it('the recorded runs hold nothing and never quit', async () => {
    const s = fixtureServer();
    s.holdPresence()();
    await expect(s.quit(false)).rejects.toThrow();
  });
});

describe('priority and to-dos (api.md §48.4, §48.6)', () => {
  it('E86 and E87 POST to the run; a 409 throws the server\'s words', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const s = liveSource(P, (url, init) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return Promise.resolve(url.endsWith('/todos')
        ? json({ error: 'That to-do is gone: it was deleted, perhaps in another tab.' }, 409)
        : json({ seq: 14 }));
    });
    await s.setPriority('r1', 'high');
    await expect(s.todo('r1', { op: 'check', todo: 't-3f9a1c' })).rejects.toThrow('That to-do is gone');
    expect(calls).toEqual([
      { url: `${RUNS}/r1/priority`, body: { priority: 'high' } },
      { url: `${RUNS}/r1/todos`, body: { op: 'check', todo: 't-3f9a1c' } },
    ]);
  });

  it('E88 and E89 POST to the pipeline and answer its whole entry', async () => {
    const urls: string[] = [];
    const entry = { pipeline: 'release', todo: 't-0c41aa', priority: 'high', todos: [{ id: 't-0c41aa', text: 'Split the deploy stage', done: false }] };
    const s = liveServer((url) => {
      urls.push(url);
      return Promise.resolve(json(entry));
    });
    expect(await s.pipelines.todo(P, 'release', { op: 'add', text: 'Split the deploy stage' })).toEqual(entry);
    await s.pipelines.setPriority(P, 'release', null);
    expect(urls).toEqual([`/api/projects/${P}/pipelines/release/todos`, `/api/projects/${P}/pipelines/release/priority`]);
  });
});
