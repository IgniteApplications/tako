// A pipeline run's result in its own worktree (api.md §11): the result panel, Merge and Discard, the run list's badge,
// and the main tree as the only tree runs share.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Leftovers } from './AddProject';
import { Refused, type Source } from './data';
import { fixtureReply, fixtureServer, fixtureSource } from './fixtureSource';
import type { MergeCheck, TakoEvent } from './contract';
import { elapse, serve } from './fixtures.test-util';
import { parseEvent, parseMergeCheck } from './parse';
import { folderWords } from './labels';
import ok from '../fixtures/quick-worktree/merge-ok.json';
import dirty from '../fixtures/quick-worktree/merge-dirty.json';
import conflict from '../fixtures/quick-worktree/merge-conflict.json';
import busyGit from '../fixtures/quick-worktree/merge-busy-git.json';

const OK = parseMergeCheck(ok);
const DIRTY = parseMergeCheck(dirty);
const CONFLICT = parseMergeCheck(conflict);
const BUSY_GIT = parseMergeCheck(busyGit);

/** The recorded runs, with E20 answering `answers` in turn (the last one again) and E21, E22 counted. */
function withMerge(...answers: MergeCheck[]) {
  const real = fixtureSource();
  const checks = vi.fn(() => Promise.resolve(answers.length > 1 ? answers.shift()! : answers[0]));
  const merge = vi.fn((id: string) => real.merge(id));
  const discard = vi.fn((id: string) => real.discard(id));
  const source: Source = { ...real, mergeCheck: checks, merge, discard };
  return { source, checks, merge, discard };
}

const open = (source: Source) => render(<App connectTo={() => Promise.resolve(serve(source))} />);
const resultPanel = () => screen.findByRole('complementary', { name: 'Result of quick-worktree' });
/** The open run's header, above the canvas. */
const runHeader = async () => {
  await waitFor(() => expect(document.querySelector('main > header')).not.toBeNull());
  return document.querySelector<HTMLElement>('main > header')!;
};
/** A result to merge in the list or the header, as api.md §15.1 words it. */
const RESULT = (_: string, el: Element | null) => el?.tagName === 'SPAN' && el.textContent === '! waiting for you · result to merge';
const runRow = async (id: string) =>
  (await within(await screen.findByRole('navigation', { name: 'Runs' })).findByText(id)).closest('button')!;

