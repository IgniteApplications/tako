// Rules (api.md §40.7) on the recorded server: one click from a chat's header to what it is under, Enforced first, the
// honest caveats, the switches for new runs (E67), and New run's two lines with "All rules…".
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { RulesBody } from './contract';
import type { Server } from './data';
import { fixtureServer } from './fixtureSource';
import { FIRST_PROJECT } from './fixtures.test-util';
import { RULES_TOP_LINE } from './rules';
import { COAUTHOR_CAVEAT, fixturePerl } from './fixtureRules';
import { RulesPanel } from './RulesPanel';
import { ParseError } from './parse';
import { Refused, type RulesApi } from './data';

/** The recorded server with every E67 body noted. */
function recording() {
  const real = fixtureServer();
  const sets: RulesBody[] = [];
  const set = (body: RulesBody) => {
    sets.push(body);
    return real.rules.set(body);
  };
  const server: Server = { ...real, rules: { read: real.rules.read, set } };
  return { server, sets };
}
const open = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} />);
const runHeader = () => screen.findByRole('button', { name: 'Rules' });
/** A switch's box under New runs, and the words of its line: who, the muted source, "Use mine". */
const box = (group: HTMLElement, who: string) => within(group).getByRole<HTMLInputElement>('switch', { name: who });
const lineOf = (el: HTMLElement) => el.closest('label')?.parentElement?.textContent?.replace(/\s+/g, ' ').trim();
// A busy machine can take more than findBy's 1 s to open the panel (a CI-speed flake, seen once under TZ=UTC).
const rulesPanel = (name: string) => screen.findByRole('complementary', { name }, { timeout: 5000 });
/** The visible text of each row of a group, in order. */
const rowsOf = (panel: HTMLElement, group: string) =>
  within(within(panel).getByRole('region', { name: group })).getAllByRole('listitem').map((li) => li.textContent ?? '');

