// History (api.md §17.7, §18.5): Archive on a run's row and a pipeline's row, the rail's History view with a group per
// project (its count, Restore), on the recorded server.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Server, type Source } from './data';
import { fixtureServer } from './fixtureSource';
import { elapse, pipelinesOf, showHistory, showPipelines, showRuns } from './fixtures.test-util';

const TAKO = '-Users-you-dev-Tako';
const SHOP = '-Users-you-dev-shop';

// jsdom draws no SVG: an edge's label in the builder measures itself with getBBox.
Object.defineProperty(SVGElement.prototype, 'getBBox', {
  configurable: true, value: () => ({ x: 0, y: 0, width: 0, height: 0 }),
});

/** The recorded server, with E31 and E32 spied; `runs` may wrap the first project's runs. */
function spied(change: (real: Source) => Partial<Source> = () => ({}), more: (real: Server) => Partial<Server> = () => ({})) {
  const real = fixtureServer();
  const tako = real.runs(TAKO);
  const runs: Source = { ...tako, archive: vi.fn(tako.archive), restore: vi.fn(tako.restore), ...change(tako) };
  const server: Server = { ...real, runs: (id) => (id === TAKO ? runs : real.runs(id)), ...more(real) };
  return { server, runs, render: (pollMs?: number) => render(<App connectTo={() => Promise.resolve(server)} pollMs={pollMs} />) };
}
const nav = async () => {
  await showRuns();
  return screen.findByRole('navigation', { name: 'Runs' });
};
const runList = async () => within(await nav()).findByRole('list', { name: 'Runs in Tako' });
/** A run's row in the run list: its li, or null when it is not listed. */
/** A run's row by its full id (the tooltip of its name, which drops the date), or null when it is not listed. */
const rowOf = async (id: string) => within(await runList()).queryByTitle(id)?.closest('li') ?? null;
/** A run's row once it is listed. */
const findRow = async (id: string) => (await within(await runList()).findByTitle(id)).closest('li')!;
/** Tako's count in the rail's History view (E33 `history`: runs + pipelines); the Runs view shows again after. */
const historyCount = async () => {
  fireEvent.click(within(await screen.findByRole('navigation', { name: 'Views' })).getByRole('button', { name: 'History' }));
  const side = within(await screen.findByRole('navigation', { name: 'History' }));
  const head = within(await side.findByRole('region', { name: 'Tako' })).getAllByRole('button')[0];
  const n = Number(/(\d+)$/.exec(head.textContent ?? '')?.[1]);
  await showRuns();
  return n;
};
/** Tako's History, open. */
const historyRuns = async () => {
  await showHistory();
  return screen.findByRole('list', { name: 'Runs in History' });
};
const runHeader = async () => (await screen.findAllByRole('banner'))[0];

