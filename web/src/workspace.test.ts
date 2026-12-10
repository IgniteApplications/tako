import { describe, expect, it } from 'vitest';
import {
  EMPTY_WORKSPACE, closeTab, closeTabs, keepTab, loadWorkspace, moveTab, openTab, parseWorkspace, pruneProjects, pruneRows, renameInOrder, renameTab,
  saveWorkspace, serializeWorkspace, setGroupOrder, setPriorityFilter, setRowOrder, setSortByPriority, type TabAddress, type Workspace,
} from './workspace';

const run = (r: string, project = 'p'): TabAddress => ({ kind: 'run', project, run: r });
const names = (ws: Workspace) => ws.tabs.map((t) => `${t.kind === 'run' ? t.run : t.kind === 'pipeline' ? t.name : `changes:${t.project}`}${t.kept ? '' : '*'}`);

describe('tabs (api.md §18.6)', () => {
  it('a single click opens the preview, in place of the current one; a kept tab is never replaced', () => {
    let ws = openTab(EMPTY_WORKSPACE, run('a'), false);
    expect(names(ws)).toEqual(['a*']);
    ws = openTab(ws, run('b'), false);
    expect(names(ws)).toEqual(['b*']);
    ws = keepTab(ws, 0);
    ws = openTab(ws, run('c'), false);
    expect(names(ws)).toEqual(['b', 'c*']);
    expect(ws.active).toBe(1);
  });

  it('a new tab goes right of the active one; a replaced preview keeps its place', () => {
    let ws = openTab(openTab(openTab(EMPTY_WORKSPACE, run('a'), true), run('b'), true), run('c'), false);
    expect(names(ws)).toEqual(['a', 'b', 'c*']);
    ws = { ...ws, active: 0 };
    ws = openTab(ws, run('d'), true);
    expect(names(ws)).toEqual(['a', 'd', 'b', 'c*']);
    ws = { ...ws, active: 0 };
    ws = openTab(ws, run('e'), false);
    expect(names(ws)).toEqual(['a', 'd', 'b', 'e*']);
    expect(ws.active).toBe(3);
  });

  it('already open: activated; a double click keeps it', () => {
    let ws = openTab(openTab(EMPTY_WORKSPACE, run('a'), true), run('b'), false);
    ws = openTab(ws, run('a'), false);
    expect(ws.active).toBe(0);
    ws = openTab(ws, run('b'), true);
    expect(names(ws)).toEqual(['a', 'b']);
    expect(ws.active).toBe(1);
  });

  it('the same run id in two projects is two tabs', () => {
    const ws = openTab(openTab(EMPTY_WORKSPACE, run('a', 'p'), true), run('a', 'q'), true);
    expect(ws.tabs).toHaveLength(2);
  });

  it('closing the active tab passes to its left neighbour, else its right one, else nothing', () => {
    let ws = openTab(openTab(openTab(EMPTY_WORKSPACE, run('a'), true), run('b'), true), run('c'), true);
    ws = closeTab({ ...ws, active: 1 }, 1);
    expect(names(ws)).toEqual(['a', 'c']);
    expect(ws.active).toBe(0);
    ws = closeTab(ws, 0);
    expect(ws.active).toBe(0);
    expect(names(ws)).toEqual(['c']);
    ws = closeTab(ws, 0);
    expect(ws.active).toBeNull();
  });

  it('closing another tab keeps the active one active', () => {
    const ws = closeTab({ ...openTab(openTab(EMPTY_WORKSPACE, run('a'), true), run('b'), true), active: 1 }, 0);
    expect(names(ws)).toEqual(['b']);
    expect(ws.active).toBe(0);
  });

  it('gone things close', () => {
    const ws = openTab(openTab(openTab(EMPTY_WORKSPACE, run('a', 'p'), true), run('b', 'q'), true), run('c', 'p'), true);
    expect(names(closeTabs(ws, (t) => t.project === 'p'))).toEqual(['b']);
  });
});