describe('the Rules panel of a chat', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('opens in one click from the header, beside the chat, Enforced rows first, each labelled, with the caveats', async () => {
    open(recording().server);
    await screen.findByRole('textbox', { name: 'Your message' });
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of solo-chat');
    // The chat stays open next to it.
    expect(screen.getByRole('textbox', { name: 'Your message' })).toBeTruthy();
    expect(within(panel).getByText(RULES_TOP_LINE)).toBeTruthy();
    await within(panel).findByRole('region', { name: 'Enforced' });
    const groups = within(panel).getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(groups.indexOf('Enforced')).toBeLessThan(groups.indexOf('Advice only'));
    // The heading says whose rules these are; the switches lead their groups, worded by their outcome.
    expect(within(panel).getByRole('heading', { name: 'This chat keeps the rules it started with' })).toBeTruthy();
    const enforced = rowsOf(panel, 'Enforced');
    expect(enforced[0]).toBe('Commits ask first: yesIt sees the command, not what a script runsdefault');
    expect(enforced.some((t) => t.includes('Tako switch') || t.includes("enforced by Tako's hook"))).toBe(false);
    // The co-author line blocks nothing: advice, with the honest caveat; its source as the project sees it.
    const advice = rowsOf(panel, 'Advice only');
    expect(advice[0]).toBe(`Co-author line: removed${COAUTHOR_CAVEAT}set for Tako`);
    expect(enforced.some((t) => t.includes('Co-author'))).toBe(false);
    expect(enforced.find((t) => t.startsWith('Setting: attribution'))).toContain('Overridden by Tako: no co-author line');
    expect(enforced.find((t) => t.startsWith('Hook: PreToolUse'))).toContain('changed since start');
    expect(enforced.find((t) => t.startsWith('Permission allow: Bash(git:*)'))).toContain("Tako's hook still asks before a commit");
    // A label that repeats the text is left out.
    expect(enforced.find((t) => t.includes('Permission mode'))).toMatch(/^Permission mode: manual/);
    expect(advice[1]).toMatch(/^Instructions file: CLAUDE\.md.*in work · CLAUDE\.md$/);
    expect(rowsOf(panel, 'Not in force')[0]).toContain('~/.claude/settings.json');
    // The chat's first message had a <boundaries> section: its three lines, last under Advice only, source muted.
    const advicePart = within(panel).getByRole('region', { name: 'Advice only' });
    const bounds = within(within(advicePart).getByRole('region', { name: 'Boundaries in your prompt' })).getAllByRole('listitem');
    expect(bounds.map((li) => li.textContent)).toEqual([
      'Never touch the real Tako on port 8256.in work · First message',
      'Do not commit.in work · First message',
      'Touch no file under lib/, bin/ or t/.in work · First message',
    ]);
    expect(advice.slice(-3)).toEqual(bounds.map((li) => li.textContent));
  });

  it('Escape closes it, the chat stays; Rules again opens it', async () => {
    open(recording().server);
    await screen.findByRole('textbox', { name: 'Your message' });
    fireEvent.click(await runHeader());
    await rulesPanel('Rules of solo-chat');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Rules of solo-chat' })).toBeNull());
    expect(screen.getByRole('textbox', { name: 'Your message' })).toBeTruthy();
  });

  it('New runs: the action in the legend, For me and For Tako with their source; a box sends E67, Use mine removes the project key', async () => {
    const { server, sets } = recording();
    open(server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of solo-chat');
    // The legend says what a ticked box does; the boxes say only whose, the source muted beside them.
    const guard = await within(panel).findByRole('group', { name: 'Ask before commits' });
    expect(within(panel).getByRole('heading', { name: 'New runs' })).toBeTruthy();
    expect([box(guard, 'For me').checked, lineOf(box(guard, 'For me'))]).toEqual([true, 'For me default']);
    expect([box(guard, 'For Tako').checked, lineOf(box(guard, 'For Tako'))]).toEqual([true, 'For Tako default Use mine']);
    fireEvent.click(box(guard, 'For me'));
    await waitFor(() => expect(box(guard, 'For me').checked).toBe(false));
    expect(sets).toEqual([{ scope: 'mine', commit_guard: false }]);
    expect(lineOf(box(guard, 'For me'))).toBe('For me set by you');
    // One name per source everywhere: the project follows yours, "set by you".
    expect([box(guard, 'For Tako').checked, lineOf(box(guard, 'For Tako'))]).toEqual([false, 'For Tako set by you Use mine']);

    const coauthor = within(panel).getByRole('group', { name: 'Remove co-author line' });
    expect([box(coauthor, 'For Tako').checked, lineOf(box(coauthor, 'For Tako'))]).toEqual([true, 'For Tako set for Tako Use mine']);
    fireEvent.click(within(coauthor).getByRole('button', { name: 'Use mine for Tako: Remove co-author line' }));
    await waitFor(() => expect(lineOf(box(coauthor, 'For Tako'))).toBe('For Tako default Use mine'));
    expect(sets[1]).toEqual({ scope: 'project', project: FIRST_PROJECT, no_coauthor: null });
    expect(within(coauthor).getByRole<HTMLButtonElement>('button', { name: /^Use mine/ }).disabled).toBe(true);
    // The run keeps what it started with.
    expect(rowsOf(panel, 'Enforced')[0]).toContain('Commits ask first: yes');
    expect(rowsOf(panel, 'Advice only')[0]).toContain('Co-author line: removed');
  });
});

