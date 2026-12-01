// The pipeline builder (api.md §13): New pipeline and Edit, the agent sidebar, the gestures as E28 calls, 409, 400, and Run.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReactFlow, type ReactFlowProps } from '@xyflow/react';
import { App } from './App';
import { choosePipe, pipeSelect, pipelinesOf, showPipelines } from './fixtures.test-util';
import { Builder } from './Builder';
import { RefusedOp, Stale, type Server } from './data';
import { fixtureServer } from './fixtureSource';
import { INPUTS_NODE } from './builderRules';
import type { EditBody, TemplateFile } from './contract';
import { EditorView } from '@codemirror/view';

vi.mock('@xyflow/react', async (load) => {
  const real = await load<typeof import('@xyflow/react')>();
  const { createElement } = await import('react');
  // React Flow is a memo component, not a function: wrapped, so each draw's props are recorded.
  return { ...real, ReactFlow: vi.fn((props: ReactFlowProps) => createElement(real.ReactFlow, props)) };
});

const TAKO = '-Users-you-dev-Tako';

/** The props the builder canvas last gave React Flow: its gestures are called through them. */
const flow = (): ReactFlowProps => {
  const call = vi.mocked(ReactFlow).mock.lastCall;
  if (!call) throw new Error('React Flow was not drawn');
  return call[0] as ReactFlowProps;
};

/** The recorded server; `edits`: every E28 call, once the server answered it. */
function spied() {
  const server = fixtureServer();
  const edits: EditBody[] = [];
  const editTemplate = vi.fn(async (project: string, name: string, body: EditBody) => {
    const answer = await server.editTemplate(project, name, body);
    edits.push(body);
    return answer;
  });
  const createTemplate = vi.fn(server.createTemplate);
  return { server: { ...server, editTemplate, createTemplate } satisfies Server, edits, createTemplate };
}

const open = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} />);
/** A shipped template in a builder tab, as its link opens it: New run no longer offers Copy and edit (new-run-declutter.md). */
const openShipped = (server: Server, name: string) => {
  window.history.replaceState(null, '', `/?project=${TAKO}&pipeline=${name}`);
  return open(server);
};
/** The project's own pipeline opened from the Pipelines view (api.md §18.5). */
async function openPipe(name: string) {
  await showPipelines();
  fireEvent.click(await (await pipelinesOf()).findByRole('button', { name: new RegExp(`^${name}`) }));
}
const card = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
const cards = () => [...document.querySelectorAll<HTMLElement>('.react-flow__node')].map((n) => n.dataset.id);
const agents = () => within(screen.getByRole('navigation', { name: 'Agents' }));
const runButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Run' });

/** Drags an agent from the sidebar and drops it on the canvas, as the browser would. */
function drag(agent: string) {
  const data = new Map<string, string>();
  const dataTransfer = {
    setData: (t: string, v: string) => void data.set(t, v), getData: (t: string) => data.get(t) ?? '',
    get types() { return [...data.keys()]; }, dropEffect: 'none', effectAllowed: 'all',
  };
  fireEvent.dragStart(agents().getByRole('button', { name: agent }), { dataTransfer });
  const canvas = screen.getByTestId('builder-canvas');
  fireEvent.dragOver(canvas, { dataTransfer, clientX: 600, clientY: 200 });
  fireEvent.drop(canvas, { dataTransfer, clientX: 600, clientY: 200 });
}