describe('the saved workspace (api.md §18.7)', () => {
  it('round-trips addresses and choices only', () => {
    const ws: Workspace = {
      view: 'history', active: 1, open: { p: true }, order: {},
      tabs: [{ kind: 'run', project: 'p', run: 'a', kept: true }, { kind: 'pipeline', project: 'q', name: 'review', kept: false }],
    };
    expect(JSON.parse(serializeWorkspace(ws))).toEqual({
      v: 1, view: 'history', active: 1, open: { p: true },
      tabs: [{ kind: 'run', project: 'p', run: 'a', kept: true }, { kind: 'pipeline', project: 'q', name: 'review', kept: false }],
    });
    expect(parseWorkspace(JSON.parse(serializeWorkspace(ws)))).toEqual(ws);
  });

  it('another v, or anything unreadable, is an empty workspace; a bad tab is left out', () => {
    expect(parseWorkspace({ v: 2, tabs: [] })).toEqual(EMPTY_WORKSPACE);
    expect(parseWorkspace('x')).toEqual(EMPTY_WORKSPACE);
    const ws = parseWorkspace({ v: 1, view: 'nope', active: 2, tabs: [{ kind: 'run', project: 'p' }, { kind: 'run', project: 'p', run: 'a', kept: false },
      { kind: 'run', project: 'p', run: 'b', kept: false }], open: { p: 'yes' } });
    expect(ws.view).toBe('runs');
    expect(names(ws)).toEqual(['a*', 'b']); // never two previews
    expect(ws.active).toBe(1);
    expect(ws.open).toEqual({});
  });

  it('blocked or broken storage reads as empty and never throws', () => {
    window.localStorage.setItem('k', '{not json');
    expect(loadWorkspace('k')).toEqual(EMPTY_WORKSPACE);
    const storage = window.localStorage;
    Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('blocked'); }, configurable: true });
    try {
      expect(loadWorkspace('k')).toEqual(EMPTY_WORKSPACE);
      expect(() => saveWorkspace('k', EMPTY_WORKSPACE)).not.toThrow();
    } finally {
      Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
    }
  });
});

describe('a renamed pipeline\'s tab (api.md §27.4)', () => {
  const pipe = (name: string, project = 'p'): TabAddress => ({ kind: 'pipeline', project, name });

  it('keeps its place, its kept and the focus; only its address changes', () => {
    let ws = openTab(openTab(openTab(EMPTY_WORKSPACE, run('a'), true), pipe('review-fix'), true), run('b'), false);
    ws = { ...ws, active: 1 };
    const next = renameTab(ws, pipe('review-fix'), pipe('build-and-check'));
    expect(names(next)).toEqual(['a', 'build-and-check', 'b*']);
    expect(next.active).toBe(1);
  });

  it('a tab already on the new name is closed, so it is open once; nothing open on the old name: unchanged', () => {
    let ws = openTab(openTab(EMPTY_WORKSPACE, pipe('new'), true), pipe('old'), true);
    ws = renameTab(ws, pipe('old'), pipe('new'));
    expect(names(ws)).toEqual(['new']);
    expect(ws.active).toBe(0);
    expect(renameTab(ws, pipe('gone'), pipe('x'))).toBe(ws);
  });

  it('Sessions is a view the workspace keeps (api.md §27.5)', () => {
    expect(parseWorkspace(JSON.parse(serializeWorkspace({ ...EMPTY_WORKSPACE, view: 'sessions' }))).view).toBe('sessions');
  });
});

describe('a Changes tab (api.md §29.10)', () => {
  it('is one per project: opened again, it is activated; it is kept across a reload', () => {
    let ws = openTab(EMPTY_WORKSPACE, run('a'), true);
    ws = openTab(ws, { kind: 'git', project: 'p' }, true);
    ws = openTab(ws, { kind: 'git', project: 'q' }, true);
    ws = openTab(ws, { kind: 'git', project: 'p' }, true);
    expect(names(ws)).toEqual(['a', 'changes:p', 'changes:q']);
    expect(ws.active).toBe(1);
    const again = parseWorkspace(JSON.parse(serializeWorkspace(ws)));
    expect(names(again)).toEqual(['a', 'changes:p', 'changes:q']);
    expect(again.active).toBe(1);
  });
});