describe('the result panel (api.md §11.4)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-worktree'));

  it('opens by itself on a finished run with an unmerged result: the files, the whole diff, and Merge into main', async () => {
    const { source, checks } = withMerge(OK);
    open(source);
    const panel = await resultPanel();
    expect(within(panel).getByRole('listitem').textContent).toBe('README.md');
    const diff = await within(panel).findByRole('region', { name: 'Diff of quick-worktree' });
    await waitFor(() => expect(diff.textContent).toContain('+Run `npm install` in the project folder, then `make verify`.'));
    expect(await within(panel).findByRole('button', { name: 'Merge into main' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Discard' })).toBeTruthy();
    expect(checks).toHaveBeenCalledTimes(1);
    // One repository (api.md §19.12): no section, no repository heading, E20 for home.
    expect(within(panel).queryByRole('region', { name: /^Result in / })).toBeNull();
    expect(within(panel).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Changed files', 'Diff']);
    expect(checks).toHaveBeenLastCalledWith('quick-worktree', undefined);
  });

  it('a click on a stage the moment the run shows wins: the result opening by itself never undoes it', async () => {
    // The click lands in the first commit that draws the card, before passive effects run (a fast click, a busy machine).
    const clicked = new Promise<void>((resolve) => {
      const seen = new MutationObserver(() => {
        const card = document.querySelector<HTMLElement>('.react-flow__node[data-id="build"] [data-status]');
        if (!card) return;
        seen.disconnect();
        fireEvent.click(card);
        resolve();
      });
      seen.observe(document.body, { childList: true, subtree: true });
    });
    open(withMerge(OK).source);
    await clicked;
    expect(await screen.findByRole('complementary', { name: 'Details of build' })).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: 'Result of quick-worktree' })).toBeNull();
  });

  it('the header names the branch in plain text, and its result button opens the panel again', async () => {
    open(withMerge(OK).source);
    await resultPanel();
    const header = await runHeader();
    // A panel beside the run: the quiet text steps aside (maintainer 2026-12-09).
    expect(within(header).queryByText('worktree · tako/quick-worktree')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('complementary', { name: 'Result of quick-worktree' })).toBeNull();
    expect(within(header).getByText('worktree · tako/quick-worktree').tagName).toBe('SPAN');
    fireEvent.click(within(header).getByRole('button', { name: 'waiting for you · result to merge' }));
    expect(await resultPanel()).toBeTruthy();
  });

  it('dirty: no Merge; the files with uncommitted changes are named', async () => {
    open(withMerge(DIRTY).source);
    const panel = await resultPanel();
    expect(await within(panel).findByText('These files have uncommitted changes in your main folder, and the run changed them too:')).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: /^Merge/ })).toBeNull();
    expect(within(panel).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['README.md', 'README.md']);
  });

  it('conflict: no Merge; the files are listed with the cherry-pick line and a button that copies it', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open(withMerge(CONFLICT).source);
    const panel = await resultPanel();
    expect(await within(panel).findByText("The run's change conflicts with main in:")).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: /^Merge/ })).toBeNull();
    expect(within(panel).getByText('git cherry-pick tako/quick-worktree').tagName).toBe('CODE');
    fireEvent.click(within(panel).getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('git cherry-pick tako/quick-worktree');
    expect(await within(panel).findByRole('button', { name: 'Copied' })).toBeTruthy();
  });

  it('mid-rebase: no Merge; the panel names the git operation, not the detached HEAD it brings', async () => {
    open(withMerge(BUSY_GIT).source);
    const panel = await resultPanel();
    expect(await within(panel).findByText('Your main folder is in the middle of a git rebase. Finish or abort it, then merge.')).toBeTruthy();
    expect(within(panel).queryByText(/detached HEAD/)).toBeNull();
    expect(within(panel).queryByRole('button', { name: /^Merge/ })).toBeNull();
  });

  it('E21 refused mid-operation (409 with busy_git): the server\'s words, and E20 asked again names it', async () => {
    const real = fixtureSource();
    const checks = vi.fn().mockResolvedValueOnce(OK).mockResolvedValue({ ...OK, busyGit: 'cherry-pick', can: false });
    const words = 'Your main tree is in the middle of a git cherry-pick. Finish or abort it, then merge again.';
    open({ ...real, mergeCheck: checks, merge: () => Promise.reject(new Refused(409, words)) });
    const panel = await resultPanel();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Merge into main' }));
    expect((await within(panel).findByRole('alert')).textContent).toBe(folderWords(words));
    expect(await within(panel).findByText('Your main folder is in the middle of a git cherry-pick. Finish or abort it, then merge.')).toBeTruthy();
  });

  it('can: false with no reason given: a plain "check again", never an empty list; Check again asks E20 again', async () => {
    const { source, checks } = withMerge({ ...OK, can: false }, OK);
    open(source);
    const panel = await resultPanel();
    expect(await within(panel).findByText("Can't merge right now — check again.")).toBeTruthy();
    expect(within(panel).getAllByRole('list')).toHaveLength(1); // the changed files only
    fireEvent.click(within(panel).getByRole('button', { name: 'Check again' }));
    expect(await within(panel).findByRole('button', { name: 'Merge into main' })).toBeTruthy();
    expect(checks).toHaveBeenCalledTimes(2);
  });

  it('asks E20 again when the window gets the focus back: fixed in the editor, Merge appears', async () => {
    const { source, checks } = withMerge(DIRTY, OK);
    open(source);
    const panel = await resultPanel();
    await within(panel).findByText(/uncommitted changes/);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(await within(panel).findByRole('button', { name: 'Merge into main' })).toBeTruthy();
    expect(checks).toHaveBeenCalledTimes(2);
  });

  it('a stale check is never acted on: while E20 is asked again on focus, Merge is disabled and sends nothing', async () => {
    const real = fixtureSource();
    let answer: (c: MergeCheck) => void = () => {};
    const checks = vi.fn().mockResolvedValueOnce(OK).mockImplementationOnce(() => new Promise<MergeCheck>((r) => { answer = r; }));
    const merge = vi.fn(() => Promise.resolve());
    open({ ...real, mergeCheck: checks, merge });
    const panel = await resultPanel();
    const button = await within(panel).findByRole('button', { name: 'Merge into main' });
    expect(button).toHaveProperty('disabled', false);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(button).toHaveProperty('disabled', true);
    fireEvent.click(button);
    expect(merge).not.toHaveBeenCalled();
    await act(async () => answer(DIRTY));
    expect(within(panel).queryByRole('button', { name: /^Merge/ })).toBeNull();
    expect(merge).not.toHaveBeenCalled();
  });

  it('a merge that answers 500: the server\'s words, never "Merged"; Discard stays shut while it is in flight', async () => {
    const real = fixtureSource();
    let refuse: (err: Error) => void = () => {};
    const merge = vi.fn(() => new Promise<void>((_, no) => { refuse = no; }));
    const discard = vi.fn(() => Promise.resolve());
    open({ ...real, mergeCheck: () => Promise.resolve(OK), merge, discard });
    const panel = await resultPanel();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Merge into main' }));
    const shut = within(panel).getByRole('button', { name: 'Discard' });
    expect(shut).toHaveProperty('disabled', true);
    fireEvent.click(shut);
    expect(within(panel).queryByRole('group', { name: 'Discard the result?' })).toBeNull();
    await act(async () => refuse(new Refused(500, 'git merge-tree: fatal: bad object a7f93b2e')));
    expect((await within(panel).findByRole('alert')).textContent).toBe('git merge-tree: fatal: bad object a7f93b2e');
    expect(within(panel).queryByText(/Merged/)).toBeNull();
    expect(within(await runRow('quick-worktree')).getByText(RESULT)).toBeTruthy();
    await waitFor(() => expect(within(panel).getByRole('button', { name: 'Merge into main' })).toHaveProperty('disabled', false));
    expect(discard).not.toHaveBeenCalled();
    expect(merge).toHaveBeenCalledTimes(1);
  });

  it('copy denied by the browser: the button keeps saying Copy, the line stays to select by hand', async () => {
    const writeText = vi.fn(() => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open(withMerge(CONFLICT).source);
    const panel = await resultPanel();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(within(panel).getByRole('button', { name: 'Copy' })).toBeTruthy();
    expect(within(panel).getByText('git cherry-pick tako/quick-worktree').tagName).toBe('CODE');
  });

  /** The recorded runs, E20 answering OK, E21 accepted with nothing written: the test writes its events on the stream. */
  const mergeLive = async () => {
    const real = fixtureSource();
    let push: (line: Record<string, unknown>) => void = () => {};
    const source: Source = {
      ...real,
      mergeCheck: () => Promise.resolve(OK),
      merge: () => Promise.resolve(),
      follow: (id, after, onEvent, onProblem, ends) => {
        if (id !== 'quick-worktree') return real.follow(id, after, onEvent, onProblem, ends);
        let seq = after;
        push = (line) => onEvent(parseEvent({ seq: ++seq, time: '2026-11-26T14:20:05+01:00', ...line }));
        return () => {};
      },
    };
    open(source);
    const panel = await resultPanel();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Merge into main' }));
    await waitFor(() => expect(within(panel).getByRole('button', { name: 'Merge into main' })).toHaveProperty('disabled', true));
    await act(async () => {});
    const write = (line: Record<string, unknown>) => act(() => push(line));
    write({ type: 'worktree-merged', into: 'main', onto: 'd41f0c3a', commit: '0b6e95d17c3a' });
    return { panel, write };
  };

  it('after worktree-merged: "Merging into main…", no buttons, still unmerged; "Merged" only at worktree-removed', async () => {
    const { panel, write } = await mergeLive();
    expect(await within(panel).findByText('Merging into main…')).toBeTruthy();
    expect(within(panel).queryByText(/Merged/)).toBeNull();
    expect(within(panel).queryByRole('button', { name: /Merge|Discard/ })).toBeNull();
    expect(within(await runRow('quick-worktree')).getByText(RESULT)).toBeTruthy();
    write({ type: 'worktree-removed' });
    expect(await within(panel).findByText('Merged into main as 0b6e95d')).toBeTruthy();
    expect(within(panel).queryByText('Merging into main…')).toBeNull();
    expect(within(await runRow('quick-worktree')).queryByText(RESULT)).toBeNull();
  });

  it('git refuses after worktree-merged: nothing was merged, git\'s words, Merge again; never "Merged"', async () => {
    const { panel, write } = await mergeLive();
    write({ type: 'worktree-failed', step: 'merge', detail: 'error: Your local changes would be overwritten: README.md' });
    expect((await within(panel).findByRole('alert')).textContent)
      .toBe('The merge failed; nothing was merged: error: Your local changes would be overwritten: README.md');
    expect(within(panel).queryByText(/Merged|Merging/)).toBeNull();
    expect(await within(panel).findByRole('button', { name: 'Merge into main' })).toBeTruthy();
    expect(within(await runRow('quick-worktree')).getByText(RESULT)).toBeTruthy();
  });

  it('the clean-up fails after the merge: it says the merge commit is in main, and the removal failed', async () => {
    const { panel, write } = await mergeLive();
    write({ type: 'worktree-failed', step: 'remove', detail: 'fatal: is locked' });
    expect((await within(panel).findByRole('alert')).textContent)
      .toBe('Merged into main as 0b6e95d, but removing the worktree failed: fatal: is locked');
    expect(within(panel).queryByText('Merging into main…')).toBeNull();
    expect(within(await runRow('quick-worktree')).queryByText(RESULT)).toBeNull();
  });

  it('a refusal stays through the check it brings, and goes when a newer check answers (fixed in the IDE)', async () => {
    const real = fixtureSource();
    const words = 'These files have uncommitted changes in your tree, and the run changed them too: README.md. Commit or stash them, then merge again.';
    const checks = vi.fn().mockResolvedValueOnce(OK).mockResolvedValueOnce(DIRTY).mockResolvedValue(OK);
    open({ ...real, mergeCheck: checks, merge: () => Promise.reject(new Refused(409, words)) });
    const panel = await resultPanel();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Merge into main' }));
    await within(panel).findByText(/uncommitted changes in your main folder, and the run changed them too:$/);
    expect(within(panel).getByRole('alert').textContent).toBe(folderWords(words));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(await within(panel).findByRole('button', { name: 'Merge into main' })).toBeTruthy();
    await waitFor(() => expect(within(panel).queryByRole('alert')).toBeNull());
    expect(checks).toHaveBeenCalledTimes(3);
  });

  it('Merge, clicked twice, sends E21 once; then "Merged into main as 0b6e95d", the badge goes, Discard goes', async () => {
    const { source, merge } = withMerge(OK);
    open(source);
    const panel = await resultPanel();
    expect(within(await runRow('quick-worktree')).getByText(RESULT)).toBeTruthy();
    const button = await within(panel).findByRole('button', { name: 'Merge into main' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await within(panel).findByText('Merged into main as 0b6e95d')).toBeTruthy();
    expect(merge).toHaveBeenCalledTimes(1);
    expect(within(panel).queryByRole('button', { name: 'Discard' })).toBeNull();
    // Merged, nothing is left to do: the run goes to History by itself (api.md §17.1), and stays open.
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    await waitFor(() => expect(within(runs).queryByText('quick-worktree')).toBeNull());
    expect(within(await runHeader()).getByRole('button', { name: 'result · merged' })).toBeTruthy();
    expect(within(await runHeader()).getByText('in History')).toBeTruthy();
  });

  it('a refused merge shows the server\'s words and asks E20 again', async () => {
    const real = fixtureSource();
    const words = 'These files have uncommitted changes in your tree, and the run changed them too: README.md. Commit or stash them, then merge again.';
    const checks = vi.fn().mockResolvedValueOnce(OK).mockResolvedValue(DIRTY);
    const merge = vi.fn(() => Promise.reject(new Refused(409, words)));
    open({ ...real, mergeCheck: checks, merge });
    const panel = await resultPanel();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Merge into main' }));
    expect((await within(panel).findByRole('alert')).textContent).toBe(folderWords(words));
    await within(panel).findByText(/uncommitted changes in your main folder, and the run changed them too:$/);
    expect(checks).toHaveBeenCalledTimes(2);
  });

  it('Discard asks first; Cancel keeps the result; confirmed twice, E22 goes once and the panel says Discarded', async () => {
    const { source, discard } = withMerge(OK);
    open(source);
    const panel = await resultPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Discard' }));
    let ask = within(panel).getByRole('group', { name: 'Discard the result?' });
    expect(ask.textContent).toContain('The worktree and the branch tako/quick-worktree are deleted.');
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(within(panel).queryByRole('group')).toBeNull();
    expect(discard).not.toHaveBeenCalled();

    fireEvent.click(within(panel).getByRole('button', { name: 'Discard' }));
    ask = within(panel).getByRole('group', { name: 'Discard the result?' });
    const confirm = within(ask).getByRole('button', { name: 'Discard' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(await within(panel).findByText('Discarded')).toBeTruthy();
    expect(discard).toHaveBeenCalledTimes(1);
    expect(within(panel).queryByRole('button', { name: /Merge|Discard/ })).toBeNull();
  });

  it('opens when the run finishes live, in place of the panel of the block just done', async () => {
    const real = fixtureSource();
    const recorded = (await real.loadRun('quick-worktree')).events;
    let push: (e: TakoEvent) => void = () => {};
    const live: Source = {
      ...real,
      mergeCheck: () => Promise.resolve(OK),
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        return id === 'quick-worktree' ? { ...run, state: 'running', events: recorded.slice(0, 4) } : run;
      },
      follow: (id, after, onEvent, onProblem, ends) => {
        if (id !== 'quick-worktree') return real.follow(id, after, onEvent, onProblem, ends);
        push = onEvent;
        return () => {};
      },
    };
    open(live);
    const header = await runHeader();
    expect(within(header).getByText('worktree · tako/quick-worktree')).toBeTruthy();
    expect(within(header).queryByRole('button', { name: /^result/ })).toBeNull();
    fireEvent.click(await screen.findByText('stage build'));
    await screen.findByRole('complementary', { name: 'Details of build' });
    act(() => recorded.slice(4).forEach((e) => push(e)));
    expect(await resultPanel()).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: 'Details of build' })).toBeNull();
  });
});

