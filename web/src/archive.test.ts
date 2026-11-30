// History's fold rule (api.md §17.1) and which runs Archive takes (§17.2), on the fixtures of §17.7.
import { describe, expect, it } from 'vitest';
import type { Archived, TakoEvent } from './contract';
import { archivable, archiveRefusal, foldArchived, type ArchiveFacts } from './archive';
import { fold } from './fold';
import { parseEventLines, parseGraph } from './parse';
import { ev, recorded } from './fixtures.test-util';

const history = import.meta.glob('../fixtures/history/*/*.{json,jsonl}', { query: '?raw', import: 'default', eager: true });
const read = (path: string) => {
  const text = history[`../fixtures/history/${path}`];
  if (typeof text !== 'string') throw new Error(`no fixture history/${path}`);
  return text;
};

const start = ev({ seq: 1, type: 'run-started', pipeline: 'quick', parameters: {} });
const created = ev({ seq: 2, type: 'worktree-created', path: '/w', branch: 'tako/r', base: 'b', head: 'h', setup: [] });
const block = (seq: number) => [
  ev({ seq, type: 'block-started', block: 'build', exec: 1 }),
  ev({ seq: seq + 1, type: 'block-finished', block: 'build', exec: 1 }),
];
const committed = (seq: number, files: string[]) => ev({ seq, type: 'worktree-committed', commit: 'c', files });
const at = (seq: number, line: Record<string, unknown>) => ev({ seq, time: `2026-11-27T10:00:${String(seq).padStart(2, '0')}+01:00`, ...line });
const auto = (events: readonly TakoEvent[]): Archived => ({ at: events.at(-1)!.time, by: 'auto' });

describe('foldArchived: rule 2, nothing is left to do (derived, never written)', () => {
  it('merged: in History by itself', () => {
    const log = [start, created, ...block(3), committed(5, ['a.ts']), ev({ seq: 6, type: 'run-finished' }),
      ev({ seq: 7, type: 'worktree-merged', into: 'main', onto: 'o', commit: 'm' }), ev({ seq: 8, type: 'worktree-removed' })];
    expect(foldArchived(log)).toEqual(auto(log));
  });

  it('discarded: in History by itself, a stopped run too', () => {
    const log = [start, created, ...block(3), ev({ seq: 5, type: 'run-stopped' }), committed(6, ['a.ts']),
      ev({ seq: 7, type: 'worktree-discarded' })];
    expect(foldArchived(log)).toEqual(auto(log));
  });

  it('finished and its end commit changes no file ("done · no changes"): in History by itself', () => {
    const log = [start, created, ...block(3), committed(5, []), ev({ seq: 6, type: 'run-finished' })];
    expect(foldArchived(log)).toEqual(auto(log));
  });

  it('finished in the main tree (Just Claude after Done, an imported run): in History by itself', () => {
    const quick = recorded('quick-readme-typo').events;
    expect(foldArchived(quick)).toEqual({ at: '2026-11-25T08:43:18+01:00', by: 'auto' });
  });

  it('not when something is left to do: a result to merge, a stopped run, a run that works or waits, a ready run', () => {
    expect(foldArchived([start, created, ...block(3), committed(5, ['a.ts']), ev({ seq: 6, type: 'run-finished' })])).toBeNull();
    expect(foldArchived([start, created, ...block(3), ev({ seq: 5, type: 'run-stopped' }), committed(6, [])])).toBeNull();
    expect(foldArchived([start, ...block(2), ev({ seq: 4, type: 'run-stopped' })])).toBeNull(); // stopped in the main tree
    expect(foldArchived(recorded('2026-11-24-rate-limiter-imported').events)).toBeNull(); // imported, stopped
    expect(foldArchived(recorded('bugfix-tkt-1234').events)).toBeNull(); // a gate waits
    expect(foldArchived(recorded('quick-worktree').events)).toBeNull(); // a result to merge
    expect(foldArchived([])).toBeNull(); // ready
  });
});

