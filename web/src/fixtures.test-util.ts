// Reads a recorded run straight from web/fixtures/ for tests.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Graph, TakoEvent } from './contract';
import type { Server, Source } from './data';
import { fixtureServer } from './fixtureSource';
import { parseEvent, parseEventLines, parseGraph } from './parse';

const files = import.meta.glob('../fixtures/*/*.{json,jsonl}', { query: '?raw', import: 'default', eager: true });

function read(path: string): string {
  const text = files[`../fixtures/${path}`];
  if (typeof text !== 'string') throw new Error(`no fixture ${path}`);
  return text;
}

export function recorded(id: string): { graph: Graph; events: TakoEvent[] } {
  return { graph: parseGraph(JSON.parse(read(`${id}/graph.json`))), events: parseEventLines(read(`${id}/events.jsonl`)) };
}

/** Lets `ms` of real time pass with a fast poll (`pollMs={20}`) live, for a check that something did not happen.
 *  Not `act(() => sleep)`: act renders until React has nothing left to do, and a poll that answers again before a
 *  render ends (a busy machine) never lets that happen, so the test hangs. waitFor renders as the app would. */
export async function elapse(ms: number): Promise<void> {
  const until = Date.now() + ms;
  await waitFor(() => {
    if (Date.now() < until) throw new Error(`${ms} ms not over yet`);
  }, { interval: Math.min(ms, 20), timeout: ms + 5000 });
}

/** An event line as the runner or server would write it. */
export function ev(line: Record<string, unknown>): TakoEvent {
  return parseEvent({ time: '2026-11-25T10:00:00+01:00', ...line });
}

/** The first recorded project (Tako), whose runs `serve` replaces. */
export const FIRST_PROJECT = '-Users-you-dev-Tako';

/** The recorded server, with `runs` as the runs of the first project (Tako); the others keep their recorded runs, so
 *  the one left list (api.md §18.4) shows each run once. */
export function serve(runs: Source): Server {
  const real = fixtureServer();
  return { ...real, runs: (id) => (id === FIRST_PROJECT ? runs : real.runs(id)) };
}

/** The rail's Pipelines view with `name`'s group open (api.md §18.5). Does nothing already shown. */
export async function showPipelines(name = 'Tako'): Promise<void> {
  await showGroup('Pipelines', name);
}

/** The rail's History view with `name`'s group open (api.md §18.5). Does nothing already shown. */
export async function showHistory(name = 'Tako'): Promise<void> {
  await showGroup('History', name);
}

/** Back to the rail's Runs view. */
export async function showRuns(): Promise<void> {
  const rail = within(await screen.findByRole('navigation', { name: 'Views' }));
  const button = rail.getByRole('button', { name: /^Runs/ });
  if (button.getAttribute('aria-pressed') !== 'true') fireEvent.click(button);
}

/** The Pipelines view's group of `name`, open (its groups are open by default, so several "New pipeline" show). */
export async function pipelinesOf(name = 'Tako') {
  await showGroup('Pipelines', name);
  return within(await within(await screen.findByRole('navigation', { name: 'Pipelines' })).findByRole('region', { name }));
}

async function showGroup(view: 'Pipelines' | 'History', name: string): Promise<void> {
  const rail = within(await screen.findByRole('navigation', { name: 'Views' }));
  const button = rail.getByRole('button', { name: view });
  if (button.getAttribute('aria-pressed') !== 'true') fireEvent.click(button);
  const side = within(await screen.findByRole('navigation', { name: view }));
  const head = within(await side.findByRole('region', { name })).getAllByRole('button')[0];
  if (head.getAttribute('aria-expanded') !== 'true') fireEvent.click(head);
}

/** New run's Pipe select (new-run-declutter.md), once E15 is read. */
export async function pipeSelect(panel: HTMLElement): Promise<HTMLSelectElement> {
  return within(panel).findByRole<HTMLSelectElement>('combobox', { name: 'Pipe' });
}

/** Chooses a pipe in New run by its template name (`solo` is Just Claude). */
export async function choosePipe(panel: HTMLElement, name: string): Promise<void> {
  fireEvent.change(await pipeSelect(panel), { target: { value: name } });
}

/** The Sessions view (api.md §27.5) with `name`'s group open: its E36 is read. */
export async function showSessions(name = 'Tako') {
  const rail = within(await screen.findByRole('navigation', { name: 'Views' }));
  const button = rail.getByRole('button', { name: 'Sessions' });
  if (button.getAttribute('aria-pressed') !== 'true') fireEvent.click(button);
  const side = within(await screen.findByRole('navigation', { name: 'Sessions' }));
  const group = await side.findByRole('region', { name });
  const head = within(group).getAllByRole('button')[0];
  if (head.getAttribute('aria-expanded') !== 'true') fireEvent.click(head);
  return within(group);
}