describe('leftover worktrees in the project\'s Runs group (api.md E13, §27.5)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('the group names its leftovers in one muted line under its runs; opened, the folders, the branches and how to remove them, no buttons; New run has none', async () => {
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    const group = await within(await screen.findByRole('navigation', { name: 'Runs' })).findByRole('region', { name: 'Tako' });
    const panel = group;
    const summary = await within(panel).findByText('2 leftover worktrees');
    const details = summary.closest('details')!;
    expect(within(panel).queryAllByRole('list', { name: /^Leftover/ })).toEqual([]); // closed: no lists of leftovers
    details.open = true;
    fireEvent(details, new Event('toggle'));
    expect(within(details).getByRole('list', { name: 'Leftover folders' }).textContent).toBe('~/.tako/worktrees/-Users-you-dev-Tako/2026-11-20-quick-old-typo');
    expect(within(details).getByRole('list', { name: 'Leftover branches' }).textContent).toBe('tako/2026-11-20-quick-old-typo');
    expect(details.textContent).toContain('Remove with git worktree remove / git branch -D.');
    expect(within(details).queryAllByRole('button')).toEqual([]);

    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const newRun = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(newRun).findByRole('combobox', { name: 'Pipe' });
    expect(within(newRun).queryByText(/leftover/)).toBeNull();
    expect(within(await screen.findByRole('navigation', { name: 'Runs' })).getByRole('region', { name: 'shop' }).textContent).not.toMatch(/leftover/);
  });
});

