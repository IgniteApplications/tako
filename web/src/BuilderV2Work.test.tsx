// Builder v2 (api.md §21.6, §21.7): quick actions on a card and their keys, refusals next to the card, drag with a drop
// line, Shift-click and Repeat until…, the loop panel, zoom, undo through E30, and "approval" in the UI's words.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReactFlow, type Node, type ReactFlowProps } from '@xyflow/react';
import { App } from './App';
import { APPROVAL_TITLE } from './Builder';
import { REDO_TITLE, UNDO_TITLE } from './BuilderCanvas';
import { MAX_HINT } from './CardBar';
import { fixtureServer } from './fixtureSource';
import { pipelinesOf, showPipelines } from './fixtures.test-util';
import type { EditBody, EditOp, TextBody } from './contract';
import type { Server } from './data';
import { EditorView } from '@codemirror/view';

vi.mock('@xyflow/react', async (load) => {
  const real = await load<typeof import('@xyflow/react')>();
  const { createElement } = await import('react');
  return { ...real, ReactFlow: vi.fn((props: ReactFlowProps) => createElement(real.ReactFlow, props)) };
});

const TAKO = '-Users-you-dev-Tako';

const flow = (): ReactFlowProps => {
  const call = vi.mocked(ReactFlow).mock.lastCall;
  if (!call) throw new Error('React Flow was not drawn');
  return call[0] as ReactFlowProps;
};

Object.defineProperty(SVGElement.prototype, 'getBBox', {
  configurable: true, value: () => ({ x: 0, y: 0, width: 0, height: 0 }),
});

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.mocked(ReactFlow).mockClear();
});

const card = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
/** The top-level cards in file order, a loop with what is in it: `loop:1[build qa]`. */
const order = (server: Server) => server.template(TAKO, 'tidy').then((f) => {
  const ids = (blocks: NonNullable<typeof f.graph>['blocks']): string[] =>
    blocks.flatMap((b) => (b.kind === 'loop' || b.kind === 'parallel' ? [`${b.id}[${ids(b.children).join(' ')}]`] : [b.id]));
  return ids(f.graph?.blocks ?? []);
});
const bar = () => screen.getByRole('toolbar');
const select = (id: string) => fireEvent.click(card(id) as HTMLElement);
/** A key pressed and let go, as the browser sends it. */
const press = (target: Element, init: KeyboardEventInit) => {
  const kept = fireEvent.keyDown(target, init);
  fireEvent.keyUp(target, init);
  return kept;
};

/** The review-fix file of api.md §21.4 as the template `tidy`, open in the builder. `edits`: each E28 call after that;
 *  `texts`: each E30 call. */
async function built(ops: EditOp[] = [
  { op: 'add-stage', name: 'build', agent: 'backend-engineer', inputs: ['task', 'context'] },
  { op: 'add-stage', name: 'qa', agent: 'qa-engineer', inputs: ['build.diff', 'task'] },
  { op: 'add-stage', name: 'review', agent: 'code-reviewer', inputs: ['build.diff'] },
  { op: 'add-gate', name: 'approve', inputs: ['build.diff', 'qa'] },
]) {
  const base = fixtureServer();
  await base.createTemplate(TAKO, { name: 'tidy' });
  await base.editTemplate(TAKO, 'tidy', { version: (await base.template(TAKO, 'tidy')).version, ops });
  const edits: EditBody[] = [];
  const texts: TextBody[] = [];
  const server: Server = {
    ...base,
    editTemplate: vi.fn(async (project: string, name: string, body: EditBody) => {
      edits.push(body);
      return base.editTemplate(project, name, body);
    }),
    saveText: vi.fn(async (project: string, name: string, body: TextBody) => {
      texts.push(body);
      return base.saveText(project, name, body);
    }),
  };
  render(<App connectTo={() => Promise.resolve(server)} />);
  await showPipelines();
  fireEvent.click(await (await pipelinesOf()).findByRole('button', { name: /^tidy/ }));
  await within(screen.getByRole('main')).findByText('pipeline tidy');
  await waitFor(() => expect(card('build')).not.toBeNull());
  return { server, base, edits, texts };
}