describe('Archive on a run\'s row (api.md §17.2, §17.7)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1234`));

  it('shows only where E31 would take the run: ready, or ended with no result to merge', async () => {
    spied().render();
    await screen.findByText('approval · approve');
    const archives = async (id: string) => within(await findRow(id)).queryByRole('button', { name: `Archive ${id}` }) !== null;
    expect(await archives('bugfix-tkt-1234')).toBe(false); // a gate waits
    expect(await archives('solo-chat')).toBe(false); // a chat on "your turn" still works
    expect(await archives('quick-worktree')).toBe(false); // a result to merge
    expect(await archives('bugfix-tkt-1288')).toBe(true); // ready
    expect(await archives('bugfix-tkt-1300')).toBe(true); // ready, its run.tako does not parse
    expect(await archives('2026-11-24-rate-limiter-imported')).toBe(true); // stopped, nothing to merge
  });

  it('one click, no confirmation: E31 once, the row leaves the list, History counts it', async () => {
    const s = spied();
    s.render();
    await waitFor(async () => expect(await historyCount()).toBe(7)); // 5 runs, 2 pipelines
    const row = (await findRow('bugfix-tkt-1288'));
    fireEvent.click(within(row).getByRole('button', { name: 'Archive bugfix-tkt-1288' }));
    await waitFor(async () => expect(await rowOf('bugfix-tkt-1288')).toBeNull());
    expect(s.runs.archive).toHaveBeenCalledTimes(1);
    expect(s.runs.archive).toHaveBeenCalledWith('bugfix-tkt-1288');
    expect(await historyCount()).toBe(8);
  });

  it('the open run: it stays open, its header says it is in History with Restore, its row leaves', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=2026-11-24-rate-limiter-imported`);
    spied().render();
    const head = await runHeader();
    await within(head).findByTitle('2026-11-24-rate-limiter-imported');
    expect(within(head).queryByText(/in History/i)).toBeNull();
    fireEvent.click(within((await findRow('2026-11-24-rate-limiter-imported'))).getByRole('button', { name: /^Archive/ }));
    expect(await within(await runHeader()).findByText(/^In History\. Restore it to continue\./)).toBeTruthy();
    await waitFor(async () => expect(await rowOf('2026-11-24-rate-limiter-imported')).toBeNull());
    expect(window.location.search).toContain('run=2026-11-24-rate-limiter-imported');
  });

  it('a second click before the list is read again sends nothing more: the button stays off until the row leaves', async () => {
    let hold: (() => void) | null = null;
    const s = spied((real) => ({
      listRuns: async () => {
        const list = await real.listRuns();
        if (hold === null && list.archived > 5) await new Promise<void>((r) => { hold = r; });
        return list;
      },
    }));
    s.render();
    const row = await findRow('bugfix-tkt-1288');
    const button = within(row).getByRole<HTMLButtonElement>('button', { name: 'Archive bugfix-tkt-1288' });
    fireEvent.click(button);
    await waitFor(() => expect(hold).not.toBeNull()); // E31 answered; E1 not yet
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    expect(s.runs.archive).toHaveBeenCalledTimes(1);
    act(() => hold?.());
    await waitFor(async () => expect(await rowOf('bugfix-tkt-1288')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('refused, the server\'s words show under the row, and the row stays', async () => {
    const words = 'Run bugfix-tkt-1288 is still committing its result. Try again in a moment.';
    spied(() => ({ archive: vi.fn(() => Promise.reject(new Refused(409, words))) })).render();
    const row = (await findRow('bugfix-tkt-1288'));
    fireEvent.click(within(row).getByRole('button', { name: 'Archive bugfix-tkt-1288' }));
    expect((await within(row).findByRole('alert')).textContent).toBe(words);
    expect(await rowOf('bugfix-tkt-1288')).not.toBeNull();
  });
});

describe('the rail\'s History view: a group per project (api.md §18.5)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1234`));

  it('open by default; it lists the runs in History with their words, cost and day, and the pipelines', async () => {
    spied().render();
    await screen.findByText('approval · approve');
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Views' })).getByRole('button', { name: 'History' }));
    const toggle = within(await screen.findByRole('region', { name: 'Tako' })).getAllByRole('button')[0];
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const runs = await screen.findByRole('list', { name: 'Runs in History' });
    const rows = within(runs).getAllByRole('listitem').map((li) => li.querySelector('button')?.textContent);
    expect(rows).toEqual([
      'bugfix-tkt-1280○ ready to start · $0.00 · 2026-11-27',
      'bugfix-tkt-1295■ stopped · no changes · $0.00 · 2026-11-26',
      'quick-readme-typo✓ done · $0.38 · 2026-11-25',
      'quick-merged✓ done · merged · $0.17 · 2026-11-23',
      'solo-done✓ done · $0.03 · 2026-11-22',
    ]);
    const pipelines = screen.getByRole('list', { name: 'Pipelines in History' });
    const fix = within(pipelines).getAllByText('review-fix');
    expect(fix).toHaveLength(2);
    expect(fix[0].getAttribute('title')).toBe('a builder, then QA on its diff, then you approve.');
    expect(within(pipelines).getAllByRole('button', { name: /^Restore review-fix/ })).toHaveLength(2);
  });

  it('a click on a run opens it as today; its header says "in History"', async () => {
    spied().render();
    fireEvent.click(within(await historyRuns()).getByText('quick-merged'));
    const head = await runHeader();
    expect(await within(head).findByTitle('quick-merged')).toBeTruthy();
    expect(within(head).getByText('in History')).toBeTruthy();
    expect(window.location.search).toContain('run=quick-merged');
  });

  it('Restore: one click, the run is back in the run list, History counts one less', async () => {
    const s = spied();
    s.render();
    expect(await rowOf('bugfix-tkt-1295')).toBeNull();
    const runs = await historyRuns();
    fireEvent.click(within(runs).getByRole('button', { name: 'Restore bugfix-tkt-1295' }));
    await waitFor(() => expect(within(runs).queryByText('bugfix-tkt-1295')).toBeNull());
    expect(s.runs.restore).toHaveBeenCalledTimes(1);
    await waitFor(async () => expect(await rowOf('bugfix-tkt-1295')).not.toBeNull());
    expect(await historyCount()).toBe(6);
    // Restored, it can be archived again by hand.
    expect(within(await findRow('bugfix-tkt-1295')).getByRole('button', { name: 'Archive bugfix-tkt-1295' })).toBeTruthy();
  });

  it('the open run, in History by itself, restored: its header drops "in History" from the event, its row is back', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=quick-merged`);
    spied().render();
    expect(await within(await runHeader()).findByText('in History')).toBeTruthy();
    fireEvent.click(within(await historyRuns()).getByRole('button', { name: 'Restore quick-merged' }));
    await waitFor(async () => expect(within(await runHeader()).queryByText('in History')).toBeNull());
    expect(await findRow('quick-merged')).toBeTruthy();
  });

  it('reads E1 ?archived=1 every tick only while open and the page shows', async () => {
    let reads = 0;
    const s = spied((real) => ({ listArchived: () => { reads++; return real.listArchived(); } }));
    s.render(20);
    await historyRuns();
    await waitFor(() => expect(reads).toBeGreaterThan(1));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      await elapse(30);
      const hidden = reads;
      await elapse(80);
      expect(reads).toBe(hidden);
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState; // back to jsdom's own
    }
    await waitFor(() => expect(reads).toBeGreaterThan(0));
    fireEvent.click(within(await screen.findByRole('region', { name: 'Tako' })).getAllByRole('button')[0]); // closed again
    const closed = reads;
    await elapse(80);
    expect(reads).toBe(closed);
  });

  it('a refused Restore shows the server\'s words under its row', async () => {
    const words = 'Run solo-done is not in History.';
    spied(() => ({ restore: vi.fn(() => Promise.reject(new Refused(409, words))) })).render();
    const runs = await historyRuns();
    fireEvent.click(within(runs).getByRole('button', { name: 'Restore solo-done' }));
    const row = within(runs).getByText('solo-done').closest('li')!;
    expect((await within(row).findByRole('alert')).textContent).toBe(words);
  });

  it('a project with nothing in History has no group there', async () => {
    window.history.replaceState(null, '', `/?project=${SHOP}`);
    spied().render();
    await screen.findByRole('button', { name: 'New run' });
    await showHistory();
    const side = within(await screen.findByRole('navigation', { name: 'History' }));
    expect(side.getAllByRole('region').filter((r) => r.parentElement === side.getAllByRole('region')[0].parentElement)
      .map((r) => r.getAttribute('aria-label'))).toEqual(['Tako']); // notes and blog: nothing in History
  });
});

describe('Archive on a pipeline\'s row (E32)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1234`));
  const pipelineRow = async (name: string) => {
    await showPipelines();
    const list = await (await pipelinesOf()).findByRole('list', { name: 'Pipelines' });
    return (await within(list).findByRole('button', { name: new RegExp(`^${name}`) })).closest('li')!;
  };

  it('one click: the pipeline leaves the list and is in History; Restore brings it back; a taken name says why not', async () => {
    const s = spied(undefined, (real) => ({ archiveTemplate: vi.fn(real.archiveTemplate) }));
    s.render();
    fireEvent.click(within(await pipelineRow('review-fix')).getByRole('button', { name: 'Archive review-fix' }));
    const own = await (await pipelinesOf()).findByRole('list', { name: 'Pipelines' });
    await waitFor(() => expect(within(own).queryByRole('button', { name: /^review-fix/ })).toBeNull());
    expect(s.server.archiveTemplate).toHaveBeenCalledTimes(1);
    await waitFor(async () => expect(await historyCount()).toBe(8));
    await showHistory();
    const gone = await screen.findByRole('list', { name: 'Pipelines in History' });
    expect(within(gone).getAllByText('review-fix')).toHaveLength(3);
    fireEvent.click(within(gone).getByRole('button', { name: 'Restore review-fix (review-fix.3.tako)' }));
    await waitFor(() => expect(within(gone).getAllByText('review-fix')).toHaveLength(2));
    // .tako/review-fix.tako is back: the older copy cannot take its place.
    fireEvent.click(within(gone).getByRole('button', { name: 'Restore review-fix (review-fix.tako)' }));
    const row = within(gone).getAllByText('review-fix')[1].closest('li')!;
    expect((await within(row).findByRole('alert')).textContent).toBe('There is a .tako/review-fix.tako already. Archive it first, or rename its pipeline in Text.');
    expect(await pipelineRow('review-fix')).toBeTruthy();
  });

  it('a double click sends one E32: the row leaves with the answer, not with the next read of E15', async () => {
    const s = spied(undefined, (real) => ({ archiveTemplate: vi.fn(real.archiveTemplate), templates: vi.fn(real.templates) }));
    s.render();
    const button = within(await pipelineRow('review-fix')).getByRole('button', { name: 'Archive review-fix' });
    vi.mocked(s.server.templates).mockImplementation(() => new Promise(() => {})); // E15 never answers again
    fireEvent.click(button);
    await waitFor(() => expect(button.isConnected).toBe(false));
    fireEvent.click(button);
    expect(s.server.archiveTemplate).toHaveBeenCalledTimes(1);
  });

  it('a file with several pipelines: "Also archived: …" names the others', async () => {
    const s = spied(undefined, () => ({ archiveTemplate: vi.fn(async () => ({ file: '.tako/archive/review-fix.tako', names: ['review-fix', 'fix-a', 'fix-b'] })) }));
    s.render();
    fireEvent.click(within(await pipelineRow('review-fix')).getByRole('button', { name: 'Archive review-fix' }));
    expect(await screen.findByText('Also archived: fix-a, fix-b')).toBeTruthy();
  });

  it('a refusal shows the server\'s words under the row', async () => {
    const words = 'The template "review-fix" is shipped with Tako and is not a file of this project; only .tako/ files go to History.';
    spied(undefined, () => ({ archiveTemplate: vi.fn(() => Promise.reject(new Refused(409, words))) })).render();
    const row = await pipelineRow('review-fix');
    fireEvent.click(within(row).getByRole('button', { name: 'Archive review-fix' }));
    expect((await within(row).findByRole('alert')).textContent).toBe(words);
  });

  it('the builder showing it closes', async () => {
    spied().render();
    fireEvent.click(within(await pipelineRow('review-fix')).getByRole('button', { name: /^review-fix/ }));
    expect(await within(screen.getByRole('main')).findByText('pipeline review-fix')).toBeTruthy();
    fireEvent.click(within(await pipelineRow('review-fix')).getByRole('button', { name: 'Archive review-fix' }));
    await waitFor(() => expect(within(screen.getByRole('main')).queryByText('pipeline review-fix')).toBeNull());
  });
});