describe('leftover snapshot pins (api.md §30.3)', () => {
  it('opened, one line counts them; none, no line', () => {
    const { container } = render(<Leftovers count={3} folders={['~/.tako/worktrees/x/r']} branches={['tako/r']} pins={['refs/tako/r/']} />);
    const details = container.querySelector('details')!;
    expect(details.textContent).not.toContain('snapshot');
    details.open = true;
    fireEvent(details, new Event('toggle'));
    expect(within(details).getByText('1 leftover snapshot pin')).toBeTruthy();
    const none = render(<Leftovers count={1} folders={[]} branches={['tako/r']} pins={[]} />).container.querySelector('details')!;
    none.open = true;
    fireEvent(none, new Event('toggle'));
    expect(none.textContent).not.toContain('snapshot');
  });
});

describe('runs without a worktree (before api.md §11, Just Claude, imported)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-readme-typo'));

  it('render as before: no branch, no result, no badge, and E20 is never asked', async () => {
    const { source, checks } = withMerge(OK);
    open(source);
    const header = await runHeader();
    await within(header).findByText('pipeline quick');
    expect(within(header).queryByText(/tako\//)).toBeNull();
    expect(within(header).getByText('main folder')).toBeTruthy();
    expect(within(header).queryByRole('button', { name: /^result/ })).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();
    // Finished in the main tree: in History by itself (api.md §17.1), so it has no row.
    expect(within(header).getByText('in History')).toBeTruthy();
    expect(within(await runRow('quick-worktree')).getByText(RESULT)).toBeTruthy();
    expect(checks).not.toHaveBeenCalled();
  });
});

