// The project's own pipelines in the side bar (api.md §13: E15 source repository, E27 for their state).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server } from './data';
import type { Graph, Template, TemplateFile } from './contract';
import { fixtureServer } from './fixtureSource';
import { pipelineState } from './builderRules';
import { pipeSelect, pipelinesOf, showPipelines } from './fixtures.test-util';

const TAKO = '-Users-you-dev-Tako';

// jsdom draws no SVG: an edge's label in the builder measures itself with getBBox.
Object.defineProperty(SVGElement.prototype, 'getBBox', {
  configurable: true, value: () => ({ x: 0, y: 0, width: 0, height: 0 }),
});

function spied(change: (real: Server) => Partial<Server> = () => ({})) {
  const real = fixtureServer();
  const templates = vi.fn(real.templates);
  const template = vi.fn(real.template);
  const server: Server = { ...real, templates, template, ...change(real) };
  render(<App connectTo={() => Promise.resolve(server)} />);
  return { server, templates, template };
}
/** The Pipelines view, Tako's group open (api.md §18.5). */
const section = async () => {
  await showPipelines();
  return within(await screen.findByRole('region', { name: 'Tako' })).findByRole('region', { name: 'Pipelines' });
};
const entries = async () => within(await section()).getAllByRole('listitem');
const entry = async (name: string) => {
  let found: HTMLElement | undefined;
  await waitFor(async () => {
    found = (await entries()).find((li) => li.querySelector('span')?.textContent === name);
    expect(found).toBeTruthy();
  });
  return found as HTMLElement;
};

const graph = (blocks: Graph['blocks'], task = true): Graph => ({
  pipeline: 'p', file: '.tako/p.tako', line: 1, blocks,
  parameters: task ? [{ name: 'task', kind: 'text', default: null, line: 1 }] : [],
});
const stage = (reads: string[]): Graph['blocks'][number] => ({
  id: 'build', kind: 'stage', name: 'build', line: 2, optional: false, interactive: false,
  performer: { kind: 'agent', name: 'claude', project: null }, inputs: reads.map((ref) => ({ ref, result: null, maybe: false })), task: null, when: null,
});

describe('pipelineState: the same reasons Run is off', () => {
  it('problems, no stages, task unread, or ready', () => {
    const problem = { check: 'C12', file: 'p.tako', line: 2, block: 'build', message: 'no agent' };
    expect(pipelineState({ graph: graph([stage(['task'])]), problems: [problem, problem] })).toEqual({ ready: false, words: '2 problems' });
    expect(pipelineState({ graph: null, problems: [] })).toEqual({ ready: false, words: 'does not parse' });
    expect(pipelineState({ graph: graph([]), problems: [] })).toEqual({ ready: false, words: 'no stages yet' });
    expect(pipelineState({ graph: graph([stage([])]), problems: [] })).toEqual({ ready: false, words: 'nothing reads task' });
    expect(pipelineState({ graph: graph([stage(['task'])]), problems: [] })).toEqual({ ready: true, words: 'ready to run' });
  });
});