describe('quick actions on the selected card (api.md §21.6)', () => {
  it('a stage shows Move earlier, Move later, Duplicate, Change agent, Repeat until…, Delete', async () => {
    await built();
    select('qa');
    const names = [...(await screen.findByRole('toolbar', { name: 'Actions for qa' })).querySelectorAll('button, select')]
      .map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(names).toEqual(['Move earlier', 'Move later', 'Duplicate', 'Change agent', 'Repeat until…', 'Delete']);
  });

  it('← and → move one step (E28 move); the first card has no earlier place', async () => {
    const { server, edits } = await built();
    select('review');
    fireEvent.click(within(await screen.findByRole('toolbar')).getByRole('button', { name: 'Move earlier' }));
    await waitFor(() => expect(edits.at(-1)?.ops).toEqual([{ op: 'move', block: 'review', before: 'qa' }]));
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'review', 'qa', 'approve']));
    fireEvent.click(within(bar()).getByRole('button', { name: 'Move later' }));
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'qa', 'review', 'approve']));
    select('build');
    await waitFor(() => expect(within(bar()).getByRole<HTMLButtonElement>('button', { name: 'Move earlier' }).disabled).toBe(true));
  });

  it('Duplicate, Change agent and Delete are one E28 call each', async () => {
    const { server, edits } = await built();
    select('qa');
    fireEvent.click(within(await screen.findByRole('toolbar')).getByRole('button', { name: 'Duplicate' }));
    await waitFor(() => expect(card('qa-2')).not.toBeNull());
    expect(edits.at(-1)?.ops).toEqual([{ op: 'duplicate', block: 'qa', name: 'qa-2' }]);
    fireEvent.change(within(bar()).getByRole('combobox', { name: 'Change agent' }), { target: { value: 'code-reviewer' } });
    await waitFor(() => expect(edits.at(-1)?.ops).toEqual([{ op: 'set-agent', block: 'qa', agent: 'code-reviewer' }]));
    select('qa-2');
    await waitFor(() => expect(screen.getByRole('toolbar', { name: 'Actions for qa-2' })).toBeTruthy());
    fireEvent.click(within(bar()).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(card('qa-2')).toBeNull());
    expect(edits.at(-1)?.ops).toEqual([{ op: 'remove', block: 'qa-2' }]);
    expect(await order(server)).toEqual(['build', 'qa', 'review', 'approve']);
  });

  it('a refused move shows the server\'s words next to the card, without "Op 1:", inside the canvas; the file stays as it was', async () => {
    const { server } = await built();
    select('qa');
    fireEvent.click(within(await screen.findByRole('toolbar')).getByRole('button', { name: 'Move earlier' }));
    const said = await screen.findByRole('alert');
    expect(said.textContent).toBe('"qa" gets "build", so it must stay after "build".');
    // In the canvas, floating by the card (never in the side panel's column), and the bar is there too.
    expect(said.closest('[data-testid="builder-canvas"]')).not.toBeNull();
    expect(screen.getByRole('toolbar').closest('[data-testid="builder-canvas"]')).not.toBeNull();
    expect(await order(server)).toEqual(['build', 'qa', 'review', 'approve']);
  });
});

describe('the keys of the quick actions', () => {
  it('Alt+← and Alt+→ move, Cmd/Ctrl+D duplicates, Delete removes; never from a text field', async () => {
    const { server, edits } = await built();
    select('review');
    await screen.findByRole('toolbar');
    press(document.body, { key: 'ArrowLeft', altKey: true });
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'review', 'qa', 'approve']));
    press(document.body, { key: 'ArrowRight', altKey: true });
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'qa', 'review', 'approve']));
    const d = press(document.body, { key: 'd', metaKey: true });
    expect(d).toBe(false); // the browser's bookmark key is stopped
    await waitFor(() => expect(card('review-2')).not.toBeNull());
    expect(edits.at(-1)?.ops).toEqual([{ op: 'duplicate', block: 'review', name: 'review-2' }]);
    // In the panel's Name field the keys type.
    const calls = edits.length;
    press(screen.getByRole('textbox', { name: 'Name' }), { key: 'd', ctrlKey: true });
    press(screen.getByRole('textbox', { name: 'Name' }), { key: 'ArrowLeft', altKey: true });
    select('review-2');
    await screen.findByRole('toolbar', { name: 'Actions for review-2' });
    press(document.body, { key: 'Delete', code: 'Delete' });
    await waitFor(() => expect(card('review-2')).toBeNull());
    expect(edits.slice(calls).map((e) => e.ops)).toEqual([[{ op: 'remove', block: 'review-2' }]]);
  });
});