describe('one working turn per working tree (api.md §11.2)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=bugfix-tkt-1234'));
  afterEach(() => vi.restoreAllMocks());

  /** The recorded runs, with bugfix-tkt-1288 running, in its own worktree or in the main tree. */
  const running = (worktree: boolean): Source => {
    const real = fixtureSource();
    return {
      ...real,
      listRuns: async () => {
        const list = await real.listRuns();
        return {
          ...list,
          runs: list.runs.map((r) => (r.id === 'bugfix-tkt-1288'
            ? { ...r, state: 'running' as const, worktrees: worktree ? [{ project: null, branch: 'tako/bugfix-tkt-1288', state: 'open' as const, files: [] }] : [] }
            : r)),
        };
      },
    };
  };
  const newRun = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    return panel;
  };

  it('a pipeline running in its worktree holds nothing: Just Claude gets no busy line', async () => {
    open(running(true));
    await within(await screen.findByRole('navigation', { name: 'Runs' })).findByText('bugfix-tkt-1288');
    const panel = await newRun();
    expect(within(panel).getByRole('combobox', { name: 'Pipe' })).toHaveProperty('value', 'solo');
    expect(within(panel).queryByRole('alert')).toBeNull();
  });

  it('a run working in the main tree holds Just Claude, not a pipeline, which gets a worktree', async () => {
    open(running(false));
    await within(await screen.findByRole('navigation', { name: 'Runs' })).findByText('bugfix-tkt-1288');
    const panel = await newRun();
    expect(within(panel).getByRole('alert').textContent)
      .toBe("Claude is working in Tako's main folder (bugfix-tkt-1288). Wait for its turn to end, or press Stop.");
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'quick' } });
    expect(within(panel).queryByRole('alert')).toBeNull();
  });

  it('the early busy line follows E15 `tree`, not the template name', async () => {
    const server = serve(running(false));
    const templates = await server.templates('-Users-you-dev-Tako');
    render(<App connectTo={() => Promise.resolve({
      ...server,
      templates: () => Promise.resolve({ ...templates, templates: templates.templates.map((t) => ({ ...t, tree: t.name === 'quick' ? 'main' as const : 'worktree' as const })) }),
    })} />);
    await within(await screen.findByRole('navigation', { name: 'Runs' })).findByText('bugfix-tkt-1288');
    const panel = await newRun();
    expect(within(panel).queryByRole('alert')).toBeNull(); // Just Claude, said here to get a worktree
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'quick' } });
    expect(within(panel).getByRole('alert').textContent).toContain("Claude is working in Tako's main folder (bugfix-tkt-1288).");
  });

  it('the recorded server: a chat working in the main tree refuses a second Just Claude, not a pipeline, which gets a worktree', async () => {
    fixtureReply.ms = 60_000; // Claude's first turn stays working
    try {
      const server = fixtureServer();
      const tako = '-Users-you-dev-Tako';
      const chat = await server.createRun(tako, { template: 'solo', parameters: { task: 'Why does login fail?' }, skipped: [] });
      await expect(server.createRun(tako, { template: 'solo', parameters: { task: 'And this?' }, skipped: [] }))
        .rejects.toMatchObject({ status: 409, run: chat, message: `Claude is working in Tako's main folder (${chat}). Wait for its turn to end, or press Stop.` });
      const id = await server.createRun(tako, { template: 'quick', parameters: { task: 'Fix it', builder: 'claude' }, skipped: [] });
      const events = (await server.runs(tako).loadRun(id)).events;
      expect(events.map((e) => e.type)).toEqual(['run-started', 'worktree-created']);
      expect(events[1]).toMatchObject({ branch: `tako/${id}` });
    } finally {
      fixtureReply.ms = 1500;
    }
  });
});

