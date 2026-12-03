// Run again from a stage in the app (api.md §30): the action on the stage, the note, force only after hand edits, the
// server's words for every refusal, the stream opened again, and the earlier executions still there.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Source } from './data';
import { fixtureRerun, fixtureSource } from './fixtureSource';
import { ev, recorded, serve } from './fixtures.test-util';
import { folderWords } from './labels';
import { parseStart } from './parse';
import { rerunRefusal } from './rerun';
import type { TakoEvent } from './contract';
import startJson from '../fixtures/bugfix-rerun/start.json';

const files = import.meta.glob('../fixtures/bugfix-rerun/run.tako', { query: '?raw', import: 'default', eager: true });

const open = (source: Source) => render(<App connectTo={() => Promise.resolve(serve(source))} />);
const details = (block: string) => screen.findByRole('complementary', { name: `Details of ${block}` });
const card = (block: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${block}"] [data-status]`);
/** The recorded runs, E54 and E3 counted. */
function counted(real = fixtureSource()) {
  const rerun = vi.fn((id: string, body: Parameters<Source['rerun']>[1]) => real.rerun(id, body));
  const follow = vi.fn<Source['follow']>((...args) => real.follow(...args));
  return { source: { ...real, rerun, follow } satisfies Source, rerun, follow };
}
/** Opens the stage's panel from its card on the canvas. */
async function openStage(kind: string, block: string) {
  fireEvent.click(await screen.findByText(kind === 'gate' ? `approval · ${block}` : `${kind} ${block}`));
  return details(block);
}

afterEach(() => fixtureRerun.handEdits.clear());

describe('Run again from here (api.md §30)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-worktree'));

  it('on a finished run: a note, Run again; the stream opens again and the stage works as execution 2, its first kept', async () => {
    const { source, rerun, follow } = counted();
    open(source);
    const panel = await openStage('stage', 'build');
    expect(follow).not.toHaveBeenCalled(); // an ended run has nothing to stream (api.md §3)
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again from here' }));
    const form = within(panel).getByRole('form', { name: 'Run again from here' });
    const note = within(form).getByLabelText('Note for build (optional)');
    await waitFor(() => expect(document.activeElement).toBe(note)); // the keyboard lands in the note
    fireEvent.change(note, { target: { value: '  Keep the line short. ' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Run again' }));
    await waitFor(() => expect(card('build')?.getAttribute('data-status')).toBe('running'));
    expect(rerun).toHaveBeenCalledWith('quick-worktree', { block: 'build', text: 'Keep the line short.' });
    expect(follow).toHaveBeenCalledWith('quick-worktree', 8, expect.any(Function), expect.any(Function), expect.any(Function));
    expect(card('check')?.getAttribute('data-status')).toBe('pending');
    expect(within(panel).queryByRole('button', { name: 'Run again from here' })).toBeNull();
    expect(within(panel).getByText('you ran it again from here: Keep the line short.')).toBeTruthy();
    expect(within(panel).getByText('Output and diff of build.1')).toBeTruthy();
  });

  it('a double click sends E54 once; the button stays off while it is under way', async () => {
    const real = fixtureSource();
    let answer = () => {};
    const rerun = vi.fn((id: string, body: Parameters<Source['rerun']>[1]) =>
      new Promise<void>((resolve) => { answer = () => resolve(real.rerun(id, body)); }));
    open({ ...real, rerun });
    const panel = await openStage('stage', 'build');
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again from here' }));
    const go = within(panel).getByRole('button', { name: 'Run again' });
    fireEvent.click(go);
    fireEvent.click(go);
    expect(rerun).toHaveBeenCalledTimes(1);
    expect((go as HTMLButtonElement).disabled).toBe(true);
    answer();
    await waitFor(() => expect(card('build')?.getAttribute('data-status')).toBe('running'));
    expect(rerun).toHaveBeenCalledTimes(1);
  });

  it('hand edits in the worktree: asked first, in plain words; force goes only with "Run again and lose them"', async () => {
    fixtureRerun.handEdits.set('quick-worktree', ['README.md']);
    const { source, rerun } = counted();
    open(source);
    const panel = await openStage('stage', 'build');
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again from here' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again' }));
    const ask = await within(panel).findByRole('group', { name: 'Lose the hand edits?' });
    expect(within(ask).getByText('You changed files in the worktree by hand. Run again and lose them?')).toBeTruthy();
    // The server's words too: which files, and that Merge keeps them.
    expect(within(ask).getByText(/README\.md\. They are lost if you run again\. Merge to keep them, or run again anyway\./)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(ask).getByRole('button', { name: 'Run again and lose them' })));
    expect(within(panel).queryByRole('alert')).toBeNull();
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(within(panel).queryByRole('group', { name: 'Lose the hand edits?' })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again from here' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again' }));
    fireEvent.click(within(await within(panel).findByRole('group', { name: 'Lose the hand edits?' })).getByRole('button', { name: 'Run again and lose them' }));
    await waitFor(() => expect(card('build')?.getAttribute('data-status')).toBe('running'));
    expect(rerun.mock.calls.map((c) => c[1])).toEqual([{ block: 'build' }, { block: 'build' }, { block: 'build', force: true }]);
  });

  it.each([
    'Run is waiting. Stop it first, then run again from a stage.',
    'Restore it from History first.',
    'The worktree of this run is gone: it was merged.',
    'This run works in several repositories. Run again works only in a run with one.',
    "Run again needs the run's own worktree; this run worked in your main folder.",
    'The snapshot from before build is gone (git removed it). Start a new run instead.',
  ])('a refusal shows in the server\'s words: %s', async (words) => {
    const real = fixtureSource();
    open({ ...real, rerun: () => Promise.reject(new Refused(409, words)) });
    const panel = await openStage('stage', 'build');
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again from here' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again' }));
    expect((await within(panel).findByRole('alert')).textContent).toBe(folderWords(words));
    // Asked again unchanged, the answer would be the same: Run again waits until the run changes.
    expect(within(panel).getByRole<HTMLButtonElement>('button', { name: 'Run again' }).disabled).toBe(true);
  });

  it('not on a run block, nor on a run that waits, nor on an imported run', async () => {
    open(fixtureSource());
    expect(within(await openStage('run', 'check')).queryByRole('button', { name: 'Run again from here' })).toBeNull();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Runs' })).getByText('bugfix-tkt-1234'));
    await details('approve');
    expect(within(await openStage('stage', 'fix')).queryByRole('button', { name: 'Run again from here' })).toBeNull();
  });
});

