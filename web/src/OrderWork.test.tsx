// Your own order (api.md §33): drag tabs, runs, pipelines and projects with pointer events, or move them with
// Alt+Shift+arrows; needs-you stays on top; the order is kept in the browser's saved workspace.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { fixtureServer } from './fixtureSource';
import { TabStrip } from './TabStrip';
import { edgeSpeed } from './useReorder';
import { pipelinesOf } from './fixtures.test-util';
import type { Tab } from './workspace';

const KEY = 'tako.fixtures.workspace';
const TAKO = '-Users-you-dev-Tako';
const ROW = 20;

// jsdom has no layout: each element is ROW px high (or 100 px wide), stacked by its place among its siblings, so the
// drop maths has middles to compare with.
const realRect = HTMLElement.prototype.getBoundingClientRect;
beforeAll(() => {
  HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
    // A group (its head 30 px above its rows, 10 px below them): where its rows may still drop.
    if (this.hasAttribute('data-reorder-area')) return new DOMRect(0, -30, 100, (this.querySelector('ul')?.children.length ?? 0) * ROW + 40);
    const i = this.parentElement ? [...this.parentElement.children].indexOf(this) : 0;
    return new DOMRect(i * 100, i * ROW, 100, ROW);
  };
});
afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = realRect;
});
beforeEach(() => window.history.replaceState(null, '', '/'));

const open = () => render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
const saved = () => JSON.parse(window.localStorage.getItem(KEY) ?? '{}');
/** The run ids of a group's rows, as shown. */
const rowsOf = (list: HTMLElement) => within(list).getAllByRole('listitem').map((li) => li.querySelector('[title]')?.getAttribute('title') ?? '');
/** Tako's run list once App has made its first pick (the first run that needs you open as the preview). That pick is an
 *  effect after E33's list shows: on a slow machine it is still pending when the list is found, and the first event of a
 *  gesture would run it, changing the selection under the test. */
const takoRuns = async () => {
  const list = await screen.findByRole('list', { name: 'Runs in Tako' });
  await waitFor(() => expect(screen.queryByRole('tab', { selected: true })).not.toBeNull());
  return list;
};

/** A press, a move past 4 px to `y` (a row's middle is i * ROW + ROW / 2), and a release there. */
function drag(el: HTMLElement, y: number, x = 50) {
  fireEvent.pointerDown(el, { button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y + 30 });
  fireEvent.pointerMove(el, { pointerId: 1, buttons: 1, clientX: x, clientY: y });
  fireEvent.pointerUp(el, { pointerId: 1, clientX: x, clientY: y });
}