describe('drag a card to reorder', () => {
  /** A drag event at a point of the screen (jsdom puts the canvas at 0, 0). */
  const at = (x: number, y: number) => new MouseEvent('mousemove', { clientX: x, clientY: y });

  it('a drop line shows where it lands, between the cards; the drop is one move, before or after a loop by its id', async () => {
    const { server, edits } = await built([
      { op: 'add-stage', name: 'build', agent: 'backend-engineer', inputs: ['task', 'context'] },
      { op: 'add-stage', name: 'qa', agent: 'qa-engineer', inputs: ['build.diff', 'task'] },
      { op: 'wrap-loop', blocks: ['build', 'qa'], until: { block: 'qa', not: false, value: 'clean' }, max: 3 },
      { op: 'add-stage', name: 'review', agent: 'code-reviewer', inputs: ['task'] },
    ]);
    const node = flow().nodes?.find((n) => n.id === 'review') as Node;
    const loop = flow().nodes?.find((n) => n.id === 'loop:1') as Node;
    const { x: vx, y: vy, zoom } = viewport();
    const screenAt = (fx: number, fy: number) => at(fx * zoom + vx, fy * zoom + vy);
    await act(async () => flow().onNodeDragStart?.(screenAt(node.position.x + 10, node.position.y + 10), node, [node]));
    // Left of the loop's middle, outside it: before loop:1; the line stands in the gap left of the loop.
    await act(async () => flow().onNodeDrag?.(screenAt(loop.position.x + 5, (loop.height ?? 0) + 20), node, [node]));
    const line = await screen.findByTestId('drop-line');
    expect(line.style.transform).toBe(`translate(${(loop.position.x) - 22}px, ${loop.position.y}px)`);
    await act(async () => flow().onNodeDragStop?.(screenAt(loop.position.x + 5, (loop.height ?? 0) + 20), node, [node]));
    expect(screen.queryByTestId('drop-line')).toBeNull();
    await waitFor(() => expect(edits.at(-1)?.ops).toEqual([{ op: 'move', block: 'review', before: 'loop:1' }]));
    await waitFor(async () => expect(await order(server)).toEqual(['review', 'loop:1[build qa]']));
  });
});

/** The viewport React Flow draws with, from its transform. */
function viewport(): { x: number; y: number; zoom: number } {
  const t = document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? '';
  const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([\d.]+)\)/.exec(t);
  return m ? { x: Number(m[1]), y: Number(m[2]), zoom: Number(m[3]) } : { x: 0, y: 0, zoom: 1 };
}

