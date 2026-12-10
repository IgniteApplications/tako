import { describe, expect, it, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { SERVER_DOWN, connect, type Source } from './data';
import { fixtureSource } from './fixtureSource';
import type { TakoEvent } from './contract';
import { elapse, ev, serve } from './fixtures.test-util';

const start = () => render(<App connectTo={() => Promise.resolve(serve(fixtureSource()))} />);

describe('App on the recorded runs', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('lists the runs, selects the first, and puts its id in the URL', async () => {
    start();
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    expect(await within(runs).findByText('bugfix-tkt-1234')).toBeTruthy();
    expect(within(runs).getByText('quick-worktree')).toBeTruthy();
    // quick-readme-typo finished in the main tree: nothing is left to do, so it is in History (api.md §17.1).
    expect(within(runs).queryByText('quick-readme-typo')).toBeNull();
    expect(await screen.findByText('approval · approve')).toBeTruthy();
    expect(window.location.search).toBe('?project=-Users-you-dev-Tako&run=bugfix-tkt-1234');
  });

  it('draws the loop with its round and every block state as a word', async () => {
    start();
    expect(await screen.findByText('loop until qa is clean')).toBeTruthy();
    expect(screen.getByText('round 2 of 3 · round 1: qa blocking')).toBeTruthy();
    const states = [...document.querySelectorAll('[data-status]')].map((n) => n.getAttribute('data-status'));
    expect(states).toEqual(['done', 'done', 'done', 'done', 'waiting', 'skipped']);
  });

  it('a waiting run opens the panel on its waiting block, with the diff and Approve; the card itself has no buttons', async () => {
    start();
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    expect(within(panel).getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(await within(panel).findByRole('region', { name: 'Diff of fix' })).toBeTruthy();
    const card = document.querySelector<HTMLElement>('.react-flow__node[data-id="approve"]')!;
    expect(within(card).queryAllByRole('button')).toEqual([]);
    expect(card.textContent).toContain('waiting · approval');
  });

  it('closed once, the panel does not open again on the same wait', async () => {
    start();
    await screen.findByRole('complementary', { name: 'Details of approve' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
    fireEvent.click(screen.getByText('stage fix'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('switching to another waiting run opens the panel on its wait; back again, the closed one stays closed', async () => {
    const real = fixtureSource();
    const quickWaits = (events: readonly TakoEvent[]): TakoEvent[] => [
      ...events.slice(0, 4),
      ev({ seq: 5, type: 'block-waiting', block: 'check', exec: 1, reason: 'question', text: 'Run it again?', choices: ['answer'] }),
    ];
    const both: Source = {
      ...real,
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        return id === 'quick-worktree' ? { ...run, state: 'waiting', events: quickWaits(run.events) } : run;
      },
      follow: (id, after, onEvent, onProblem) => (id === 'quick-worktree' ? () => {} : real.follow(id, after, onEvent, onProblem)),
    };
    render(<App connectTo={() => Promise.resolve(serve(both))} />);
    await screen.findByRole('complementary', { name: 'Details of approve' });
    fireEvent.keyDown(document, { key: 'Escape' });
    const runs = screen.getByRole('navigation', { name: 'Runs' });
    fireEvent.click(within(runs).getByText('quick-worktree'));
    expect(await screen.findByRole('complementary', { name: 'Details of check' })).toBeTruthy();
    fireEvent.click(within(runs).getByText('bugfix-tkt-1234'));
    await screen.findByText('approval · approve');
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('approving the gate in the panel: the gate reads done · approved, not waiting, and the run finishes', async () => {
    start();
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Approve' }));
    // React Flow takes new nodes in an effect: the card turns a commit after the panel. Wait for the card itself.
    const card = () => document.querySelector<HTMLElement>('.react-flow__node[data-id="approve"] [data-status]');
    await waitFor(() => expect(card()?.getAttribute('data-status')).toBe('done'));
    expect(card()?.textContent).toContain('done · approved');
    expect(within(panel).getByText('done · approved')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(document.querySelector('[data-status="waiting"]')).toBeNull();
    // The header, not the list: quick-readme-typo's row says "finished" whatever happens here.
    expect(await within(screen.getAllByRole('banner')[0]).findByText('finished')).toBeTruthy();
  });

  it('clicking a block opens its history in plain lines, grouped by round, and its line of run.tako', async () => {
    start();
    fireEvent.click(await screen.findByText('stage fix'));
    const panel = await screen.findByRole('complementary', { name: 'Details of fix' });
    expect(within(panel).getByText('run.tako line 13')).toBeTruthy();
    expect(panel.querySelector('.source')?.textContent).toBe('stage fix:    builder       <- ticket, context, review?, qa?');
    expect(within(panel).getByText('round 1')).toBeTruthy();
    expect(within(panel).getByText('round 2')).toBeTruthy();
    expect(within(panel).getByText('you answered: No. Only notes that have a REMINDER_AT time.')).toBeTruthy();
    expect(within(panel).getByText('hit turn limit, continued')).toBeTruthy();
    expect(within(panel).getByText('finished 7m 29s · $1.12')).toBeTruthy();
    expect(panel.textContent).not.toMatch(/session|f8f116e9|block-finished|#\d/);
  });

  it('a stage shows its work once, as a conversation; Done opens its diff with + and - lines', async () => {
    start();
    fireEvent.click(await screen.findByText('stage fix'));
    const panel = await screen.findByRole('complementary', { name: 'Details of fix' });
    const talk = await within(panel).findByRole('region', { name: 'Conversation' });
    expect(await within(talk).findByText(/ReminderSentOnceIT passes/)).toBeTruthy();
    expect(within(panel).queryByRole('region', { name: 'Output' })).toBeNull(); // the last answer is the output, not a copy
    fireEvent.click(within(talk).getByRole('button', { name: 'Changes' }));
    const diff = await waitFor(() => {
      const d = talk.querySelector<HTMLElement>('[data-diff]');
      if (!d) throw new Error('no diff yet');
      return d;
    });
    const added = [...diff.querySelectorAll('.add')].map((n) => n.textContent ?? '');
    const removed = [...diff.querySelectorAll('.del')].map((n) => n.textContent ?? '');
    expect(added.length).toBeGreaterThan(0);
    expect(added.every((t) => t.startsWith('+'))).toBe(true);
    expect(removed.every((t) => t.startsWith('-'))).toBe(true);
  });

  it('a waiting gate shows all its inputs, the diff of fix and the output of qa, next to Approve and Reject', async () => {
    start();
    fireEvent.click(await screen.findByText('approval · approve'));
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    expect(within(panel).getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Reject' })).toBeTruthy();
    const diff = await within(panel).findByRole('region', { name: 'Diff of fix' });
    expect(diff.querySelector('[data-diff]')?.textContent).toMatch(/^diff --git/);
    const report = await within(panel).findByRole('region', { name: 'Output of qa' });
    expect(report.textContent).toContain('clean');
    fireEvent.click(within(panel).getByRole('button', { name: 'Reject' }));
    expect(await within(panel).findByText('done · rejected')).toBeTruthy();
    expect(screen.getAllByText('stopped').length).toBeGreaterThan(0);
  });

  it('an empty diff says no changes', async () => {
    const real = fixtureSource();
    const empty: Source = { ...real, blockFile: async (id, block, exec, kind) => (kind === 'diff' ? '' : real.blockFile(id, block, exec, kind)) };
    render(<App connectTo={() => Promise.resolve(serve(empty))} />);
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    const diff = await within(panel).findByRole('region', { name: 'Diff of fix' });
    expect(diff.textContent).toBe('Diff of fixno changes');
    expect(diff.querySelector('pre')).toBeNull();
  });

  it('the node names the agent, not the parameter', async () => {
    start();
    await screen.findByText('stage fix');
    expect(screen.getByText('backend-engineer')).toBeTruthy();
    expect(screen.queryByText('builder')).toBeNull();
  });

  it('opens the run named in the URL', async () => {
    window.history.replaceState(null, '', '/?run=quick-readme-typo');
    start();
    expect(await screen.findByText('run check')).toBeTruthy();
    expect(screen.getByText('finished')).toBeTruthy();
  });

  it('a double click on Approve sends one answer, the button is disabled while it is in flight, the state comes from the event', async () => {
    const real = fixtureSource();
    let release = () => {};
    const sent: unknown[] = [];
    const slow: Source = {
      ...real,
      answer: (id, body) => {
        sent.push(body);
        return new Promise<void>((resolve) => { release = () => resolve(real.answer(id, body)); });
      },
    };
    render(<App connectTo={() => Promise.resolve(serve(slow))} />);
    const approve = await screen.findByRole('button', { name: 'Approve' });
    fireEvent.click(approve);
    fireEvent.click(approve);
    expect(sent).toEqual([{ waiting: 22, choice: 'approve' }]);
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Reject' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryAllByText('done · approved')).toEqual([]); // no optimistic state
    await act(async () => release());
    expect((await screen.findAllByText('done · approved')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a refused answer shows the server error and lets the human try again', async () => {
    const real = fixtureSource();
    let calls = 0;
    const refusing: Source = {
      ...real,
      answer: () => { calls++; return Promise.reject(new Error('Block approve is no longer waiting.')); },
    };
    render(<App connectTo={() => Promise.resolve(serve(refusing))} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Block approve is no longer waiting.');
    const approve = screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement;
    expect(approve.disabled).toBe(false);
    fireEvent.click(approve);
    expect(calls).toBe(2);
  });

  it('follows an open run from its last seq and shows a lost connection; a finished run opens no stream', async () => {
    const real = fixtureSource();
    const followed: [string, number][] = [];
    let problem: (text: string | null) => void = () => {};
    const watched: Source = {
      ...real,
      follow: (id, after, onEvent, onProblem) => {
        followed.push([id, after]);
        problem = onProblem;
        return real.follow(id, after, onEvent, onProblem);
      },
    };
    window.history.replaceState(null, '', '/?run=quick-readme-typo');
    render(<App connectTo={() => Promise.resolve(serve(watched))} />);
    expect(await screen.findByText('run check')).toBeTruthy();
    fireEvent.click(screen.getByText('bugfix-tkt-1234'));
    expect(await screen.findByText('approval · approve')).toBeTruthy();
    expect(followed).toEqual([['bugfix-tkt-1234', 22]]);
    act(() => problem('Lost the live connection to the server: reconnecting.'));
    expect(screen.getByRole('alert').textContent).toBe('Lost the live connection to the server: reconnecting.');
    act(() => problem(null));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lists the runs in the server\'s order, never sorted again; waiting ones loud and naming the block; the header selects it', async () => {
    const real = fixtureSource();
    const reversed: Source = { ...real, listRuns: async () => { const l = await real.listRuns(); return { ...l, runs: l.runs.reverse() }; } };
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1234');
    render(<App connectTo={() => Promise.resolve(serve(reversed))} />);
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    await waitFor(() => expect(within(runs).getByText('bugfix-tkt-1234').closest('button')?.textContent).toContain('! waiting for you · approval · approve'));
    expect(within(within(runs).getByRole('list', { name: 'Runs in Tako' })).getAllByRole('listitem').map((li) => li.querySelector('[title]')?.getAttribute('title')))
      .toEqual(['2026-11-24-rate-limiter-imported', 'solo-chat', '2026-11-25-rate-limiter', 'bugfix-tkt-1300', 'bugfix-tkt-1288', 'quick-worktree', 'budget-paused', 'bugfix-rerun', 'bugfix-tkt-1234']);
    const head = await screen.findByRole('button', { name: 'waiting for you · approval · approve' });
    fireEvent.click(head);
    expect(await screen.findByRole('complementary', { name: 'Details of approve' })).toBeTruthy();
  });

  it('a run answered here and then left does not go back to waiting in the list: done in the main tree, it is in History', async () => {
    start();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await screen.findByText('done · approved');
    const runs = screen.getByRole('navigation', { name: 'Runs' });
    fireEvent.click(within(runs).getByText('quick-worktree'));
    // Its result opens beside it (the header's quiet text then steps aside).
    await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    await waitFor(() => expect(within(runs).queryByText('bugfix-tkt-1234')).toBeNull());
    // The rail's History: Tako's group counts it (6 runs, 2 pipelines).
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Views' })).getByRole('button', { name: 'History' }));
    const tako = await within(screen.getByRole('navigation', { name: 'History' })).findByRole('region', { name: 'Tako' });
    expect(within(tako).getAllByRole('button')[0].textContent).toBe('TATako8');
  });

  it('names the waiting block of a run that is not open', async () => {
    window.history.replaceState(null, '', '/?run=quick-readme-typo');
    start();
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    await waitFor(() => expect(within(runs).getByText('bugfix-tkt-1234').closest('button')?.textContent).toContain('! waiting for you · approval · approve'));
  });

  it('a question shows on its node and opens the panel with the focus in the text box; Enter on the card focuses the text box; Enter is a newline, Ctrl+Enter sends', async () => {
    const real = fixtureSource();
    const sent: unknown[] = [];
    const asking: Source = {
      ...real,
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        return { ...run, events: run.events.filter((e) => e.seq <= 4) };
      },
      follow: () => () => {},
      answer: (_id, body) => { sent.push(body); return Promise.resolve(); },
    };
    render(<App connectTo={() => Promise.resolve(serve(asking))} />);
    const question = 'Should the reminder also go out for notes without a REMINDER_AT time?';
    await screen.findByText('stage fix');
    const card = document.querySelector<HTMLElement>('.react-flow__node[data-id="fix"]')!;
    expect(within(card).getByText(question)).toBeTruthy();
    expect(within(card).queryAllByRole('button')).toEqual([]);
    const panel = await screen.findByRole('complementary', { name: 'Details of fix' });
    const box = within(panel).getByRole('textbox', { name: 'Your answer' });
    await waitFor(() => expect(document.activeElement).toBe(box)); // opened by itself with nothing focused: the box takes the focus
    box.blur();
    card.focus();
    fireEvent.keyDown(card, { key: 'Enter' });
    await waitFor(() => expect(document.activeElement).toBe(within(screen.getByRole('complementary')).getByRole('textbox')));
    const typed = within(screen.getByRole('complementary')).getByRole('textbox');
    fireEvent.change(typed, { target: { value: 'No.' } });
    expect(fireEvent.keyDown(typed, { key: 'Enter' })).toBe(true); // not prevented: the textarea adds the newline
    expect(sent).toEqual([]);
    fireEvent.keyDown(typed, { key: 'Enter', ctrlKey: true });
    expect(sent).toEqual([{ waiting: 4, choice: 'answer', text: 'No.' }]);
  });

  it('a wait opening the panel by itself focuses Approve when nothing has the focus, never when the user is in an element', async () => {
    start();
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    await waitFor(() => expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Approve' })));
    cleanup();

    const real = fixtureSource();
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    const slow: Source = { ...real, loadRun: async (id) => { await held; return real.loadRun(id); } };
    render(<App connectTo={() => Promise.resolve(serve(slow))} />);
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    const row = await within(runs).findByRole('button', { name: /^quick-worktree/ });
    row.focus();
    release();
    await screen.findByRole('complementary', { name: 'Details of approve' });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(document.activeElement).toBe(row);
  });

  it('keyboard: edges and the attribution link are out of the Tab order; Enter on a node moves the focus into its panel, Escape gives it back', async () => {
    start();
    await screen.findByText('stage fix');
    expect(document.querySelector('.react-flow__edge[tabindex]')).toBeNull();
    // Set in an effect after the first draw: waited for, not read at once.
    await waitFor(() => expect(document.querySelector('.react-flow__attribution a')?.getAttribute('tabindex')).toBe('-1'));
    const node = document.querySelector<HTMLElement>('.react-flow__node[data-id="fix"]')!;
    expect(node.getAttribute('tabindex')).toBe('0');
    node.focus();
    fireEvent.keyDown(node, { key: 'Enter' });
    const panel = await screen.findByRole('complementary', { name: 'Details of fix' });
    await waitFor(() => expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Close' })));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement).toBe(node);
    const gate = document.querySelector<HTMLElement>('.react-flow__node[data-id="approve"]')!;
    gate.focus();
    fireEvent.keyDown(gate, { key: ' ' });
    const gatePanel = await screen.findByRole('complementary', { name: 'Details of approve' });
    await waitFor(() => expect(document.activeElement).toBe(within(gatePanel).getByRole('button', { name: 'Approve' })));
  });

  it('re-reads the run list, so a run that starts waiting rises to the top; hidden too (api.md §47.3)', async () => {
    const real = fixtureSource();
    let reads = 0;
    let waitingNow = false;
    const changing: Source = {
      ...real,
      listRuns: async () => {
        reads++;
        const list = await real.listRuns();
        // As the server lists it (E1): a run that waits now comes first.
        const other = list.runs.find((r) => r.id === '2026-11-24-rate-limiter-imported')!;
        const rest = list.runs.filter((r) => r !== other);
        return { ...list, runs: waitingNow ? [{ ...other, state: 'waiting' as const, waits: [{ block: 'check', reason: 'question' as const, tool: null }] }, ...rest] : list.runs };
      },
    };
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1234');
    render(<App connectTo={() => Promise.resolve(serve(changing))} pollMs={20} />);
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    await screen.findByText('approval · approve');
    const order = () => within(within(runs).getByRole('list', { name: 'Runs in Tako' })).getAllByRole('listitem').map((li) => li.querySelector('[title]')?.getAttribute('title'));
    expect(order()).toEqual([
      'bugfix-tkt-1234', 'bugfix-rerun', 'budget-paused', 'quick-worktree', 'bugfix-tkt-1288', 'bugfix-tkt-1300', '2026-11-25-rate-limiter', 'solo-chat',
      '2026-11-24-rate-limiter-imported',
    ]);
    waitingNow = true;
    await waitFor(() => expect(within(runs).getByTitle('2026-11-24-rate-limiter-imported').closest('button')?.textContent).toContain('waiting'));
    expect(order()[0]).toBe('2026-11-24-rate-limiter-imported');
    expect(window.location.search).toBe('?project=-Users-you-dev-Tako&run=bugfix-tkt-1234'); // the open run stays open

    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      const before = reads;
      await waitFor(() => expect(reads).toBeGreaterThan(before + 1));
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState; // back to jsdom's own
    }
  });

  it('polls one E1 read at a time, and a slow read cannot overwrite a newer list', async () => {
    const real = fixtureSource();
    let mode: 'pass' | 'hold' | 'once' = 'pass';
    let finished = false;
    let reads = 0;
    const held: (() => void)[] = [];
    const reading: Source = {
      ...real,
      listRuns: async () => {
        reads++;
        const asked = finished; // what the server had when the read was asked
        const all = await real.listRuns();
        const list = { ...all, runs: all.runs.map((r) =>
          r.id === 'bugfix-tkt-1234' && asked ? { ...r, state: 'finished' as const, waits: [] } : r) };
        if (mode === 'pass') return list;
        if (mode === 'once') {
          mode = 'hold';
          return list;
        }
        return new Promise((resolve) => held.push(() => resolve(list)));
      },
    };
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1234');
    render(<App connectTo={() => Promise.resolve(serve(reading))} pollMs={20} />);
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    await screen.findByText('approval · approve');
    await waitFor(() => expect(reads).toBeGreaterThan(1)); // the poll is running
    mode = 'hold';
    await waitFor(() => expect(held.length).toBe(1));
    await elapse(80);
    expect(held.length).toBe(1); // no second poll while the first is out

    finished = true;
    mode = 'once';
    fireEvent.click(within(runs).getByText('quick-worktree'));
    const row = () => within(runs).getByText('bugfix-tkt-1234').closest('button')?.textContent;
    await waitFor(() => expect(row()).toContain('done'));
    await act(async () => held[0]());
    expect(row()).toContain('done');
  });

  it('after run-stopped, the waiting gate shows stopped with no buttons', async () => {
    const real = fixtureSource();
    const stopped: Source = {
      ...real,
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        const events: TakoEvent[] = [...run.events, ev({ seq: run.events.length + 1, type: 'run-stopped' })];
        return { ...run, events };
      },
    };
    render(<App connectTo={() => Promise.resolve(serve(stopped))} />);
    await screen.findByText('approval · approve');
    expect(document.querySelector('[data-id="approve"] [data-status]')?.getAttribute('data-status')).toBe('stopped');
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  /** bugfix-tkt-1234 with `more` events appended after its last one. */
  const withEvents = (more: (next: number) => Record<string, unknown>[]): Source => {
    const real = fixtureSource();
    return {
      ...real,
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        if (id !== 'bugfix-tkt-1234') return run;
        const n = run.events.length;
        return { ...run, events: [...run.events, ...more(n + 1).map((l, i) => ev({ seq: n + 1 + i, ...l }))] };
      },
    };
  };

  it('a failed interactive stage offers only the choices the server sends: Skip, no Retry or Start afresh', async () => {
    const failed = withEvents(() => [
      { type: 'block-started', block: 'explain', exec: 1 },
      { type: 'block-failed', block: 'explain', exec: 1, class: 'cannot-start', detail: 'interactive stages do not run yet' },
      { type: 'block-waiting', block: 'explain', exec: 1, reason: 'failure', text: 'interactive stages do not run yet', choices: ['skip'] },
    ]);
    render(<App connectTo={() => Promise.resolve(serve(failed))} />);
    fireEvent.click(await screen.findByText('optional chat · explain'));
    const panel = screen.getByRole('complementary', { name: 'Details of explain' });
    expect(within(panel).getAllByRole('button').filter((b) => b.hasAttribute('data-choice')).map((b) => b.textContent)).toEqual(['Skip']);
  });

  it('a usage-limit wait shows ⏸ and the reset time on the card, not a running clock', async () => {
    const until = new Date(2026, 10, 25, 14, 0, 0).toISOString();
    const limited = withEvents(() => [
      { type: 'block-started', block: 'explain', exec: 1 },
      { type: 'limit-wait', block: 'explain', exec: 1, until },
    ]);
    render(<App connectTo={() => Promise.resolve(serve(limited))} />);
    await screen.findByText('optional chat · explain');
    const card = document.querySelector<HTMLElement>('.react-flow__node[data-id="explain"]')!;
    expect(card.textContent).toContain('⏸');
    expect(card.textContent).toContain('limit wait · resets 14:00');
    expect(card.textContent).not.toMatch(/\d+s/);
  });

  it('Pause, then Resume, from the header; the state comes from the event, and the button waits for it', async () => {
    const real = fixtureSource();
    const sent: string[] = [];
    let release = () => {};
    const slow: Source = {
      ...real,
      control: (id, command) => { sent.push(command); return new Promise((r) => { release = () => r(real.control(id, command)); }); },
    };
    render(<App connectTo={() => Promise.resolve(serve(slow))} />);
    await screen.findByText('approval · approve');
    const pause = screen.getByRole('button', { name: 'Pause' }) as HTMLButtonElement;
    fireEvent.click(pause);
    fireEvent.click(pause);
    expect(sent).toEqual(['pause']);
    expect(pause.disabled).toBe(true);
    await act(async () => release());
    fireEvent.click(await screen.findByRole('button', { name: 'Resume' }));
    await act(async () => release());
    expect(await screen.findByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(sent).toEqual(['pause', 'resume']);
  });

  it('Stop asks once on the same button, goes back after 3 s, and stops the run on the second click', async () => {
    render(<App connectTo={() => Promise.resolve(serve(fixtureSource()))} />);
    await screen.findByText('approval · approve');
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
      expect(screen.getByRole('button', { name: 'Stop run? Confirm' })).toBeTruthy();
      act(() => vi.advanceTimersByTime(3000));
      expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
      fireEvent.click(screen.getByRole('button', { name: 'Stop run? Confirm' }));
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => expect(document.querySelector('[data-id="approve"] [data-status]')?.getAttribute('data-status')).toBe('stopped'));
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  });

  it('a refused command shows the server words and the button works again', async () => {
    const real = fixtureSource();
    const refusing: Source = { ...real, control: () => Promise.reject(new Error('Run is paused; pause needs a run that is running or waiting.')) };
    render(<App connectTo={() => Promise.resolve(serve(refusing))} />);
    await screen.findByText('approval · approve');
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Run is paused; pause needs a run that is running or waiting.');
    expect((screen.getByRole('button', { name: 'Pause' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a run file that does not parse is listed with "! problem"; opened, it shows the problem once instead of a canvas', async () => {
    start();
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    const row = (await within(runs).findByText('bugfix-tkt-1300')).closest('button')!;
    expect(row.textContent).toContain('! problem');
    expect(row.textContent).not.toContain('ready to start');
    fireEvent.click(row);
    expect(await screen.findByText('run.tako line 4: cannot read "}" here', { exact: false })).toBeTruthy();
    const head = screen.getByText('bugfix-tkt-1300', { selector: 'header button' }).parentElement!;
    expect(head.textContent).not.toContain('pipeline');
    expect(document.querySelector('.react-flow')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('an E1 entry that breaks the contract is left out and named; the other runs are listed', async () => {
    const real = fixtureSource();
    const one: Source = { ...real, listRuns: async () => ({ ...(await real.listRuns()), unreadable: ['runs response.runs[4].id: expected a string'] }) };
    render(<App connectTo={() => Promise.resolve(serve(one))} />);
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    expect(await within(runs).findByText('runs response.runs[4].id: expected a string')).toBeTruthy();
    expect(within(runs).getByText('bugfix-tkt-1234')).toBeTruthy();
  });

  it('a ready run reads "ready to start", draws every block pending, and opens its start panel with Start focused', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    start();
    const panel = await screen.findByRole('complementary', { name: 'Start bugfix' });
    const runs = screen.getByRole('navigation', { name: 'Runs' });
    expect(within(runs).getByText('bugfix-tkt-1288').closest('button')?.textContent).toContain('ready to start');
    const states = [...document.querySelectorAll('[data-status]')].map((n) => n.getAttribute('data-status'));
    expect(states).toEqual(['pending', 'pending', 'pending', 'pending', 'pending', 'pending']);
    expect((within(panel).getByRole('textbox', { name: 'ticket' }) as HTMLTextAreaElement).value).toBe('TKT-1288: the weekly digest lists archived teams');
    expect((within(panel).getByRole('textbox', { name: 'builder' }) as HTMLInputElement).value).toBe('backend-engineer');
    // Interactive stages do not run yet: switched off by default, the switch still there to turn on.
    const explain = within(panel).getByRole('switch', { name: 'optional chat · explain' }) as HTMLInputElement;
    expect(explain.checked).toBe(false);
    fireEvent.click(explain);
    expect(explain.checked).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Start' })));
  });

  it('Ctrl+Enter starts with the edited values and the switches as set; the canvas then goes live from the events and E2 is read again', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    const real = fixtureSource();
    const bodies: unknown[] = [];
    let loads = 0;
    const watched: Source = {
      ...real,
      loadRun: (id) => { if (id === 'bugfix-tkt-1288') loads++; return real.loadRun(id); },
      start: (id, body) => { bodies.push(body); return real.start(id, body); },
    };
    render(<App connectTo={() => Promise.resolve(serve(watched))} />);
    const panel = await screen.findByRole('complementary', { name: 'Start bugfix' });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'builder' }), { target: { value: 'qa-engineer' } });
    const ticket = within(panel).getByRole('textbox', { name: 'ticket' });
    fireEvent.keyDown(ticket, { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(ticket, { key: 'Enter', ctrlKey: true });
    expect(bodies).toEqual([{
      parameters: {
        ticket: 'TKT-1288: the weekly digest lists archived teams',
        context: 'DigestService.collectTeams reads every team of the account,\narchived ones included. TeamRepository already has findActive.',
        builder: 'qa-engineer',
      },
      skipped: ['explain'],
    }]);
    await waitFor(() => expect(document.querySelector('[data-id="explain"] [data-status]')?.getAttribute('data-status')).toBe('skipped'));
    expect(screen.queryByRole('complementary', { name: 'Start bugfix' })).toBeNull();
    await waitFor(() => expect(loads).toBe(2));
    await waitFor(() => expect(document.querySelector('[data-id="fix"]')?.textContent).toContain('qa-engineer')); // the agent given at the start
  });

  it('a refused start shows the server words next to the field they name, and Start works again', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    start();
    const panel = await screen.findByRole('complementary', { name: 'Start bugfix' });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'context' }), { target: { value: ' ' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    const alert = await within(panel).findByRole('alert');
    expect(alert.textContent).toContain('start "bugfix": the parameter "context" has no default and is not given');
    expect(alert.closest('label')?.textContent).toContain('context');
    expect((within(panel).getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('closed, the start panel opens again from the run header in one click', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    start();
    await screen.findByRole('complementary', { name: 'Start bugfix' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'ready to start' }));
    expect(screen.getByRole('complementary', { name: 'Start bugfix' })).toBeTruthy();
    fireEvent.click(screen.getByText('stage fix'));
    expect(screen.getByRole('complementary', { name: 'Details of fix' })).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: 'Start bugfix' })).toBeNull();
  });

  it('marks the recorded runs', async () => {
    start();
    expect(await screen.findByText('recorded runs')).toBeTruthy();
  });
});

describe('App on an imported run', () => {
  const IMPORTED = '2026-11-24-rate-limiter-imported';
  const READY = '2026-11-25-rate-limiter';
  beforeEach(() => window.history.replaceState(null, '', `/?run=${IMPORTED}`));

  it('the header says where it was imported from and offers no Pause, Resume or Stop, even before its last event', async () => {
    const real = fixtureSource();
    // Without its run-stopped the fold says running: only the import hides the controls.
    const unfinished: Source = {
      ...real,
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        return { ...run, events: run.events.filter((e) => e.type !== 'run-stopped') };
      },
      follow: () => () => {},
    };
    render(<App connectTo={() => Promise.resolve(serve(unfinished))} />);
    const head = (await screen.findByText('Imported from session 5d0c2e91')).closest('header')!;
    expect(head.textContent).toContain('running');
    for (const name of ['Pause', 'Resume', 'Stop']) expect(within(head).queryByRole('button', { name })).toBeNull();
  });

  it('the stage with no result reads stopped and offers no Retry', async () => {
    render(<App connectTo={() => Promise.resolve(serve(fixtureSource()))} />);
    fireEvent.click(await screen.findByText('stage write-limit-tests'));
    const panel = screen.getByRole('complementary', { name: 'Details of write-limit-tests' });
    expect(document.querySelector('[data-id="write-limit-tests"] [data-status]')?.getAttribute('data-status')).toBe('stopped');
    expect(within(panel).queryAllByRole('button').filter((b) => b.hasAttribute('data-choice'))).toEqual([]);
    // No result, so no Output; then no Diff line either, as for a run Tako conducted.
    expect(within(panel).queryByRole('region', { name: 'Diff' })).toBeNull();
  });

  it('a block shows its prompt, its output and "No diff (imported)", and never asks for the diff', async () => {
    const real = fixtureSource();
    const asked: string[] = [];
    const spy: Source = { ...real, blockFile: (id, block, exec, kind) => (asked.push(kind), real.blockFile(id, block, exec, kind)) };
    render(<App connectTo={() => Promise.resolve(serve(spy))} />);
    fireEvent.click(await screen.findByText('stage plan-the-limit'));
    const panel = screen.getByRole('complementary', { name: 'Details of plan-the-limit' });
    expect(within(panel).getByRole('region', { name: 'Prompt' }).textContent).toContain('Design how the public search endpoint limits requests');
    expect((await within(panel).findByRole('region', { name: 'Output' })).textContent).toContain('A token bucket per API key');
    expect(within(panel).getByRole('region', { name: 'Diff' }).textContent).toContain('No diff (imported)');
    expect(asked).toEqual(['output']);
  });

  it('the run list marks the imported run, and only it', async () => {
    render(<App connectTo={() => Promise.resolve(serve(fixtureSource()))} />);
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    await screen.findByText('Imported from session 5d0c2e91');
    const marked = within(within(runs).getByRole('list', { name: 'Runs in Tako' })).getAllByRole('button').filter((b) => b.textContent?.includes('imported ·'));
    expect(marked.map((b) => b.querySelector('[title]')?.getAttribute('title'))).toEqual([IMPORTED]);
  });

  it('the run list says "cost unknown" for the imported run, not $0.00', async () => {
    render(<App connectTo={() => Promise.resolve(serve(fixtureSource()))} />);
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    const row = (await within(runs).findByTitle(IMPORTED)).closest('button')!;
    expect(row.textContent).toContain('cost unknown');
    expect(row.textContent).not.toContain('$');
  });

  it('links to the ready run of its template; one click opens it', async () => {
    render(<App connectTo={() => Promise.resolve(serve(fixtureSource()))} />);
    const link = await screen.findByRole('link', { name: `open ${READY}` });
    expect(link.parentElement?.textContent).toBe(`Run it again: open ${READY} (ready to start)`);
    fireEvent.click(link);
    expect(window.location.search).toBe(`?project=-Users-you-dev-Tako&run=${READY}`);
    await waitFor(() => expect(document.querySelector(`main > header [title="${READY}"]`)).not.toBeNull());
    expect(document.querySelector(`main > header [title="${READY}"]`)?.textContent).toBe('rate-limiter'); // the date is on the status line
  });

  it('with no ready run of its template, there is no link', async () => {
    const real = fixtureSource();
    const noReady: Source = {
      ...real,
      listRuns: async () => {
        const l = await real.listRuns();
        return { ...l, runs: l.runs.filter((r) => r.id !== READY) };
      },
    };
    render(<App connectTo={() => Promise.resolve(serve(noReady))} />);
    await screen.findByText('Imported from session 5d0c2e91');
    expect(screen.queryByRole('link', { name: /open/ })).toBeNull();
    expect(screen.queryByText(/Run it again/)).toBeNull();
  });
});

describe('App with no server in a production build', () => {
  it('says the server is not reachable and how to start it, and shows no recorded runs', async () => {
    render(<App connectTo={() => connect(() => Promise.reject(new TypeError('connection refused')), false)} />);
    expect((await screen.findByRole('alert')).textContent).toBe(SERVER_DOWN);
    expect(screen.queryByText('recorded runs')).toBeNull();
  });
});
