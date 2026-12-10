// Frameworks in the UI (api.md §12.5): the New run dropdown, "Always use … for <project>", and the run header, on the recorded server.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Server } from './data';
import { fixtureServer } from './fixtureSource';

const TAKO = '-Users-you-dev-Tako';
const SHOP = '-Users-you-dev-shop';

const open = (server: Server = fixtureServer()) => render(<App connectTo={() => Promise.resolve(server)} />);
const newRun = async (name = 'Tako') => {
  fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
  const panel = await screen.findByRole('complementary', { name: `New run in ${name}` });
  await within(panel).findByRole('combobox', { name: 'Pipe' });
  return panel;
};
const dropdown = (panel: HTMLElement) => within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Framework' });
const kinds = (panel: HTMLElement) =>
  [...within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Pipe' }).options].map((o) => o.textContent);

describe('New run: the framework', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('is preset to the project\'s default (E13), without "Always use"', async () => {
    open();
    const panel = await newRun();
    await waitFor(() => expect(dropdown(panel).options.length).toBe(4));
    expect(dropdown(panel).value).toBe('pipelines');
    expect(within(panel).queryByRole('button', { name: /Always use/ })).toBeNull();
  });

  it('each option says what the framework gives, from its E24 fields', async () => {
    open();
    const panel = await newRun();
    await waitFor(() => expect(dropdown(panel).options.length).toBe(4));
    expect([...dropdown(panel).options].slice(0, 3).map((o) => o.textContent)).toEqual([
      'default — plain Claude, none of your setup',
      'pipelines — skills + pipelines, no CLAUDE.md',
      'full — your CLAUDE.md + skills + pipelines',
    ]);
  });

  it('reopened, it starts again from the project\'s default, not the last pick', async () => {
    open();
    let panel = await newRun();
    fireEvent.change(dropdown(panel), { target: { value: 'default' } });
    await waitFor(() => expect(within(panel).queryByRole('combobox', { name: 'Pipe' })).toBeNull());
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    panel = await newRun();
    expect(dropdown(panel).value).toBe('pipelines');
    expect(kinds(panel)).toContain('bugfix');
  });

  it('an unset project is preset to full', async () => {
    open();
    await newRun();
    fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: SHOP } });
    const panel = await screen.findByRole('complementary', { name: 'New run in shop' });
    await waitFor(() => expect(dropdown(panel).value).toBe('full'));
  });

  it('a framework with a problem is listed but cannot be chosen: a short reason, the full problem as its hint', async () => {
    open();
    const panel = await newRun();
    await waitFor(() => expect(dropdown(panel).options.length).toBe(4));
    const options = [...dropdown(panel).options];
    expect(options.map((o) => [o.value, o.disabled])).toEqual([
      ['default', false], ['pipelines', false], ['full', false], ['team', true],
    ]);
    expect(options[3].textContent).toBe('team (prompt file missing)');
    expect(options[3].title).toBe('The prompt file /Users/you/notes/system-prompt/Primer.md is missing.');
  });

  it('another framework reloads the kinds of task (E15 ?framework=); one no longer offered falls back to Just Claude, the only kind, so no choice is shown; Start sends it', async () => {
    const real = fixtureServer();
    const templates = vi.fn(real.templates);
    const createRun = vi.fn(real.createRun);
    open({ ...real, templates, createRun });
    const panel = await newRun();
    // The side bar's Pipelines read E15 too (under full and the default), in their own time: New run's read is among the calls.
    await waitFor(() => expect(templates).toHaveBeenCalledWith(TAKO, 'pipelines'));

    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-1: mail sent twice' } });
    fireEvent.change(dropdown(panel), { target: { value: 'default' } });
    expect(templates).toHaveBeenLastCalledWith(TAKO, 'default');
    await waitFor(() => expect(within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe('TKT-1: mail sent twice'));
    expect(within(panel).queryByRole('combobox', { name: 'Pipe' })).toBeNull();

    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(createRun).toHaveBeenCalledTimes(1));
    expect(createRun.mock.calls[0][1]).toMatchObject({ template: 'solo', framework: 'default' });
  });

  it('a template still offered stays chosen', async () => {
    open();
    const panel = await newRun();
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(dropdown(panel), { target: { value: 'full' } });
    await waitFor(() => expect(within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Pipe' }).value).toBe('bugfix'));
  });

  it('"Always use default for Tako" sets the project\'s default (E23); it is then the default and the button goes', async () => {
    const real = fixtureServer();
    const setFramework = vi.fn(real.setFramework);
    open({ ...real, setFramework });
    const panel = await newRun();
    fireEvent.change(dropdown(panel), { target: { value: 'default' } });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Always use default for Tako' }));
    await waitFor(() => expect(within(panel).queryByRole('button', { name: /Always use/ })).toBeNull());
    expect(setFramework).toHaveBeenCalledWith(TAKO, 'default');
    expect(dropdown(panel).value).toBe('default');
    expect((await real.listProjects()).find((p) => p.id === TAKO)?.framework).toBe('default');
  });

  it('a late E15 answer for a framework left meanwhile is dropped', async () => {
    const real = fixtureServer();
    const held: Record<string, () => void> = {};
    // pipelines answers at once; default and full wait until released, full first.
    const templates: Server['templates'] = (id, name) =>
      name === 'pipelines' ? real.templates(id, name) : new Promise((done) => { held[name ?? ''] = () => done(real.templates(id, name)); });
    open({ ...real, templates });
    const panel = await newRun();
    fireEvent.change(dropdown(panel), { target: { value: 'default' } });
    fireEvent.change(dropdown(panel), { target: { value: 'full' } });
    held.full();
    await waitFor(() => expect(kinds(panel)).toContain('bugfix'));
    held.default();
    await new Promise((r) => setTimeout(r, 0));
    expect(dropdown(panel).value).toBe('full');
    expect(kinds(panel)).toContain('bugfix');
  });

  it('a stored default E24 no longer lists is shown as not found; E15 says why', async () => {
    const real = fixtureServer();
    const listProjects = async () => (await real.listProjects()).map((p) => (p.id === TAKO ? { ...p, framework: 'gone' } : p));
    open({ ...real, listProjects });
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    expect((await within(panel).findByRole('alert')).textContent).toBe('There is no framework "gone".');
    await waitFor(() => expect(dropdown(panel).options.length).toBe(5));
    const gone = dropdown(panel).selectedOptions[0];
    expect([gone.textContent, gone.disabled]).toEqual(['gone (not found)', true]);
  });

  it('while E24 loads, or when it fails, the default is shown by its name and the kinds of task still load', async () => {
    const real = fixtureServer();
    let fail: (e: Error) => void = () => {};
    open({ ...real, frameworks: () => new Promise((_, no) => { fail = no; }) });
    const panel = await newRun();
    expect([...dropdown(panel).options].map((o) => [o.textContent, o.disabled])).toEqual([['pipelines', false]]);
    fail(new Error('Tako is not running.'));
    expect((await within(panel).findByRole('alert')).textContent).toBe('Tako is not running.');
    expect([...dropdown(panel).options].map((o) => o.textContent)).toEqual(['pipelines']);
    expect(kinds(panel)).toContain('bugfix');
  });

  it('another project starts from its own default, not the framework chosen before', async () => {
    open();
    const panel = await newRun();
    fireEvent.change(dropdown(panel), { target: { value: 'default' } });
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Project' }), { target: { value: SHOP } });
    const shop = await screen.findByRole('complementary', { name: 'New run in shop' });
    await waitFor(() => expect(dropdown(shop).value).toBe('full'));
  });

  it('a refused "Always use" shows the server\'s words and keeps the button', async () => {
    const real = fixtureServer();
    open({ ...real, setFramework: () => Promise.reject(new Refused(400, 'There is no framework "full".')) });
    const panel = await newRun();
    fireEvent.change(dropdown(panel), { target: { value: 'full' } });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Always use full for Tako' }));
    expect((await within(panel).findByRole('alert')).textContent).toBe('There is no framework "full".');
    expect(within(panel).getByRole('button', { name: 'Always use full for Tako' })).toHaveProperty('disabled', false);
  });
});

