// New run opens on the pipe last started in the project, with that pipe's agent fields (per browser, lastStart.ts).
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Server } from './data';
import { fixtureServer } from './fixtureSource';

const TAKO = '-Users-you-dev-Tako';
const open = (server: Server = fixtureServer()) => render(<App connectTo={() => Promise.resolve(server)} />);

const newRun = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
  const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
  await within(panel).findByRole('combobox', { name: 'Pipe' });
  return panel;
};
const select = (panel: HTMLElement, name: string) => within(panel).getByRole<HTMLSelectElement>('combobox', { name });
const options = (panel: HTMLElement) => within(panel).getByText('Options').closest('details')!;

/** bugfix with a task and Builder and Tester set to claude, then Start. */
async function startBugfix(panel: HTMLElement) {
  fireEvent.change(select(panel, 'Pipe'), { target: { value: 'bugfix' } });
  fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-1: mail sent twice' } });
  fireEvent.change(select(panel, 'Builder'), { target: { value: 'claude' } });
  fireEvent.change(select(panel, 'Tester'), { target: { value: 'claude' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
}

describe('New run remembers the last start, per project', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-readme-typo'));

  it('opens on the pipe last started, with its agent fields where they were picked; not the task', async () => {
    open();
    await startBugfix(await newRun());
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'New run in Tako' })).toBeNull());
    const panel = await newRun();
    expect(select(panel, 'Pipe').value).toBe('bugfix');
    expect(select(panel, 'Builder').value).toBe('claude');
    expect(select(panel, 'Tester').value).toBe('claude');
    expect(options(panel).contains(select(panel, 'Builder'))).toBe(false); // on the face, as when picked
    expect(within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe('');
  });

  it('a refused Start remembers nothing', async () => {
    open({ ...fixtureServer(), createRun: () => Promise.reject(new Refused(400, 'Run has problems.')) });
    const panel = await newRun();
    await startBugfix(panel);
    await within(panel).findByRole('alert');
    expect(window.localStorage.getItem('tako.newRun.last')).toBeNull();
  });

  it('a remembered pipe that no longer exists: the default (Just Claude)', async () => {
    window.localStorage.setItem('tako.newRun.last', JSON.stringify({ [TAKO]: { pipe: 'gone', agents: {} } }));
    open();
    expect(select(await newRun(), 'Pipe').value).toBe('solo');
  });

  it('another project\'s last start does not change this one\'s', async () => {
    window.localStorage.setItem('tako.newRun.last', JSON.stringify({ '-Users-you-dev-shop': { pipe: 'bugfix', agents: {} } }));
    open();
    expect(select(await newRun(), 'Pipe').value).toBe('solo');
  });

  it('choosing a pipe started before brings its agent fields back', async () => {
    window.localStorage.setItem('tako.newRun.last', JSON.stringify({ [TAKO]: { pipe: 'solo', agents: { bugfix: { builder: 'claude' } } } }));
    open();
    const panel = await newRun();
    expect(select(panel, 'Pipe').value).toBe('solo');
    fireEvent.change(select(panel, 'Pipe'), { target: { value: 'bugfix' } });
    expect(select(panel, 'Builder').value).toBe('claude');
  });

  describe('switching project inside New run', () => {
    const SHOP = '-Users-you-dev-shop';
    const project = (panel: HTMLElement, id: string) =>
      fireEvent.change(within(panel).getByRole('combobox', { name: 'Project' }), { target: { value: id } });
    const remember = () => window.localStorage.setItem('tako.newRun.last', JSON.stringify({
      [TAKO]: { pipe: 'solo', agents: {} }, [SHOP]: { pipe: 'bugfix', agents: { bugfix: { builder: 'claude' } } },
    }));

    it('no task typed: that project\'s last pipe and its agent fields', async () => {
      remember();
      open();
      const panel = await newRun();
      fireEvent.change(select(panel, 'Pipe'), { target: { value: 'quick' } });
      project(panel, SHOP);
      const shop = await screen.findByRole('complementary', { name: 'New run in shop' });
      await waitFor(() => expect(select(shop, 'Pipe').value).toBe('bugfix'));
      expect(select(shop, 'Builder').value).toBe('claude');
    });

    it('a task typed: the pipe and the task stay', async () => {
      remember();
      open();
      const panel = await newRun();
      fireEvent.change(select(panel, 'Pipe'), { target: { value: 'quick' } });
      fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
      project(panel, SHOP);
      const shop = await screen.findByRole('complementary', { name: 'New run in shop' });
      await waitFor(() => expect(within(shop).queryByRole('combobox', { name: 'Pipe' })).not.toBeNull());
      expect(select(shop, 'Pipe').value).toBe('quick');
      expect(within(shop).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe('Fix the typo');
    });
  });
});
