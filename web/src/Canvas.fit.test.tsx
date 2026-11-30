import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { Canvas, lookAt } from './Canvas';
import { READABLE, fitOn } from './builderRules';
import { fold } from './fold';
import { layout } from './layout';
import { recorded } from './fixtures.test-util';

const setViewport = vi.fn((_view: { x: number; y: number; zoom: number }, _how?: { duration?: number }) => Promise.resolve(true));
let width = 800;
vi.mock('@xyflow/react', async (load) => {
  const rf = await load<typeof import('@xyflow/react')>();
  return {
    ...rf,
    useReactFlow: () => ({ ...rf.useReactFlow(), setViewport }),
    useViewportStore: <T,>(pick: (s: ReturnType<typeof rf.useViewportStore>) => T) => pick({ ...rf.useViewportStore(), width }),
  };
});

const bugfix = recorded('bugfix-tkt-1234');
const run = fold(bugfix.graph, bugfix.events);

/** The canvas box measures `w` × `h`; an element with `data-panel` covers its right side from `panelLeft`. */
function measure(w: number, h: number) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(w);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(h);
}
function panelFrom(left: number, boxRight: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-panel') ? new DOMRect(left, 0, boxRight - left, 600) : new DOMRect(0, 0, boxRight, 600);
  });
}
const lastView = () => setViewport.mock.calls.at(-1)?.[0];

/** Where the top-level card `id` is on screen under `v`: left, right and its middle's height. */
function onScreen(id: string, v: { x: number; y: number; zoom: number }): [number, number, number] {
  const node = [...document.querySelectorAll<HTMLElement>('.react-flow__node')].find((n) => n.dataset.id === id)!;
  const [x, y] = /translate\(([-\d.]+)px, ?([-\d.]+)px/.exec(node.style.transform)!.slice(1).map(Number);
  const middle = (y + parseFloat(node.style.height) / 2) * v.zoom + v.y;
  return [x * v.zoom + v.x, (x + parseFloat(node.style.width)) * v.zoom + v.x, middle];
}

describe('Canvas fit (the builder\'s rule)', () => {
  beforeEach(() => {
    setViewport.mockClear();
    width = 800;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.querySelectorAll('[data-panel]').forEach((p) => p.remove());
  });

  const draw = (selectedId: string | null = null, panel: string | null = selectedId) => (
    <Canvas graph={bugfix.graph} run={run} values={new Map()} selectedId={selectedId} panel={panel} onSelect={() => {}} />
  );

  it('never fits below 0.8: a drawing too wide for the canvas opens at 0.8, centred on the block that waits', () => {
    measure(420, 300);
    width = 420;
    render(draw());
    const v = lastView()!;
    expect(v.zoom).toBe(READABLE);
    // Rows wrap at the canvas width, so the gate starts its row: at the left margin, and scrolled down to the middle.
    const [left, right, middle] = onScreen('approve', v);
    expect(left).toBe(24);
    expect(right).toBeLessThanOrEqual(420);
    expect(middle).toBeCloseTo(150);
  });

  it('a panel opening refits into what it leaves in view, and closing it refits to the whole canvas', () => {
    measure(1000, 600);
    panelFrom(1000, 1000);
    const { rerender } = render(draw());
    setViewport.mockClear();
    const aside = document.createElement('aside');
    aside.setAttribute('data-panel', '');
    document.body.append(aside);
    panelFrom(500, 1000); // a 500px panel over the right half
    rerender(draw('approve'));
    const open = lastView()!;
    expect(open.zoom).toBeGreaterThanOrEqual(READABLE);
    const [left, right] = onScreen('approve', open);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(500);

    setViewport.mockClear();
    aside.remove();
    rerender(draw(null));
    const closed = lastView()!;
    expect(closed).not.toEqual(open);
    expect(onScreen('approve', closed)[1]).toBeLessThanOrEqual(1000);
  });

  it('once the user pans, a new width or a panel no longer refits; the opened card is only panned into view', () => {
    measure(1000, 600);
    const { rerender } = render(draw());
    fireEvent.wheel(document.querySelector('.react-flow__pane')!, { deltaY: 100 });
    setViewport.mockClear();
    width = 700;
    rerender(draw());
    expect(setViewport).not.toHaveBeenCalled();
    rerender(draw('approve'));
    // A pan into view is animated; a refit is not.
    expect(setViewport.mock.calls.every(([, how]) => how?.duration === 200)).toBe(true);
  });

  it('opening a panel on a card never lays the drawing out again', () => {
    measure(1000, 600);
    const { rerender } = render(draw(null));
    const where = () => [...document.querySelectorAll<HTMLElement>('.react-flow__node')].map((n) => n.style.transform);
    const before = where();
    rerender(draw('approve'));
    expect(where()).toEqual(before);
  });

  it('the result panel opening is watched for its width, as a block\'s panel is', () => {
    const observe = vi.spyOn(ResizeObserver.prototype, 'observe');
    const { rerender } = render(draw(null));
    const aside = document.createElement('aside');
    aside.setAttribute('data-panel', '');
    document.body.append(aside);
    observe.mockClear();
    rerender(draw(null, '#result'));
    expect(observe).toHaveBeenCalledWith(aside);
  });
});

describe('fitOn', () => {
  const drawing = { x: 0, y: 0, width: 3000, height: 200 };
  const card = (x: number) => ({ x, y: 0, width: 240, height: 80 });

  it('a drawing that fits at 0.8 or more is fitted whole, as fitFor does', () => {
    const v = fitOn({ x: 0, y: 0, width: 800, height: 400 }, card(0), 1000, 600)!;
    expect(v).toEqual({ x: 100, y: 100, zoom: 1 });
  });

  it('too big: 0.8, the target centred, the height centred when it fits', () => {
    const v = fitOn(drawing, card(1500), 800, 600)!;
    expect(v.zoom).toBe(0.8);
    expect((1500 + 120) * 0.8 + v.x).toBeCloseTo(400);
    expect(v.y).toBeCloseTo((600 - 200 * 0.8) / 2);
  });

  it('a target at the start or the end: the drawing\'s edge stays at the margin, never further in', () => {
    expect(fitOn(drawing, card(0), 800, 600)!.x).toBe(24);
    const end = fitOn(drawing, card(2760), 800, 600)!;
    expect(3000 * 0.8 + end.x).toBe(800 - 24);
  });
});

describe('lookAt', () => {
  const placed = layout(bugfix.graph, () => 60, 2000).nodes;

  it('the block whose panel is open, else the one that waits', () => {
    expect(lookAt(placed, run, 'fix')).toBe('fix');
    expect(lookAt(placed, run, null)).toBe('approve');
  });

  it('nothing waits or runs: the start', () => {
    const quiet = fold(bugfix.graph, bugfix.events.filter((e) => e.type === 'run-started'));
    expect(lookAt(placed, quiet, null)).toBe(placed[0].id);
  });
});