describe('Repeat until… and the loop panel', () => {
  it('on one card: pre-filled with the card, its first verdict and max 3; Repeat sends wrap-loop', async () => {
    const { edits } = await built();
    select('qa');
    fireEvent.click(within(await screen.findByRole('toolbar')).getByRole('button', { name: 'Repeat until…' }));
    const form = screen.getByRole('form', { name: 'Repeat until' });
    expect((within(form).getByRole('combobox', { name: 'Until' }) as HTMLSelectElement).value).toBe('qa');
    expect((within(form).getByRole('combobox', { name: 'Result' }) as HTMLSelectElement).value).toBe('clean');
    expect((within(form).getByRole('spinbutton', { name: 'At most' }) as HTMLInputElement).value).toBe('3');
    expect(within(form).queryByRole('checkbox')).toBeNull(); // one stage: no earlier stage to hand the result to
    fireEvent.click(within(form).getByRole('button', { name: 'Repeat' }));
    await waitFor(() => expect(card('loop:1')).not.toBeNull());
    expect(edits.at(-1)?.ops).toEqual([{ op: 'wrap-loop', blocks: ['qa'], until: { block: 'qa', not: false, value: 'clean' }, max: 3 }]);
    // The new loop is selected: its panel shows its test.
    await screen.findByRole('form', { name: 'Loop' });
  });

  it('Shift-click picks several cards: Repeat until wraps them and hands the result to the first stage (box on)', async () => {
    const { server, edits } = await built();
    select('build');
    await screen.findByRole('toolbar', { name: 'Actions for build' });
    fireEvent.click(card('qa') as HTMLElement, { shiftKey: true });
    const picked = await screen.findByRole('toolbar', { name: 'Actions for the picked cards' });
    expect(within(picked).getAllByRole('button').map((b) => b.textContent)).toEqual(['Repeat until…', 'Delete']);
    fireEvent.click(within(picked).getByRole('button', { name: 'Repeat until…' }));
    const form = screen.getByRole('form', { name: 'Repeat until' });
    const hand = within(form).getByRole<HTMLInputElement>('checkbox', { name: "Hand qa's result to build in the next round" });
    expect(hand.checked).toBe(true);
    fireEvent.change(within(form).getByRole('spinbutton', { name: 'At most' }), { target: { value: '5' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Repeat' }));
    await waitFor(() => expect(card('loop:1')).not.toBeNull());
    expect(edits.at(-1)?.ops).toEqual([
      { op: 'wrap-loop', blocks: ['build', 'qa'], until: { block: 'qa', not: false, value: 'clean' }, max: 5 },
      { op: 'connect', from: 'qa', to: 'build', feedback: true },
    ]);
    expect((await server.template(TAKO, 'tidy')).text).toContain('stage build: backend-engineer <- task, context, qa?');
  });

  it('cards at two levels: Repeat until and Delete are off, and the bar says why', async () => {
    await built([
      { op: 'add-stage', name: 'build', agent: 'backend-engineer', inputs: ['task'] },
      { op: 'add-stage', name: 'qa', agent: 'qa-engineer', inputs: ['build'] },
      { op: 'wrap-loop', blocks: ['qa'], until: { block: 'qa', not: false, value: 'clean' }, max: 3 },
    ]);
    select('build');
    await screen.findByRole('toolbar', { name: 'Actions for build' });
    fireEvent.click(card('qa') as HTMLElement, { shiftKey: true });
    const picked = await screen.findByRole('toolbar', { name: 'Actions for the picked cards' });
    expect(within(picked).getAllByRole<HTMLButtonElement>('button').map((b) => b.disabled)).toEqual([true, true]);
    expect(within(picked).getByText('Pick cards at one level')).toBeTruthy();
  });

  it('the loop panel changes the test and the limit (set-loop); Unwrap (keep steps) keeps its blocks (unwrap)', async () => {
    const { server, edits } = await built([
      { op: 'add-stage', name: 'build', agent: 'backend-engineer', inputs: ['task'] },
      { op: 'add-stage', name: 'qa', agent: 'qa-engineer', inputs: ['build'] },
      { op: 'wrap-loop', blocks: ['build', 'qa'], until: { block: 'qa', not: false, value: 'clean' }, max: 3 },
    ]);
    select('loop:1');
    const panel = await screen.findByRole('form', { name: 'Loop' });
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Result' }), { target: { value: 'blocking' } });
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Is or is not' }), { target: { value: 'not' } });
    await waitFor(() => expect(edits.map((e) => e.ops[0])).toEqual([
      { op: 'set-loop', block: 'loop:1', until: { block: 'qa', not: false, value: 'blocking' } },
      { op: 'set-loop', block: 'loop:1', until: { block: 'qa', not: true, value: 'blocking' } },
    ]));
    const max = within(await screen.findByRole('form', { name: 'Loop' })).getByRole('spinbutton', { name: 'At most' });
    fireEvent.change(max, { target: { value: '4' } });
    fireEvent.blur(max);
    await waitFor(async () => expect((await server.template(TAKO, 'tidy')).text).toContain('loop until qa is not blocking, max 4 {'));
    const unwrap = within(await screen.findByRole('form', { name: 'Loop' })).getByRole('button', { name: 'Unwrap (keep steps)' });
    expect(unwrap.title).toBe('Removes the loop; its steps stay.');
    fireEvent.click(unwrap);
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'qa']));
    expect(edits.at(-1)?.ops).toEqual([{ op: 'unwrap', block: 'loop:1' }]);
  });

  const looped: EditOp[] = [
    { op: 'add-stage', name: 'build', agent: 'backend-engineer', inputs: ['task'] },
    { op: 'add-stage', name: 'qa', agent: 'qa-engineer', inputs: ['build'] },
    { op: 'wrap-loop', blocks: ['build', 'qa'], until: { block: 'build', not: false, value: 'done' }, max: 3 },
  ];

  it('the loop panel saves the limit and a typed result on Enter too, once (leaving the field after Enter sends nothing more)', async () => {
    const { server, edits } = await built(looped);
    select('loop:1');
    const panel = await screen.findByRole('form', { name: 'Loop' });
    // build's agent declares no verdicts: the result is typed.
    const result = within(panel).getByRole('textbox', { name: 'Result' });
    fireEvent.change(result, { target: { value: 'ready' } });
    expect(edits).toHaveLength(0);
    fireEvent.keyDown(result, { key: 'Enter' });
    fireEvent.blur(result);
    await waitFor(async () => expect((await server.template(TAKO, 'tidy')).text).toContain('loop until build is ready, max 3 {'));
    expect(edits.map((e) => e.ops)).toEqual([[{ op: 'set-loop', block: 'loop:1', until: { block: 'build', not: false, value: 'ready' } }]]);
    const max = within(await screen.findByRole('form', { name: 'Loop' })).getByRole('spinbutton', { name: 'At most' });
    fireEvent.change(max, { target: { value: '6' } });
    fireEvent.keyDown(max, { key: 'Enter' });
    fireEvent.blur(max);
    await waitFor(async () => expect((await server.template(TAKO, 'tidy')).text).toContain('loop until build is ready, max 6 {'));
    expect(edits).toHaveLength(2);
    expect(edits[1].ops).toEqual([{ op: 'set-loop', block: 'loop:1', max: 6 }]);
  });

  it('a limit of 0, empty or not a number shows a hint under the fields and sends nothing', async () => {
    const { edits } = await built(looped);
    select('loop:1');
    const panel = await screen.findByRole('form', { name: 'Loop' });
    const max = within(panel).getByRole('spinbutton', { name: 'At most' });
    for (const typed of ['0', '', '2.5', 'abc']) {
      fireEvent.change(max, { target: { value: typed } });
      fireEvent.keyDown(max, { key: 'Enter' });
      expect(within(panel).getByRole('alert').textContent).toBe(MAX_HINT);
      fireEvent.blur(max);
    }
    expect(MAX_HINT).toBe('At most: a whole number from 1.');
    expect(max.getAttribute('aria-invalid')).toBe('true');
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(edits).toEqual([]);
    // A whole number again: the hint goes.
    fireEvent.change(max, { target: { value: '2' } });
    expect(within(panel).queryByRole('alert')).toBeNull();
  });

  it('over a loop the bar says Unwrap (keep steps); Delete asks first, naming how many steps go', async () => {
    const { server, edits } = await built(looped);
    select('loop:1');
    const tools = await screen.findByRole('toolbar', { name: 'Actions for loop:1' });
    expect(within(tools).getByRole('button', { name: 'Unwrap (keep steps)' }).title).toBe('Removes the loop; its steps stay.');
    expect(within(tools).queryByRole('button', { name: /Remove/ })).toBeNull();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(within(tools).getByRole('button', { name: 'Delete' }));
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/^Delete the loop and its 2 steps\?/));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(edits).toEqual([]);
    confirm.mockReturnValue(true);
    fireEvent.click(within(bar()).getByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect(await order(server)).toEqual([]));
    expect(edits.at(-1)?.ops).toEqual([{ op: 'remove', block: 'loop:1' }]);
    confirm.mockRestore();
  });
});