describe('the rail\'s "! N" never counts a run in History (E33, api.md §17.3, §18.5)', () => {
  it('a run that needed the user and went to History by itself leaves the count on the next poll', async () => {
    window.history.replaceState(null, '', `/?project=${SHOP}`);
    const s = spied();
    s.render(20);
    await showPipelines();
    const rail = within(await screen.findByRole('navigation', { name: 'Views' }));
    // Tako: two gates, a budget pause and a result to merge; shop: results to merge in two repositories; notes: two scheduled runs' results to merge, a question, a subagent's request and a conducted run's gate; blog: a gate and a daily budget pause; and notes' schedule `other`, on and not installed (api.md §46.3).
    await waitFor(() => expect(rail.getByRole('button', { name: /^Runs/ }).textContent).toBe('! 13'));
    await s.runs.answer('bugfix-tkt-1234', { waiting: 22, choice: 'approve' }); // done in the main tree: in History
    await waitFor(() => expect(rail.getByRole('button', { name: /^Runs/ }).textContent).toBe('! 12'));
  });
});

describe('run names (polish)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${TAKO}&run=2026-11-24-rate-limiter-imported`));

  it('the list, History and the header show the name without its date; the full id is the tooltip; a long one is one text, cut from its end', async () => {
    spied().render();
    const row = await findRow('2026-11-24-rate-limiter-imported');
    const name = within(row).getByTitle('2026-11-24-rate-limiter-imported');
    expect(name.textContent).toBe('rate-limiter-imported');
    expect(name.children).toHaveLength(0); // one text: CSS cuts its end, its start (where runs differ) always shows
    expect(name.className).toBe('runId');
    expect(within(await runList()).getByTitle('bugfix-tkt-1234').textContent).toBe('bugfix-tkt-1234'); // no date: as it is
    expect(within(await runHeader()).getByTitle('2026-11-24-rate-limiter-imported').textContent).toBe('rate-limiter-imported');
    const gone = await historyRuns();
    expect(within(gone).getByTitle('bugfix-tkt-1280').textContent).toBe('bugfix-tkt-1280');
  });

  it('runName drops only a leading date', async () => {
    const { runName } = await import('./RunName');
    expect(runName('2026-11-27-g-review')).toBe('g-review');
    expect(runName('bugfix-tkt-1234')).toBe('bugfix-tkt-1234');
    expect(runName('2026-11-27-')).toBe('2026-11-27-');
    expect(runName('x-2026-11-27-y')).toBe('x-2026-11-27-y');
  });
});

