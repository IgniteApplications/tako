// New run, decluttered (new-run-declutter.md, accepted 2026-11-29): what is on its face, what is under Options, and the
// chips by Start that open Options at their field. On the recorded server.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Server } from './data';
import { fixtureServer } from './fixtureSource';
import { choosePipe } from './fixtures.test-util';

// jsdom draws no SVG: an edge's label in the builder measures itself with getBBox.
Object.defineProperty(SVGElement.prototype, 'getBBox', {
  configurable: true, value: () => ({ x: 0, y: 0, width: 0, height: 0 }),
});

const open = (server: Server = fixtureServer()) => render(<App connectTo={() => Promise.resolve(server)} />);
async function newRun() {
  fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
  const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
  await within(panel).findByRole('combobox', { name: 'Pipe' });
  return panel;
}
const options = (panel: HTMLElement) => within(panel).getByText('Options').closest('details')!;
const chips = (panel: HTMLElement) =>
  [...within(panel).getByRole('button', { name: 'Start' }).parentElement!.querySelectorAll('button')].slice(1).map((b) => b.textContent).filter((t) => t !== 'Discard draft');

beforeEach(() => window.history.replaceState(null, '', '/'));

describe('New run\'s face', () => {
  it('the project and where it works in the header, Pipe, Task with "From a ticket…" on its line, + More information, Options, Start', async () => {
    open();
    const panel = await newRun();
    const head = within(panel).getByRole('banner');
    expect(within(head).getByRole('combobox', { name: 'Project' })).toBeTruthy();
    expect(within(head).getByText('· main folder')).toBeTruthy();
    const taskLine = within(panel).getByText('Task').parentElement!;
    expect(within(taskLine).getByRole('button', { name: 'From a ticket…' })).toBeTruthy();
    const more = within(panel).getByText('+ More information').closest('details')!;
    expect(more.open).toBe(false);
    expect(options(panel).open).toBe(false);
    // Under Options, not on the face: the framework, the budget, Model · Effort.
    for (const name of ['Framework', 'Model', 'Effort']) expect(options(panel).contains(within(panel).getByRole('combobox', { name }))).toBe(true);
    expect(options(panel).contains(within(panel).getByText('Budget (optional)'))).toBe(true);
    // The pipe list is one select; Edit or Copy and edit only for the chosen pipe, on its line; no import.
    expect(within(panel).getAllByRole('button', { name: /^(Edit|Copy and edit) / }).map((b) => b.textContent)).toEqual(['Copy and edit']);
    expect(within(panel).queryByText(/Import a Claude Code session/)).toBeNull();
    expect(chips(panel)).toEqual([]);
  });

  it('only the agent fields Start waits for are on the face; one picked stays there, the others are under Options', async () => {
    open();
    const panel = await newRun();
    await choosePipe(panel, 'bugfix');
    const builder = within(panel).getByRole('combobox', { name: 'Builder' });
    const tester = within(panel).getByRole('combobox', { name: 'Tester' });
    expect(options(panel).contains(builder)).toBe(false);
    expect(options(panel).contains(tester)).toBe(true);
    fireEvent.change(builder, { target: { value: 'claude' } });
    expect(options(panel).contains(within(panel).getByRole('combobox', { name: 'Builder' }))).toBe(false);
    // A filled field changed from its default is a chip; the pipe's purpose is on its line.
    fireEvent.change(tester, { target: { value: 'claude' } });
    expect(chips(panel)).toEqual(['Tester: claude']);
    // The purpose in full on its own line under the select, not cut with its text in a tooltip.
    const purpose = within(panel).getByText(/^a bug from a ticket/);
    expect(purpose.getAttribute('title')).toBeNull();
    expect(purpose.previousElementSibling?.textContent).toBe('Copy and edit');
  });

  it('an agent field emptied under Options stays there while it is open; Options closed, it is on the face, where Start waits for it', async () => {
    open();
    const panel = await newRun();
    await choosePipe(panel, 'bugfix');
    fireEvent.click(within(options(panel)).getByText('Options'));
    await waitFor(() => expect(options(panel).open).toBe(true));
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Tester' }), { target: { value: '' } });
    expect(options(panel).contains(within(panel).getByRole('combobox', { name: 'Tester' }))).toBe(true);
    fireEvent.click(within(options(panel)).getByText('Options'));
    await waitFor(() => expect(options(panel).open).toBe(false));
    expect(options(panel).contains(within(panel).getByRole('combobox', { name: 'Tester' }))).toBe(false);
    expect(within(panel).getByText(/^To start, fill in: .*Tester/)).toBeTruthy();
    expect((within(panel).getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('a budget that is not valid', () => {
  it('Options closed, its problem shows by Start, which waits; Options open, only next to its field', async () => {
    open();
    const panel = await newRun();
    fireEvent.click(within(options(panel)).getByText('Options'));
    await waitFor(() => expect(options(panel).open).toBe(true));
    fireEvent.change(within(panel).getByRole('spinbutton', { name: 'Pause at % of the 5-hour window' }), { target: { value: '150' } });
    const footer = within(panel).getByRole('button', { name: 'Start' }).closest('div')!.parentElement!;
    const problem = within(options(panel)).getByRole('alert').textContent!;
    expect(within(footer).queryByText(problem)).toBeNull();
    fireEvent.click(within(options(panel)).getByText('Options'));
    await waitFor(() => expect(options(panel).open).toBe(false));
    expect(within(footer).getByText(problem)).toBeTruthy();
    expect((within(panel).getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Edit or Copy and edit, for the chosen pipe only', () => {
  it('a shipped pipe says Copy and edit; the builder takes New run\'s room, and New run comes back with what was typed; the project\'s own says Edit', async () => {
    const real = fixtureServer();
    const createTemplate = vi.fn(real.createTemplate);
    open({ ...real, createTemplate });
    const panel = await newRun();
    await choosePipe(panel, 'bugfix');
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-7: mail twice' } });
    fireEvent.click(within(panel).getByText('+ More information'));
    fireEvent.change(within(panel).getByRole('textbox', { name: 'More information' }), { target: { value: 'Since Monday.' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Copy and edit bugfix' }));
    expect(await within(screen.getByRole('main')).findByRole('button', { name: 'pipeline bugfix' })).toBeTruthy();
    expect(screen.getByRole('tab', { selected: true }).getAttribute('aria-label')).toContain('pipeline bugfix');
    expect(createTemplate).not.toHaveBeenCalled(); // its first change copies it
    // New run is put away; New run brings it back with the pipe, the task and more information as they were.
    expect(screen.queryByRole('complementary', { name: 'New run in Tako' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New run' }));
    expect(await screen.findByRole('complementary', { name: 'New run in Tako' })).toBe(panel);
    expect(within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Pipe' }).value).toBe('bugfix');
    expect(within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe('TKT-7: mail twice');
    expect(within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'More information' }).value).toBe('Since Monday.');
    await choosePipe(panel, 'review-fix');
    expect(within(panel).queryByRole('button', { name: /^Copy and edit/ })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Edit review-fix' }));
    expect(await within(screen.getByRole('main')).findByRole('button', { name: 'pipeline review-fix' })).toBeTruthy();
  });
});

describe('New run open beside the builder', () => {
  it('Run in the builder brings New run back on that pipe, the task typed still there', async () => {
    open();
    const panel = await newRun();
    await choosePipe(panel, 'bugfix');
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-7: mail twice' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Copy and edit bugfix' }));
    const main = screen.getByRole('main');
    expect(await within(main).findByRole('button', { name: 'pipeline bugfix' })).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: 'New run in Tako' })).toBeNull();
    fireEvent.click(within(main).getByRole('button', { name: 'Run' }));
    expect(await screen.findByRole('complementary', { name: 'New run in Tako' })).toBe(panel);
    expect(within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Pipe' }).value).toBe('bugfix');
    expect(within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe('TKT-7: mail twice');
  });

  it('a builder save reads its pipe list anew: the form shows the saved fields, the task stays', async () => {
    const real = fixtureServer();
    let saved = false;
    const editTemplate: Server['editTemplate'] = (...a) => real.editTemplate(...a).then((r) => { saved = true; return r; });
    const templates: Server['templates'] = (p, f) => real.templates(p, f).then((list) => (!saved ? list : {
      ...list,
      templates: list.templates.map((t) => (t.name !== 'review-fix' ? t
        : { ...t, parameters: [...t.parameters, { name: 'reviewer', kind: 'agent' as const, default: null }] })),
    }));
    open({ ...real, editTemplate, templates });
    const panel = await newRun();
    await choosePipe(panel, 'review-fix');
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Tidy the review' } });
    expect(within(panel).queryByRole('combobox', { name: 'Reviewer' })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Edit review-fix' }));
    const main = screen.getByRole('main');
    fireEvent.click(await within(main).findByRole('button', { name: 'Add approval step' }));
    await waitFor(() => expect(saved).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'New run' }));
    expect(await within(panel).findByRole('combobox', { name: 'Reviewer' })).toBeTruthy();
    expect(within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe('Tidy the review');
  });
});

describe('the chips by Start', () => {
  it('one per setting that is not its default; a click opens Options and focuses its field; back to the default, it goes', async () => {
    open();
    const panel = await newRun();
    await choosePipe(panel, 'bugfix');
    fireEvent.change(within(panel).getByRole('spinbutton', { name: 'Pause at % of the 5-hour window' }), { target: { value: '70' } });
    fireEvent.click(within(panel).getByRole('switch', { name: 'explain' }));
    expect(chips(panel)).toEqual(['explain on', 'pause 70%']);
    expect(options(panel).open).toBe(false);

    fireEvent.click(within(panel).getByRole('button', { name: 'pause 70%' }));
    await waitFor(() => expect(options(panel).open).toBe(true));
    expect(document.activeElement).toBe(within(panel).getByRole('spinbutton', { name: 'Pause at % of the 5-hour window' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'explain on' }));
    expect(document.activeElement).toBe(within(panel).getByRole('switch', { name: 'explain' }));

    fireEvent.click(within(panel).getByRole('switch', { name: 'explain' }));
    expect(chips(panel)).toEqual(['pause 70%']);
  });

  it('Model · Effort chosen: a chip with its words; a framework other than the project\'s: a chip too', async () => {
    open();
    const panel = await newRun();
    await choosePipe(panel, 'bugfix');
    fireEvent.change(await within(panel).findByRole('combobox', { name: 'Model' }), { target: { value: 'opus' } });
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Framework' }), { target: { value: 'full' } });
    await waitFor(() => expect(chips(panel)).toContain('framework full'));
    expect(chips(panel)[0]).toBe('Latest Opus');
    fireEvent.click(within(panel).getByRole('button', { name: 'framework full' }));
    await waitFor(() => expect(document.activeElement).toBe(within(panel).getByRole('combobox', { name: 'Framework' })));
  });
});

describe('a refusal about a field under Options', () => {
  it('opens Options, so the words show next to their field', async () => {
    const real = fixtureServer();
    const text = 'Run has problems: line 4, start "bugfix": "tester" names no agent of this project.';
    open({ ...real, createRun: vi.fn(() => Promise.reject(new Refused(400, text))) });
    const panel = await newRun();
    await choosePipe(panel, 'bugfix');
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-1' } });
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Builder' }), { target: { value: 'claude' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(options(panel).open).toBe(true));
    const tester = within(panel).getByRole('combobox', { name: /^Tester/ }).closest('label')!;
    expect(tester.textContent).toContain(text);
  });
});
