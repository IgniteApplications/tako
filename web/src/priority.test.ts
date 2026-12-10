import { describe, expect, it } from 'vitest';
import { ev } from './fixtures.test-util';
import { movesRun, foldUpdated } from './fold';
import {
  byPriority, foldPriority, foldTodos, matchesPriority, moveAfter, priorityPart, todoCounts, todosChip, todosFoot, todosRowWords,
} from './priority';
import type { Priority } from './contract';
import { parseEventLines, parseRunList } from './parse';

const prio = (seq: number, priority: string | null, from?: string) =>
  ev({ seq, type: 'run-priority', priority, ...(from ? { from } : {}), time: `2026-12-10T09:00:0${seq % 10}+01:00` });
const todo = (seq: number, op: string, id: string, more: Record<string, unknown> = {}) => ev({ seq, type: 'run-todo', op, todo: id, ...more });

describe('foldPriority (api.md §48.2)', () => {
  it('the last run-priority wins; null clears; the copy says it came from the pipeline', () => {
    expect(foldPriority([])).toBeNull();
    expect(foldPriority([prio(2, 'high', 'pipeline')])).toEqual({ level: 'high', from: 'pipeline', at: '2026-12-10T09:00:02+01:00' });
    expect(foldPriority([prio(2, 'high', 'pipeline'), prio(13, 'low')])).toMatchObject({ level: 'low', from: null });
    expect(foldPriority([prio(2, 'high'), prio(3, null)])).toBeNull();
  });
});

describe('foldTodos (api.md §48.2)', () => {
  it('folds §48.2\'s example: adds append, a move to the top, a check', () => {
    const list = foldTodos([
      todo(9, 'add', 't-3f9a1c', { text: 'Ask Ana about the error copy' }),
      todo(10, 'add', 't-77b0e2', { text: 'Check mobile Safari' }),
      todo(11, 'move', 't-77b0e2', { after: null }),
      todo(12, 'check', 't-3f9a1c'),
    ]);
    expect(list).toEqual([
      { id: 't-77b0e2', text: 'Check mobile Safari', done: false },
      { id: 't-3f9a1c', text: 'Ask Ana about the error copy', done: true },
    ]);
  });

  it('every op: edit, uncheck, move after an id, delete; unknown ids, a reused add and a gone after are skipped', () => {
    const list = foldTodos([
      todo(1, 'add', 'a', { text: 'A' }), todo(2, 'add', 'b', { text: 'B' }), todo(3, 'add', 'c', { text: 'C' }),
      todo(4, 'edit', 'a', { text: 'A2' }), todo(5, 'check', 'b'), todo(6, 'uncheck', 'b'),
      todo(7, 'move', 'a', { after: 'c' }), todo(8, 'delete', 'b'),
      todo(9, 'check', 'b'), // deleted: skipped
      todo(10, 'add', 'b', { text: 'again' }), // an id used before: skipped
      todo(11, 'move', 'c', { after: 'gone' }), // after a gone id: skipped
      todo(12, 'edit', 'zz', { text: 'x' }),
    ]);
    expect(list).toEqual([{ id: 'c', text: 'C', done: false }, { id: 'a', text: 'A2', done: false }]);
  });

  it('neither is a start nor activity: a ready run stays ready, the row keeps its age', () => {
    const events = [ev({ seq: 1, type: 'run-renamed', name: 'x', time: '2026-12-10T08:00:00+01:00' }), prio(2, 'high'), todo(3, 'add', 'a', { text: 'A' })];
    expect(events.some(movesRun)).toBe(false);
    expect(foldUpdated(events)).toBeNull();
  });
});

describe('a hand-edited log (api.md §48.2)', () => {
  it('never breaks the run: an unknown level reads as none; a to-do line the server skips is skipped; the rest folds', () => {
    const t = (seq: number, more: Record<string, unknown>) => JSON.stringify({ seq, time: '2026-12-10T10:00:00+01:00', ...more });
    const events = parseEventLines([
      t(1, { type: 'run-priority', priority: 'high' }),
      t(2, { type: 'run-todo', op: 'add', todo: 'a', text: 'A' }),
      t(3, { type: 'run-todo', op: 'add', todo: 'b', text: 'B' }),
      t(4, { type: 'run-todo', op: 'frobnicate', todo: 'a' }),
      t(5, { type: 'run-todo', op: 'move', todo: 'b', after: 5 }),
      t(6, { type: 'run-todo', op: 'add', todo: 'c' }), // no text: c is never taken
      t(7, { type: 'run-todo', op: 'edit', todo: 'a', text: 7 }),
      t(8, { type: 'run-todo', op: 'check', todo: 8 }),
      t(9, { type: 'run-todo', op: 'add', todo: 'c', text: 'C' }),
      t(10, { type: 'run-priority', priority: 'urgent' }),
      t(11, { type: 'run-todo', op: 'frobnicate', todo: 'x', text: 'X?' }), // its id is not taken: the add below folds
      t(12, { type: 'run-todo', op: 'add', todo: 'x', text: 'X' }),
    ].join('\n'));
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(foldPriority(events)).toBeNull();
    expect(foldPriority(events.slice(0, 9))?.level).toBe('high');
    expect(foldTodos(events)).toEqual([
      { id: 'a', text: 'A', done: false }, { id: 'b', text: 'B', done: false }, { id: 'c', text: 'C', done: false },
      { id: 'x', text: 'X', done: false },
    ]);
  });
});