describe('undo (api.md §21.7)', () => {
  it('Cmd/Ctrl+Z writes the text before the last gesture through E30, on the version that gesture made; Shift redoes', async () => {
    const { server, edits, texts } = await built();
    const before = (await server.template(TAKO, 'tidy')).text;
    select('review');
    fireEvent.click(within(await screen.findByRole('toolbar')).getByRole('button', { name: 'Move earlier' }));
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'review', 'qa', 'approve']));
    const moved = await server.template(TAKO, 'tidy');
    expect(edits).toHaveLength(1);
    press(document.body, { key: 'z', metaKey: true });
    await waitFor(() => expect(texts).toEqual([{ version: moved.version, text: before }]));
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'qa', 'review', 'approve']));
    // The fixture server gives a text it wrote its graph back, so the canvas follows.
    await waitFor(() => expect(flow().nodes?.filter((n) => n.parentId === undefined).map((n) => n.id)).toEqual(['#inputs', 'build', 'qa', 'review', 'approve']));
    press(document.body, { key: 'z', ctrlKey: true, shiftKey: true });
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'review', 'qa', 'approve']));
    expect(texts[1].text).toBe(moved.text);
  });

  it('after an outside edit the undo is a 409: nothing written, "Cannot undo — the file changed.", nothing left to undo', async () => {
    const { server, base, texts } = await built();
    select('review');
    fireEvent.click(within(await screen.findByRole('toolbar')).getByRole('button', { name: 'Move earlier' }));
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'review', 'qa', 'approve']));
    // Another tab writes the file.
    const now = await base.template(TAKO, 'tidy');
    await base.saveText(TAKO, 'tidy', { version: now.version, text: `${now.text}# by hand\n` });
    press(document.body, { key: 'z', metaKey: true });
    expect((await screen.findByRole('alert')).textContent).toBe('Cannot undo — the file changed.');
    expect((await base.template(TAKO, 'tidy')).text).toBe(`${now.text}# by hand\n`);
    press(document.body, { key: 'z', metaKey: true });
    await act(async () => Promise.resolve());
    expect(texts).toHaveLength(1);
  });
});