describe('pipeline rows (polish)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1234`));

  it('a group with archived pipelines says how many, as a link to History; a group without says nothing', async () => {
    spied().render();
    const tako = await pipelinesOf('Tako');
    const note = await tako.findByText(/archived ·/);
    expect(note.textContent).toMatch(/^\d+ archived · in History$/);
    expect(within(await screen.findByRole('navigation', { name: 'Pipelines' })).queryAllByText(/archived ·/)).toHaveLength(1);
    fireEvent.click(within(note).getByRole('link', { name: 'in History' }));
    const history = within(await screen.findByRole('navigation', { name: 'History' }));
    expect(await within(await history.findByRole('region', { name: 'Tako' })).findByRole('list', { name: 'Pipelines in History' })).toBeTruthy();
  });

  it('the hint goes on its own line below the name; Archive is on the action line under both, so it never squeezes the name', async () => {
    spied().render();
    await showPipelines();
    const list = await (await pipelinesOf()).findByRole('list', { name: 'Pipelines' });
    const open = await within(list).findByRole('button', { name: /^review-fix/ });
    await waitFor(() => expect(open.textContent).toBe('review-fix✎ 1 problem'));
    // Name and hint are two lines of the open button (App.module.css stacks them; jsdom applies no CSS); Archive is on the
    // action line after it (maintainer 2026-12-09).
    expect([...open.children].map((c) => c.className)).toEqual(['pipelineName', 'pipelineState']);
    // Between them, the priority and to-dos chips at the name's right (api.md §48.8).
    expect(open.nextElementSibling?.className).toBe('pipelineChips');
    const actions = open.nextElementSibling?.nextElementSibling;
    expect(actions?.className).toBe('pipelineActions');
    expect(actions?.lastElementChild?.getAttribute('aria-label')).toBe('Archive review-fix');
  });
});