describe('the run header names the run\'s framework and template', () => {
  it('Framework from run-started', async () => {
    window.history.replaceState(null, '', '/?run=quick-worktree');
    open();
    // The run's header comes first; the result panel, open by itself, has its own.
    const head = (await screen.findAllByRole('banner'))[0];
    // With a panel open the quiet text steps aside: close it first.
    await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    expect(within(head).queryByText('pipeline quick')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    // The framework is the template's tooltip: the header line keeps room for the project and the run.
    expect((await within(head).findByText('pipeline quick')).getAttribute('title')).toBe('Framework full');
    expect(within(head).queryByText('Framework full')).toBeNull();
  });

  it('solo as New run names it: Just Claude', async () => {
    window.history.replaceState(null, '', '/?run=solo-chat');
    open();
    const head = await screen.findByRole('banner');
    expect(await within(head).findByText('Just Claude')).toBeTruthy();
    expect(within(head).queryByText('pipeline solo')).toBeNull();
  });

  it('nothing for a run from before frameworks', async () => {
    window.history.replaceState(null, '', '/?run=quick-readme-typo');
    open();
    const head = await screen.findByRole('banner');
    await within(head).findByText('quick-readme-typo');
    expect(within(head).queryByText(/^framework/i)).toBeNull();
  });
});