describe('runs with other rules', () => {
  it('a run with the guard switched off says commits go through', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1234');
    open(recording().server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of bugfix-tkt-1234');
    // Its group, text and caveat are the server's.
    await within(panel).findByRole('region', { name: 'Advice only' });
    expect(rowsOf(panel, 'Advice only')[0]).toBe('Commits ask first: no.claude/settings.local.json allows Bash(git:*): commits go throughset by you');
    expect(within(panel).getByRole('heading', { name: 'This run keeps the rules it started with' })).toBeTruthy();
  });

  it('a run started without perl: the guard is Advice only, "no", with why; never Enforced', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-rerun');
    open(recording().server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of bugfix-rerun');
    await within(panel).findByRole('region', { name: 'Advice only' });
    expect(rowsOf(panel, 'Advice only')[0]).toBe('Commits ask first: noperl not found: the guard cannot rundefault');
    expect(rowsOf(panel, 'Enforced').some((t) => t.includes('Commits ask first'))).toBe(false);
    expect(rowsOf(panel, 'Enforced').find((t) => t.startsWith('Permission allow'))).not.toContain("Tako's hook still asks");
  });

  it('a run from before rules says so', async () => {
    window.history.replaceState(null, '', '/?run=2026-11-24-rate-limiter-imported');
    open(recording().server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of 2026-11-24-rate-limiter-imported');
    expect(await within(panel).findByRole('heading', { name: 'Not recorded: this run started before rules were recorded' })).toBeTruthy();
    expect(within(panel).queryByText(/keeps the rules/)).toBeNull();
  });
});

describe("New run's Options", () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('the two switches with where each comes from; All rules… opens the panel, closing it brings New run back', async () => {
    open(recording().server);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const newRun = await screen.findByRole('complementary', { name: 'New run in Tako' });
    const lines = within(newRun).getByRole('region', { name: 'Rules' });
    await within(lines).findByText('Co-author line: removed, set for Tako');
    expect(within(lines).getByText('Commits ask first: yes, default')).toBeTruthy();
    fireEvent.click(within(lines).getByRole('button', { name: 'All rules…' }));
    const panel = await rulesPanel('Rules for new runs in Tako');
    expect(screen.queryByRole('complementary', { name: 'New run in Tako' })).toBeNull();
    await within(panel).findByRole('region', { name: 'Enforced' });
    // Set off for Tako here; New run's line follows.
    expect(within(panel).getByRole('heading', { name: 'A new run in Tako gets these rules' })).toBeTruthy();
    const coauthor = within(panel).getByRole('group', { name: 'Remove co-author line' });
    fireEvent.click(box(coauthor, 'For Tako'));
    await waitFor(() => expect(box(coauthor, 'For Tako').checked).toBe(false));
    // The rows above follow, as E66 words them: no row still says the line is removed.
    await waitFor(() => expect(rowsOf(panel, 'Advice only')[0]).toBe('Co-author line: Claude adds itset for Tako'));
    expect(rowsOf(panel, 'Enforced').some((t) => t.includes('Co-author line'))).toBe(false);
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    const back = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(back).findByText('Co-author line: Claude adds it, set for Tako');
  });

  it("without perl New run says commits do not ask, and why: E66's row, not the switch's on", async () => {
    fixturePerl.found = false;
    try {
      open(recording().server);
      fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
      const newRun = await screen.findByRole('complementary', { name: 'New run in Tako' });
      const lines = within(newRun).getByRole('region', { name: 'Rules' });
      await within(lines).findByText('Commits ask first: no, default');
      expect(within(lines).getByText('perl not found: the guard cannot run')).toBeTruthy();
      expect(within(lines).queryByText(/Commits ask first: yes/)).toBeNull();
    } finally {
      fixturePerl.found = true;
    }
  });
});

describe('the panel when the server says no', () => {
  const panelWith = (api: RulesApi, run: string | null = 'r1') =>
    render(<RulesPanel api={api} project={FIRST_PROJECT} projectName="Tako" run={run} onClose={() => {}} />);

  it('an E66 answer that does not parse is said, not read forever', async () => {
    const real = fixtureServer().rules;
    panelWith({ ...real, read: (p, r) => (r === null ? real.read(p, r) : Promise.reject(new ParseError('rules response.rules[0].force: one of enforced, advice'))) });
    expect((await screen.findByRole('alert')).textContent).toContain('rules response.rules[0].force');
    expect(screen.queryByText('Reading the rules…')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Enforced' })).toBeNull();
  });

  it("an E67 refusal shows the server's words, the switch stays as E66 said, and it can be tried again", async () => {
    const real = fixtureServer().rules;
    const words = 'Rules take no_coauthor and commit_guard: true, false, or null to remove.';
    panelWith({ read: real.read, set: () => Promise.reject(new Refused(400, words)) }, 'solo-chat');
    const guard = await screen.findByRole('group', { name: 'Ask before commits' });
    const mine = box(guard, 'For me');
    fireEvent.click(mine);
    expect((await screen.findByRole('alert')).textContent).toBe(words);
    expect(box(guard, 'For me').checked).toBe(true);
    expect(box(guard, 'For me').disabled).toBe(false);
  });
});
