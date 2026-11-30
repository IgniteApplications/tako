import { describe, expect, it } from 'vitest';
import { dropRange, groupOpen, groupOrder, hasLive, insertionAt, moveIn, ownOrder, ownShown, placeIn, sessionOrder, startedNeeding } from './sideList';
import { needsYou, runStatus } from './status';
import { parseAllRuns } from './parse';
import allRuns from '../fixtures/all-runs.json';

describe('the left list (api.md §18.4)', () => {
  it('groups that need you come first; otherwise E33 order', () => {
    const g = [{ id: 'a', needs: 0 }, { id: 'b', needs: 2 }, { id: 'c', needs: 0 }, { id: 'd', needs: 1 }];
    expect(groupOrder(g).map((x) => x.id)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('a group opens by default when it needs you or holds the active tab; the user\'s choice wins', () => {
    expect(groupOpen(undefined, 1, false)).toBe(true);
    expect(groupOpen(undefined, 0, true)).toBe(true);
    expect(groupOpen(undefined, 0, false)).toBe(false);
    expect(groupOpen(false, 3, true)).toBe(false);
    expect(groupOpen(true, 0, false)).toBe(true);
  });

  it('a group with a run running or ready also opens by default: only one where nothing needs you and nothing goes on is folded', () => {
    expect(groupOpen(undefined, 0, false, hasLive(['waiting', 'running']))).toBe(true);
    expect(groupOpen(undefined, 0, false, hasLive(['ready']))).toBe(true);
    expect(groupOpen(undefined, 0, false, hasLive(['waiting', 'finished', 'stopped', 'paused']))).toBe(false);
    expect(groupOpen(false, 0, false, true)).toBe(false);
  });

  it('a group that starts to need you opens again; one seen for the first time keeps the default', () => {
    expect(startedNeeding(new Map([['a', 0], ['b', 1]]), new Map([['a', 1], ['b', 2], ['c', 1]]))).toEqual(['a']);
  });

  it('agrees with the shared fixtures/all-runs.json (E33 as the server answers it): shape, order and needs-you', () => {
    const { projects: list, usage } = parseAllRuns(allRuns, 'all-runs.json');
    expect(usage).toBeNull();
    expect(list.map((p) => [p.name, p.history, p.unreadable])).toEqual([
      ['Tako', { runs: 0, pipelines: 0 }, []], ['blog', { runs: 0, pipelines: 0 }, []], ['shop', { runs: 2, pipelines: 1 }, []],
    ]);
    const needs = list.map((p) => ({ id: p.name, needs: p.runs.filter(needsYou).length }));
    expect(needs).toEqual([{ id: 'Tako', needs: 0 }, { id: 'blog', needs: 1 }, { id: 'shop', needs: 0 }]);
    expect(groupOrder(needs).map((g) => g.id)).toEqual(['blog', 'Tako', 'shop']);
    // A started run's `problems` is null (not checked); the words never read it.
    const words = list.flatMap((p) => p.runs.map((r) => [r.id, r.problems, runStatus(r).words]));
    expect(words).toEqual([
      ['2026-11-27-solo-later', 0, 'ready to start'],
      ['2026-11-27-feature-run-status', null, 'running'],
      ['2026-11-27-bugfix-tkt-1301', null, 'waiting for you · approval · approve'],
      ['2026-11-27-solo-plan', null, 'your turn · work'],
    ]);
  });
});

describe('the Sessions view (api.md §27.5)', () => {
  it('every project, the one Claude Code used last first; never used ones after, by name', () => {
    const p = (name: string, used: string | null) => ({ name, used });
    expect(sessionOrder([p('blog', null), p('shop', '2026-11-24T17:03:11+01:00'), p('alpha', null), p('Tako', '2026-11-26T09:12:40+01:00')])
      .map((x) => x.name)).toEqual(['Tako', 'shop', 'alpha', 'blog']);
  });
});

describe('your own order (api.md §33.2)', () => {
  it('no order: as given; with one, new ids first (as given), then the own order; gone ids are not shown', () => {
    expect(ownOrder(['c', 'a', 'b'], undefined)).toEqual(['c', 'a', 'b']);
    expect(ownOrder(['n2', 'a', 'b', 'n1', 'c'], ['c', 'gone', 'a', 'b'])).toEqual(['n2', 'n1', 'c', 'a', 'b']);
  });

  it('what needs you stays on top, in the own order among itself, and returns to its own place when it no longer does', () => {
    const row = (id: string, needs = false) => ({ id, needs });
    const idOf = (r: { id: string }) => r.id;
    const needs = (r: { needs: boolean }) => r.needs;
    const order = ['a', 'b', 'c', 'd'];
    expect(ownShown([row('a'), row('b'), row('c', true), row('d', true)], idOf, needs, order).map(idOf)).toEqual(['c', 'd', 'a', 'b']);
    expect(ownShown([row('a'), row('b'), row('c'), row('d', true)], idOf, needs, order).map(idOf)).toEqual(['d', 'a', 'b', 'c']);
    expect(ownShown([row('a'), row('b'), row('c'), row('d')], idOf, needs, order).map(idOf)).toEqual(order);
    // A new run that needs you: on top of the needs-you part; a new one that does not: on top of the rest.
    expect(ownShown([row('x', true), row('y'), row('a'), row('b', true)], idOf, needs, ['a', 'b']).map(idOf)).toEqual(['x', 'b', 'y', 'a']);
  });

  it('activity never moves a row: the own order ignores the order given', () => {
    const idOf = (r: { id: string }) => r.id;
    expect(ownShown([{ id: 'b' }, { id: 'a' }], idOf, () => false, ['a', 'b']).map(idOf)).toEqual(['a', 'b']);
  });

  it('moveIn puts an id at the index where it ends up', () => {
    expect(moveIn(['a', 'b', 'c', 'd'], 'a', 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveIn(['a', 'b', 'c', 'd'], 'd', 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveIn(['a', 'b'], 'z', 0)).toEqual(['a', 'b']);
  });

  it('placeIn keeps a move in the own order, next to a neighbour of its own part, with hidden ids kept', () => {
    // Base a, n1, b, n2; n1 and n2 need you, shown on top.
    const shown = ['n1', 'n2', 'a', 'b'];
    const needs = new Set(['n1', 'n2']);
    const same = (id: string) => (o: string) => needs.has(o) === needs.has(id);
    expect(placeIn(['a', 'n1', 'b', 'n2'], shown, 'n1', 1, same('n1'))).toEqual(['a', 'b', 'n2', 'n1']);
    expect(placeIn(['a', 'n1', 'b', 'n2'], shown, 'b', 2, same('b'))).toEqual(['b', 'a', 'n1', 'n2']);
    // A project shown in another view only (hidden here) keeps its place.
    expect(placeIn(['a', 'hidden', 'b', 'c'], ['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'hidden', 'b']);
    expect(placeIn(['a', 'hidden', 'b'], ['a', 'b'], 'a', 1)).toEqual(['hidden', 'b', 'a']);
  });

  it('dropRange keeps a drop in its own part; insertionAt counts the middles before the pointer', () => {
    const parts = [true, true, false, false, false];
    expect(dropRange(parts, 0)).toEqual([0, 2]);
    expect(dropRange(parts, 3)).toEqual([2, 5]);
    expect(dropRange([false, false], 1)).toEqual([0, 2]);
    expect(insertionAt([10, 30, 50], 0)).toBe(0);
    expect(insertionAt([10, 30, 50], 31)).toBe(2);
    expect(insertionAt([10, 30, 50], 99)).toBe(3);
  });
});