async function newPipeline(name: string) {
  await showPipelines();
  fireEvent.click(await (await pipelinesOf()).findByRole('button', { name: 'New pipeline' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  await within(screen.getByRole('main')).findByText(`pipeline ${name}`);
  await agents().findByRole('button', { name: 'claude' });
  await waitFor(() => expect(card(INPUTS_NODE)).not.toBeNull());
}

/** The Text panel's editor, once CodeMirror is loaded (api.md §16.4a): tests read its state, jsdom draws nothing. */
async function textEditor(): Promise<EditorView> {
  const toggle = screen.getByRole('button', { name: 'Text' });
  if (toggle.getAttribute('aria-pressed') !== 'true') fireEvent.click(toggle);
  const panel = await screen.findByRole('complementary', { name: 'Text' });
  const dom = await waitFor(() => {
    const d = panel.querySelector<HTMLElement>('.cm-editor');
    if (!d) throw new Error('the editor is not loaded');
    return d;
  });
  const view = EditorView.findFromDOM(dom);
  if (!view) throw new Error('no editor view');
  return view;
}

/** The text view: the file as the server answered it. */
async function text(): Promise<string> {
  return (await textEditor()).state.doc.toString();
}

// jsdom draws no SVG: an edge's label measures itself with getBBox.
Object.defineProperty(SVGElement.prototype, 'getBBox', {
  configurable: true, value: () => ({ x: 0, y: 0, width: 0, height: 0 }),
});

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.mocked(ReactFlow).mockClear();
});

describe('a way into the builder', () => {
  it('New pipeline makes an empty template (E26) and opens it: the inputs node, nothing to run yet', async () => {
    const { server, createTemplate } = spied();
    open(server);
    await newPipeline('tidy');
    expect(createTemplate).toHaveBeenCalledWith(TAKO, { name: 'tidy' });
    expect(cards()).toEqual([INPUTS_NODE]);
    expect(card(INPUTS_NODE)?.textContent).toBe('Inputstaskcontext');
    expect(runButton().disabled).toBe(true);
    expect(screen.getByText('Add a stage to run.')).toBeTruthy();
  });

  it('a taken name is refused in the server\'s words', async () => {
    open(fixtureServer());
    await showPipelines();
    fireEvent.click(await (await pipelinesOf()).findByRole('button', { name: 'New pipeline' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: 'bugfix' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect((await screen.findByRole('alert')).textContent)
      .toBe('There is already a template "bugfix" (shipped). Pick another name, or copy it with from: "bugfix".');
  });

  it('a shipped template opens as it is; the first gesture copies it (E26 from), then edits the copy', async () => {
    const { server, createTemplate, edits } = spied();
    openShipped(server, 'bugfix');
    await within(screen.getByRole('main')).findByText('pipeline bugfix');
    await waitFor(() => expect(cards()).toEqual([INPUTS_NODE, 'loop:1', 'fix', 'review', 'qa', 'approve', 'explain']));
    expect(createTemplate).not.toHaveBeenCalled();
    expect(screen.getByText('shipped: your first change copies it to .tako/bugfix.tako')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await screen.findByText('.tako/bugfix.tako');
    await waitFor(() => expect(card('approve-2')).not.toBeNull());
    expect(createTemplate).toHaveBeenCalledWith(TAKO, { name: 'bugfix', from: 'bugfix' });
    expect(edits.map((e) => e.ops)).toEqual([[{ op: 'add-gate', name: 'approve-2', inputs: ['explain.diff'] }]]);
    expect(screen.queryByText(/your first change copies it/)).toBeNull();
  });

  it('a shipped template closed without a change leaves no file: the template is still the shipped one', async () => {
    const { server, createTemplate } = spied();
    openShipped(server, 'bugfix');
    await within(screen.getByRole('main')).findByText('pipeline bugfix');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(createTemplate).not.toHaveBeenCalled();
    expect((await server.templates(TAKO, 'full')).templates.find((t) => t.name === 'bugfix')?.source).toBe('shipped');
  });
});

describe('agent sidebar', () => {
  it('a click shows the agent\'s details: description, model, tools, verdicts, prompt', async () => {
    open(fixtureServer());
    await newPipeline('tidy');
    fireEvent.click(await agents().findByRole('button', { name: 'code-reviewer' }));
    const panel = screen.getByRole('complementary', { name: 'Agent code-reviewer' });
    expect(within(panel).getByText('Reviews a diff for bugs and missing tests.')).toBeTruthy();
    expect(within(panel).getByText('sonnet')).toBeTruthy();
    expect(within(panel).getByText('Read, Grep, Glob')).toBeTruthy();
    expect(within(panel).getByText('clean, blocking')).toBeTruthy();
    expect(within(panel).getByText('You review a diff. You never edit code.')).toBeTruthy();
    fireEvent.click(agents().getByRole('button', { name: 'react-engineer' }));
    expect(within(screen.getByRole('complementary', { name: 'Agent react-engineer' })).getByText('all tools')).toBeTruthy();
  });

  it('the details show the agent\'s model and effort (E25, api.md §24.2); no effort line in the file reads "default"', async () => {
    open(fixtureServer());
    await newPipeline('tidy');
    fireEvent.click(await agents().findByRole('button', { name: 'qa-engineer' }));
    const qa = screen.getByRole('complementary', { name: 'Agent qa-engineer' });
    const pairs = (panel: HTMLElement) => [...panel.querySelectorAll('dt')].map((dt) => `${dt.textContent}: ${dt.nextElementSibling?.textContent}`);
    expect(pairs(qa).slice(0, 2)).toEqual(['Model: opus', 'Effort: medium']);
    fireEvent.click(agents().getByRole('button', { name: 'code-reviewer' }));
    expect(pairs(screen.getByRole('complementary', { name: 'Agent code-reviewer' })).slice(0, 2)).toEqual(['Model: sonnet', 'Effort: default']);
  });

  it('an agent dragged onto the canvas becomes a stage (E28 add-stage on the version shown); the list keeps it, so it can be dragged again', async () => {
    const { server, edits } = spied();
    open(server);
    await newPipeline('tidy');
    const listed = (await agents().findAllByRole('button')).map((b) => b.textContent);
    const first = (await server.template(TAKO, 'tidy')).version;

    drag('code-reviewer');
    await waitFor(() => expect(card('code-reviewer')).not.toBeNull());
    // The first stage, with no block before it, reads the pipeline's task and context.
    expect(edits[0]).toEqual({ version: first, ops: [{ op: 'add-stage', name: 'code-reviewer', agent: 'code-reviewer', inputs: ['task', 'context'] }] });
    expect(card('code-reviewer')?.textContent).toContain('stage code-reviewer');

    drag('code-reviewer');
    await waitFor(() => expect(card('code-reviewer-2')).not.toBeNull());
    // Each gesture names the version the one before returned.
    expect(edits[1].version).not.toBe(first);
    // Dropped right after a stage, it gets the run's task and context and that stage's result.
    expect(edits[1].ops).toEqual([{ op: 'add-stage', name: 'code-reviewer-2', agent: 'code-reviewer', inputs: ['task', 'context', 'code-reviewer'], after: 'code-reviewer' }]);
    expect(agents().getAllByRole('button').map((b) => b.textContent)).toEqual(listed);
    expect(runButton().disabled).toBe(false);
  });
});

describe('gestures', () => {
  async function twoStages() {
    const spy = spied();
    open(spy.server);
    await newPipeline('tidy');
    drag('backend-engineer');
    await waitFor(() => expect(card('backend-engineer')).not.toBeNull());
    drag('qa-engineer');
    await waitFor(() => expect(card('qa-engineer')).not.toBeNull());
    return spy;
  }

  it('connect adds a <- input (E28 connect); a block is never connected to itself; nothing is drawn from the inputs node', async () => {
    const { edits } = await twoStages();
    expect(flow().isValidConnection?.({ source: 'qa-engineer', target: 'qa-engineer', sourceHandle: null, targetHandle: null })).toBe(false);
    expect(flow().isValidConnection?.({ source: 'backend-engineer', target: INPUTS_NODE, sourceHandle: null, targetHandle: null })).toBe(false);
    expect(flow().isValidConnection?.({ source: INPUTS_NODE, target: 'qa-engineer', sourceHandle: 'task', targetHandle: null })).toBe(false);
    await act(async () => flow().onConnect?.({ source: 'backend-engineer', sourceHandle: null, target: 'qa-engineer', targetHandle: null }));
    expect(edits.at(-1)?.ops).toEqual([{ op: 'connect', from: 'backend-engineer', to: 'qa-engineer' }]);
    expect(await text()).toContain('stage backend-engineer: backend-engineer <- task, context\n  stage qa-engineer: qa-engineer <- task, context, backend-engineer\n');
  });

  it('Delete on a selected card removes it (E28 remove) and waits for the answer; the canvas redraws from it', async () => {
    const { edits } = await twoStages();
    fireEvent.click(card('backend-engineer') as HTMLElement);
    await waitFor(() => expect(card('backend-engineer')?.classList.contains('selected')).toBe(true));
    fireEvent.keyDown(document.body, { key: 'Delete', code: 'Delete' });
    await waitFor(() => expect(card('backend-engineer')).toBeNull());
    expect(edits.at(-1)?.ops).toEqual([{ op: 'remove', block: 'backend-engineer' }]);
  });

  it('onBeforeDelete resolves only after E28 answered: an edge alone is disconnected', async () => {
    const { edits } = await twoStages();
    await act(async () => flow().onConnect?.({ source: 'backend-engineer', sourceHandle: null, target: 'qa-engineer', targetHandle: null }));
    const edge = flow().edges?.find((e) => e.id.startsWith('in:') && e.source === 'backend-engineer' && e.target === 'qa-engineer');
    if (!edge) throw new Error('no input edge drawn');
    let answered = false;
    await act(async () => {
      const kept = await flow().onBeforeDelete?.({ nodes: [], edges: [edge] });
      answered = edits.at(-1)?.ops[0]?.op === 'disconnect';
      expect(kept).toBe(false); // the canvas never deletes on its own guess
    });
    expect(answered).toBe(true);
    expect(await text()).toContain('stage qa-engineer: qa-engineer <- task, context\n');
  });

  it('Add gate, rename and set agent are one E28 call each', async () => {
    const { edits } = await twoStages();
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await waitFor(() => expect(card('approve')).not.toBeNull());
    expect(edits.at(-1)?.ops).toEqual([{ op: 'add-gate', name: 'approve', inputs: ['backend-engineer.diff', 'qa-engineer.diff'] }]);

    fireEvent.click(card('qa-engineer') as HTMLElement);
    const panel = await screen.findByRole('complementary', { name: 'Block' });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Name' }), { target: { value: 'qa' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(card('qa')).not.toBeNull());
    expect(edits.at(-1)?.ops).toEqual([{ op: 'rename', block: 'qa-engineer', name: 'qa' }]);

    const after = screen.getByRole('complementary', { name: 'Block' });
    fireEvent.change(within(after).getByRole('combobox', { name: 'Agent' }), { target: { value: 'code-reviewer' } });
    await waitFor(() => expect(card('qa')?.textContent).toContain('code-reviewer'));
    expect(edits.at(-1)?.ops).toEqual([{ op: 'set-agent', block: 'qa', agent: 'code-reviewer' }]);
  });
});

describe('problems and Run', () => {
  it('problems block Run, not saving; fixed, Run opens New run with the template chosen', async () => {
    const { server, edits } = spied();
    open(server);
    await openPipe('review-fix');
    await within(screen.getByRole('main')).findByText('pipeline review-fix');
    const problems = await screen.findByRole('region', { name: 'Problems' });
    expect(problems.textContent).toContain('1 problem');
    expect(problems.textContent).toContain('review-fix.tako line 6: stage "qa": there is no agent "qa-tester"');
    await waitFor(() => expect(card('qa')?.querySelector('[data-problem]')?.getAttribute('data-problem')).toBe('yes'));
    expect(card('build')?.querySelector('[data-problem]')?.getAttribute('data-problem')).toBe('no');
    expect(card('qa')?.textContent).toContain('problem: ');
    expect(runButton().disabled).toBe(true);
    expect(screen.getByText('Fix the problem to run.')).toBeTruthy();

    // A save with problems still happens: here one that fixes it.
    fireEvent.click(card('qa') as HTMLElement);
    fireEvent.change(within(await screen.findByRole('complementary', { name: 'Block' })).getByRole('combobox', { name: 'Agent' }), {
      target: { value: 'qa-engineer' },
    });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Problems' })).toBeNull());
    expect(edits).toHaveLength(1);
    expect(runButton().disabled).toBe(false);

    fireEvent.click(runButton());
    const panel = await screen.findByRole('complementary', { name: /^New run in/ });
    expect((await pipeSelect(panel)).value).toBe('review-fix');
  });

  it('Run is off while the project\'s framework does not offer the template', async () => {
    const server = fixtureServer();
    const file = await server.createTemplate(TAKO, { name: 'tidy' });
    const withStage = await server.editTemplate(TAKO, 'tidy', { version: file.version, ops: [{ op: 'add-stage', name: 'a', agent: 'claude', inputs: ['task'] }] });
    render(<Builder server={server} project={TAKO} projectName="Tako" projectPath="/Users/you/dev/Tako" name="tidy" initial={{ ...file, ...withStage }} framework="default" onRun={() => {}} onClose={() => {}} />);
    await screen.findByText('The framework default does not offer this pipeline.');
    expect(runButton().disabled).toBe(true);
  });
});

describe('the server says no', () => {
  const base = async () => {
    const real = fixtureServer();
    const file = await real.createTemplate(TAKO, { name: 'tidy' });
    return { real, file };
  };

  it('409: the canvas shows the file as it is now and says it changed on disk', async () => {
    const { real, file } = await base();
    const onDisk = await real.editTemplate(TAKO, 'tidy', { version: file.version, ops: [{ op: 'add-stage', name: 'by-hand', agent: 'claude' }] });
    const editTemplate = vi.fn(() =>
      Promise.reject(new Stale('The file changed on disk; your edit was not applied. The canvas now shows the file.', onDisk)));
    render(<Builder server={{ ...real, editTemplate }} project={TAKO} projectName="Tako" projectPath="/Users/you/dev/Tako" name="tidy" initial={file} framework="full" onRun={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(flow()).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    expect((await screen.findByRole('alert')).textContent)
      .toBe('The file changed on disk; your edit was not applied. The canvas now shows the file.');
    await waitFor(() => expect(card('by-hand')).not.toBeNull());
    expect(card('approve')).toBeNull();
    // The next gesture is made on the version read from disk.
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await waitFor(() => expect(editTemplate).toHaveBeenCalledTimes(2));
    expect(editTemplate.mock.lastCall).toEqual([TAKO, 'tidy', { version: onDisk.version, ops: [{ op: 'add-gate', name: 'approve', inputs: ['by-hand.diff'] }] }, undefined]);
  });

  it('400: the server\'s text is shown and nothing changes', async () => {
    const { real, file } = await base();
    const editTemplate = vi.fn((): Promise<TemplateFile> => Promise.reject(new RefusedOp('Op 1: there is no block or parameter "bild".', 1)));
    render(<Builder server={{ ...real, editTemplate }} project={TAKO} projectName="Tako" projectPath="/Users/you/dev/Tako" name="tidy" initial={file} framework="full" onRun={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(flow()).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    expect((await screen.findByRole('alert')).textContent).toBe('there is no block or parameter "bild".');
    expect(cards()).toEqual([INPUTS_NODE]);
  });
});

describe('gestures in quick succession', () => {
  it('two Add gate clicks before the first answer: the second goes on the version the first returned, with a free name', async () => {
    const { server, edits } = spied();
    const file = await server.createTemplate(TAKO, { name: 'tidy' });
    render(<Builder server={server} project={TAKO} projectName="Tako" projectPath="/Users/you/dev/Tako" name="tidy" initial={file} framework="full" onRun={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(flow()).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await waitFor(() => expect(card('approve-2')).not.toBeNull());
    expect(edits.map((e) => e.ops)).toEqual([[{ op: 'add-gate', name: 'approve' }], [{ op: 'add-gate', name: 'approve-2' }]]);
    expect(edits[1].version).not.toBe(file.version);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a 409 mid-queue drops the gestures made before it on the old picture; the next one goes on the disk version', async () => {
    const real = fixtureServer();
    const file = await real.createTemplate(TAKO, { name: 'tidy' });
    const onDisk = await real.editTemplate(TAKO, 'tidy', { version: file.version, ops: [{ op: 'add-stage', name: 'by-hand', agent: 'claude' }] });
    let fail!: (err: unknown) => void;
    const editTemplate = vi.fn((_p: string, _n: string, body: EditBody) => editTemplate.mock.calls.length === 1
      ? new Promise<never>((_, reject) => { fail = reject; })
      : real.editTemplate(TAKO, 'tidy', body));
    render(<Builder server={{ ...real, editTemplate }} project={TAKO} projectName="Tako" projectPath="/Users/you/dev/Tako" name="tidy" initial={file} framework="full" onRun={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(flow()).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await waitFor(() => expect(editTemplate).toHaveBeenCalledTimes(1));
    await act(async () => fail(new Stale('The file changed on disk; your edit was not applied. The canvas now shows the file.', onDisk)));
    await waitFor(() => expect(card('by-hand')).not.toBeNull());
    expect(editTemplate).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await waitFor(() => expect(card('approve')).not.toBeNull());
    expect(editTemplate).toHaveBeenCalledTimes(2);
    expect(editTemplate.mock.lastCall?.[2]).toEqual({ version: onDisk.version, ops: [{ op: 'add-gate', name: 'approve', inputs: ['by-hand.diff'] }] });
  });

  it('a refused delete resolves false and the card stays: the canvas never shows a removal the server did not make', async () => {
    const real = fixtureServer();
    const file = await real.createTemplate(TAKO, { name: 'tidy' });
    const withStage = { ...file, ...(await real.editTemplate(TAKO, 'tidy', { version: file.version, ops: [{ op: 'add-stage', name: 'a', agent: 'claude', inputs: ['task'] }] })) };
    const editTemplate = vi.fn(() => Promise.reject(new RefusedOp('Op 1: there is no block "a".', 1)));
    render(<Builder server={{ ...real, editTemplate }} project={TAKO} projectName="Tako" projectPath="/Users/you/dev/Tako" name="tidy" initial={withStage} framework="full" onRun={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(card('a')).not.toBeNull());
    const node = flow().nodes?.find((n) => n.id === 'a');
    if (!node) throw new Error('no card a');
    let kept: boolean | undefined;
    await act(async () => { kept = await flow().onBeforeDelete?.({ nodes: [node], edges: [] }) as boolean; });
    expect(kept).toBe(false);
    expect(editTemplate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toBe('there is no block "a".');
    expect(card('a')).not.toBeNull();
  });
});

describe('an edit on its way', () => {
  /** The real fixture server, its E28 held until `land()`. */
  async function held() {
    const real = fixtureServer();
    const file = await real.createTemplate(TAKO, { name: 'tidy' });
    const initial = { ...file, ...(await real.editTemplate(TAKO, 'tidy', { version: file.version, ops: [{ op: 'add-stage', name: 'a', agent: 'claude', inputs: ['task'] }] })) };
    let land!: () => void;
    const editTemplate = vi.fn((p: string, n: string, body: EditBody) =>
      new Promise<void>((resolve) => { land = resolve; }).then(() => real.editTemplate(p, n, body)));
    const template = vi.fn(real.template);
    const server = { ...real, editTemplate, template };
    return { server, initial, editTemplate, template, land: () => land() };
  }

  it('Run is off while an edit is queued or on its way, with the reason; it comes back once the answer is shown', async () => {
    const { server, initial, editTemplate, land } = await held();
    render(<Builder server={server} project={TAKO} projectName="Tako" projectPath="/Users/you/dev/Tako" name="tidy" initial={initial} framework="full" onRun={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(runButton().disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    expect(runButton().disabled).toBe(true);
    expect(screen.getByText('Saving your last change…')).toBeTruthy();
    await waitFor(() => expect(editTemplate).toHaveBeenCalledTimes(1));
    await act(async () => land());
    await waitFor(() => expect(card('approve')).not.toBeNull());
    expect(screen.queryByText('Saving your last change…')).toBeNull();
  });

  it('closed with an edit on its way and opened again: the file is read only after the edit landed, so no stale 409', async () => {
    const { server, initial, editTemplate, template, land } = await held();
    const first = render(<Builder server={server} project={TAKO} projectName="Tako" projectPath="/Users/you/dev/Tako" name="tidy" initial={initial} framework="full" onRun={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(flow()).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    first.unmount();
    render(<Builder server={server} project={TAKO} projectName="Tako" projectPath="/Users/you/dev/Tako" name="tidy" initial={null} framework="full" onRun={() => {}} onClose={() => {}} />);
    await act(async () => {});
    await waitFor(() => expect(editTemplate).toHaveBeenCalledTimes(1));
    expect(template).not.toHaveBeenCalled();
    await act(async () => land());
    await waitFor(() => expect(card('approve')).not.toBeNull());
    expect(template).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await waitFor(() => expect(editTemplate).toHaveBeenCalledTimes(2));
    await act(async () => land());
    await waitFor(() => expect(card('approve-2')).not.toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('UX review fixes', () => {
  /** review-fix opened from New run, its edges drawn. */
  async function reviewFix() {
    const spy = spied();
    open(spy.server);
    await openPipe('review-fix');
    await within(screen.getByRole('main')).findByText('pipeline review-fix');
    await waitFor(() => expect(card('approve')).not.toBeNull());
    return spy;
  }

  it('an input that skips over a card arcs above the row; no file-order arrow where an input joins the same cards; labels on a background', async () => {
    await reviewFix();
    // task -> qa is a parameter edge: drawn while qa is selected.
    fireEvent.click(card('qa') as HTMLElement);
    await waitFor(() => expect(flow().edges?.some((e) => e.id === 'in:qa:1')).toBe(true));
    const edges = flow().edges ?? [];
    const byId = new Map(edges.map((e) => [e.id, e]));
    // build.diff -> approve skips qa; task -> qa skips build: both arc. build.diff -> qa joins neighbours: drawn as it is.
    expect(byId.get('in:approve:0')?.type).toBe('route');
    expect(byId.get('in:qa:1')?.type).toBe('route');
    expect(byId.get('in:qa:0')?.type).toBe('plain'); // a plain curve between neighbours, its label above the line
    expect(edges.filter((e) => e.id.startsWith('order:')).map((e) => e.id)).toEqual([]);
    expect(byId.get('in:qa:0')).toMatchObject({ label: 'diff', labelShowBg: true });
  });

  it('a copy made by the first change, closed: the Pipelines view lists it as the project\'s own and opens the copy', async () => {
    const { server, createTemplate } = spied();
    openShipped(server, 'bugfix');
    await within(screen.getByRole('main')).findByText('pipeline bugfix');
    await waitFor(() => expect(card('approve')).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await screen.findByText('.tako/bugfix.tako');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await openPipe('bugfix');
    await within(screen.getByRole('main')).findByText('pipeline bugfix');
    expect(screen.getByText('.tako/bugfix.tako')).toBeTruthy();
    expect(createTemplate).toHaveBeenCalledTimes(1);
  });

  it('Remove in the block panel removes the block (E28 remove) and the panel goes with it', async () => {
    const { edits } = await reviewFix();
    fireEvent.click(card('approve') as HTMLElement);
    fireEvent.click(within(await screen.findByRole('complementary', { name: 'Block' })).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(card('approve')).toBeNull());
    expect(edits.at(-1)?.ops).toEqual([{ op: 'remove', block: 'approve' }]);
    expect(screen.queryByRole('complementary', { name: 'Block' })).toBeNull();
  });

  it('the card says the problem without its line and block; a problem in the list opens its card', async () => {
    await reviewFix();
    await waitFor(() => expect(card('qa')?.textContent).toContain('problem: there is no agent "qa-tester"'));
    expect(card('qa')?.textContent).not.toContain('line 6');
    const problems = screen.getByRole('region', { name: 'Problems' });
    fireEvent.click(within(problems).getByRole('button', { name: /there is no agent "qa-tester"/ }));
    const panel = await screen.findByRole('complementary', { name: 'Block' });
    expect(within(panel).getByRole('heading', { level: 2 }).textContent).toBe('stage qa');
    expect(card('qa')?.querySelector('.selected')).not.toBeNull();
  });

  it('the empty canvas says to drag an agent; Add to pipeline adds it at the end without dragging', async () => {
    const spy = spied();
    open(spy.server);
    await newPipeline('tidy');
    expect(screen.getByText('Drag an agent from the left onto the canvas.')).toBeTruthy();
    fireEvent.click(agents().getByRole('button', { name: 'qa-engineer' }));
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Agent qa-engineer' })).getByRole('button', { name: 'Add to pipeline' }));
    await waitFor(() => expect(card('qa-engineer')).not.toBeNull());
    expect(spy.edits.at(-1)?.ops).toEqual([{ op: 'add-stage', name: 'qa-engineer', agent: 'qa-engineer', inputs: ['task', 'context'] }]);
    expect(screen.queryByText('Drag an agent from the left onto the canvas.')).toBeNull();
    // Named after its agent, the card names it once; its second line is what it reads.
    expect(card('qa-engineer')?.textContent).toBe('stage qa-engineergets: task, context');
  });

  it('an agent that cannot be read has no Add to pipeline', async () => {
    open(fixtureServer());
    await newPipeline('tidy');
    fireEvent.click(agents().getByRole('button', { name: /old-helper/ }));
    expect(within(screen.getByRole('complementary', { name: 'Agent old-helper' })).queryByRole('button', { name: 'Add to pipeline' })).toBeNull();
  });
});

describe('parameter edges for the selected card only', () => {
  const edgeIds = () => (flow().edges ?? []).map((e) => e.id);

  it('an unselected card says what it reads and has no parameter edge; selected, its edges are drawn and the line stays', async () => {
    const spy = spied();
    open(spy.server);
    await openPipe('review-fix');
    await waitFor(() => expect(card('build')).not.toBeNull());
    expect(card('build')?.textContent).toContain('gets: task, context');
    expect(card('qa')?.textContent).toContain('task');
    expect(edgeIds().filter((id) => id.startsWith('in:build:'))).toEqual([]);
    expect((flow().edges ?? []).some((e) => e.source === INPUTS_NODE)).toBe(false);

    fireEvent.click(card('build') as HTMLElement);
    await waitFor(() => expect(edgeIds()).toEqual(expect.arrayContaining(['in:build:0', 'in:build:1'])));
    expect(card('build')?.textContent).toContain('gets: task, context'); // the line stays, so selecting never moves the drawing
    expect(card('qa')?.textContent).toContain('task'); // still not selected: its edge is not drawn, its line is
    expect(edgeIds()).not.toContain('in:qa:1');
  });

  it('a click on the inputs node opens its panel: each parameter, the blocks that read it, and that values come at New run', async () => {
    open(spied().server);
    await openPipe('review-fix');
    await waitFor(() => expect(card(INPUTS_NODE)).not.toBeNull());
    fireEvent.click(card(INPUTS_NODE) as HTMLElement);
    const panel = within(await screen.findByRole('complementary', { name: 'Inputs' }));
    expect(panel.getByText('Values are filled in at New run.')).toBeTruthy();
    // New run's Task box fills task (E15 `task`): marked, and only there (api.md §16.4).
    expect(panel.getByText('task').nextElementSibling?.textContent).toBe('text · read by every stage · the Task box at New run');
    expect(panel.getByText('context').nextElementSibling?.textContent).toBe('text = "" · read by build');
    // No parameter edge comes back with it: the inputs node is not a card that reads.
    expect((flow().edges ?? []).some((e) => e.source === INPUTS_NODE)).toBe(false);
  });

  it('the selected card\'s lines stand out, the others step back; once that card is deleted, none stays dimmed', async () => {
    open(spied().server);
    await openPipe('review-fix');
    await waitFor(() => expect(card('approve')).not.toBeNull());
    const tone = (id: string) => (flow().edges ?? []).find((e) => e.id === id)?.className?.split(' ').filter((c) => c === 'mine' || c === 'other');
    fireEvent.click(card('approve') as HTMLElement);
    await screen.findByRole('complementary', { name: 'Block' });
    expect(tone('in:approve:0')).toEqual(['mine']);
    expect(tone('in:qa:0')).toEqual(['other']);
    await act(async () => { await flow().onBeforeDelete?.({ nodes: (flow().nodes ?? []).filter((n) => n.id === 'approve'), edges: [] }); });
    await waitFor(() => expect(card('approve')).toBeNull());
    expect(screen.queryByRole('complementary', { name: 'Block' })).toBeNull();
    expect(tone('in:qa:0')).toEqual([]);
  });

  it('Esc closes the panel and clears the selection, also from a focused box; in a text field the first Esc leaves the field', async () => {
    open(spied().server);
    await openPipe('review-fix');
    await waitFor(() => expect(card('qa')).not.toBeNull());
    fireEvent.click(card('qa') as HTMLElement);
    const panel = await screen.findByRole('complementary', { name: 'Block' });
    const name = within(panel).getAllByRole('textbox')[0];
    name.focus();
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(screen.queryByRole('complementary', { name: 'Block' })).not.toBeNull();
    expect(document.activeElement).not.toBe(name);
    const box = within(panel).getByRole('checkbox', { name: 'the task' });
    box.focus();
    fireEvent.keyDown(box, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Block' })).toBeNull());
    expect(card('qa')?.querySelector('.selected')).toBeNull();
    expect((flow().edges ?? []).some((e) => e.source === INPUTS_NODE)).toBe(false);
  });

  it('the inputs node is a read-only list: no dot to drag, nothing to connect from', async () => {
    open(spied().server);
    await newPipeline('tidy');
    const handles = [...(card(INPUTS_NODE)?.querySelectorAll('.react-flow__handle') ?? [])];
    // Only invisible anchors where the selected card's parameter lines start: none can be dragged from.
    expect(handles.every((h) => h.classList.contains('anchor') && !h.classList.contains('connectable'))).toBe(true);
    expect(card(INPUTS_NODE)?.textContent).not.toMatch(/drag|dot/i);
  });

  it('a card\'s panel ticks the run\'s inputs: unticking context disconnects it, ticking it connects it again', async () => {
    const { server, edits } = spied();
    open(server);
    await openPipe('review-fix');
    await waitFor(() => expect(card('build')).not.toBeNull());
    fireEvent.click(card('build') as HTMLElement);
    const panel = within(await screen.findByRole('complementary', { name: 'Block' }));
    expect(panel.getByRole<HTMLInputElement>('checkbox', { name: 'the task' }).checked).toBe(true);
    expect(panel.getByRole<HTMLInputElement>('checkbox', { name: 'the context' }).checked).toBe(true);

    fireEvent.click(panel.getByRole('checkbox', { name: 'the context' }));
    await waitFor(() => expect(edits.at(-1)?.ops).toEqual([{ op: 'disconnect', from: 'context', to: 'build' }]));
    await waitFor(() => expect(card('build')?.textContent).not.toContain('context'));
    expect(card('build')?.textContent).toContain('task');
    // Selected, so the card's remaining parameter line is drawn.
    expect((flow().edges ?? []).filter((e) => e.source === INPUTS_NODE && e.target === 'build').map((e) => e.sourceHandle)).toEqual(['task']);

    const again = within(screen.getByRole('complementary', { name: 'Block' }));
    await waitFor(() => expect(again.getByRole<HTMLInputElement>('checkbox', { name: 'the context' }).checked).toBe(false));
    fireEvent.click(again.getByRole('checkbox', { name: 'the context' }));
    await waitFor(() => expect(edits.at(-1)?.ops).toEqual([{ op: 'connect', from: 'context', to: 'build' }]));
    await waitFor(() => expect(card('build')?.textContent).toContain('gets: task, context'));
    await waitFor(() => expect((flow().edges ?? []).some((e) => e.source === INPUTS_NODE && e.sourceHandle === 'context' && e.target === 'build')).toBe(true));
  });

  it('a box clicked twice before the answer sends one op: it is off while its edit is on its way', async () => {
    const { server, edits } = spied();
    open(server);
    await openPipe('review-fix');
    await waitFor(() => expect(card('qa')).not.toBeNull());
    fireEvent.click(card('qa') as HTMLElement);
    const panel = within(await screen.findByRole('complementary', { name: 'Block' }));
    const box = () => panel.getByRole<HTMLInputElement>('checkbox', { name: 'the context' });
    fireEvent.click(box());
    expect(box().disabled).toBe(true);
    fireEvent.click(box());
    await waitFor(() => expect(box().checked).toBe(true));
    await waitFor(() => expect(box().disabled).toBe(false));
    expect(edits.map((e) => e.ops)).toEqual([[{ op: 'connect', from: 'context', to: 'qa' }]]);
  });

  it('a loop\'s panel has no "gets" boxes: a loop takes no inputs', async () => {
    openShipped(spied().server, 'bugfix');
    await waitFor(() => expect(card('loop:1')).not.toBeNull());
    fireEvent.click(card('loop:1') as HTMLElement);
    const panel = within(await screen.findByRole('complementary', { name: 'Block' }));
    expect(panel.queryAllByRole('checkbox')).toEqual([]);
    expect(panel.queryByText(/gets/)).toBeNull();
  });

  it('a shipped template: the first tick copies it to .tako/, then connects', async () => {
    const { server, edits, createTemplate } = spied();
    openShipped(server, 'bugfix');
    await waitFor(() => expect(card('explain')).not.toBeNull());
    fireEvent.click(card('explain') as HTMLElement);
    const panel = within(await screen.findByRole('complementary', { name: 'Block' }));
    const box = panel.getByRole<HTMLInputElement>('checkbox', { name: 'the ticket' });
    expect(box.disabled).toBe(false);
    const was = box.checked;
    fireEvent.click(box);
    await waitFor(() => expect(edits).toHaveLength(1));
    expect(createTemplate).toHaveBeenCalledWith(TAKO, { name: 'bugfix', from: 'bugfix' });
    expect(edits[0].ops).toEqual([{ op: was ? 'disconnect' : 'connect', from: 'ticket', to: 'explain' }]);
    await screen.findByText('.tako/bugfix.tako');
  });

  it('bugfix: fix offers its text inputs as boxes, not the agent parameter it works as', async () => {
    openShipped(spied().server, 'bugfix');
    await waitFor(() => expect(card('fix')).not.toBeNull());
    fireEvent.click(card('fix') as HTMLElement);
    const panel = within(await screen.findByRole('complementary', { name: 'Block' }));
    expect(panel.getAllByRole('checkbox').map((b) => b.closest('label')?.textContent)).toEqual(['the ticket', 'the context', 'result of review (feedback)', 'result of qa (feedback)']);
    expect(panel.queryByText(/runs as this stage/)).toBeNull();
  });

  it('the inputs panel is titled Inputs; a block named in it opens that card\'s panel, with its boxes', async () => {
    open(spied().server);
    await openPipe('review-fix');
    await waitFor(() => expect(card(INPUTS_NODE)).not.toBeNull());
    fireEvent.click(card(INPUTS_NODE) as HTMLElement);
    const inputs = within(await screen.findByRole('complementary', { name: 'Inputs' }));
    expect(inputs.getByRole('heading', { name: 'Inputs' })).toBeTruthy();
    expect(inputs.queryByRole('button', { name: 'every stage' })).toBeNull(); // words, not a link
    fireEvent.click(inputs.getByRole('button', { name: 'build' }));
    const block = within(await screen.findByRole('complementary', { name: 'Block' }));
    expect(block.getByRole('heading', { name: 'stage build' })).toBeTruthy();
    expect(block.getByRole<HTMLInputElement>('checkbox', { name: 'the context' }).checked).toBe(true);
    await waitFor(() => expect(card('build')?.classList.contains('selected')).toBe(true));
  });
});

describe('product owner fixes', () => {
  it('Run is off while no block reads task, and says so; ticking task on a card turns Run on', async () => {
    const server = fixtureServer();
    const file = await server.createTemplate(TAKO, { name: 'tidy' });
    const initial = { ...file, ...(await server.editTemplate(TAKO, 'tidy', { version: file.version, ops: [{ op: 'add-stage', name: 'a', agent: 'claude' }] })) };
    render(<Builder server={server} project={TAKO} projectName="Tako" projectPath="/Users/you/dev/Tako" name="tidy" initial={initial} framework="full" onRun={() => {}} onClose={() => {}} />);
    await screen.findByText('No block reads task: click a card and tick task.');
    expect(runButton().disabled).toBe(true);
    await waitFor(() => expect(card('a')).not.toBeNull());
    fireEvent.click(card('a') as HTMLElement);
    fireEvent.click(within(await screen.findByRole('complementary', { name: 'Block' })).getByRole('checkbox', { name: 'the task' }));
    await waitFor(() => expect(runButton().disabled).toBe(false));
  });

  it('a stage dropped before the first block reads task and context; one dropped after it gets its result', async () => {
    const { server, edits } = spied();
    open(server);
    await newPipeline('tidy');
    drag('qa-engineer');
    await waitFor(() => expect(card('qa-engineer')).not.toBeNull());
    // The drop lands right of the card's middle: after it, with its result ticked.
    drag('code-reviewer');
    await waitFor(() => expect(card('code-reviewer')).not.toBeNull());
    expect(edits.map((e) => e.ops[0])).toEqual([
      { op: 'add-stage', name: 'qa-engineer', agent: 'qa-engineer', inputs: ['task', 'context'] },
      { op: 'add-stage', name: 'code-reviewer', agent: 'code-reviewer', inputs: ['task', 'context', 'qa-engineer'], after: 'qa-engineer' },
    ]);
    expect(await text()).toContain('stage code-reviewer: code-reviewer <- task, context, qa-engineer\n');
    await waitFor(() => expect(card('code-reviewer')?.textContent).toBe('stage code-reviewergets: task, context, qa-engineer'));
  });

  it('Remove asks first when the block has comments above it; no, and nothing is sent; a plain block goes without asking', async () => {
    const { server, edits } = spied();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    open(server);
    await openPipe('review-fix');
    await waitFor(() => expect(card('qa')).not.toBeNull());

    fireEvent.click(card('qa') as HTMLElement);
    fireEvent.click(within(await screen.findByRole('complementary', { name: 'Block' })).getByRole('button', { name: 'Remove' }));
    expect(confirm).toHaveBeenCalledWith('Remove stage qa? Its task text and comments are deleted from the file.');
    expect(card('qa')).not.toBeNull();
    expect(edits).toEqual([]);

    // The Delete key asks the same.
    await act(async () => {
      expect(await flow().onBeforeDelete?.({ nodes: (flow().nodes ?? []).filter((n) => n.id === 'qa'), edges: [] })).toBe(false);
    });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(edits).toEqual([]);

    confirm.mockClear();
    fireEvent.click(card('approve') as HTMLElement);
    fireEvent.click(within(await screen.findByRole('complementary', { name: 'Block' })).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(card('approve')).toBeNull());
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('New pipeline sends its purpose, and New run shows it on the Pipe line', async () => {
    const { server, createTemplate } = spied();
    open(server);
    await showPipelines();
    fireEvent.click(await (await pipelinesOf()).findByRole('button', { name: 'New pipeline' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: 'tidy' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Purpose (optional)' }), { target: { value: 'clean up after a change.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await within(screen.getByRole('main')).findByText('pipeline tidy');
    expect(createTemplate).toHaveBeenCalledWith(TAKO, { name: 'tidy', purpose: 'clean up after a change.' });
    fireEvent.click(screen.getByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: /^New run in/ });
    await choosePipe(panel, 'tidy');
    expect(await within(panel).findByText('clean up after a change.')).toBeTruthy();
  });
});

describe('This stage gets', () => {
  /** The user's pipeline: backend-engineer, then react-engineer; both get task and context, react-engineer not the other's result. */
  async function editedTemplate() {
    const { server, edits } = spied();
    const file = await server.createTemplate(TAKO, { name: 'pair' });
    const initial = { ...file, ...(await server.editTemplate(TAKO, 'pair', { version: file.version, ops: [
      { op: 'add-stage', name: 'backend-engineer', agent: 'backend-engineer', inputs: ['task', 'context'] },
      { op: 'add-stage', name: 'react-engineer', agent: 'react-engineer', inputs: ['task', 'context'] },
    ] })) };
    edits.length = 0;
    render(<Builder server={server} project={TAKO} projectName="Tako" projectPath="/Users/you/dev/Tako" name="pair" initial={initial} framework="full" onRun={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(card('react-engineer')).not.toBeNull());
    return { edits };
  }

  it('one list: the task, the context, then result of backend-engineer; ticking it connects, unticking disconnects', async () => {
    const { edits } = await editedTemplate();
    expect(card('react-engineer')?.textContent).toBe('stage react-engineergets: task, context');
    fireEvent.click(card('react-engineer') as HTMLElement);
    const panel = within(await screen.findByRole('complementary', { name: 'Block' }));
    expect(panel.getByRole('heading', { name: 'This stage gets' })).toBeTruthy();
    expect(panel.getAllByRole<HTMLInputElement>('checkbox').map((b) => [b.closest('label')?.textContent, b.checked]))
      .toEqual([['the task', true], ['the context', true], ['result of backend-engineer', false]]);

    fireEvent.click(panel.getByRole('checkbox', { name: 'result of backend-engineer' }));
    await waitFor(() => expect(edits.at(-1)?.ops).toEqual([{ op: 'connect', from: 'backend-engineer', to: 'react-engineer' }]));
    await waitFor(() => expect(card('react-engineer')?.textContent).toBe('stage react-engineergets: task, context, backend-engineer'));
    const again = within(screen.getByRole('complementary', { name: 'Block' }));
    await waitFor(() => expect(again.getByRole<HTMLInputElement>('checkbox', { name: 'result of backend-engineer' }).checked).toBe(true));

    fireEvent.click(again.getByRole('checkbox', { name: 'result of backend-engineer' }));
    await waitFor(() => expect(edits.at(-1)?.ops).toEqual([{ op: 'disconnect', from: 'backend-engineer', to: 'react-engineer' }]));
  });

  it('what it gets comes first, a line, then what it could get; unticking the context moves it under the line', async () => {
    await editedTemplate();
    fireEvent.click(card('react-engineer') as HTMLElement);
    const aside = await screen.findByRole('complementary', { name: 'Block' });
    const lists = () => [...aside.querySelectorAll('ul')].map((ul) => [...ul.querySelectorAll('label')].map((l) => l.textContent));
    expect(lists()).toEqual([['the task', 'the context'], ['result of backend-engineer']]);
    expect(aside.querySelectorAll('hr')).toHaveLength(1);
    fireEvent.click(within(aside).getByRole('checkbox', { name: 'the context' }));
    await waitFor(() => expect(lists()).toEqual([['the task'], ['the context', 'result of backend-engineer']]));
    expect(aside.querySelector('code')).toBeNull(); // one font: plain words
  });

  it('Esc closes the panel after a click on a box in it, and after a click on the canvas first', async () => {
    await editedTemplate();
    for (const first of [null, '.react-flow__pane']) {
      if (first) fireEvent.click(document.querySelector(first) as HTMLElement);
      fireEvent.click(card('react-engineer') as HTMLElement);
      const box = within(await screen.findByRole('complementary', { name: 'Block' })).getByRole<HTMLInputElement>('checkbox', { name: 'the context' });
      box.focus();
      fireEvent.click(box);
      // Its edit is on its way (the box is off); Esc reaches the window whatever has the focus.
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Block' })).toBeNull());
      expect(card('react-engineer')?.classList.contains('selected')).toBe(false);
      await waitFor(() => expect(card('react-engineer')?.textContent).toBe(first ? 'stage react-engineergets: task, context' : 'stage react-engineergets: task'));
    }
  });

  it('Esc closes the panel with the focus on the Agent list (Tab to it); in the Name field the first Esc only leaves it', async () => {
    await editedTemplate();
    fireEvent.click(card('react-engineer') as HTMLElement);
    const aside = await screen.findByRole('complementary', { name: 'Block' });
    const agent = within(aside).getByRole('combobox', { name: 'Agent' });
    agent.focus();
    fireEvent.keyDown(agent, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Block' })).toBeNull());

    fireEvent.click(card('react-engineer') as HTMLElement);
    const name = within(await screen.findByRole('complementary', { name: 'Block' })).getByRole('textbox', { name: 'Name' });
    name.focus();
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(screen.queryByRole('complementary', { name: 'Block' })).not.toBeNull();
  });

  it('Add gate: the new gate gets the diffs of the stages before it, so there is something to review at it', async () => {
    await editedTemplate();
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await waitFor(() => expect(card('approve')).not.toBeNull());
    expect(card('approve')?.textContent).toBe("approval · approvegets: backend-engineer's diff,react-engineer's diff");
  });

  it('the first stage is offered no block; a gate is "This gate gets"', async () => {
    await editedTemplate();
    fireEvent.click(card('backend-engineer') as HTMLElement);
    const panel = within(await screen.findByRole('complementary', { name: 'Block' }));
    expect(panel.getAllByRole('checkbox').map((b) => b.closest('label')?.textContent)).toEqual(['the task', 'the context']);
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await waitFor(() => expect(card('approve')).not.toBeNull());
    fireEvent.click(card('approve') as HTMLElement);
    expect(within(await screen.findByRole('complementary', { name: 'Block' })).getByRole('heading', { name: 'This approval step gets' })).toBeTruthy();
  });

  it('stage, gate, new stage: Add to pipeline after the gate gets the stage\'s result, not nothing', async () => {
    const { edits } = await editedTemplate();
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await waitFor(() => expect(card('approve')).not.toBeNull());
    fireEvent.click(await agents().findByRole('button', { name: 'qa-engineer' }));
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Agent qa-engineer' })).getByRole('button', { name: 'Add to pipeline' }));
    await waitFor(() => expect(card('qa-engineer')).not.toBeNull());
    expect(edits.at(-1)?.ops).toEqual([{ op: 'add-stage', name: 'qa-engineer', agent: 'qa-engineer', inputs: ['task', 'context', 'react-engineer'] }]);
  });

  it('under the canvas a legend tells the two lines apart ("gets": an Inputs line carries the task, not a result); the arrow says "runs after"', async () => {
    await editedTemplate();
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'runs after · gets')).toBeTruthy();
    const order = (flow().edges ?? []).find((e) => e.id.startsWith('order:'));
    expect(order).toMatchObject({ type: 'order', ariaLabel: 'runs after' });
    await waitFor(() => expect(document.querySelector('.react-flow__edge title')?.textContent).toBe('runs after'));
  });
});

describe('New pipeline name', () => {
  it('a typed name becomes the name form, shown before Create; "Review Fix" is saved as review-fix', async () => {
    const { server, createTemplate } = spied();
    open(server);
    await showPipelines();
    fireEvent.click(await (await pipelinesOf()).findByRole('button', { name: 'New pipeline' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: 'Review Fix' } });
    expect(screen.getByText('Saved as review-fix')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: 'review_fix v2.0!' } });
    expect(screen.getByText('Saved as review-fix-v2-0')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await within(screen.getByRole('main')).findByText('pipeline review-fix-v2-0');
    expect(createTemplate).toHaveBeenCalledWith(TAKO, { name: 'review-fix-v2-0' });
  });

  it('Create is never off without a word: an empty name, a word of the language and a leading digit each say why', async () => {
    const { server, createTemplate } = spied();
    open(server);
    await showPipelines();
    fireEvent.click(await (await pipelinesOf()).findByRole('button', { name: 'New pipeline' }));
    const create = screen.getByRole<HTMLButtonElement>('button', { name: 'Create' });
    expect(create.disabled).toBe(false);
    fireEvent.click(create);
    expect(screen.getByRole('alert').textContent).toBe('Type a name.');
    const field = screen.getByRole('textbox', { name: 'Pipeline name' });
    fireEvent.change(field, { target: { value: 'Stage' } });
    expect(screen.getByRole('alert').textContent).toBe('"stage" is a word of the language; pick another.');
    fireEvent.change(field, { target: { value: '2fix' } });
    expect(screen.getByRole('alert').textContent).toBe('Start with a letter.');
    fireEvent.change(field, { target: { value: '!!!' } });
    expect(screen.getByRole('alert').textContent).toBe('Use lowercase letters, digits and -.');
    fireEvent.click(create);
    expect(createTemplate).not.toHaveBeenCalled();
  });
});
