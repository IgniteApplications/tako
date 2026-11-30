import { describe, expect, it } from 'vitest';
import type { TakoEvent } from './contract';
import { fold } from './fold';
import { ev, recorded } from './fixtures.test-util';
import { ParseError, parseAgents, parseEvent, parseGraph, parseMergeCheck, parseProjects, parseRunList, parseTemplates } from './parse';
import { foldWorktree, foldWorktrees, merging, quiet, shortCommit, worksInMainTree } from './worktree';
import soloGraph from '../fixtures/templates/solo.graph.json';

const { graph, events: recordedEvents } = recorded('quick-worktree');
/** api.md §11.6 seq 1 to 8: finished, committed, not merged. */
const finished = recordedEvents;
const at = (seq: number) => finished.filter((e) => e.seq <= seq);
const then = (have: readonly TakoEvent[], ...lines: Record<string, unknown>[]): TakoEvent[] => {
  let seq = have.at(-1)?.seq ?? 0;
  return [...have, ...lines.map((l) => ev({ seq: ++seq, ...l }))];
};
const MERGED = { type: 'worktree-merged', into: 'main', onto: 'd41f0c3a', commit: '0b6e95d17c3a' };

describe('foldWorktree (api.md §11.3)', () => {
  it('is null for a run in the main tree: no worktree-created (an older run)', () => {
    expect(foldWorktree(recorded('quick-readme-typo').events)).toBeNull();
    expect(foldWorktree([])).toBeNull();
  });

  it('the worked example (§11.6) up to run-finished: committed, with its end and files', () => {
    expect(foldWorktree(finished)).toEqual({
      project: null, path: '/Users/you/.tako/worktrees/-Users-you-dev-shop/quick-worktree', branch: 'tako/quick-worktree',
      base: '5e0c41d9b2a7e4c18f3d6a90b1c2d3e4f5a6b7c8', end: 'a7f93b2e8c1d4f6a0b3e5c7d9f2a4b6c8e0d1f3a', files: ['README.md'],
      state: 'committed', removed: false, failed: null, merged: null, handEdits: false,
    });
  });

  it('is open while the run goes on, with no end and no files before the first commit', () => {
    expect(foldWorktree(at(2))).toMatchObject({ state: 'open', end: null, files: [] });
    expect(foldWorktree(at(6))?.state).toBe('open');
    // Committed, but run-finished not yet written.
    expect(foldWorktree(at(7))).toMatchObject({ state: 'open', end: 'a7f93b2e8c1d4f6a0b3e5c7d9f2a4b6c8e0d1f3a' });
  });

  it('the whole example: merged, then removed', () => {
    const merged = then(finished, MERGED);
    expect(foldWorktree(merged)).toMatchObject({ state: 'merged', removed: false, merged: { into: 'main', commit: '0b6e95d17c3a' } });
    expect(foldWorktree(then(merged, { type: 'worktree-removed' }))).toMatchObject({ state: 'merged', removed: true });
  });

  it('discarded, then removed', () => {
    const gone = then(finished, { type: 'worktree-discarded' }, { type: 'worktree-removed' });
    expect(foldWorktree(gone)).toMatchObject({ state: 'discarded', removed: true, failed: null, merged: null });
  });

  it('a failed merge puts it back to committed and says why; a later merge clears the failure', () => {
    const failed = then(finished, MERGED, { type: 'worktree-failed', step: 'merge', detail: 'error: Your local changes would be overwritten' });
    expect(foldWorktree(failed)).toMatchObject({
      state: 'committed', merged: null, failed: { step: 'merge', detail: 'error: Your local changes would be overwritten' },
    });
    expect(foldWorktree(then(failed, MERGED))).toMatchObject({ state: 'merged', failed: null });
  });

  it('a failed removal after a merge: still merged, the failure named', () => {
    const w = foldWorktree(then(finished, MERGED, { type: 'worktree-failed', step: 'remove', detail: 'fatal: is locked' }));
    expect(w).toMatchObject({ state: 'merged', removed: false, failed: { step: 'remove', detail: 'fatal: is locked' } });
  });

  it('a stopped run is open until its worktree-committed, which follows run-stopped', () => {
    const stopped = then(at(5), { type: 'run-stopped' });
    expect(foldWorktree(stopped)?.state).toBe('open');
    expect(foldWorktree(then(stopped, { type: 'worktree-committed', commit: 'c0ffee', files: [] }))).toMatchObject({ state: 'committed', end: 'c0ffee' });
  });

  it('E16 opens it again until a new commit and run-finished', () => {
    const chat = then(finished, { type: 'block-continued', block: 'build', exec: 1, reason: 'chat', turn: 2, message: 'and the other typo' });
    expect(foldWorktree(chat)?.state).toBe('open');
    const done = then(chat,
      { type: 'block-finished', block: 'build', exec: 1 },
      { type: 'worktree-committed', commit: 'b1b2', files: ['README.md', 'docs/install.md'] },
      { type: 'run-finished' });
    expect(foldWorktree(done)).toMatchObject({ state: 'committed', end: 'b1b2', files: ['README.md', 'docs/install.md'] });
  });

  it('never changes a block or the run: worktree events after run-finished and run-stopped', () => {
    expect(fold(graph, then(finished, MERGED, { type: 'worktree-removed' })).status).toBe('finished');
    const stopped = fold(graph, then(at(5), { type: 'run-stopped' }, { type: 'worktree-committed', commit: 'c0ffee', files: [] }));
    expect(stopped.status).toBe('stopped');
    expect(stopped.blocks.get('check')?.status).toBe('stopped');
  });
});