describe('polish after the UX check', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-worktree'));

  it('the header says where the run works, on one line with the whole text as a tooltip', async () => {
    open(withMerge(OK).source);
    const header = await runHeader();
    await resultPanel();
    fireEvent.keyDown(document, { key: 'Escape' });
    const where = await within(header).findByText('worktree · tako/quick-worktree');
    expect(where.getAttribute('title')).toBe('worktree · tako/quick-worktree');
    expect(within(header).getByText('quick-worktree').getAttribute('title')).toBe('quick-worktree');
  });

  it('a result that needs the user reads like a wait: "! waiting for you · result to merge" loud, in the list and the header', async () => {
    open(withMerge(OK).source);
    const row = await runRow('quick-worktree');
    expect(row.className).toContain('runWaiting');
    const words = within(row).getByText(RESULT);
    expect(words.className).toContain('loud');
    expect(within(words).getByText('waiting for you').tagName).toBe('STRONG');
    const button = within(await runHeader()).getByRole('button', { name: 'waiting for you · result to merge' });
    expect(within(button).getByText(RESULT).className).toContain('loud');
    expect(button.textContent).toBe('! waiting for you · result to merge');
  });

  it('after a merge the deleted branch leaves the header', async () => {
    open(withMerge(OK).source);
    const panel = await resultPanel();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Merge into main' }));
    await within(panel).findByText('Merged into main as 0b6e95d');
    expect(within(await runHeader()).queryByText(/tako\/quick-worktree/)).toBeNull();
  });

  it('after a discard the deleted branch leaves the header', async () => {
    open(withMerge(OK).source);
    const panel = await resultPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Discard' }));
    fireEvent.click(within(within(panel).getByRole('group')).getByRole('button', { name: 'Discard' }));
    await within(panel).findByText('Discarded');
    expect(within(await runHeader()).queryByText(/tako\/quick-worktree/)).toBeNull();
  });

  it('already applied (merged by hand): Clean up in place of Discard, one click, no question, E22 once; the badge goes', async () => {
    const { source, discard } = withMerge({ ...OK, applied: true, can: false });
    open(source);
    const panel = await resultPanel();
    expect(await within(panel).findByText('The change is already in main.')).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Discard' })).toBeNull();
    const clean = within(panel).getByRole('button', { name: 'Clean up' });
    fireEvent.click(clean);
    fireEvent.click(clean);
    expect(within(panel).queryByRole('group')).toBeNull();
    await within(panel).findByText('Discarded');
    expect(discard).toHaveBeenCalledTimes(1);
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    await waitFor(() => expect(within(runs).queryByText('quick-worktree')).toBeNull());
  });

  it('a conflict: "Ask Claude to merge it" starts Just Claude with the task, once, and opens that chat', async () => {
    const { source } = withMerge(CONFLICT);
    const server = serve(source);
    const created: unknown[] = [];
    const createRun = vi.fn((_project: string, body: Parameters<typeof server.createRun>[1]) => {
      created.push(body);
      return Promise.resolve('2026-11-26-solo-cherry-pick');
    });
    render(<App connectTo={() => Promise.resolve({ ...server, createRun })} />);
    const panel = await resultPanel();
    const ask = await within(panel).findByRole('button', { name: 'Ask Claude to merge it' });
    fireEvent.click(ask);
    fireEvent.click(ask);
    await waitFor(() => expect(window.location.search).toContain('run=2026-11-26-solo-cherry-pick'));
    expect(createRun).toHaveBeenCalledTimes(1);
    expect(created[0]).toEqual({
      template: 'solo',
      parameters: { task: 'Cherry-pick tako/quick-worktree onto main and resolve the conflicts in README.md. Never use git merge on that branch: it holds a snapshot of my uncommitted work. Show me the result before committing.' },
      skipped: [],
    });
  });

  it('Ask Claude refused (the main folder is busy): the server\'s words in "main folder" terms, and it can be asked again', async () => {
    const { source } = withMerge(CONFLICT);
    const server = serve(source);
    const createRun = vi.fn(() => Promise.reject(new Refused(409, "Claude is working in Tako's main tree (solo-chat). Wait for its turn to end, or press Stop.", 'solo-chat')));
    render(<App connectTo={() => Promise.resolve({ ...server, createRun })} />);
    const panel = await resultPanel();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Ask Claude to merge it' }));
    expect((await within(panel).findByRole('alert')).textContent).toBe("Claude is working in Tako's main folder (solo-chat). Wait for its turn to end, or press Stop.");
    expect(within(panel).getByRole('button', { name: 'Ask Claude to merge it' })).toHaveProperty('disabled', false);
  });

  it('asks E20 again when another run of the project finishes, not only on focus', async () => {
    const real = fixtureSource();
    let doneNow = false;
    const checks = vi.fn(() => Promise.resolve(DIRTY));
    const source: Source = {
      ...real,
      mergeCheck: checks,
      listRuns: async () => {
        const list = await real.listRuns();
        return { ...list, runs: list.runs.map((r) => (r.id === 'bugfix-tkt-1288' ? { ...r, state: doneNow ? 'finished' as const : 'running' as const } : r)) };
      },
    };
    render(<App connectTo={() => Promise.resolve(serve(source))} pollMs={20} />);
    await resultPanel();
    await waitFor(() => expect(checks).toHaveBeenCalled());
    await elapse(60);
    const before = checks.mock.calls.length;
    doneNow = true;
    await waitFor(() => expect(checks.mock.calls.length).toBe(before + 1));
    await elapse(60);
    expect(checks.mock.calls.length).toBe(before + 1); // the list read again, nothing ended since: no new check
  });

  it('the new-run panel says where the chosen pipe works, from E15 `tree`: in its header, the long words as tooltip', async () => {
    open(withMerge(OK).source);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    const where = () => within(within(panel).getByRole('banner')).getByText(/main folder|own worktree/);
    expect(where().textContent).toBe('· main folder');
    expect(where().getAttribute('title')).toBe('Works in your main folder');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'quick' } });
    expect(where().textContent).toBe('· own worktree');
    expect(where().getAttribute('title')).toBe('Runs in its own worktree; you merge the result');
  });
});