describe('runs in your own order (api.md §33.2, §33.4)', () => {
  it('a drag moves a run, stores the whole list, and the click that ends it opens nothing; a 3 px move is a click', async () => {
    open();
    const list = await takoRuns();
    await waitFor(() => expect(rowsOf(list).length).toBeGreaterThan(3));
    const before = rowsOf(list);
    const selected = () => screen.queryByRole('tab', { selected: true })?.getAttribute('title') ?? null;
    const was = selected();
    const rows = within(list).getAllByRole('listitem');
    // The last row (no wait) dragged above the second-to-last.
    const from = rows.length - 1;
    const button = within(rows[from]).getAllByRole('button')[0];
    drag(button, (from - 1) * ROW + 2);
    fireEvent.click(button);
    const after = [...before.slice(0, from - 1), before[from], before[from - 1]];
    expect(rowsOf(list)).toEqual(after);
    expect(saved().order.runs[TAKO]).toEqual(after);
    expect(selected()).toBe(was);
    // A 3 px move and a release: a click, which opens the run as the preview.
    const first = within(within(list).getAllByRole('listitem')[0]).getAllByRole('button')[0];
    fireEvent.pointerDown(first, { button: 0, isPrimary: true, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(first, { pointerId: 1, buttons: 1, clientX: 13, clientY: 10 });
    fireEvent.pointerUp(first, { pointerId: 1, clientX: 13, clientY: 10 });
    fireEvent.click(first);
    await waitFor(() => expect(selected()).toContain(after[0]));
    expect(rowsOf(list)).toEqual(after);
  });

  it('a drop line shows while dragging; Escape puts it back', async () => {
    open();
    const list = await takoRuns();
    await waitFor(() => expect(rowsOf(list).length).toBeGreaterThan(3));
    const before = rowsOf(list);
    const rows = within(list).getAllByRole('listitem');
    const last = rows.length - 1;
    fireEvent.pointerDown(rows[last], { button: 0, isPrimary: true, pointerId: 1, clientX: 50, clientY: last * ROW + 10 });
    fireEvent.pointerMove(rows[last], { pointerId: 1, buttons: 1, clientX: 50, clientY: (last - 1) * ROW + 2 });
    expect(rows[last - 1].getAttribute('data-drop')).toBe('before');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(rows[last - 1].getAttribute('data-drop')).toBeNull();
    fireEvent.pointerUp(rows[last], { pointerId: 1, clientX: 50, clientY: (last - 1) * ROW + 2 });
    expect(rowsOf(list)).toEqual(before);
    expect(saved().order).toBeUndefined();
  });

  it('a run that needs you stays on top: a drop above it lands right below it; the keys there say why', async () => {
    open();
    const list = await takoRuns();
    await waitFor(() => expect(within(list).getAllByRole('listitem')[0].textContent).toContain('waiting for you'));
    const before = rowsOf(list);
    const rows = within(list).getAllByRole('listitem');
    const needs = rows.filter((li) => li.textContent?.includes('waiting for you')).length;
    const last = rows.length - 1;
    expect(needs).toBeLessThan(last);
    fireEvent.pointerDown(rows[last], { button: 0, isPrimary: true, pointerId: 1, clientX: 50, clientY: last * ROW + 10 });
    fireEvent.pointerMove(rows[last], { pointerId: 1, buttons: 1, clientX: 50, clientY: 1 });
    expect(document.documentElement.hasAttribute('data-reordering')).toBe(true);
    expect(rows[needs].getAttribute('data-drop')).toBe('before');
    fireEvent.pointerUp(rows[last], { pointerId: 1, clientX: 50, clientY: 1 });
    expect(document.documentElement.hasAttribute('data-reordering')).toBe(false);
    const after = [...before.slice(0, needs), before[last], ...before.slice(needs, last)];
    expect(rowsOf(list)).toEqual(after);
    // The moved run is now the first below the needs-you rows: one more up meets them.
    const button = within(within(list).getAllByRole('listitem')[needs]).getAllByRole('button')[0];
    fireEvent.keyDown(button, { key: 'ArrowUp', altKey: true, shiftKey: true });
    expect(rowsOf(list)).toEqual(after);
    const line = screen.getByText('Runs that need you stay on top');
    expect(line.getAttribute('aria-live')).toBe('polite');
    // Again at the limit: the line changes, so it is read again.
    const once = line.textContent;
    fireEvent.keyDown(button, { key: 'ArrowUp', altKey: true, shiftKey: true });
    expect(line.textContent).not.toBe(once);
    expect(line.textContent?.trim()).toBe('Runs that need you stay on top');
  });

  it('a release over its own group\'s head drops at the top of its part, as the line showed', async () => {
    open();
    const list = await takoRuns();
    await waitFor(() => expect(within(list).getAllByRole('listitem')[0].textContent).toContain('waiting for you'));
    const before = rowsOf(list);
    const rows = within(list).getAllByRole('listitem');
    const needs = rows.filter((li) => li.textContent?.includes('waiting for you')).length;
    const last = rows.length - 1;
    fireEvent.pointerDown(rows[last], { button: 0, isPrimary: true, pointerId: 1, clientX: 50, clientY: last * ROW + 10 });
    fireEvent.pointerMove(rows[last], { pointerId: 1, buttons: 1, clientX: 50, clientY: -15 });
    expect(rows[needs].getAttribute('data-drop')).toBe('before');
    fireEvent.pointerUp(rows[last], { pointerId: 1, clientX: 50, clientY: -15 });
    expect(rowsOf(list)).toEqual([...before.slice(0, needs), before[last], ...before.slice(needs, last)]);
  });

  it('a run dragged below its own group (onto the next project) does not drop: no line, no move', async () => {
    open();
    const list = await takoRuns();
    await waitFor(() => expect(rowsOf(list).length).toBeGreaterThan(3));
    const before = rowsOf(list);
    const rows = within(list).getAllByRole('listitem');
    const from = rows.length - 2;
    expect(rows[from].textContent).not.toContain('waiting for you');
    const below = rows.length * ROW + 40;
    fireEvent.pointerDown(rows[from], { button: 0, isPrimary: true, pointerId: 1, clientX: 50, clientY: from * ROW + 10 });
    fireEvent.pointerMove(rows[from], { pointerId: 1, buttons: 1, clientX: 50, clientY: below });
    expect(list.querySelector('[data-drop]')).toBeNull();
    fireEvent.pointerUp(rows[from], { pointerId: 1, clientX: 50, clientY: below });
    expect(rowsOf(list)).toEqual(before);
    expect(saved().order).toBeUndefined();
  });

  it('Alt+Shift+↑/↓ on a row moves it one place, says where, keeps the focus; Sort by activity clears it', async () => {
    open();
    const list = await takoRuns();
    await waitFor(() => expect(rowsOf(list).length).toBeGreaterThan(3));
    const before = rowsOf(list);
    const n = before.length;
    const button = within(within(list).getAllByRole('listitem')[n - 1]).getAllByRole('button')[0];
    button.focus();
    fireEvent.keyDown(button, { key: 'ArrowUp', altKey: true, shiftKey: true });
    const after = [...before.slice(0, n - 2), before[n - 1], before[n - 2]];
    expect(rowsOf(list)).toEqual(after);
    expect(document.activeElement).toBe(button);
    expect(screen.getByText(`Moved to ${n - 1} of ${n}`).getAttribute('aria-live')).toBe('polite');
    // Without Alt, or past the end of its part: nothing.
    fireEvent.keyDown(button, { key: 'ArrowUp', shiftKey: true });
    fireEvent.keyDown(button, { key: 'ArrowDown', altKey: true, shiftKey: true });
    fireEvent.keyDown(button, { key: 'ArrowDown', altKey: true, shiftKey: true });
    expect(rowsOf(list)).toEqual(before);
    const group = screen.getAllByRole('region', { name: 'Tako' })[0];
    fireEvent.click(within(group).getByRole('button', { name: 'More for Tako' }));
    fireEvent.click(within(group).getByRole('menuitem', { name: 'Sort by activity' }));
    expect(saved().order).toBeUndefined();
    expect(rowsOf(list)).toEqual(before);
  });

  it('a new run goes on top of your order (below what needs you); a gone one drops out of it, and the order survives a reload', async () => {
    const real = fixtureServer();
    let extra: string | null = null;
    const server = {
      ...real,
      allRuns: async () => {
        const all = await real.allRuns();
        if (extra === null) return all;
        return {
          ...all,
          projects: all.projects.map((p) => (p.id !== TAKO ? p : { ...p, runs: [...p.runs.slice(1), { ...p.runs[p.runs.length - 1], id: extra! }] })),
        };
      },
    };
    const first = render(<App connectTo={() => Promise.resolve(server)} pollMs={20} />);
    let list = await takoRuns();
    await waitFor(() => expect(rowsOf(list).length).toBeGreaterThan(3));
    const before = rowsOf(list);
    const n = before.length;
    const button = within(within(list).getAllByRole('listitem')[n - 1]).getAllByRole('button')[0];
    fireEvent.keyDown(button, { key: 'ArrowUp', altKey: true, shiftKey: true });
    const mine = [...before.slice(0, n - 2), before[n - 1], before[n - 2]];
    expect(saved().order.runs[TAKO]).toEqual(mine);
    first.unmount();

    render(<App connectTo={() => Promise.resolve(server)} pollMs={20} />);
    list = await takoRuns();
    await waitFor(() => expect(rowsOf(list)).toEqual(mine));
    // The first run is gone (archived), a new one is listed.
    extra = 'new-run';
    await waitFor(() => expect(rowsOf(list)).not.toContain(before[0]));
    const shown = rowsOf(list);
    const needsTop = within(list).getAllByRole('listitem').filter((li) => li.textContent?.includes('waiting for you')).length;
    expect(shown[needsTop]).toBe('new-run');
    await waitFor(() => expect(saved().order.runs[TAKO]).not.toContain(before[0]));
  });
});

describe('projects in your own order (api.md §33.2 group order, §33.7 #3, #4)', () => {
  it('Alt+Shift+↓ on a group head moves the project in Runs, Pipelines and History alike; Default project order clears it', async () => {
    open();
    const nav = await screen.findByRole('navigation', { name: 'Runs' });
    await waitFor(() => expect(within(nav).getAllByRole('region').length).toBeGreaterThan(1));
    const heads = () => within(nav).getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    const before = heads();
    // The last group moved up one place, inside its part (here both need you).
    const regions = within(nav).getAllByRole('region');
    const last = regions.length - 1;
    expect(regions[last].textContent?.includes('waiting for you')).toBe(regions[last - 1].textContent?.includes('waiting for you'));
    const toggle = within(regions[last]).getAllByRole('button')[0];
    toggle.focus();
    fireEvent.keyDown(toggle, { key: 'ArrowUp', altKey: true, shiftKey: true });
    const moved = heads();
    expect(moved[last - 1]).toBe(before[last]);
    expect(document.activeElement).toBe(toggle);
    expect(saved().order.groups.length).toBeGreaterThan(1);
    // Pipelines shows the same project order (all its groups, no needs-you part).
    await pipelinesOf('Tako');
    const pnav = await screen.findByRole('navigation', { name: 'Pipelines' });
    const pheads = [...pnav.children].filter((el) => el.tagName === 'SECTION').map((r) => r.getAttribute('aria-label'));
    expect(pheads.indexOf(before[last]!)).toBeLessThan(pheads.indexOf(before[last - 1]!));
    const group = within(pnav).getAllByRole('region', { name: 'Tako' })[0];
    fireEvent.click(within(group).getByRole('button', { name: 'More for Tako' }));
    expect(within(group).queryByRole('menuitem', { name: 'Sort by activity' })).toBeNull();
    fireEvent.click(within(group).getByRole('menuitem', { name: 'Default project order' }));
    expect(saved().order).toBeUndefined();
  });
});

describe('pipelines in your own order (api.md §33.2)', () => {
  it('a drag moves a pipeline and stores the names', async () => {
    open();
    const group = await pipelinesOf('Tako');
    const list = await group.findByRole('list', { name: 'Pipelines' });
    const names = () => within(list).getAllByRole('listitem').map((li) => li.querySelector('button')?.textContent ?? '');
    await waitFor(() => expect(names().length).toBeGreaterThan(1));
    const before = names();
    const rows = within(list).getAllByRole('listitem');
    drag(within(rows[1]).getAllByRole('button')[0], 2);
    const after = [before[1], before[0], ...before.slice(2)];
    expect(names()).toEqual(after);
    expect(saved().order.pipelines[TAKO]).toHaveLength(before.length);
  });
});

describe('tabs (api.md §33.3)', () => {
  const tab = (run: string): Tab => ({ kind: 'run', project: 'p', run, kept: true });
  const strip = (onMove = vi.fn(), onActivate = vi.fn()) => {
    render(
      <TabStrip
        tabs={[tab('a'), tab('b'), tab('c')]} active={0} projectName={() => 'p'} sign={() => null}
        onActivate={onActivate} onKeep={vi.fn()} onClose={vi.fn()} onMove={onMove}
      />,
    );
    return { onMove, onActivate, tabs: screen.getAllByRole('tab') };
  };

  it('a drag right moves a tab to where it is dropped; the click after it activates nothing', () => {
    const { onMove, onActivate, tabs } = strip();
    // Tab i spans i * 100 .. i * 100 + 100: past c's middle (250) is after c.
    fireEvent.pointerDown(tabs[0], { button: 0, isPrimary: true, pointerId: 1, clientX: 10, clientY: 5 });
    fireEvent.pointerMove(tabs[0], { pointerId: 1, buttons: 1, clientX: 260, clientY: 5 });
    expect(tabs[2].parentElement?.getAttribute('data-drop')).toBe('after');
    fireEvent.pointerUp(tabs[0], { pointerId: 1, clientX: 260, clientY: 5 });
    fireEvent.click(tabs[0]);
    expect(onMove).toHaveBeenCalledWith(0, 2);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('a middle press never drags; a click still activates', () => {
    const { onMove, onActivate, tabs } = strip();
    fireEvent.pointerDown(tabs[1], { button: 1, isPrimary: true, pointerId: 1, clientX: 110, clientY: 5 });
    fireEvent.pointerMove(tabs[1], { pointerId: 1, buttons: 1, clientX: 260, clientY: 5 });
    fireEvent.pointerUp(tabs[1], { pointerId: 1, clientX: 260, clientY: 5 });
    expect(onMove).not.toHaveBeenCalled();
    fireEvent.click(tabs[1]);
    expect(onActivate).toHaveBeenCalledWith(1);
  });

  it('a press let go off the tab, then a hover past 4 px, is no drag; the next click activates', () => {
    const { onMove, onActivate, tabs } = strip();
    fireEvent.pointerDown(tabs[0], { button: 0, isPrimary: true, pointerId: 1, clientX: 98, clientY: 5 });
    // Released outside the tab: it never hears the pointerup. Later the pointer passes over it, no button held.
    fireEvent.pointerMove(tabs[0], { pointerId: 1, buttons: 0, clientX: 260, clientY: 5 });
    expect(document.querySelector('[data-drop]')).toBeNull();
    fireEvent.pointerUp(tabs[0], { pointerId: 1, clientX: 260, clientY: 5 });
    fireEvent.click(tabs[0]);
    expect(onMove).not.toHaveBeenCalled();
    expect(onActivate).toHaveBeenCalledWith(0);
  });

  it('a drag whose release never reaches the tab (window blur) ends; Escape is free again', () => {
    const { onMove, tabs } = strip();
    fireEvent.pointerDown(tabs[0], { button: 0, isPrimary: true, pointerId: 1, clientX: 10, clientY: 5 });
    fireEvent.pointerMove(tabs[0], { pointerId: 1, buttons: 1, clientX: 260, clientY: 5 });
    expect(document.querySelector('[data-drop]')).not.toBeNull();
    fireEvent.blur(window);
    expect(document.querySelector('[data-drop]')).toBeNull();
    expect(fireEvent.keyDown(window, { key: 'Escape' })).toBe(true);
    expect(onMove).not.toHaveBeenCalled();
  });

  it('after Escape only the release click is swallowed, not a later one', async () => {
    const { onActivate, tabs } = strip();
    fireEvent.pointerDown(tabs[0], { button: 0, isPrimary: true, pointerId: 1, clientX: 10, clientY: 5 });
    fireEvent.pointerMove(tabs[0], { pointerId: 1, buttons: 1, clientX: 260, clientY: 5 });
    fireEvent.keyDown(window, { key: 'Escape' });
    // The release lands where no click follows on the tab; a later keyboard click must still work.
    fireEvent.pointerUp(tabs[0], { pointerId: 1, clientX: 260, clientY: 5 });
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(tabs[0]);
    expect(onActivate).toHaveBeenCalledWith(0);
  });

  it('Alt+Shift+←/→ on a tab moves it one place and says where', () => {
    const { onMove, tabs } = strip();
    fireEvent.keyDown(tabs[1], { key: 'ArrowRight', altKey: true, shiftKey: true });
    expect(onMove).toHaveBeenLastCalledWith(1, 2);
    expect(screen.getByText('Moved to 3 of 3')).toBeTruthy();
    fireEvent.keyDown(tabs[0], { key: 'ArrowLeft', altKey: true, shiftKey: true });
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it('in the app, a dragged tab becomes kept, stays active, and the order is saved', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1234');
    open();
    const runs = await takoRuns();
    await waitFor(() => expect(rowsOf(runs).length).toBeGreaterThan(3));
    // A kept tab and the preview, which is active: it is dragged to the other end.
    fireEvent.doubleClick(within(within(runs).getAllByRole('listitem')[1]).getAllByRole('button')[0]);
    fireEvent.click(within(within(runs).getAllByRole('listitem')[2]).getAllByRole('button')[0]);
    const strip = await screen.findByRole('tablist', { name: 'Open tabs' });
    const preview = () => within(strip).getAllByRole('tab').findIndex((t) => t.getAttribute('aria-label')?.includes('(preview)'));
    await waitFor(() => expect(preview()).not.toBe(-1));
    const tabs = within(strip).getAllByRole('tab');
    const from = preview();
    expect(tabs[from].getAttribute('aria-selected')).toBe('true');
    const to = from === 0 ? tabs.length - 1 : 0;
    const named = tabs[from].getAttribute('title');
    fireEvent.pointerDown(tabs[from], { button: 0, isPrimary: true, pointerId: 1, clientX: from * 100 + 50, clientY: 5 });
    fireEvent.pointerMove(tabs[from], { pointerId: 1, buttons: 1, clientX: to === 0 ? 10 : to * 100 + 90, clientY: 5 });
    fireEvent.pointerUp(tabs[from], { pointerId: 1, clientX: to === 0 ? 10 : to * 100 + 90, clientY: 5 });
    const now = within(strip).getAllByRole('tab');
    expect(now[to].getAttribute('title')).toBe(named);
    expect(now[to].getAttribute('aria-selected')).toBe('true');
    expect(now[to].getAttribute('aria-label')).not.toContain('(preview)');
    await waitFor(() => expect(saved().tabs[to].kept).toBe(true));
    expect(saved().active).toBe(to);
  });
});

describe('edge scrolling (api.md §33.4)', () => {
  // The view runs from 38 (below the sticky head) to 400; the edge is 24 px.
  const view = [38, 400] as const;
  it('scrolls near an edge below the sticky head, not in the head\'s zone above it, and stops at its own group', () => {
    expect(edgeSpeed(50, view, [0, 900])).toBeLessThan(0);
    expect(edgeSpeed(70, view, [0, 900])).toBe(0);
    expect(edgeSpeed(390, view, [0, 900])).toBeGreaterThan(0);
    // Its own list already starts or ends in view: no further that way.
    expect(edgeSpeed(50, view, [40, 900])).toBe(0);
    expect(edgeSpeed(390, view, [0, 380])).toBe(0);
  });
});

describe('the pipelines menu (api.md §33.7 #4)', () => {
  it('says Default order, not Sort by activity, once your own order is set', async () => {
    open();
    const group = await pipelinesOf('Tako');
    const list = await group.findByRole('list', { name: 'Pipelines' });
    await waitFor(() => expect(within(list).getAllByRole('listitem').length).toBeGreaterThan(1));
    const button = within(within(list).getAllByRole('listitem')[1]).getAllByRole('button')[0];
    fireEvent.keyDown(button, { key: 'ArrowUp', altKey: true, shiftKey: true });
    fireEvent.click(group.getByRole('button', { name: 'More for Tako' }));
    expect(group.queryByRole('menuitem', { name: 'Sort by activity' })).toBeNull();
    fireEvent.click(group.getByRole('menuitem', { name: 'Default order' }));
    expect(saved().order).toBeUndefined();
  });
});