describe('a run archived by hand (polish)', () => {
  it('a ready one: no Start; the header says "In History. Restore it to continue." and Restore brings Start back', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1280`);
    const s = spied();
    s.render();
    const head = await runHeader();
    expect(await within(head).findByText(/^In History\. Restore it to continue\./)).toBeTruthy();
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    expect(within(head).queryByRole('button', { name: /ready to start/ })).toBeNull();
    fireEvent.click(within(head).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(within(head).queryByText(/In History/)).toBeNull());
    expect(s.runs.restore).toHaveBeenCalledWith('bugfix-tkt-1280');
    expect(await within(head).findByRole('button', { name: /ready to start/ })).toBeTruthy();
    expect(await rowOf('bugfix-tkt-1280')).not.toBeNull();
  });

  it('a refused Restore in the header shows the server\'s words', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1295`);
    spied(() => ({ restore: vi.fn(() => Promise.reject(new Refused(409, 'Run bugfix-tkt-1295 is not in History.'))) })).render();
    const head = await runHeader();
    fireEvent.click(await within(head).findByRole('button', { name: 'Restore' }));
    expect((await within(head).findByRole('alert')).textContent).toContain('Run bugfix-tkt-1295 is not in History.');
  });

  it('a finished chat archived by hand offers no Continue as chat and no chat input; one in History by itself keeps Continue', async () => {
    const real = fixtureServer();
    const tako = real.runs(TAKO);
    await tako.restore('solo-done'); // out of History, so it can be archived by hand
    await tako.archive('solo-done');
    window.history.replaceState(null, '', `/?project=${TAKO}&run=solo-done`);
    const { unmount } = render(<App connectTo={() => Promise.resolve(real)} />);
    const head = await runHeader();
    expect(await within(head).findByText(/^In History\. Restore it to continue\./)).toBeTruthy();
    const chat = await screen.findByRole('region', { name: 'Conversation' });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(within(chat).queryByRole('button', { name: 'Continue as chat' })).toBeNull();
    expect(within(chat).queryByRole('textbox')).toBeNull();
    unmount();

    window.history.replaceState(null, '', `/?project=${TAKO}&run=solo-done`);
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />); // solo-done as recorded: in History by itself
    const auto = await runHeader();
    expect(await within(auto).findByText('in History')).toBeTruthy();
    expect(within(auto).queryByRole('button', { name: 'Restore' })).toBeNull();
    expect(await within(await screen.findByRole('region', { name: 'Conversation' })).findByRole('button', { name: 'Continue as chat' })).toBeTruthy();
  });
});