describe('your own order (api.md §33.1, §33.3)', () => {
  const three = () => keepTab(keepTab(openTab(openTab(openTab(EMPTY_WORKSPACE, run('a'), true), run('b'), true), run('c'), false), 0), 1);

  it('moveTab moves a tab to any place; it becomes kept, and active follows the tab it named', () => {
    const ws = { ...three(), active: 1 };
    expect(names(ws)).toEqual(['a', 'b', 'c*']);
    const moved = moveTab(ws, 2, 0);
    expect(names(moved)).toEqual(['c', 'a', 'b']);
    expect(moved.active).toBe(2);
    expect(names(moveTab(ws, 0, 2))).toEqual(['b', 'c*', 'a']);
    expect(moveTab(ws, 0, 2).active).toBe(0);
    expect(moveTab(ws, 1, 1)).toBe(ws);
    expect(moveTab(ws, 0, 3)).toBe(ws);
  });

  it('round-trips `order`, still v: 1; missing or unreadable is {}; an empty order is not written', () => {
    const order = { groups: ['q', 'p'], runs: { p: ['r2', 'r1'] }, pipelines: { q: ['review', 'feature'] } };
    const ws: Workspace = { ...EMPTY_WORKSPACE, order };
    const saved = JSON.parse(serializeWorkspace(ws));
    expect(saved.v).toBe(1);
    expect(saved.order).toEqual(order);
    expect(parseWorkspace(saved)).toEqual(ws);
    expect('order' in JSON.parse(serializeWorkspace(EMPTY_WORKSPACE))).toBe(false);
    expect(parseWorkspace({ v: 1, tabs: [] }).order).toEqual({});
    expect(parseWorkspace({ v: 1, tabs: [], order: 'x' }).order).toEqual({});
    expect(parseWorkspace({ v: 1, tabs: [], order: { groups: ['a', 3, 'a', ''], runs: { p: 'x', q: ['r'] }, pipelines: [] } }).order)
      .toEqual({ groups: ['a'], runs: { q: ['r'] } });
  });

  it('setRowOrder and setGroupOrder store a list; null clears it (Sort by activity, Default project order)', () => {
    let ws = setRowOrder(EMPTY_WORKSPACE, 'runs', 'p', ['b', 'a']);
    ws = setGroupOrder(ws, ['q', 'p']);
    expect(ws.order).toEqual({ runs: { p: ['b', 'a'] }, groups: ['q', 'p'] });
    expect(setGroupOrder(setRowOrder(ws, 'runs', 'p', null), null).order).toEqual({});
  });

  it('gone runs leave the order; a project not in the answer keeps its entry; nothing gone is the same value', () => {
    const ws = setRowOrder(setRowOrder(EMPTY_WORKSPACE, 'runs', 'p', ['a', 'archived', 'b']), 'runs', 'unreadable', ['x']);
    const pruned = pruneRows(ws, 'runs', new Map([['p', ['b', 'a', 'new']]]));
    expect(pruned.order.runs).toEqual({ p: ['a', 'b'], unreadable: ['x'] });
    expect(pruneRows(pruned, 'runs', new Map([['p', ['a', 'b']]]))).toBe(pruned);
  });

  it('a project E13 no longer lists loses its entries', () => {
    let ws = setGroupOrder(EMPTY_WORKSPACE, ['p', 'q']);
    ws = setRowOrder(setRowOrder(ws, 'runs', 'q', ['r']), 'pipelines', 'q', ['review']);
    expect(pruneProjects(ws, new Set(['p'])).order).toEqual({ groups: ['p'] });
    expect(pruneProjects(ws, new Set(['p', 'q']))).toBe(ws);
  });

  it('a pipeline rename keeps its place', () => {
    const ws = setRowOrder(EMPTY_WORKSPACE, 'pipelines', 'p', ['feature', 'review', 'fix']);
    expect(renameInOrder(ws, 'p', 'review', 'review-fix').order.pipelines).toEqual({ p: ['feature', 'review-fix', 'fix'] });
    expect(renameInOrder(ws, 'p', 'nope', 'x')).toBe(ws);
  });
});

describe('priority filter and sort (api.md §48.8)', () => {
  it('survive a reload; an unknown value is All; both All and sort off leave no key', () => {
    let ws = setPriorityFilter(EMPTY_WORKSPACE, 'runs', 'high');
    ws = setSortByPriority(ws, true);
    const back = parseWorkspace(JSON.parse(serializeWorkspace(ws)));
    expect(back.priority).toEqual({ runs: 'high', pipelines: null });
    expect(back.sort).toBe('priority');
    expect(parseWorkspace({ v: 1, priority: { runs: 'urgent', pipelines: 'none' }, sort: 'name' })).toMatchObject({ priority: { runs: null, pipelines: 'none' } });
    expect(parseWorkspace({ v: 1, sort: 'name' }).sort).toBeUndefined();
    const off = setSortByPriority(setPriorityFilter(ws, 'runs', null), false);
    expect(JSON.parse(serializeWorkspace(off))).not.toHaveProperty('priority');
    expect(JSON.parse(serializeWorkspace(off))).not.toHaveProperty('sort');
  });
});