describe('Pipelines in the side bar', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it("lists the project's own pipelines, one line each: name and why not ready, purpose as tooltip; shipped ones are not listed", async () => {
    spied();
    expect((await section()).querySelector('details')).toBeNull();
    const fix = await entry('review-fix');
    expect(fix.textContent).toBe('review-fix✎ 1 problemPriority ▾To-dosFilesArchive');
    expect(within(fix).getByRole('button', { name: /^review-fix/ }).getAttribute('title')).toBe('a builder, then QA on its diff, then you approve.');
    expect(within(fix).queryByRole('button', { name: 'Run review-fix' })).toBeNull();
    const names = (await entries()).map((li) => li.querySelector('span')?.textContent);
    expect(names).not.toContain('bugfix');
    expect(names).not.toContain('solo');
  });

  it('a click opens it in the builder (E27)', async () => {
    const s = spied();
    fireEvent.click(within(await entry('review-fix')).getByRole('button', { name: /^review-fix/ }));
    expect(await within(screen.getByRole('main')).findByText('pipeline review-fix')).toBeTruthy();
    expect(s.template).toHaveBeenCalledWith(TAKO, 'review-fix');
    expect(within(await entry('review-fix')).getByRole('button', { name: /^review-fix/ }).getAttribute('aria-current')).toBe('true');
  });

  it('New pipeline: listed at once, marked, "no stages yet"; still marked after the builder closes', async () => {
    spied();
    await entry('review-fix');
    fireEvent.click((await pipelinesOf()).getByRole('button', { name: 'New pipeline' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: 'tidy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    const tidy = await entry('tidy');
    await waitFor(() => expect(tidy.textContent).toBe('tidy✎ no stages yetPriority ▾To-dosFilesArchive'));
    expect(within(tidy).getByRole('button', { name: /^tidy/ }).getAttribute('aria-current')).toBe('true');
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(within(await entry('tidy')).getByRole('button', { name: /^tidy/ }).getAttribute('aria-current')).toBe('true');
  });

  it('read again when the builder closes: a fix made there shows; a ready one has Run, which opens New run with it chosen', async () => {
    const ready = { graph: graph([stage(['task'])]), problems: [] };
    let fixed = false;
    const s = spied((real) => ({
      template: async (p, name) => {
        const f: TemplateFile = await real.template(p, name);
        return fixed && name === 'review-fix' ? { ...f, ...ready } : f;
      },
    }));
    expect((await entry('review-fix')).textContent).toBe('review-fix✎ 1 problemPriority ▾To-dosFilesArchive');
    fireEvent.click(within(await entry('review-fix')).getByRole('button', { name: /^review-fix/ }));
    await within(screen.getByRole('main')).findByText('pipeline review-fix');
    fixed = true;
    const asked = s.templates.mock.calls.length;
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    await waitFor(() => expect(s.templates.mock.calls.length).toBeGreaterThan(asked));
    const fix = await entry('review-fix');
    await waitFor(() => expect(fix.textContent).toBe('review-fixPriority ▾To-dos▶ RunSchedule…FilesArchive'));
    fireEvent.click(within(fix).getByRole('button', { name: 'Run review-fix' }));
    const panel = await screen.findByRole('complementary', { name: /^New run in/ });
    await waitFor(async () => expect((await pipeSelect(panel)).value).toBe('review-fix'));
  });

  it('under the default framework: still listed (also one just made), "not offered under default", no Run', async () => {
    const ready = { graph: graph([stage(['task'])]), problems: [] };
    const s = spied((real) => {
      void real.setFramework(TAKO, 'default');
      return { template: async (p, name) => ({ ...(await real.template(p, name)), ...ready }) };
    });
    const fix = await entry('review-fix');
    await waitFor(() => expect(fix.textContent).toBe('review-fix✎ not offered under defaultPriority ▾To-dosFilesArchive'));
    expect(within(fix).queryByRole('button', { name: 'Run review-fix' })).toBeNull();
    expect(s.templates).toHaveBeenCalledWith(TAKO, 'full');
    fireEvent.click((await pipelinesOf()).getByRole('button', { name: 'New pipeline' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: 'tidy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    const tidy = await entry('tidy');
    await waitFor(() => expect(tidy.textContent).toContain('not offered under default'));
  });

  it('each edit the server saves (E28) updates the row while the builder is still open', async () => {
    const s = spied();
    await entry('review-fix');
    fireEvent.click((await pipelinesOf()).getByRole('button', { name: 'New pipeline' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: 'tidy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(async () => expect((await entry('tidy')).textContent).toBe('tidy✎ no stages yetPriority ▾To-dosFilesArchive'));
    const asked = s.template.mock.calls.filter(([, n]) => n === 'tidy').length;
    const agents = within(screen.getByRole('navigation', { name: 'Agents' }));
    fireEvent.click(agents.getByRole('button', { name: 'qa-engineer' }));
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Agent qa-engineer' })).getByRole('button', { name: 'Add to pipeline' }));
    await waitFor(async () => expect((await entry('tidy')).textContent).toBe('tidyPriority ▾To-dos▶ RunSchedule…FilesArchive'));
    expect(s.template.mock.calls.filter(([, n]) => n === 'tidy').length).toBeGreaterThan(asked);
    expect(within(screen.getByRole('main')).getByText('pipeline tidy')).toBeTruthy(); // still in the builder
  });

  it('no own pipelines: no section, only New pipeline in the group', async () => {
    spied((real) => ({
      templates: async (p, f) => {
        const t = await real.templates(p, f);
        return { ...t, templates: t.templates.filter((x: Template) => x.source !== 'repository') };
      },
    }));
    await showPipelines();
    await (await pipelinesOf()).findByRole('button', { name: 'New pipeline' });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('region', { name: 'Pipelines' })).toBeNull();
  });
});