describe('merging: E21 under way until worktree-removed (runner.md §12)', () => {
  const at = (events: TakoEvent[]) => merging(foldWorktree(events)!);
  it('from worktree-merged until worktree-removed or worktree-failed', () => {
    expect(at(finished)).toBe(false);
    expect(at(then(finished, MERGED))).toBe(true);
    expect(at(then(finished, MERGED, { type: 'worktree-removed' }))).toBe(false);
    expect(at(then(finished, MERGED, { type: 'worktree-failed', step: 'merge', detail: 'x' }))).toBe(false);
    expect(at(then(finished, MERGED, { type: 'worktree-failed', step: 'remove', detail: 'x' }))).toBe(false);
    expect(at(then(finished, { type: 'worktree-failed', step: 'merge', detail: 'x' }, MERGED))).toBe(true);
    expect(at(then(finished, { type: 'worktree-discarded' }))).toBe(false);
  });
});

describe('quiet: the live stream may close (api.md §3)', () => {
  it('a run without a worktree, once it has ended', () => {
    const old = recorded('quick-readme-typo').events;
    expect(quiet(old)).toBe(true);
    expect(quiet(old.slice(0, -1))).toBe(false);
  });

  it('after run-stopped, a worktree run waits for worktree-committed', () => {
    const stopped = then(at(5), { type: 'run-stopped' });
    expect(quiet(stopped)).toBe(false);
    expect(quiet(then(stopped, { type: 'worktree-committed', commit: 'c0ffee', files: [] }))).toBe(true);
  });

  it('a hand-edits commit (E21, before the merge) keeps the stream open for the merge', () => {
    const edits = then(finished, { type: 'worktree-committed', commit: 'd00d', files: ['README.md', 'notes.md'], reason: 'hand edits' });
    expect(quiet(edits)).toBe(false);
    expect(foldWorktree(edits)).toMatchObject({ state: 'committed', end: 'd00d', files: ['README.md', 'notes.md'], handEdits: true });
    expect(quiet(then(edits, MERGED, { type: 'worktree-removed' }))).toBe(true);
  });

  it('after a merge or discard, it waits for worktree-removed or worktree-failed', () => {
    expect(quiet(finished)).toBe(true);
    expect(quiet(then(finished, MERGED))).toBe(false);
    expect(quiet(then(finished, MERGED, { type: 'worktree-removed' }))).toBe(true);
    expect(quiet(then(finished, { type: 'worktree-discarded' }))).toBe(false);
    expect(quiet(then(finished, MERGED, { type: 'worktree-failed', step: 'merge', detail: 'x' }))).toBe(true);
  });
});

describe('which tree (api.md §11.1)', () => {
  it('Just Claude, one interactive stage, works in the main tree; a pipeline does not', () => {
    expect(worksInMainTree(parseGraph(soloGraph))).toBe(true);
    expect(worksInMainTree(graph)).toBe(false);
  });

  it('shows a commit short, as git does', () => {
    expect(shortCommit('0b6e95d17c3a2f8e')).toBe('0b6e95d');
  });
});

