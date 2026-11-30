// The Changes tab (api.md §29.10): a project's main folder's git, on the recorded answers of web/fixtures/git/.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { GitStatus } from './contract';
import { GitRefused, type GitApi, type Server } from './data';
import { fixtureGit } from './fixtureGit';
import { fixtureServer } from './fixtureSource';
import { GitPanel } from './GitPanel';
import { recordedStatus, recording } from './gitFixtures.test-util';
import { parseGitRefusal } from './parse';

const P = '-Users-you-dev-shop';

function panel(api: GitApi, more: Partial<Parameters<typeof GitPanel>[0]> = {}) {
  const onOpenRun = vi.fn();
  render(
    <GitPanel
      api={api} project={P} label="shop" pollMs={60_000}
      chatName={(_p, id) => id.replace(/^\d{4}-\d{2}-\d{2}-/, '')}
      onOpenRun={onOpenRun} runHref={(p, id) => `?project=${p}&run=${id}`}
      {...more}
    />,
  );
  return { onOpenRun, region: () => screen.findByRole('region', { name: 'Changes · shop' }) };
}
const box = (path: string) => screen.findByRole<HTMLInputElement>('checkbox', { name: `Stage ${path}` });
const row = async (path: string) => (await box(path)).closest('li')!;
const refusedWith = (status: number, error: string, body: object = {}) => new GitRefused(status, error, parseGitRefusal(body));