describe('a refusal that clears by itself (api.md §30.5)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-worktree'));
  it.each([
    ['busy', 'Another process holds the run: a tako run in a terminal.'],
    ['busy', 'The worktree of this run is not committed yet. Wait for the stop to end, then run again.'],
    [null, 'Another process holds runner.lock.'], // a server without the code: its words
  ])('keeps Run again open to try at once (code %s): %s', async (code, words) => {
    const real = fixtureSource();
    const rerun = vi.fn().mockRejectedValueOnce(new Refused(409, words, null, null, null, code)).mockImplementation((id: string, body: Parameters<Source['rerun']>[1]) => real.rerun(id, body));
    open({ ...real, rerun });
    const panel = await openStage('stage', 'build');
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again from here' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again' }));
    expect((await within(panel).findByRole('alert')).textContent).toBe(folderWords(words));
    const again = within(panel).getByRole<HTMLButtonElement>('button', { name: 'Run again' });
    expect(again.disabled).toBe(false);
    fireEvent.click(again);
    await waitFor(() => expect(card('build')?.getAttribute('data-status')).toBe('running'));
    expect(rerun).toHaveBeenCalledTimes(2);
  });
});

describe('the gate rejected, then run again from review (web/fixtures/bugfix-rerun)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=bugfix-rerun'));

  /** The recorded server with bugfix-rerun as recorded up to its stop (seq 30); E54 checks the log as the server does,
   *  then the stream delivers the recorded seq 31 to 37. */
  function stoppedRerun(until = 37) {
    const real = fixtureSource();
    const rec = recorded('bugfix-rerun');
    const log: TakoEvent[] = rec.events.filter((e) => e.seq <= 30);
    const listeners = new Set<(e: TakoEvent) => void>();
    const text = files['../fixtures/bugfix-rerun/run.tako'];
    const source: Source = {
      ...real,
      loadRun: (id) => (id !== 'bugfix-rerun' ? real.loadRun(id) : Promise.resolve({
        id, state: 'stopped', source: typeof text === 'string' ? text : '', graph: rec.graph, start: parseStart(startJson), problems: [],
        events: [...log], archived: null, resume: null,
      })),
      follow: (id, after, onEvent, onProblem, ends) => {
        if (id !== 'bugfix-rerun') return real.follow(id, after, onEvent, onProblem, ends);
        log.filter((e) => e.seq > after).forEach(onEvent);
        listeners.add(onEvent);
        return () => listeners.delete(onEvent);
      },
      rerun: vi.fn((_id: string, body: Parameters<Source['rerun']>[1]) => {
        const refused = rerunRefusal(rec.graph, log, body, { handEdits: [], treeGone: false });
        if (refused) return Promise.reject(new Refused(refused.status, refused.error));
        for (const e of rec.events.filter((x) => x.seq > 30 && x.seq <= until)) {
          log.push(e);
          listeners.forEach((l) => l(e));
        }
        return Promise.resolve();
      }),
    };
    return source;
  }

  it('run again twice: each time the stream is opened again after the last event held, and it closes once the run is quiet', async () => {
    const real = fixtureSource();
    const rec = recorded('bugfix-rerun');
    const log: TakoEvent[] = rec.events.filter((e) => e.seq <= 30);
    const TREE = '8c41e0d27a9b3f5e1c6d4a8b2e0f7c9d3a5b1e6f';
    const first = [...rec.events.filter((e) => e.seq > 30), ...[
      { type: 'human-answered', block: 'approve', exec: 2, waiting: 37, choice: 'approve' },
      { type: 'block-finished', block: 'approve', exec: 2, verdict: 'approved' },
      { type: 'worktree-committed', commit: 'c2', files: [] },
      { type: 'run-finished' },
    ].map((l, i) => ev({ seq: 38 + i, ...l }))];
    const second = [
      { type: 'run-rewound', from: 'review', blocks: ['loop:1', 'review', 'qa', 'approve'], tree: TREE },
      { type: 'block-started', block: 'review', exec: 4, round: 1, tree: TREE },
    ].map((l, i) => ev({ seq: 42 + i, ...l }));
    const batches = [first, second];
    /** Open streams: a stream closes once `ends` says so, as liveSource does; E54's events reach only a stream opened after. */
    const streams = new Set<(e: TakoEvent) => void>();
    const text = files['../fixtures/bugfix-rerun/run.tako'];
    const follow = vi.fn<Source['follow']>((id, after, onEvent, onProblem, ends) => {
      if (id !== 'bugfix-rerun') return real.follow(id, after, onEvent, onProblem, ends);
      const deliver = (e: TakoEvent) => {
        onEvent(e);
        if (ends?.(e)) streams.delete(deliver);
      };
      streams.add(deliver);
      log.filter((e) => e.seq > after).forEach((e) => streams.has(deliver) && deliver(e));
      return () => streams.delete(deliver);
    });
    const source: Source = {
      ...real,
      loadRun: (id) => (id !== 'bugfix-rerun' ? real.loadRun(id) : Promise.resolve({
        id, state: 'stopped', source: typeof text === 'string' ? text : '', graph: rec.graph, start: parseStart(startJson), problems: [],
        events: [...log], archived: null, resume: null,
      })),
      follow,
      rerun: (_id, body) => {
        const refused = rerunRefusal(rec.graph, log, body, { handEdits: [], treeGone: false });
        if (refused) return Promise.reject(new Refused(refused.status, refused.error));
        for (const e of batches.shift() ?? []) {
          log.push(e);
          streams.forEach((s) => s(e));
        }
        return Promise.resolve();
      },
    };
    open(source);
    const again = async (panel: HTMLElement) => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Run again from here' }));
      fireEvent.click(within(panel).getByRole('button', { name: 'Run again' }));
    };
    await again(await openStage('stage', 'review'));
    await waitFor(() => expect(card('approve')?.getAttribute('data-status')).toBe('done'));
    expect(follow.mock.calls.filter((c) => c[0] === 'bugfix-rerun').map((c) => c[1])).toEqual([30]);
    expect(streams.size).toBe(0); // finished and committed: the stream closed
    await again(await details('review')); // the panel is still open
    await waitFor(() => expect(card('review')?.getAttribute('data-status')).toBe('running'));
    expect(follow.mock.calls.filter((c) => c[0] === 'bugfix-rerun').map((c) => c[1])).toEqual([30, 41]);
    expect(card('approve')?.getAttribute('data-status')).toBe('pending');
    expect(within(await details('review')).getByText('run again 2, round 1')).toBeTruthy();
    expect(streams.size).toBe(1); // running again: the stream stays open
  });

  it('the gate asks again; review shows its round 1 and 2 kept, then "run again 1, round 1" with the note', async () => {
    const source = stoppedRerun();
    open(source);
    expect(within(await openStage('gate', 'approve')).queryByRole('button', { name: 'Run again from here' })).toBeNull();
    const panel = await openStage('stage', 'review');
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again from here' }));
    fireEvent.change(within(panel).getByLabelText('Note for review (optional)'), { target: { value: 'Check the retry queue too, not only ReminderJob.' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again' }));
    await waitFor(() => expect(card('approve')?.getAttribute('data-status')).toBe('waiting'));
    expect(source.rerun).toHaveBeenCalledWith('bugfix-rerun', { block: 'review', text: 'Check the retry queue too, not only ReminderJob.' });
    const review = await details('review');
    expect(within(review).getByText('run again 1, round 1')).toBeTruthy();
    expect(within(review).getByText('you ran it again from here: Check the retry queue too, not only ReminderJob.')).toBeTruthy();
    expect(within(review).getByText('Output and diff of review.1')).toBeTruthy();
    expect(within(review).getByText('Output and diff of review.2')).toBeTruthy();
    expect(within(review).queryByText('Output and diff of review.3')).toBeNull(); // the latest is the one shown
    expect(card('fix')?.getAttribute('data-status')).toBe('done');
  });

  it('while review works again: the loop says "run again 1 · round 1 of 3"; qa, pending, shows no old result as current', async () => {
    open(stoppedRerun(32));
    const panel = await openStage('stage', 'review');
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again from here' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Run again' }));
    await waitFor(() => expect(card('review')?.getAttribute('data-status')).toBe('running'));
    const loop = document.querySelector<HTMLElement>('.react-flow__node[data-id="loop:1"]');
    await waitFor(() => expect(loop?.textContent).toContain('run again 1 · round 1 of 3'));
    // review is a conversation now (execution 3): its history opens by itself, the earlier two there.
    const review = await details('review');
    const more = review.querySelector('details');
    expect(more?.open).toBe(true);
    expect(within(review).getByText('Output and diff of review.2')).toBeTruthy();
    const qa = await openStage('stage', 'qa');
    expect(within(qa).getByText('pending')).toBeTruthy();
    expect(within(qa).queryByRole('region', { name: 'Conversation' })).toBeNull();
    expect(within(qa).queryByText(/Done · clean/)).toBeNull();
    expect(within(qa).getByText('Output and diff of qa.2')).toBeTruthy();
    expect(within(qa).getByText('Output and diff of qa.1')).toBeTruthy();
  });
});