describe('parsing the worktree contract', () => {
  it('reads the six events with their fields, and refuses one that breaks the contract', () => {
    expect(finished[1]).toMatchObject({ type: 'worktree-created', head: 'c2a8e7105d3f9b1e6a4c8d2f0b7e5a3c1d9f8e6b', setup: [{ path: '.claude', how: 'copy' }, { path: 'node_modules', how: 'clone' }] });
    expect(parseEvent({ seq: 2, time: 't', type: 'worktree-created', path: '/p', branch: 'tako/x', base: 'b', head: null, setup: [] })).toMatchObject({ head: null });
    expect(parseEvent({ seq: 9, time: 't', ...MERGED })).toMatchObject({ into: 'main', onto: 'd41f0c3a' });
    expect(parseEvent({ seq: 9, time: 't', type: 'worktree-failed', step: 'remove', detail: 'd' })).toMatchObject({ step: 'remove' });
    expect(() => parseEvent({ seq: 9, time: 't', type: 'worktree-failed', step: 'push', detail: 'd' })).toThrow(ParseError);
    expect(() => parseEvent({ seq: 7, time: 't', type: 'worktree-committed', commit: 'c' })).toThrow(ParseError);
  });

  it('an E1 row without `worktree` (a server before §11) is a run in the main tree', () => {
    const row = { id: 'r', pipeline: 'quick', state: 'finished', waiting: [], started: null, updated: null, cost: 0, problems: 0, imported: null };
    expect(parseRunList({ runs: [row] }).runs[0].worktrees).toEqual([]);
    expect(parseRunList({ runs: [{ ...row, worktree: { branch: 'tako/r', state: 'committed' } }] }).runs[0].worktrees)
      .toEqual([{ project: null, branch: 'tako/r', state: 'committed', files: null }]);
    expect(parseRunList({ runs: [{ ...row, worktree: { branch: 'tako/r', state: 'pushed' } }] }).unreadable).toHaveLength(1);
    // `files` (api.md §15.1): what the end commit changed; not sent by an older server, it is unknown (null), read as changes.
    expect(parseRunList({ runs: [{ ...row, worktree: { branch: 'tako/r', state: 'committed', files: [] } }] }).runs[0].worktrees[0].files)
      .toEqual([]);
    expect(parseRunList({ runs: [{ ...row, worktree: { branch: 'tako/r', state: 'committed', files: 'a' } }] }).unreadable).toHaveLength(1);
  });

  it('E15 says per template which tree its runs work in; a template without `tree` breaks the contract', () => {
    const t = { name: 'solo', source: 'shipped', purpose: 'p', parameters: [], optional: [], task: 'task', context: null };
    expect(parseTemplates({ templates: [{ ...t, tree: 'main' }], agents: [] }).templates[0].tree).toBe('main');
    expect(() => parseTemplates({ templates: [t], agents: [] })).toThrow(ParseError);
  });

  it('E13: a project lists its leftover worktrees; without `orphans` (an older server) it has none', () => {
    const p = { id: 'x', name: 'x', path: '/x', source: 'serve', used: null };
    expect(parseProjects({ projects: [p] })[0].orphans).toEqual({ count: 0, folders: [], branches: [], pins: [] });
    expect(parseProjects({ projects: [{ ...p, orphans: { count: 1, folders: ['.tako/worktrees/a'], branches: [] } }] })[0].orphans.count).toBe(1);
    expect(() => parseProjects({ projects: [{ ...p, orphans: { count: 1 } }] })).toThrow(ParseError);
    // api.md §30.3: leftover pins; absent (a server before them) is none.
    const pinned = { count: 3, folders: ['~/.tako/worktrees/x/r'], branches: ['tako/r'], pins: ['refs/tako/r/'] };
    expect(parseProjects({ projects: [{ ...p, orphans: pinned }] })[0].orphans).toEqual(pinned);
    expect(parseProjects({ projects: [{ ...p, orphans: { count: 1, folders: [], branches: ['tako/r'] } }] })[0].orphans.pins).toEqual([]);
    expect(() => parseProjects({ projects: [{ ...p, orphans: { ...pinned, pins: 'refs/tako/r/' } }] })).toThrow(ParseError);
  });

  it('reads E20', () => {
    expect(parseMergeCheck({ into: null, conflicts: [], dirty: ['a'], run: 'r', applied: false, can: false }))
      .toEqual({ into: null, busyGit: null, conflicts: [], dirty: ['a'], run: 'r', applied: false, can: false, runProject: null });
    // api.md §11.4 (2026-11-28): the project the busy run belongs to.
    expect(parseMergeCheck({ into: 'main', conflicts: [], dirty: [], run: 'r', run_project: '-Users-you-dev-shop-web', applied: false, can: false }).runProject)
      .toBe('-Users-you-dev-shop-web');
    expect(parseMergeCheck({ into: null, busy_git: 'rebase', conflicts: [], dirty: [], run: null, applied: false, can: false }).busyGit).toBe('rebase');
    expect(() => parseMergeCheck({ into: null, busy_git: 'stash', conflicts: [], dirty: [], run: null, applied: false, can: false })).toThrow(ParseError);
    expect(() => parseMergeCheck({ into: 'main', conflicts: [], dirty: [], run: null, can: true })).toThrow(ParseError);
  });
});