describe('hand edits in the worktree (the PO\'s data-loss blocker)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-worktree'));
  const HAND = 'The worktree has changes you made by hand in: README.md, notes.md. Discard them anyway?';

  /** E22 refuses the first time with the hand-edited files, as the server does without `force`. */
  const guarded = (check: MergeCheck = OK) => {
    const real = fixtureSource();
    const discard = vi.fn((id: string, force?: boolean) => (force
      ? real.discard(id)
      : Promise.reject(new Refused(409, 'The worktree has uncommitted changes.', null, ['README.md', 'notes.md']))));
    return { source: { ...real, mergeCheck: () => Promise.resolve(check), discard }, discard };
  };

  it('Discard refused with dirty_worktree: names the files; Cancel sends nothing more; Discard anyway sends force once', async () => {
    const { source, discard } = guarded();
    open(source);
    const panel = await resultPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Discard' }));
    fireEvent.click(within(within(panel).getByRole('group', { name: 'Discard the result?' })).getByRole('button', { name: 'Discard' }));
    let ask = await within(panel).findByRole('group', { name: 'Discard the hand edits?' });
    expect(ask.textContent).toContain(HAND);
    expect(discard).toHaveBeenCalledTimes(1);
    expect(discard.mock.calls[0][1]).toBeUndefined();
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(within(panel).queryByRole('group')).toBeNull();
    expect(discard).toHaveBeenCalledTimes(1);

    fireEvent.click(within(panel).getByRole('button', { name: 'Discard' }));
    fireEvent.click(within(within(panel).getByRole('group')).getByRole('button', { name: 'Discard' }));
    ask = await within(panel).findByRole('group', { name: 'Discard the hand edits?' });
    const anyway = within(ask).getByRole('button', { name: 'Discard anyway' });
    fireEvent.click(anyway);
    fireEvent.click(anyway);
    await within(panel).findByText('Discarded');
    expect(discard.mock.calls.map((c) => c[1])).toEqual([undefined, undefined, true]);
  });

  it('an end commit that changes nothing: "No changes.", no Merge, never "already in main"; Clean up, one click, E22 once', async () => {
    const { source, checks, discard } = withMerge({ ...OK, applied: true, can: false });
    const empty: Source = {
      ...source,
      loadRun: async (id) => {
        const run = await source.loadRun(id);
        if (id !== 'quick-worktree') return run;
        return { ...run, events: run.events.map((e) => (e.type === 'worktree-committed' ? parseEvent({ ...e.raw, files: [] }) : e)) };
      },
    };
    open(empty);
    const panel = await resultPanel();
    expect(await within(panel).findByText('No changes.')).toBeTruthy();
    expect(within(panel).queryByText(/already in/)).toBeNull();
    expect(within(panel).queryByRole('button', { name: /^Merge/ })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Discard' })).toBeNull();
    const clean = within(panel).getByRole('button', { name: 'Clean up' });
    fireEvent.click(clean);
    fireEvent.click(clean);
    expect(within(panel).queryByRole('group')).toBeNull();
    await waitFor(() => expect(discard).toHaveBeenCalledTimes(1));
    expect(checks).not.toHaveBeenCalled(); // nothing to merge: E20 is not asked
  });

  it('Clean up asks the same before losing hand edits', async () => {
    const { source, discard } = guarded({ ...OK, applied: true, can: false });
    open(source);
    const panel = await resultPanel();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Clean up' }));
    const ask = await within(panel).findByRole('group', { name: 'Discard the hand edits?' });
    expect(ask.textContent).toContain(HAND);
    fireEvent.click(within(ask).getByRole('button', { name: 'Discard anyway' }));
    await within(panel).findByText('Discarded');
    expect(discard.mock.calls.map((c) => c[1])).toEqual([undefined, true]);
  });

  it('a merge that first commits the hand edits: the line says so, and the whole diff is read again', async () => {
    const real = fixtureSource();
    const recorded = (await real.loadRun('quick-worktree')).events;
    const runDiff = vi.fn((id: string) => real.runDiff(id));
    const after = [
      { seq: 9, type: 'worktree-committed', commit: 'd00d5e1', files: ['README.md', 'notes.md'], reason: 'hand edits' },
      { seq: 10, type: 'worktree-merged', into: 'main', onto: 'd41f0c3a', commit: '0b6e95d17c3a' },
      { seq: 11, type: 'worktree-removed' },
    ].map((l) => parseEvent({ time: '2026-11-26T14:20:05+01:00', ...l }));
    let push: ((e: TakoEvent) => void) | null = null;
    const live: Source = {
      ...real,
      runDiff,
      mergeCheck: () => Promise.resolve(OK),
      loadRun: async (id) => ({ ...(await real.loadRun(id)), events: recorded }),
      follow: (_id, _after, onEvent) => {
        push = onEvent;
        return () => {};
      },
      merge: () => Promise.resolve(),
    };
    open(live);
    const panel = await resultPanel();
    await waitFor(() => expect(runDiff).toHaveBeenCalledTimes(1));
    fireEvent.click(await within(panel).findByRole('button', { name: 'Merge into main' }));
    // E21 written: the ended run's stream opens again for its events.
    await waitFor(() => expect(push).not.toBeNull());
    const send = push as unknown as (e: TakoEvent) => void;
    act(() => send(after[0]));
    expect(await within(panel).findByText('Your hand edits were added to the result')).toBeTruthy();
    await waitFor(() => expect(runDiff).toHaveBeenCalledTimes(2));
    expect(within(panel).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['README.md', 'notes.md']);
    act(() => after.slice(1).forEach((e) => send(e)));
    expect(await within(panel).findByText('Merged into main as 0b6e95d')).toBeTruthy();
  });

  it('dirty: "Ask Claude to fix it" starts Just Claude with the task, once, and opens that chat', async () => {
    const server = serve(withMerge(DIRTY).source);
    const createRun = vi.fn((_project: string, _body: Parameters<typeof server.createRun>[1]) => Promise.resolve('2026-11-26-solo-commit-or-set'));
    render(<App connectTo={() => Promise.resolve({ ...server, createRun })} />);
    const panel = await resultPanel();
    const ask = await within(panel).findByRole('button', { name: 'Ask Claude to fix it' });
    fireEvent.click(ask);
    fireEvent.click(ask);
    await waitFor(() => expect(window.location.search).toContain('run=2026-11-26-solo-commit-or-set'));
    expect(createRun).toHaveBeenCalledTimes(1);
    expect(createRun.mock.calls[0][1]).toEqual({
      template: 'solo',
      parameters: { task: 'Commit or set aside my uncommitted changes in README.md, then cherry-pick tako/quick-worktree onto main. Never use git merge on that branch: it holds a snapshot of my uncommitted work. Ask me before committing.' },
      skipped: [],
    });
  });
});

describe('Ask Claude never merges the run branch (it sits on a snapshot of uncommitted work)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-worktree'));

  it.each([
    ['dirty', DIRTY, 'Ask Claude to fix it'],
    ['conflict', CONFLICT, 'Ask Claude to merge it'],
  ] as const)('%s: the task says cherry-pick and "never use git merge"', async (_case, check, label) => {
    const server = serve(withMerge(check).source);
    const createRun = vi.fn((_project: string, _body: Parameters<typeof server.createRun>[1]) => Promise.resolve('2026-11-26-solo-x'));
    render(<App connectTo={() => Promise.resolve({ ...server, createRun })} />);
    fireEvent.click(await within(await resultPanel()).findByRole('button', { name: label }));
    await waitFor(() => expect(createRun).toHaveBeenCalledTimes(1));
    const task = createRun.mock.calls[0][1].parameters.task;
    expect(task.toLowerCase()).toContain('cherry-pick tako/quick-worktree onto main');
    expect(task.toLowerCase()).toContain('never use git merge');
    expect(task).not.toMatch(/\bthen merge\b|merge it\b/);
  });
});