describe('foldArchived: rule 1, the last run-archived or run-restored decides', () => {
  it('archived by hand: since its time, by user; restored: null, even where rule 2 holds; archived again: user', () => {
    const done = [start, ...block(2), ev({ seq: 4, type: 'run-finished' })];
    const restored = [...done, at(5, { type: 'run-restored' })];
    const again = [...restored, at(6, { type: 'run-archived' })];
    expect(foldArchived(restored)).toBeNull();
    expect(foldArchived(again)).toEqual({ at: '2026-11-27T10:00:06+01:00', by: 'user' });
    expect(foldArchived([...again, at(7, { type: 'run-restored' })])).toBeNull();
  });

  it('a ready run archived stays ready: History\'s two events move no run out of ready (api.md §17.1, §6)', () => {
    const { graph } = recorded('bugfix-tkt-1288');
    const archived = [at(1, { type: 'run-archived' })];
    expect(fold(graph, archived).status).toBe('ready');
    expect(fold(graph, [...archived, at(2, { type: 'run-restored' })]).status).toBe('ready');
    expect(foldArchived(archived)?.by).toBe('user');
  });

  for (const name of ['restored-then-archived', 'ready-archived-restored', 'reopened-chat', 'ready-renamed']) {
    it(`fixtures/history/${name}: state and archived after each listed event, as the Raku fold reads them`, () => {
      const graph = parseGraph(JSON.parse(read(`${name}/graph.json`)));
      const events = parseEventLines(read(`${name}/events.jsonl`));
      const expected = JSON.parse(read(`${name}/archived.json`)) as { after: number; state: string; archived: Archived | null }[];
      expect(expected.length).toBeGreaterThan(1);
      for (const step of expected) {
        const prefix = events.filter((e) => e.seq <= step.after);
        expect({ after: step.after, state: fold(graph, prefix).status, archived: foldArchived(prefix) }).toEqual(step);
      }
    });
  }
});

describe('archiveRefusal: E31 archive (api.md §17.2)', () => {
  const facts = (over: Partial<ArchiveFacts>): ArchiveFacts => ({ state: 'finished', worktrees: [], archived: null, ...over });

  it('takes a ready run, and a finished or stopped run with no result to merge', () => {
    expect(archivable(facts({ state: 'ready' }))).toBe(true);
    expect(archivable(facts({ state: 'stopped' }))).toBe(true);
    expect(archivable(facts({ state: 'stopped', worktrees: [{ state: 'committed', files: [] }] }))).toBe(true);
    expect(archivable(facts({ state: 'finished', worktrees: [] }))).toBe(true); // restored, so not in History
  });

  it('refuses a run that works or waits, a result to merge, a commit not written yet, and one already in History', () => {
    expect(archiveRefusal('r', facts({ state: 'running' }))).toEqual({ error: 'Run r is still running. Stop it first.', result: false });
    expect(archiveRefusal('r', facts({ state: 'waiting' }))?.error).toBe('Run r is still waiting. Stop it first.');
    expect(archiveRefusal('r', facts({ state: 'paused' }))?.error).toBe('Run r is still paused. Stop it first.');
    expect(archiveRefusal('r', facts({ worktrees: [{ state: 'committed', files: ['a.ts'] }] }))).toEqual({
      error: 'Run r has a result to merge. Merge or discard it — either sends it to History.', result: true,
    });
    expect(archiveRefusal('r', facts({ worktrees: [{ state: 'committed', files: null }] }))?.result).toBe(true); // files not known count as changes
    expect(archiveRefusal('r', facts({ state: 'stopped', worktrees: [{ state: 'open', files: [] }] }))?.error)
      .toBe('Run r is still committing its result. Try again in a moment.');
    expect(archiveRefusal('r', facts({ archived: { at: 't', by: 'auto' } }))?.error).toBe('Run r is already in History.');
  });
});
