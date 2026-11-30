// A drawing that grows (child lines come, a flow opens) keeps its place: refitted only once it no longer fits, and the
// block that waits is kept in view (api.md §34.2).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { Canvas } from './Canvas';
import { fold } from './fold';
import { parseLiveMessage } from './parse';
import { subagentsOf, type SubagentCard } from './subagents';
import { recorded } from './fixtures.test-util';

type View = { x: number; y: number; zoom: number };
let current: View = { x: 0, y: 0, zoom: 1 };
const setViewport = vi.fn((view: View, _how?: { duration?: number }) => {
  current = view;
  return Promise.resolve(true);
});
const getViewport = () => current;
let width = 1600;
vi.mock('@xyflow/react', async (load) => {
  const rf = await load<typeof import('@xyflow/react')>();
  return {
    ...rf,
    useReactFlow: () => ({ ...rf.useReactFlow(), setViewport, getViewport }),
    useViewportStore: <T,>(pick: (s: ReturnType<typeof rf.useViewportStore>) => T) => pick({ ...rf.useViewportStore(), width }),
  };
});

const bugfix = recorded('bugfix-tkt-1234');
const run = fold(bugfix.graph, bugfix.events);

/** `n` calls one after another: n columns once their flow is open. */
function calls(n: number): SubagentCard[] {
  const messages = Array.from({ length: n }, (_, i) => [
    parseLiveMessage({ subagent: `a${i}`, started: { call: `t${i}`, agent: `agent-${i}`, job: 'j', prompt: 'p' } }, 10 * i + 1),
    parseLiveMessage({ subagent: `a${i}`, ended: { status: 'completed', summary: 's', tokens: 1, tools: 1, ms: 1 } }, 10 * i + 2),
  ]).flat();
  return subagentsOf(messages, { working: false, endedTurns: new Set(), wait: null });
}

/** Where the top-level card `id` is on screen under `v`: left, top, right, bottom. */
function onScreen(id: string, v: View): [number, number, number, number] {
  const node = [...document.querySelectorAll<HTMLElement>('.react-flow__node')].find((n) => n.dataset.id === id)!;
  let [x, y] = /translate\(([-\d.]+)px, ?([-\d.]+)px/.exec(node.style.transform)!.slice(1).map(Number);
  x = x * v.zoom + v.x;
  y = y * v.zoom + v.y;
  return [x, y, x + parseFloat(node.style.width) * v.zoom, y + parseFloat(node.style.height) * v.zoom];
}

describe('a growing drawing (api.md §34.2)', () => {
  beforeEach(() => {
    setViewport.mockClear();
    current = { x: 0, y: 0, zoom: 1 };
    width = 1600;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1600);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900);
  });
  afterEach(() => vi.restoreAllMocks());

  const draw = (cards: SubagentCard[], open: boolean) => (
    <Canvas
      graph={bugfix.graph} run={run} values={new Map()} selectedId={null} onSelect={() => {}}
      subagents={new Map([['fix', cards]])} onChild={() => {}} flows={new Set(open ? ['fix'] : [])} onFlow={() => {}}
    />
  );

  it('keeps its top-left while it still fits; fitted again once it no longer does', () => {
    const { rerender } = render(draw([], false));
    expect(setViewport).toHaveBeenCalled();
    setViewport.mockClear();
    rerender(draw(calls(2), false)); // two child lines and "Show flow": taller, still in view
    expect(setViewport).not.toHaveBeenCalled();
    rerender(draw(calls(14), true)); // fourteen columns: wider than the canvas
    expect(setViewport).toHaveBeenCalled();
    const [left, top] = onScreen('approve', current);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(top).toBeGreaterThanOrEqual(0);
  });

  it('in the user\'s own view, a flow opening never pushes the waiting gate out of view', () => {
    const { rerender } = render(draw(calls(3), false));
    fireEvent.wheel(document.querySelector('.react-flow__pane')!, { deltaY: 100 });
    current = { x: 1600 - 24 - (onScreen('approve', { x: 0, y: 0, zoom: 1 })[2]), y: 24, zoom: 1 }; // the gate at the right edge
    setViewport.mockClear();
    rerender(draw(calls(3), true));
    const moved = setViewport.mock.calls.at(-1);
    expect(moved?.[1]?.duration).toBe(200); // panned, not refitted
    const [left, top, right, bottom] = onScreen('approve', current);
    expect([left >= 0, top >= 0, right <= 1600, bottom <= 900]).toEqual([true, true, true, true]);
  });
});