describe('Undo and Redo buttons by the zoom buttons', () => {
  it('off with nothing to undo or redo; their tooltips say the keys; a click is the same as the key', async () => {
    const { server, texts } = await built();
    const group = within(screen.getByRole('group', { name: 'Undo' }));
    const undo = group.getByRole<HTMLButtonElement>('button', { name: 'Undo' });
    const redo = group.getByRole<HTMLButtonElement>('button', { name: 'Redo' });
    expect([undo.disabled, redo.disabled]).toEqual([true, true]);
    expect([undo.title, redo.title]).toEqual([UNDO_TITLE, REDO_TITLE]);
    expect([UNDO_TITLE, REDO_TITLE]).toContain(navigator.userAgent.includes('Mac') ? 'Undo (⌘Z)' : 'Undo (Ctrl+Z)');
    // Next to + − Fit, in the canvas's corner.
    expect(undo.closest('[data-testid="builder-canvas"]')).not.toBeNull();
    expect(screen.getByRole('group', { name: 'Zoom' }).parentElement).toBe(screen.getByRole('group', { name: 'Undo' }).parentElement);
    select('review');
    fireEvent.click(within(await screen.findByRole('toolbar')).getByRole('button', { name: 'Move earlier' }));
    await waitFor(() => expect(undo.disabled).toBe(false));
    expect(redo.disabled).toBe(true);
    fireEvent.click(undo);
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'qa', 'review', 'approve']));
    await waitFor(() => expect([undo.disabled, redo.disabled]).toEqual([true, false]));
    fireEvent.click(redo);
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'review', 'qa', 'approve']));
    await waitFor(() => expect([undo.disabled, redo.disabled]).toEqual([false, true]));
    expect(texts).toHaveLength(2);
  });
});

describe('undo meets Text (api.md §21.7)', () => {
  /** The Text panel open, CodeMirror loaded. */
  const textView = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Text' }));
    const dom = await waitFor(() => {
      const d = document.querySelector<HTMLElement>('.cm-editor');
      if (!d) throw new Error('the editor is not loaded');
      return d;
    });
    return EditorView.findFromDOM(dom)!;
  };

  it('in CodeMirror the keys are the editor\'s: Cmd+Z, Cmd+D and Alt+← never undo, duplicate or move a card', async () => {
    const { server, edits, texts } = await built();
    select('review');
    fireEvent.click(within(await screen.findByRole('toolbar')).getByRole('button', { name: 'Move earlier' }));
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'review', 'qa', 'approve']));
    select('review');
    await screen.findByRole('toolbar');
    const view = await textView();
    press(view.contentDOM, { key: 'z', metaKey: true });
    press(view.contentDOM, { key: 'd', metaKey: true });
    press(view.contentDOM, { key: 'ArrowRight', altKey: true });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(edits).toHaveLength(1);
    expect(texts).toEqual([]);
    expect(await order(server)).toEqual(['build', 'review', 'qa', 'approve']);
  });

  it('a save from Text ends undo: Cmd+Z after it writes nothing', async () => {
    const { server, texts } = await built();
    select('review');
    fireEvent.click(within(await screen.findByRole('toolbar')).getByRole('button', { name: 'Move earlier' }));
    await waitFor(async () => expect(await order(server)).toEqual(['build', 'review', 'qa', 'approve']));
    const view = await textView();
    act(() => view.dispatch({ changes: { from: 0, insert: '# mine\n' }, userEvent: 'input.type' }));
    fireEvent.blur(view.contentDOM);
    await waitFor(() => expect(texts).toHaveLength(1));
    press(document.body, { key: 'z', metaKey: true });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(texts).toHaveLength(1);
    expect((await server.template(TAKO, 'tidy')).text.startsWith('# mine\n')).toBe(true);
  });
});