describe('foldWorktrees: one per repository (api.md §19.11)', () => {
  const multi = recorded('2026-11-27-fullstack-discount').events;
  const WEB = { project: 'shop-web' };

  it('the recorded run: home first, then shop-web, each committed with its own end and files', () => {
    const trees = foldWorktrees(multi);
    expect(trees.map((w) => [w.project, w.state, w.end?.slice(0, 7), w.files])).toEqual([
      [null, 'committed', 'a7f93b2', ['src/order.ts']],
      ['shop-web', 'committed', 'e21b4c5', ['src/Cart.tsx']],
    ]);
    expect(foldWorktree(multi)?.project).toBeNull();
    expect(quiet(multi)).toBe(true);
  });

  it('a worktree is open until its own end commit follows the last block event in its project', () => {
    // Without shop-web's worktree-committed: the run has ended, shop-web is still open, home is committed.
    const noWebCommit = multi.filter((e) => !(e.type === 'worktree-committed' && e.project === 'shop-web'));
    expect(foldWorktrees(noWebCommit).map((w) => w.state)).toEqual(['committed', 'open']);
    expect(quiet(noWebCommit)).toBe(false);
    // A chat continued on the shop-web stage opens shop-web's worktree only.
    const chat = then(multi, { type: 'block-continued', block: 'ui', exec: 1, reason: 'chat', turn: 2, mode: 'manual', stream: 0 });
    expect(foldWorktrees(chat).map((w) => w.state)).toEqual(['open', 'open']); // the run is going on again
  });

  it('merge and discard move one repository each; the stream waits for each removal', () => {
    const merged = then(multi, { type: 'worktree-merged', ...WEB, into: 'main', onto: 'd41f0c3a', commit: '0b6e95d17c3a' });
    const trees = foldWorktrees(merged);
    expect(trees.map((w) => w.state)).toEqual(['committed', 'merged']);
    expect(merging(trees[1])).toBe(true);
    expect(quiet(merged)).toBe(false);
    const removed = then(merged, { type: 'worktree-removed', ...WEB });
    expect(quiet(removed)).toBe(true);
    const discarded = then(removed, { type: 'worktree-discarded' }, { type: 'worktree-removed' });
    expect(foldWorktrees(discarded).map((w) => [w.state, w.removed])).toEqual([['discarded', true], ['merged', true]]);
  });

  it('an older run (no `project` anywhere) has one worktree, the home one', () => {
    expect(foldWorktrees(finished).map((w) => w.project)).toEqual([null]);
  });
});

describe('old data still parses (api.md §19.12)', () => {
  const row = { id: 'r', pipeline: 'quick', state: 'finished', waits: [], started: null, updated: null, cost: 0, problems: 0, imported: null };

  it('a row with `worktrees` reads them, `project` null for home; one with only `worktree` reads it as the home entry', () => {
    const both = parseRunList({ runs: [{ ...row, worktree: { branch: 'tako/r', state: 'committed', files: ['a'] },
      worktrees: [{ project: null, branch: 'tako/r', state: 'committed', files: ['a'] }, { project: 'web', branch: 'tako/r', state: 'merged', files: ['b'] }] }] });
    expect(both.runs[0].worktrees).toEqual([
      { project: null, branch: 'tako/r', state: 'committed', files: ['a'] },
      { project: 'web', branch: 'tako/r', state: 'merged', files: ['b'] },
    ]);
    expect(parseRunList({ runs: [{ ...row, worktree: null }] }).runs[0].worktrees).toEqual([]);
    expect(parseRunList({ runs: [{ ...row, worktrees: [{ project: 3, branch: 'b', state: 'open', files: [] }] }] }).unreadable).toHaveLength(1);
  });

  it('events and graphs without `project` are home; with it, another project', () => {
    expect(parseEvent({ seq: 1, time: 't', type: 'worktree-removed' })).not.toHaveProperty('project');
    expect(parseEvent({ seq: 1, time: 't', type: 'worktree-removed', project: null })).not.toHaveProperty('project');
    expect(parseEvent({ seq: 1, time: 't', type: 'worktree-removed', project: 'web' })).toMatchObject({ project: 'web' });
    expect(parseEvent({ seq: 1, time: 't', type: 'block-started', block: 'ui', project: 'web' })).toMatchObject({ project: 'web' });
    const stage = (performer: Record<string, unknown>) => parseGraph({ pipeline: 'p', file: 'f', line: 1, parameters: [], blocks: [
      { id: 'a', kind: 'stage', name: 'a', line: 2, optional: false, interactive: false, performer, inputs: [], task: null, when: null },
    ] }).blocks[0];
    expect(stage({ kind: 'agent', name: 'x' })).toMatchObject({ performer: { kind: 'agent', name: 'x', project: null } });
    expect(stage({ kind: 'agent', name: 'x', project: 'web' })).toMatchObject({ performer: { project: 'web' } });
  });

  it('E25 without `projects` lists no other project', () => {
    expect(parseAgents({ agents: [] })).toEqual({ agents: [], projects: [] });
    expect(parseAgents({ agents: [], projects: [{ id: 'i', handle: 'web', agents: [] }] }).projects).toEqual([{ id: 'i', handle: 'web', agents: [] }]);
  });
});