describe('the Changes tab (api.md §29.10)', () => {
  it('shows the branch against its upstream, the last fetch, each file in words and the last commits', async () => {
    const { region } = panel(fixtureGit(recording()));
    const r = await region();
    expect(within(r).getByText('main')).toBeTruthy();
    expect(within(r).getByText('↑1 ↓0')).toBeTruthy();
    expect(within(r).getByText('1 ahead, 0 behind origin/main')).toBeTruthy();
    expect(within(r).getByText('never fetched')).toBeTruthy();
    expect((await row('docs/new.md')).textContent).toContain('renamed from docs/old.md');
    expect((await row('src/app.ts')).textContent).toContain('modified · partly staged');
    expect((await row('src/cart.ts')).textContent).toContain('new');
    expect((await box('docs/new.md')).checked).toBe(true);
    expect((await box('src/app.ts')).indeterminate).toBe(true);
    expect((await box('src/cart.ts')).checked).toBe(false);
    const log = within(within(r).getByRole('region', { name: 'Last commits' })).getAllByRole('listitem');
    expect(log.map((li) => li.querySelector('code')?.textContent)).toEqual(['31c2301', '5d41753']);
    expect(within(log[0]).getByRole('img', { name: 'not pushed' })).toBeTruthy();
    expect(within(log[1]).queryByRole('img', { name: 'not pushed' })).toBeNull();
  });

  it('says "No upstream" without one', async () => {
    const { region } = panel(fixtureGit(recording({ upstream: null, ahead: null, behind: null })));
    expect(within(await region()).getByText('No upstream')).toBeTruthy();
  });

  it('a tick stages the file in the index (E48) and the answer is shown; a second click unstages it', async () => {
    const git = fixtureGit(recording());
    const stage = vi.spyOn(git, 'stage');
    panel(git);
    fireEvent.click(await box('src/cart.ts'));
    await waitFor(async () => expect((await box('src/cart.ts')).checked).toBe(true));
    expect(stage).toHaveBeenLastCalledWith(P, ['src/cart.ts'], true);
    // A partly staged file: a tick stages the whole file.
    fireEvent.click(await box('src/app.ts'));
    await waitFor(async () => expect((await box('src/app.ts')).checked).toBe(true));
    expect(stage).toHaveBeenLastCalledWith(P, ['src/app.ts'], true);
    fireEvent.click(await box('src/cart.ts'));
    await waitFor(async () => expect((await box('src/cart.ts')).checked).toBe(false));
    expect(stage).toHaveBeenLastCalledWith(P, ['src/cart.ts'], false);
  });

  it('"All" stages every file in one call, and unstages them all when every file is staged', async () => {
    const git = fixtureGit(recording());
    const stage = vi.spyOn(git, 'stage');
    panel(git);
    const all = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Stage all files' });
    expect(all.indeterminate).toBe(true);
    fireEvent.click(all);
    await waitFor(() => expect(all.checked).toBe(true));
    expect(stage).toHaveBeenCalledTimes(1);
    expect(stage).toHaveBeenLastCalledWith(P, ['src/app.ts', 'src/cart.ts'], true);
    expect(all.indeterminate).toBe(false);
    expect((await box('src/cart.ts')).checked).toBe(true);
    fireEvent.click(all);
    await waitFor(() => expect(all.checked).toBe(false));
    expect(stage).toHaveBeenLastCalledWith(P, ['docs/new.md', 'src/app.ts', 'src/cart.ts'], false);
    expect(screen.queryByText(/^Skipped/)).toBeNull();
  });

  it('a click on a file shows its diff; a partly staged one shows "Staged" and "Not staged"', async () => {
    panel(fixtureGit(recording()));
    fireEvent.click(await screen.findByRole('button', { name: 'src/app.ts' }));
    const diff = await screen.findByRole('region', { name: 'Diff of src/app.ts' });
    expect(await within(diff).findByText('Staged')).toBeTruthy();
    expect(within(diff).getByText('Not staged')).toBeTruthy();
    expect(within(diff).getByText('+export const app = 2;')).toBeTruthy();
    expect(within(diff).getByText('+export const app = 3;')).toBeTruthy();
    // No line comments here: nobody to send them to.
    expect(within(diff).queryByRole('button', { name: /^Comment on/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'src/cart.ts' }));
    const cart = await screen.findByRole('region', { name: 'Diff of src/cart.ts' });
    expect(await within(cart).findByText('+export const cart = [];')).toBeTruthy();
    expect(within(cart).queryByText('Staged')).toBeNull();
  });

  it('a diff refused (too large) shows the server\'s words', async () => {
    const git = fixtureGit(recording());
    vi.spyOn(git, 'diff').mockRejectedValue(refusedWith(409, 'The diff of src/cart.ts is larger than 2 MiB. Open it in your editor.'));
    panel(git);
    fireEvent.click(await screen.findByRole('button', { name: 'src/cart.ts' }));
    expect(await screen.findByText('The diff of src/cart.ts is larger than 2 MiB. Open it in your editor.')).toBeTruthy();
  });

  it('Commit is off until something is staged and a message is written; it commits (E49) and shows the answer', async () => {
    const git = fixtureGit(recording());
    const commit = vi.spyOn(git, 'commit');
    const { region } = panel(git);
    const r = await region();
    const button = within(r).getByRole<HTMLButtonElement>('button', { name: 'Commit' });
    expect(button.disabled).toBe(true);
    expect(within(r).getByText('Write a message')).toBeTruthy();
    fireEvent.change(within(r).getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Rename the notes' } });
    expect(button.disabled).toBe(false);
    expect(within(r).queryByText('Write a message')).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Stage docs/new.md' })).toBeNull());
    expect(commit).toHaveBeenCalledWith(P, 'Rename the notes');
    expect((within(r).getByRole('textbox', { name: 'Commit message' }) as HTMLTextAreaElement).value).toBe('');
    const log = within(within(r).getByRole('region', { name: 'Last commits' })).getAllByRole('listitem');
    expect(log[0].textContent).toContain('Rename the notes');
    // Nothing staged now: Commit and Draft are off.
    fireEvent.change(within(r).getByRole('textbox', { name: 'Commit message' }), { target: { value: 'More' } });
    expect(within(r).getByRole<HTMLButtonElement>('button', { name: 'Commit' }).disabled).toBe(true);
    expect(within(r).getByRole<HTMLButtonElement>('button', { name: 'Draft with Claude' }).disabled).toBe(true);
    expect(within(r).getByText('Tick a file to commit')).toBeTruthy();
  });

  it('a hook that says no shows its words in a monospace box under the commit box', async () => {
    const git = fixtureGit(recording());
    vi.spyOn(git, 'commit').mockRejectedValue(refusedWith(409, 'git commit failed (exit 1). The pre-commit hook said:', {
      output: "husky - pre-commit hook exited with code 1\nsrc/app.ts:3:7 'x' is unused",
    }));
    const { region } = panel(git);
    const r = await region();
    fireEvent.change(within(r).getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Fix' } });
    fireEvent.click(within(r).getByRole('button', { name: 'Commit' }));
    const alert = await within(r).findByRole('alert');
    expect(alert.closest('form')).toBeTruthy();
    expect(within(alert).getByText('git commit failed (exit 1). The pre-commit hook said:')).toBeTruthy();
    expect(alert.querySelector('pre')?.textContent).toContain("'x' is unused");
    expect((within(r).getByRole('textbox', { name: 'Commit message' }) as HTMLTextAreaElement).value).toBe('Fix');
  });

  it('Draft with Claude (E53) fills an empty box and shows its cost; over typed text it asks first', async () => {
    const git = fixtureGit(recording({}, { draft: { message: 'Rename the notes', cost: 0.0041, cut: true } }));
    const { region } = panel(git);
    const r = await region();
    expect(within(r).getByText('Haiku, about $0.01')).toBeTruthy();
    const message = within(r).getByRole<HTMLTextAreaElement>('textbox', { name: 'Commit message' });
    fireEvent.click(within(r).getByRole('button', { name: 'Draft with Claude' }));
    await waitFor(() => expect(message.value).toBe('Rename the notes'));
    expect(within(r).getByText('drafted for $0.004 · diff cut to 40 KB')).toBeTruthy();

    fireEvent.change(message, { target: { value: 'My own words' } });
    fireEvent.click(within(r).getByRole('button', { name: 'Draft with Claude' }));
    expect(await within(r).findByText(/Replace your message\?/)).toBeTruthy();
    expect(message.value).toBe('My own words');
    fireEvent.click(within(r).getByRole('button', { name: 'Keep mine' }));
    expect(message.value).toBe('My own words');
    fireEvent.click(within(r).getByRole('button', { name: 'Draft with Claude' }));
    fireEvent.click(await within(r).findByRole('button', { name: 'Replace' }));
    expect(message.value).toBe('Rename the notes');
  });

  it('Fetch (E50) shows the new fetch time; a manual fetch clears the quiet line', async () => {
    const onFetched = vi.fn();
    const { region } = panel(fixtureGit(recording()), { fetchFailed: 'Fetch failed at 09:12: fatal: unable to access', onFetched });
    const r = await region();
    expect(within(r).getByText('Fetch failed at 09:12: fatal: unable to access')).toBeTruthy();
    fireEvent.click(within(r).getByRole('button', { name: 'Fetch' }));
    expect(await within(r).findByText('fetched just now')).toBeTruthy();
    expect(onFetched).toHaveBeenCalled();
  });

  it('Pull (E51) fast-forwards; a diverged branch gets a plain message, no git box', async () => {
    const { region } = panel(fixtureGit(recording({ ahead: 0, behind: 2 })));
    const r = await region();
    fireEvent.click(within(r).getByRole('button', { name: 'Pull' }));
    expect(await within(r).findByText('↑0 ↓0')).toBeTruthy();
  });

  it('a diverged pull says so plainly', async () => {
    const { region } = panel(fixtureGit(recording({ ahead: 1, behind: 2 })));
    const r = await region();
    fireEvent.click(within(r).getByRole('button', { name: 'Pull' }));
    const alert = await within(r).findByRole('alert');
    expect(alert.textContent).toBe('Your branch and origin/main have both moved (1 ahead, 2 behind). Tako pulls only fast-forward. Ask Claude to rebase or merge it.');
    expect(alert.querySelector('pre')).toBeNull();
  });

  it('Push (E52) refused at the login shows git\'s words and how to fix it', async () => {
    const { region } = panel(fixtureGit(recording()));
    const r = await region();
    fireEvent.click(within(r).getByRole('button', { name: 'Push' }));
    const alert = await within(r).findByRole('alert');
    expect(alert.textContent).toContain('Push from a terminal once, or load your key into ssh-agent (ssh-add).');
    expect(alert.querySelector('pre')?.textContent).toContain('git@github.com: Permission denied (publickey).');
  });

  it('Push sends the commits: none left unpushed', async () => {
    const { region } = panel(fixtureGit(recording({}, { pushRefused: null })));
    const r = await region();
    fireEvent.click(within(r).getByRole('button', { name: 'Push' }));
    await waitFor(() => expect(within(r).queryByRole('img', { name: 'not pushed' })).toBeNull());
  });

  it('another panel action running: the 409 shows as it is, and only one action runs at a time', async () => {
    const git = fixtureGit(recording());
    let finish: (s: GitStatus) => void = () => {};
    vi.spyOn(git, 'fetch').mockImplementation(() => new Promise((ok) => (finish = ok)));
    vi.spyOn(git, 'pull').mockRejectedValue(refusedWith(409, 'A git push is running in shop. Wait for it to end.', { git_action: 'push' }));
    const { region } = panel(git);
    const r = await region();
    fireEvent.click(within(r).getByRole('button', { name: 'Fetch' }));
    expect(within(r).getByRole<HTMLButtonElement>('button', { name: 'Pull' }).disabled).toBe(true);
    expect((await box('src/cart.ts')).disabled).toBe(true);
    await act(async () => finish(recordedStatus()));
    fireEvent.click(within(r).getByRole('button', { name: 'Pull' }));
    expect((await within(r).findByRole('alert')).textContent).toBe('A git push is running in shop. Wait for it to end.');
  });

  it('not a git repository: the server\'s words instead of the panel', async () => {
    const git = fixtureGit(recording());
    vi.spyOn(git, 'status').mockRejectedValue(refusedWith(409, '/Users/you/dev/shop is not a git repository any more.'));
    const { region } = panel(git);
    expect((await within(await region()).findByRole('alert')).textContent).toBe('/Users/you/dev/shop is not a git repository any more.');
  });

  it('reads E46 again on window focus and on its timer while the page is visible', async () => {
    const git = fixtureGit(recording());
    const status = vi.spyOn(git, 'status');
    panel(git, { pollMs: 30 });
    await box('src/cart.ts');
    const before = status.mock.calls.length;
    await waitFor(() => expect(status.mock.calls.length).toBeGreaterThan(before + 1));
    const now = status.mock.calls.length;
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(status.mock.calls.length).toBeGreaterThan(now);
  });
});

describe('answers in order, actions once (api.md §29.1 "a POST answers with the fresh E46 body")', () => {
  it('a read asked while a tick ran, answered first, never hides the tick\'s answer', async () => {
    const git = fixtureGit(recording());
    let finish: (s: GitStatus) => void = () => {};
    vi.spyOn(git, 'stage').mockImplementation(() => new Promise((ok) => (finish = ok)));
    panel(git);
    fireEvent.click(await box('src/cart.ts'));
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    const before = recordedStatus();
    await act(async () => finish({ ...before, files: before.files.map((f) => (f.path === 'src/cart.ts' ? { ...f, index: 'added', tree: null } : f)) }));
    expect((await box('src/cart.ts')).checked).toBe(true);
  });

  it('a background fetch answered before the tab opened never replaces the status read on open', async () => {
    const old = { ...recordedStatus(), branch: 'old-branch' };
    const { region } = panel(fixtureGit(recording()), { fresh: { status: old, n: 3 } });
    const r = await region();
    await waitFor(() => expect(within(r).getByText('main')).toBeTruthy());
    expect(within(r).queryByText('old-branch')).toBeNull();
  });

  it('a refused tick reads the status again, so the file Claude began changing shows it', async () => {
    const git = fixtureGit(recording());
    const status = vi.spyOn(git, 'status');
    vi.spyOn(git, 'stage').mockRejectedValue(refusedWith(409, 'Claude is changing src/cart.ts. Tick it when its turn ends.', { changing: ['src/cart.ts'] }));
    panel(git);
    fireEvent.click(await box('src/cart.ts'));
    await screen.findByText('Claude is changing src/cart.ts. Tick it when its turn ends.');
    expect(status).toHaveBeenCalledTimes(2);
  });

  it('a double click on Commit or Push sends once', async () => {
    const git = fixtureGit(recording({}, { pushRefused: null }));
    const commit = vi.spyOn(git, 'commit');
    const push = vi.spyOn(git, 'push');
    const { region } = panel(git);
    const r = await region();
    fireEvent.change(within(r).getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Rename the notes' } });
    const button = within(r).getByRole('button', { name: 'Commit' });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.submit(button.closest('form')!);
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Stage docs/new.md' })).toBeNull());
    expect(commit).toHaveBeenCalledTimes(1);
    const pushButton = within(r).getByRole('button', { name: 'Push' });
    fireEvent.click(pushButton);
    fireEvent.click(pushButton);
    await waitFor(() => expect(within(r).getByRole<HTMLButtonElement>('button', { name: 'Push' }).disabled).toBe(false));
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('words typed while Commit ran are kept after it', async () => {
    const git = fixtureGit(recording());
    const real = git.commit.bind(git);
    let go: () => void = () => {};
    vi.spyOn(git, 'commit').mockImplementation((p, m) => new Promise((ok) => (go = () => ok(real(p, m)))));
    const { region } = panel(git);
    const r = await region();
    const message = within(r).getByRole<HTMLTextAreaElement>('textbox', { name: 'Commit message' });
    fireEvent.change(message, { target: { value: 'Rename the notes' } });
    fireEvent.click(within(r).getByRole('button', { name: 'Commit' }));
    fireEvent.change(message, { target: { value: 'Next: the cart' } });
    await act(async () => go());
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Stage docs/new.md' })).toBeNull());
    expect(message.value).toBe('Next: the cart');
  });
});

describe('Ask Claude under a git failure (api.md §29.10)', () => {
  it('under git\'s words, it asks Just Claude with the command and its output', async () => {
    const git = fixtureGit(recording());
    const output = "husky - pre-commit hook exited with code 1\nsrc/app.ts:3:7 'x' is unused";
    vi.spyOn(git, 'commit').mockRejectedValue(refusedWith(409, 'git commit failed (exit 1). The pre-commit hook said:', { output }));
    const onAskClaude = vi.fn(() => Promise.resolve());
    const { region } = panel(git, { onAskClaude });
    const r = await region();
    fireEvent.change(within(r).getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Fix' } });
    fireEvent.click(within(r).getByRole('button', { name: 'Commit' }));
    fireEvent.click(await within(r).findByRole('button', { name: 'Ask Claude' }));
    expect(onAskClaude).toHaveBeenCalledWith(
      `This git command failed in this folder: git commit. Output: ${output}. Find out why and tell me how to fix it. Do not commit, push or change history without asking me.`,
    );
  });

  it('a diverged pull asks to bring the branch up to date, never force-pushing', async () => {
    const onAskClaude = vi.fn(() => Promise.resolve());
    const { region } = panel(fixtureGit(recording({ ahead: 1, behind: 2 })), { onAskClaude });
    const r = await region();
    fireEvent.click(within(r).getByRole('button', { name: 'Pull' }));
    fireEvent.click(await within(r).findByRole('button', { name: 'Ask Claude' }));
    expect(onAskClaude).toHaveBeenCalledWith('Bring main up to date with origin/main. Never force-push. Show me the plan before you change history.');
  });

  it('a push refused at the login names git push; a refusal without git\'s words has no Ask Claude', async () => {
    const onAskClaude = vi.fn(() => Promise.reject(new Error("Claude is working in this project's main folder.")));
    const git = fixtureGit(recording());
    vi.spyOn(git, 'fetch').mockRejectedValue(refusedWith(409, 'A git push is running in shop.', { git_action: 'push' }));
    const { region } = panel(git, { onAskClaude });
    const r = await region();
    fireEvent.click(within(r).getByRole('button', { name: 'Fetch' }));
    expect((await within(r).findByRole('alert')).textContent).toBe('A git push is running in shop.');
    expect(within(r).queryByRole('button', { name: 'Ask Claude' })).toBeNull();
    fireEvent.click(within(r).getByRole('button', { name: 'Push' }));
    fireEvent.click(await within(r).findByRole('button', { name: 'Ask Claude' }));
    expect(onAskClaude).toHaveBeenCalledWith(expect.stringMatching(/^This git command failed in this folder: git push\. Output: git@github\.com: Permission denied/));
    // Refused (the main folder busy): its words under the button.
    expect(await within(r).findByText("Claude is working in this project's main folder.")).toBeTruthy();
  });
});

describe('a long list (api.md §29.4)', () => {
  it('says when only the first 2000 files are listed', async () => {
    const { region } = panel(fixtureGit(recording({ truncated: true })));
    expect(within(await region()).getByText('Showing the first 2000 changed files.')).toBeTruthy();
  });

  it('says nothing when the list is whole', async () => {
    const { region } = panel(fixtureGit(recording()));
    expect(within(await region()).queryByText(/Showing the first/)).toBeNull();
  });
});

describe('while Claude works in the main folder (api.md §29.3)', () => {
  const turn = () => fixtureGit(recording({}, { start: () => recordedStatus('status-turn.json') }));

  it('a warning names the chat with a link; a file Claude is changing cannot be ticked', async () => {
    const { region, onOpenRun } = panel(turn());
    const r = await region();
    const note = within(r).getByText(/Claude is working in this folder/);
    expect(note.textContent).toBe('◐ Claude is working in this folder (chat solo-fix-cart). Files it is changing wait for its turn to end. Pull waits too.');
    fireEvent.click(within(note).getByRole('link', { name: 'solo-fix-cart' }));
    expect(onOpenRun).toHaveBeenCalledWith('-Users-you-dev-shop', '2026-11-29-solo-fix-cart');
    expect((await row('src/cart.ts')).textContent).toContain('Claude is changing this');
    expect((await box('src/cart.ts')).disabled).toBe(true);
    expect((await box('src/app.ts')).disabled).toBe(false);
    expect((await row('src/app.ts')).textContent).not.toContain('Claude is changing this');
  });

  it('Pull is off for the turn, the "Claude is working" line its reason; no refusal shows', async () => {
    const git = turn();
    const pull = vi.spyOn(git, 'pull');
    const { region } = panel(git);
    const r = await region();
    const button = within(r).getByRole<HTMLButtonElement>('button', { name: 'Pull' });
    expect(button.disabled).toBe(true);
    expect(document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent).toContain('Pull waits too.');
    fireEvent.click(button);
    expect(pull).not.toHaveBeenCalled();
    expect(within(r).queryByRole('alert')).toBeNull();
    expect(within(r).getByRole<HTMLButtonElement>('button', { name: 'Push' }).disabled).toBe(false);
  });

  it('"All" skips the files Claude is changing and says how many', async () => {
    const git = turn();
    const stage = vi.spyOn(git, 'stage');
    const { region } = panel(git);
    const all = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Stage all files' });
    fireEvent.click(all);
    expect(await within(await region()).findByText('Skipped 1 file Claude is changing.')).toBeTruthy();
    expect(stage).toHaveBeenCalledWith(P, ['src/app.ts'], true);
    expect((await box('src/cart.ts')).checked).toBe(false);
    expect(all.indeterminate).toBe(true);
  });

  it('"Claude is changing this" carries the running sign', async () => {
    panel(turn());
    expect((await row('src/cart.ts')).querySelector('[aria-hidden="true"]')?.textContent).toBe('◐');
  });

  it('a stage refused because Claude began changing the file shows the server\'s words', async () => {
    const git = turn();
    vi.spyOn(git, 'stage').mockRejectedValue(refusedWith(409, 'Claude is changing src/app.ts. Tick it when its turn ends.', { changing: ['src/app.ts'] }));
    const { region } = panel(git);
    fireEvent.click(await box('src/app.ts'));
    const alert = await within(await region()).findByRole('alert');
    expect(alert.textContent).toBe('Claude is changing src/app.ts. Tick it when its turn ends.');
  });
});

describe('Changes on the group head, as a tab (api.md §29.10)', () => {
  const TAKO = '-Users-you-dev-Tako';
  let visibility: DocumentVisibilityState = 'visible';
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const app = (server: Server = fixtureServer(), gitFetchMs?: number) =>
    render(<App connectTo={() => Promise.resolve(server)} gitPollMs={60_000} gitFetchMs={gitFetchMs} />);

  it('opens "Changes · Tako" once per project, named in the URL', async () => {
    app();
    const nav = await screen.findByRole('navigation', { name: 'Runs' });
    const tako = await within(nav).findByRole('region', { name: 'Tako' });
    fireEvent.click(within(tako).getByRole('button', { name: 'Open Changes for Tako' }));
    expect(await screen.findByRole('region', { name: 'Changes · Tako' })).toBeTruthy();
    const tabs = screen.getByRole('tablist', { name: 'Open tabs' });
    expect(within(tabs).getByRole('tab', { name: 'Tako · Changes' }).textContent).toContain('Changes · Tako');
    expect(new URLSearchParams(window.location.search).get('changes')).toBe('1');
    fireEvent.click(within(tako).getByRole('button', { name: 'Open Changes for Tako' }));
    expect(within(tabs).getAllByRole('tab', { name: /Changes/ })).toHaveLength(1);
    fireEvent.click(within(tabs).getByRole('button', { name: 'Close Changes · Tako' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Changes · Tako' })).toBeNull());
  });

  it('Ask Claude starts Just Claude (E11, solo) in that project and opens it as a tab', async () => {
    const real = fixtureServer();
    const createRun = vi.fn(real.createRun);
    window.history.replaceState(null, '', `/?project=${TAKO}&changes=1`);
    app({ ...real, createRun });
    const r = await screen.findByRole('region', { name: 'Changes · Tako' });
    fireEvent.click(await within(r).findByRole('button', { name: 'Push' }));
    fireEvent.click(await within(r).findByRole('button', { name: 'Ask Claude' }));
    await waitFor(() => expect(createRun).toHaveBeenCalled());
    const [p, body] = createRun.mock.calls[0];
    expect(p).toBe(TAKO);
    expect(body).toMatchObject({ template: 'solo', skipped: [], parameters: { task: expect.stringContaining('This git command failed in this folder: git push.') } });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Changes · Tako' })).toBeNull());
    expect(new URLSearchParams(window.location.search).get('run')).toBe(await createRun.mock.results[0].value);
  });

  it('the typed message and a waiting draft survive a tab switch and a closed tab; a commit of that message clears them', async () => {
    app();
    const nav = await screen.findByRole('navigation', { name: 'Runs' });
    const openChanges = async () => fireEvent.click(within(await within(nav).findByRole('region', { name: 'Tako' })).getByRole('button', { name: 'Open Changes for Tako' }));
    const message = async () => within(await screen.findByRole('region', { name: 'Changes · Tako' })).findByRole<HTMLTextAreaElement>('textbox', { name: 'Commit message' });
    await openChanges();
    fireEvent.change(await message(), { target: { value: 'My words' } });
    const r = await screen.findByRole('region', { name: 'Changes · Tako' });
    fireEvent.click(within(r).getByRole('button', { name: 'Draft with Claude' }));
    expect(await within(r).findByText(/Replace your message\?/)).toBeTruthy();

    // Another tab, then back.
    fireEvent.click(within(await within(nav).findByRole('region', { name: 'shop' })).getByRole('button', { name: 'Open Changes for shop' }));
    expect((await within(await screen.findByRole('region', { name: 'Changes · shop' })).findByRole<HTMLTextAreaElement>('textbox', { name: 'Commit message' })).value).toBe('');
    await openChanges();
    expect((await message()).value).toBe('My words');
    // Closed and opened again.
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Open tabs' })).getByRole('button', { name: 'Close Changes · Tako' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Changes · Tako' })).toBeNull());
    await openChanges();
    expect((await message()).value).toBe('My words');
    const again = await screen.findByRole('region', { name: 'Changes · Tako' });
    expect(within(again).getByText('drafted for $0.004')).toBeTruthy();
    fireEvent.click(within(again).getByRole('button', { name: 'Replace' }));
    expect((await message()).value).toBe('Fix the reminder mail sent twice\n\nRun the job on one node only.');

    fireEvent.click(within(again).getByRole('button', { name: 'Commit' }));
    await waitFor(async () => expect((await message()).value).toBe(''));
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Open tabs' })).getByRole('button', { name: 'Close Changes · Tako' }));
    await openChanges();
    expect((await message()).value).toBe('');
    expect(within(await screen.findByRole('region', { name: 'Changes · Tako' })).getByText('Haiku, about $0.01')).toBeTruthy();
  });

  it('a closed tab drops its "Fetch failed" line: reopened, it does not come back', async () => {
    const real = fixtureServer();
    const fetch = vi.fn((): Promise<GitStatus> => Promise.reject(refusedWith(409, 'git fetch failed (exit 128).', { output: 'fatal: unable to access' })));
    const server: Server = { ...real, git: { ...real.git, fetch } };
    window.history.replaceState(null, '', `/?project=${TAKO}&changes=1`);
    app(server, 40);
    const r = await screen.findByRole('region', { name: 'Changes · Tako' });
    expect(await within(r).findByText(/^Fetch failed at/)).toBeTruthy();
    fetch.mockImplementation(() => new Promise(() => {})); // no answer from now on
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Open tabs' })).getByRole('button', { name: 'Close Changes · Tako' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Changes · Tako' })).toBeNull());
    const nav = await screen.findByRole('navigation', { name: 'Runs' });
    fireEvent.click(within(await within(nav).findByRole('region', { name: 'Tako' })).getByRole('button', { name: 'Open Changes for Tako' }));
    const again = await screen.findByRole('region', { name: 'Changes · Tako' });
    await within(again).findByRole('button', { name: 'Fetch' });
    expect(within(again).queryByText(/^Fetch failed at/)).toBeNull();
  });

  it('a link with ?changes=1 opens the tab', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&changes=1`);
    app();
    expect(await screen.findByRole('region', { name: 'Changes · Tako' })).toBeTruthy();
  });

  it('fetches in the background while visible; a failure is one quiet line, a busy panel skips the tick', async () => {
    const real = fixtureServer();
    const fetch = vi.fn(real.git.fetch);
    const server: Server = { ...real, git: { ...real.git, fetch } };
    window.history.replaceState(null, '', `/?project=${TAKO}&changes=1`);
    app(server, 40);
    const r = await screen.findByRole('region', { name: 'Changes · Tako' });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(TAKO));

    fetch.mockRejectedValue(refusedWith(409, 'git fetch failed (exit 128).', { output: 'fatal: unable to access the remote\nmore' }));
    expect(await within(r).findByText(/^Fetch failed at \d\d:\d\d: fatal: unable to access the remote$/)).toBeTruthy();
    expect(within(r).queryByRole('alert')).toBeNull();

    fetch.mockClear();
    visibility = 'hidden';
    await new Promise((ok) => setTimeout(ok, 150));
    expect(fetch).not.toHaveBeenCalled();
    visibility = 'visible';

    fetch.mockRejectedValue(refusedWith(409, 'A git commit is running in Tako.', { git_action: 'commit' }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(within(r).queryByText('A git commit is running in Tako.')).toBeNull();
    expect(within(r).getByText(/^Fetch failed at/)).toBeTruthy();

    fetch.mockImplementation(real.git.fetch);
    await waitFor(() => expect(within(r).queryByText(/^Fetch failed at/)).toBeNull());
    expect(within(r).getByText('fetched just now')).toBeTruthy();
  });
});