describe('no card cut at the canvas\'s edge', () => {
  it('a click that opens the side panel narrows the canvas: no card is cut at the left edge, the card is in view; closed, all fit again', async () => {
    // jsdom lays nothing out: the canvas is 1096 px wide, 736 px with a side panel (1600×1000 in Chromium).
    const width = () => (document.querySelector('[data-panel]') ? 736 : 1096);
    Object.defineProperties(HTMLElement.prototype, {
      clientWidth: { configurable: true, get(this: HTMLElement) { return this.dataset.testid === 'builder-canvas' ? width() : 0; } },
      clientHeight: { configurable: true, get(this: HTMLElement) { return this.dataset.testid === 'builder-canvas' ? 900 : 0; } },
    });
    try {
      await built();
      /** Where each top-level card is on the screen, left and right edge. */
      const spans = () => {
        const { x, zoom } = viewport();
        return new Map((flow().nodes ?? []).filter((n) => n.parentId === undefined)
          .map((n) => [n.id, [n.position.x * zoom + x, (n.position.x + (n.width ?? 0)) * zoom + x]] as const));
      };
      const allIn = () => [...spans().values()].every(([l, r]) => l >= 0 && r <= width());
      await waitFor(() => expect(allIn()).toBe(true));
      // review ends the first row, at the right: it would be under the panel.
      select('review');
      await screen.findByRole('complementary', { name: 'Block' });
      await waitFor(() => {
        const [l, r] = spans().get('review') ?? [-1, -1];
        expect(l >= 0 && r <= 736).toBe(true);
      });
      for (const [l, r] of spans().values()) expect(l >= 0 || r <= 0).toBe(true);
      expect(viewport().zoom).toBeGreaterThanOrEqual(0.8);
      fireEvent.click(within(screen.getByRole('complementary', { name: 'Block' })).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(document.querySelector('[data-panel]')).toBeNull());
      await waitFor(() => expect(allIn()).toBe(true));
    } finally {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    }
  });
});

describe('zoom and "approval"', () => {
  it('+ and − zoom the canvas; Fit fits it again', async () => {
    await built();
    const zoom = within(screen.getByRole('group', { name: 'Zoom' }));
    const start = viewport().zoom;
    fireEvent.click(zoom.getByRole('button', { name: 'Zoom out' }));
    await waitFor(() => expect(viewport().zoom).toBeLessThan(start));
    const out = viewport().zoom;
    fireEvent.click(zoom.getByRole('button', { name: 'Zoom in' }));
    await waitFor(() => expect(viewport().zoom).toBeGreaterThan(out));
    const back = viewport().zoom;
    fireEvent.click(zoom.getByRole('button', { name: 'Zoom in' }));
    await waitFor(() => expect(viewport().zoom).toBeGreaterThan(back));
    fireEvent.click(zoom.getByRole('button', { name: 'Fit' }));
    await waitFor(() => expect(viewport().zoom).toBe(start));
  });

  it('"Add approval step" says what it does; the card and its panel say approval, the file keeps gate', async () => {
    const { server, edits } = await built([{ op: 'add-stage', name: 'build', agent: 'backend-engineer', inputs: ['task'] }]);
    const add = screen.getByRole('button', { name: 'Add approval step' });
    expect(add.title).toBe(APPROVAL_TITLE);
    expect(APPROVAL_TITLE).toBe('The run pauses here until you approve. You see the results of the steps before it.');
    fireEvent.click(add);
    await waitFor(() => expect(card('approve')).not.toBeNull());
    expect(edits.at(-1)?.ops).toEqual([{ op: 'add-gate', name: 'approve', inputs: ['build.diff'] }]);
    expect(card('approve')?.textContent).toContain('approval · approve');
    select('approve');
    const panel = await screen.findByRole('complementary', { name: 'Block' });
    expect(within(panel).getByRole('heading', { name: 'approval · approve' })).toBeTruthy();
    expect(within(panel).getByRole('heading', { name: 'This approval step gets' })).toBeTruthy();
    expect((await server.template(TAKO, 'tidy')).text).toContain('  gate approve <- build.diff\n');
  });
});