describe('the words (api.md §48.8)', () => {
  it('chip, row and foot', () => {
    expect(todosChip(null)).toBe('To-dos');
    expect(todosChip({ open: 2, done: 3 })).toBe('To-dos 2');
    expect(todosChip({ open: 0, done: 3 })).toBe('To-dos');
    expect(todosRowWords({ open: 0, done: 3 })).toBeNull();
    expect(todosRowWords({ open: 1, done: 0 })).toBe('1 to-do');
    expect(todosRowWords({ open: 2, done: 3 })).toBe('2 to-dos');
    expect(todosFoot([{ id: 'a', text: 'A', done: true }, { id: 'b', text: 'B', done: false }])).toBe('1 open · 1 done');
    expect(todoCounts([])).toBeNull();
    expect(todoCounts([{ id: 'a', text: 'A', done: true }])).toEqual({ open: 0, done: 1 });
  });

  it('moveAfter: the id before its new place, null at the top', () => {
    expect(moveAfter(['a', 'b', 'c'], 'c', 0)).toBeNull();
    expect(moveAfter(['a', 'b', 'c'], 'c', 1)).toBe('a');
    expect(moveAfter(['a', 'b', 'c'], 'a', 2)).toBe('c');
  });
});

describe('filter and sort (api.md §48.8)', () => {
  it('All, a level, No priority', () => {
    expect(matchesPriority(null, null)).toBe(true);
    expect(matchesPriority('high', 'high')).toBe(true);
    expect(matchesPriority('high', 'low')).toBe(false);
    expect(matchesPriority('none', null)).toBe(true);
    expect(matchesPriority('none', 'low')).toBe(false);
  });

  it('needs you first whatever its level; then High, Medium, Low, none; within each the order given', () => {
    const rows: { id: string; needs: boolean; level: Priority | null }[] = [
      { id: 'n1', needs: false, level: null }, { id: 'l1', needs: false, level: 'low' }, { id: 'h1', needs: false, level: 'high' },
      { id: 'w', needs: true, level: 'low' }, { id: 'h2', needs: false, level: 'high' }, { id: 'm1', needs: false, level: 'medium' },
    ];
    expect(byPriority(rows, (r) => priorityPart(r.needs, r.level)).map((r) => r.id)).toEqual(['w', 'h1', 'h2', 'm1', 'l1', 'n1']);
  });
});

// The recorded runs of §48.9: the fold here gives what the server's rows say (State.rakumod folds the same logs).
const logs = import.meta.glob('../fixtures/priority/*/events.jsonl', { query: '?raw', import: 'default', eager: true });
const lists = import.meta.glob('../fixtures/priority/runs*.json', { query: '?raw', import: 'default', eager: true });

describe('the recorded runs (api.md §48.9)', () => {
  const rows = Object.values(lists).flatMap((text) => parseRunList(JSON.parse(String(text))).runs);
  const log = (id: string) => parseEventLines(String(logs[`../fixtures/priority/${id}/events.jsonl`]));

  it("every row's priority and to-do counts are the fold of its log", () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const events = log(r.id);
      expect([r.id, foldPriority(events)?.level ?? null]).toEqual([r.id, r.priority]);
      expect([r.id, todoCounts(foldTodos(events))]).toEqual([r.id, r.todos]);
    }
  });

  it('todos-all-ops: the edit, check, uncheck, move to the top and delete fold; the check of the deleted id is skipped', () => {
    expect(foldTodos(log('todos-all-ops'))).toEqual([
      { id: 't-55c2c6', text: 'Check mobile Safari', done: false },
      { id: 't-01cbc0', text: 'Ask Ana about the error copy on mobile', done: true },
    ]);
  });

  it('run-from-pipeline: the copy at start says so; the later Low by hand wins and is no copy', () => {
    const events = log('run-from-pipeline');
    expect(foldPriority(events.slice(0, 2))).toMatchObject({ level: 'high', from: 'pipeline' });
    expect(foldPriority(events)).toMatchObject({ level: 'low', from: null });
  });

  it('ready-with-priority stays ready; stopped and archived runs fold theirs', () => {
    expect(log('ready-with-priority').some(movesRun)).toBe(false);
    expect(foldTodos(log('stopped-with-todos'))).toHaveLength(1);
    expect(foldPriority(log('archived-with-priority'))?.level).toBe('medium');
  });
});