describe('"… moved to History · Undo" (polish)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1234`));

  it('a run that goes to History by itself (a gate approved) gets a quiet note with Undo, which restores it', async () => {
    const s = spied();
    render(<App connectTo={() => Promise.resolve(s.server)} noteMs={60_000} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    const note = await screen.findByRole('status');
    expect(note.textContent).toBe('bugfix-tkt-1234 moved to History · Undo');
    expect(note.nextElementSibling?.getAttribute('aria-label')).toBe('Tako'); // at the top of the list, above the groups
    fireEvent.click(within(note).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(s.runs.restore).toHaveBeenCalledWith('bugfix-tkt-1234');
    expect(await findRow('bugfix-tkt-1234')).toBeTruthy();
  });

  it('the name drops its date; the note goes after a few seconds; Archive by hand gets none', async () => {
    // A dated run that leaves E1 by itself (done, merged or discarded elsewhere): the note names it without its date.
    const s = spied((tako) => ({
      listRuns: async () => {
        const list = await tako.listRuns();
        return gone ? list : { ...list, runs: [...list.runs, { ...list.runs[0], id: '2026-11-27-g-review', waits: [], state: 'finished' as const }] };
      },
    }));
    let gone = false;
    render(<App connectTo={() => Promise.resolve(s.server)} pollMs={20} noteMs={60} />);
    await findRow('2026-11-27-g-review');
    gone = true;
    expect((await screen.findByRole('status')).textContent).toBe('g-review moved to History · Undo');
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());

    fireEvent.click(within(await findRow('bugfix-tkt-1288')).getByRole('button', { name: 'Archive bugfix-tkt-1288' }));
    await waitFor(async () => expect(await rowOf('bugfix-tkt-1288')).toBeNull());
    await elapse(40);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
