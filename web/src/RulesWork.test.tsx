// Rules (api.md §40.7) on the recorded server: one click from a chat's header to what it is under, Enforced first, the
// honest caveats, the switches for new runs (E67), and New run's two lines with "All rules…".
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { MustBody, MustSuggest, RuleRow, RulesBody } from './contract';
import type { Server } from './data';
import { fixtureServer } from './fixtureSource';
import { FIRST_PROJECT } from './fixtures.test-util';
import { DUPLICATE, FORCE_WORDS, REMOVE_QUESTION, RULES_TOP_LINE, mustStatus } from './rules';
import guardOffText from '../fixtures/rules/guard-off.json?raw';
import runText from '../fixtures/rules/run.json?raw';
import perlText from '../fixtures/rules/perl-missing.json?raw';
import mustsText from '../fixtures/rules/musts.json?raw';
import { fixtureBroken, fixturePerl } from './fixtureRules';
import { RulesPanel } from './RulesPanel';
import { ParseError, parseRules } from './parse';
import { Refused, type RulesApi } from './data';

/** The recorded server with every E67, E68, E69 and E70 call noted. */
function recording() {
  const real = fixtureServer();
  const sets: RulesBody[] = [];
  const suggests: string[] = [];
  const musts: MustBody[] = [];
  const removes: string[] = [];
  const rules: RulesApi = {
    ...real.rules,
    set: (body) => {
      sets.push(body);
      return real.rules.set(body);
    },
    suggest: (project, text) => {
      suggests.push(text);
      return real.rules.suggest(project, text);
    },
    must: (body) => {
      musts.push(body);
      return real.rules.must(body);
    },
    removeMust: (id, scope, project) => {
      removes.push(`${scope}:${id}`);
      return real.rules.removeMust(id, scope, project);
    },
  };
  const server: Server = { ...real, rules };
  return { server, sets, suggests, musts, removes };
}
const open = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} />);
const runHeader = () => screen.findByRole('button', { name: 'Rules' });
/** A switch's box under New runs, and the words of its line: who, the muted source, "Use mine". */
const box = (group: HTMLElement, who: string) => within(group).getByRole<HTMLInputElement>('switch', { name: who });
const lineOf = (el: HTMLElement) => el.closest('label')?.parentElement?.textContent?.replace(/\s+/g, ' ').trim();
// A busy machine can take more than findBy's 1 s to open the panel (a CI-speed flake, seen once under TZ=UTC).
const rulesPanel = (name: string) => screen.findByRole('complementary', { name }, { timeout: 5000 });
/** The visible text of each row of a group, in order. */
/** A New run line: its sentence and, in its own span, who set it. */
const lineText = (text: string) => (_: string, el: Element | null) => el?.tagName === 'P' && el.textContent === text;
/** A rule row by its headline as read (a value in backticks shows as code, without them). */
const rowText = (headline: string) => (_: string, el: Element | null) => el?.tagName === 'LI' && el.firstElementChild?.textContent === headline;
/** A paragraph by its whole text as read, across its code parts. */
const paraText = (text: string | RegExp) => (_: string, el: Element | null) =>
  el?.tagName === 'P' && (typeof text === 'string' ? el.textContent === text : text.test(el.textContent ?? ''));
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
    // Each row, as recorded from the server: its plain text as the headline, its caveat, its exact setting muted; no
    // label of the UI's own; in a chat no "in <stage>"; the source muted.
    const recorded = parseRules(JSON.parse(runText));
    // A value in backticks shows as code: its text without the backticks.
    const plain = (t: string | null) => (t ?? '').replaceAll('`', '');
    const line = (r: RuleRow, source: string, extra = '') =>
      `${plain(r.text)}${r.changed ? ' changed since start' : ''}${plain(r.caveat)}${r.detail ?? ''}${source}${extra}`;
    const enforced = rowsOf(panel, 'Enforced');
    const want = recorded.rules.filter((r) => r.force === 'enforced');
    expect(enforced).toEqual(want.map((r) => line(r, r.kind === 'switch' ? 'default' : r.source)));
    expect(enforced[0]).toBe(line(want[0], 'default'));
    expect(enforced.filter((t) => t.includes('changed since start')).length).toBe(want.filter((r) => r.changed).length);
    // The co-author switch is advice, first, its source as the project sees it.
    const advice = rowsOf(panel, 'Advice only');
    const coauthor = recorded.rules.find((r) => r.name === 'no_coauthor') as RuleRow;
    expect(advice[0]).toBe(line(coauthor, 'set for Tako'));
    expect(advice.some((t) => t.includes(' in work'))).toBe(false);
    // Not in force: the switch that is off first (its headline, no caveat), the plain lines last.
    const sandboxOff = recorded.rules.find((r) => r.name === 'sandbox') as RuleRow;
    expect(sandboxOff.force).toBe('off');
    expect(rowsOf(panel, 'Not in force')[0]).toBe(line(sandboxOff, 'default'));
    expect(rowsOf(panel, 'Not in force').slice(1)).toEqual(recorded.notInForce);
    // The chat's first message had a <boundaries> section: its three lines, last under Advice only, source muted.
    const advicePart = within(panel).getByRole('region', { name: 'Advice only' });
    const bounds = within(within(advicePart).getByRole('region', { name: 'Boundaries in your prompt' })).getAllByRole('listitem');
    expect(bounds.map((li) => li.textContent)).toEqual([
      'Never touch the real Tako on port 8256.First messageMake it a must',
      'Do not commit.First messageMake it a must',
      'Touch no file under lib/, bin/ or t/.First messageMake it a must',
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
    expect(rowsOf(panel, 'Enforced')[0]).toMatch(/^Each commit or merge waits for your OK/);
    expect(rowsOf(panel, 'Advice only')[0]).toMatch(/^Claude is no longer told to add itself as co-author/);
  });
});

describe('runs with other rules', () => {
  it('a run with the guard switched off says commits go through', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1234');
    open(recording().server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of bugfix-tkt-1234');
    // Its group, text and caveat are the server's: the group its `force` names (Not in force once it records "off").
    await within(panel).findByRole('region', { name: 'Enforced' });
    const guard = parseRules(JSON.parse(guardOffText)).rules.find((r) => r.name === 'commit_guard') as RuleRow;
    expect(guard.force).not.toBe('enforced');
    expect(rowsOf(panel, FORCE_WORDS[guard.force])[0]).toBe(
      'Claude commits without asking.claude/settings.local.json allows gitcommit_guard off; allow Bash(git:*)set by you',
    );
    expect(within(panel).getByText('.claude/settings.local.json', { selector: 'code' })).toBeTruthy();
    // A four-stage run: a row for all of them says nothing about stages; one for a few names them.
    const enforced = rowsOf(panel, 'Enforced');
    expect(enforced[0]).toBe('Stages edit files without askingAnything that needs your OK is refused: no one is there to answerPermission mode: acceptEdits, prompts offTako');
    expect(enforced.find((t) => t.startsWith('Claude can only read files'))).toContain('in fix · .claude/agents/backend-engineer.md');
    expect(within(panel).getByRole('heading', { name: 'This run keeps the rules it started with' })).toBeTruthy();
  });

  it('a run started without perl: the guard is off, with why; never Enforced', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-rerun');
    open(recording().server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of bugfix-rerun');
    await within(panel).findByRole('region', { name: 'Enforced' });
    // As recorded: the guard row says why, in the group its force names; never in Enforced.
    const guard = parseRules(JSON.parse(perlText)).rules.find((r) => r.name === 'commit_guard') as RuleRow;
    expect(guard.force).not.toBe('enforced');
    expect(rowsOf(panel, FORCE_WORDS[guard.force])[0]).toBe(`${guard.text}${(guard.caveat ?? '').replaceAll('`', '')}${guard.detail ?? ''}default`);
    expect(rowsOf(panel, 'Enforced').some((t) => t.startsWith(guard.text))).toBe(false);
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
    // Who set it in its own muted span, apart from the sentence.
    await within(lines).findByText(lineText('Claude is no longer told to add itself as co-author · set for Tako'));
    expect(within(lines).getByText('· default').className).toContain('muted');
    expect(within(lines).getByText(lineText('Each commit or merge waits for your OK · default'))).toBeTruthy();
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
    // Off now: under Not in force, with its exact setting.
    await waitFor(() => expect(rowsOf(panel, 'Not in force')[0]).toBe("Claude adds itself as co-author to commitsClaude Code's defaultset for Tako"));
    expect(rowsOf(panel, 'Enforced').some((t) => t.includes('Claude adds itself') || t.includes('no longer told'))).toBe(false);
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    const back = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(back).findByText(lineText('Claude adds itself as co-author to commits · set for Tako'));
  });

  it("without perl New run says commits do not ask, and why: E66's row, not the switch's on", async () => {
    fixturePerl.found = false;
    try {
      open(recording().server);
      fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
      const newRun = await screen.findByRole('complementary', { name: 'New run in Tako' });
      const lines = within(newRun).getByRole('region', { name: 'Rules' });
      await within(lines).findByText(lineText('Claude commits without asking · default'));
      expect(within(lines).getByText(paraText("perl was not found, so Tako's check cannot run. .claude/settings.local.json allows git"))).toBeTruthy();
      expect(within(lines).getByText('.claude/settings.local.json', { selector: 'code' })).toBeTruthy();
      expect(within(lines).queryByText(/waits for your OK/)).toBeNull();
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
    panelWith({ ...real, set: () => Promise.reject(new Refused(400, words)) }, 'solo-chat');
    const guard = await screen.findByRole('group', { name: 'Ask before commits' });
    const mine = box(guard, 'For me');
    fireEvent.click(mine);
    expect((await screen.findByRole('alert')).textContent).toBe(words);
    expect(box(guard, 'For me').checked).toBe(true);
    expect(box(guard, 'For me').disabled).toBe(false);
  });
});

describe('Make it a must (api.md §41.8)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));
  /** The dialog under a row; its row's own button opens it. */
  const dialog = () => screen.findByRole('region', { name: 'Make it a must' });
  const rowOf = (panel: HTMLElement, text: string) => within(panel).getByText(text).closest('li') as HTMLElement;
  const radio = (d: HTMLElement, name: string) => within(d).getByRole<HTMLInputElement>('radio', { name });

  it('three clicks from a chat to a saved must: Rules, Make it a must on the line, Make it a must; E68 pre-picked it', async () => {
    const { server, suggests, musts } = recording();
    // The project's file has no git push must yet (the recorded one would make this a duplicate).
    await server.rules.removeMust('m-830b', 'project', FIRST_PROJECT);
    open(server);
    await screen.findByRole('textbox', { name: 'Your message' });
    fireEvent.click(await runHeader()); // 1
    const panel = await rulesPanel('Rules of solo-chat');
    const line = 'Never touch the real Tako on port 8256.';
    await within(panel).findByText(line);
    fireEvent.click(within(rowOf(panel, line)).getByRole('button', { name: 'Make it a must' })); // 2
    const d = await dialog();
    expect(within(d).getByRole<HTMLInputElement>('textbox', { name: 'Line' }).value).toBe(line);
    await waitFor(() => expect(radio(d, 'No command').checked).toBe(true));
    expect(suggests).toEqual([line]);
    expect(within(d).getByRole<HTMLInputElement>('textbox', { name: 'Command words' }).value).toBe('git push');
    expect(within(d).getByText('Picked by Claude · $0.001')).toBeTruthy();
    // The preview, every sentence the server's: words, the exact rules, stages, the limit.
    await within(d).findByText(paraText('Claude cannot run git push, in chats and stages, from the next run or chat.'));
    expect(within(d).getByText('git push', { selector: 'code' })).toBeTruthy();
    expect(within(within(d).getByRole('list', { name: 'Exact rules' })).getAllByRole('listitem').map((li) => li.textContent))
      .toEqual(['permissions.deny: Bash(git push:*)', 'tako-hook must: deny git push']);
    expect(within(d).getByText(/^Stages cannot run git push\. /)).toBeTruthy();
    expect(within(d).getByText('The hook sees the command, not what a script runs: a script (sh ./x.sh) can still run git push.')).toBeTruthy();
    // Scope: the project preselected, in the switches' words; a chat keeps its rules.
    expect([radio(d, 'For Tako').checked, radio(d, 'For me').checked]).toEqual([true, false]);
    expect(within(d).getByText('From the next run or chat. This chat keeps its rules.')).toBeTruthy();
    fireEvent.click(within(d).getByRole('button', { name: 'Make it a must' })); // 3
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Make it a must' })).toBeNull());
    expect(musts.at(-1)).toEqual({ scope: 'project', project: FIRST_PROJECT, template: 'no-command', value: 'git push', from: line, dryRun: false });
    // The row says it was made, for new runs, in its button's place; the focus is on the row, not the page.
    const row = rowOf(panel, line);
    expect(within(row).getByText('Made a must for new runs')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Make it a must' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(row));
    // This chat keeps its rules: its line is matched against its frozen musts only.
    expect(within(row).queryByText('Made a must')).toBeNull();
    // A new run gets it.
    expect((await server.rules.read(FIRST_PROJECT, null)).rules.some((r) => r.kind === 'must' && r.text === 'Claude cannot run `git push`')).toBe(true);
  });

  it('a duplicate has no save; For me previews for that file; a bad value shows the server words and no save', async () => {
    const { server, musts } = recording();
    open(server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of solo-chat');
    const line = 'Never touch the real Tako on port 8256.';
    await within(panel).findByText(line);
    fireEvent.click(within(rowOf(panel, line)).getByRole('button', { name: 'Make it a must' }));
    const d = await dialog();
    await waitFor(() => expect(radio(d, 'No command').checked).toBe(true));
    // The project already has git push: E69 says duplicate, nothing to save.
    await within(d).findByText(DUPLICATE);
    expect(within(d).getByRole<HTMLButtonElement>('button', { name: 'Make it a must' }).disabled).toBe(true);
    fireEvent.click(radio(d, 'For me'));
    await waitFor(() => expect(musts.at(-1)).toMatchObject({ scope: 'mine', dryRun: true }));
    await waitFor(() => expect(within(d).getByRole<HTMLButtonElement>('button', { name: 'Make it a must' }).disabled).toBe(false));
    expect(within(d).queryByText(DUPLICATE)).toBeNull();
    fireEvent.click(radio(d, 'No writes in a path'));
    fireEvent.change(within(d).getByRole('textbox', { name: 'Path in the project' }), { target: { value: '../x' } });
    expect((await within(d).findByRole('alert')).textContent).toBe('A path is a glob in the project, like prod/** — not /etc or ../x.');
    expect(within(d).getByRole<HTMLButtonElement>('button', { name: 'Make it a must' }).disabled).toBe(true);
  });

  it('Cannot be enforced: says why, it stays advice, and there is nothing to save', async () => {
    open(recording().server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of solo-chat');
    const line = 'Touch no file under lib/, bin/ or t/.';
    await within(panel).findByText(line);
    fireEvent.click(within(rowOf(panel, line)).getByRole('button', { name: 'Make it a must' }));
    const d = await dialog();
    await waitFor(() => expect(radio(d, 'Cannot be enforced').checked).toBe(true));
    expect(within(d).getByText('Cannot be enforced: not a tool call. It stays advice.')).toBeTruthy();
    expect(within(d).queryByRole('button', { name: 'Make it a must' })).toBeNull();
    // The menu still works.
    fireEvent.click(radio(d, 'No writes in a path'));
    expect(within(d).getByRole('textbox', { name: 'Path in the project' })).toBeTruthy();
    fireEvent.click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Make it a must' })).toBeNull());
  });

  it('no usable pick (E68 null): its why, nothing preselected, no save until a template is picked', async () => {
    const { server } = recording();
    const why = 'Claude gave no pick (exit 1). Pick a template yourself.';
    const failing: Server = { ...server, rules: { ...server.rules, suggest: async () => ({ suggestion: null, why, cost: 0.0008 }) } };
    open(failing);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of solo-chat');
    await within(panel).findByText('Do not commit.');
    fireEvent.click(within(rowOf(panel, 'Do not commit.')).getByRole('button', { name: 'Make it a must' }));
    const d = await dialog();
    await within(d).findByText(why);
    const templates = within(within(d).getByRole('group', { name: 'Template' })).getAllByRole<HTMLInputElement>('radio');
    expect(templates.some((r) => r.checked)).toBe(false);
    expect(within(d).queryByText(/It stays advice/)).toBeNull();
    expect(within(d).queryByRole('button', { name: 'Make it a must' })).toBeNull();
    fireEvent.click(radio(d, 'No command'));
    expect(within(d).getByRole('button', { name: 'Make it a must' })).toBeTruthy();
  });

  it('a commit line: the guard already does it, with Turn on when it is off for the project (E67)', async () => {
    const { server, sets } = recording();
    await server.rules.set({ scope: 'project', project: FIRST_PROJECT, commit_guard: false });
    open(server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of solo-chat');
    await within(panel).findByText('Do not commit.');
    fireEvent.click(within(rowOf(panel, 'Do not commit.')).getByRole('button', { name: 'Make it a must' }));
    const d = await dialog();
    // The switch by its name, never "commit guard".
    await within(d).findByText(/^Ask before commits does this; it is off for Tako\./);
    expect(within(d).queryByText(/commit guard/i)).toBeNull();
    expect(within(d).queryByRole('button', { name: 'Make it a must' })).toBeNull();
    fireEvent.click(await within(d).findByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ scope: 'project', project: FIRST_PROJECT, commit_guard: true }));
    const on = await within(d).findByText('Ask before commits: on for Tako');
    expect(within(d).queryByRole('button', { name: 'Turn on' })).toBeNull();
    // The button it was on is gone: the focus is on the line that says so.
    await waitFor(() => expect(document.activeElement).toBe(on));
    const guard = within(panel).getByRole('group', { name: 'Ask before commits' });
    await waitFor(() => expect(box(guard, 'For Tako').checked).toBe(true));
  });

  it('a co-author line: Remove co-author line does it, for this project, with Turn on and the server why; no scope, no save', async () => {
    const { server, sets, musts } = recording();
    await server.rules.set({ scope: 'project', project: FIRST_PROJECT, no_coauthor: false });
    sets.length = 0;
    open(server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of solo-chat');
    await within(panel).findByRole('region', { name: 'Advice only' });
    const instructions = within(panel).getAllByRole('listitem').find((li) => li.textContent?.includes('/Users/you/dev/shop/CLAUDE.md'));
    fireEvent.click(within(instructions as HTMLElement).getByRole('button', { name: 'Make it a must' }));
    const d = await dialog();
    fireEvent.change(within(d).getByRole('textbox', { name: 'Line' }), { target: { value: 'No Claude co-author line in commits.' } });
    const why = "Remove co-author line takes it out of Claude's instructions; Ask before commits lets you read the message and refuse.";
    await within(d).findByText('Remove co-author line does this; it is off for Tako.', {}, { timeout: 3000 });
    expect(within(d).getByText(why)).toBeTruthy();
    expect(within(d).queryByRole('radio', { name: 'For me' })).toBeNull();
    expect(within(d).queryByRole('button', { name: 'Make it a must' })).toBeNull();
    expect(within(within(d).getByRole('group', { name: 'Template' })).getAllByRole<HTMLInputElement>('radio').some((r) => r.checked)).toBe(false);
    fireEvent.click(within(d).getByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(sets).toEqual([{ scope: 'project', project: FIRST_PROJECT, no_coauthor: true }]));
    const on = await within(d).findByText('Remove co-author line: on for Tako');
    await waitFor(() => expect(document.activeElement).toBe(on));
    expect(within(d).getByText(why)).toBeTruthy();
    expect(musts.filter((m) => !m.dryRun)).toEqual([]);
    const coauthor = within(panel).getByRole('group', { name: 'Remove co-author line' });
    await waitFor(() => expect(box(coauthor, 'For Tako').checked).toBe(true));
  });

  it('an instructions row starts with an empty line; E68 runs once typing stops', async () => {
    const { server, suggests } = recording();
    open(server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of solo-chat');
    await within(panel).findByRole('region', { name: 'Advice only' });
    const instructions = within(panel).getAllByRole('listitem').find((li) => li.textContent?.includes('/Users/you/dev/shop/CLAUDE.md'));
    fireEvent.click(within(instructions as HTMLElement).getByRole('button', { name: 'Make it a must' }));
    const d = await dialog();
    const field = within(d).getByRole<HTMLInputElement>('textbox', { name: 'Line' });
    expect([field.value, field.placeholder]).toEqual(['', 'Type the one line to enforce']);
    expect(within(d).getAllByRole<HTMLInputElement>('radio').filter((r) => r.checked).map((r) => r.labels?.[0]?.textContent?.trim())).toEqual(['For Tako']);
    fireEvent.change(field, { target: { value: 'Never' } });
    fireEvent.change(field, { target: { value: 'Never push.' } });
    await waitFor(() => expect(radio(d, 'No command').checked).toBe(true), { timeout: 3000 });
    expect(suggests).toEqual(['Never push.']);
  });
});

describe('Rules clicked the moment the run shows', () => {
  // The click lands before the effects of the render that showed the header run: Start (a ready run) or the gate's panel
  // (a waiting one) opening by themselves must not cover Rules. This was the panel's slow wait under load.
  for (const [run, other] of [['bugfix-tkt-1288', 'Start bugfix'], ['bugfix-tkt-1234', 'Details of approve']] as const) {
    it(`${run}: Rules shows, not ${other}`, async () => {
      window.history.replaceState(null, '', `/?run=${run}`);
      const early = new MutationObserver(() => {
        const rules = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Rules');
        if (!rules) return;
        early.disconnect();
        rules.click();
      });
      early.observe(document.body, { childList: true, subtree: true });
      open(recording().server);
      expect(await rulesPanel(`Rules of ${run}`)).toBeTruthy();
      expect(screen.queryByRole('complementary', { name: other })).toBeNull();
    });
  }

  // New run has no such gap: it outranks Start, a block's panel and Result where they render, and closing it closes them.
  // Kept as a guard for that order.
  it('New run clicked the moment a ready run shows: New run stays, and nothing opens when it closes', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    const early = new MutationObserver(() => {
      if (![...document.querySelectorAll('button')].some((b) => b.textContent === 'Rules')) return;
      early.disconnect();
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'New run')?.click();
    });
    early.observe(document.body, { childList: true, subtree: true });
    open(recording().server);
    const shown = () => [...document.querySelectorAll('[data-panel]')].filter((p) => !p.hasAttribute('hidden')).map((p) => p.getAttribute('aria-label'));
    const panel = await screen.findByRole('complementary', { name: /^New run in/ }, { timeout: 5000 });
    await waitFor(() => expect(shown()).toEqual([panel.getAttribute('aria-label')]));
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(shown()).toEqual([]));
  });
});

describe('must rows and the sandbox', () => {
  it('a must row: its caveat on the label line, never a bare Enforced; from: its line; Remove asks, then E70', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    const { server, removes } = recording();
    open(server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of bugfix-tkt-1288');
    await within(panel).findByRole('region', { name: 'Enforced' });
    const rows = rowsOf(panel, 'Enforced');
    // As recorded: the text, its caveat on the "Enforced ·" line, the exact rules muted, from: its line, its file, Remove.
    const prod = parseRules(JSON.parse(mustsText)).rules.find((r) => r.must?.id === 'm-6c0d') as RuleRow;
    expect(rows[2]).toBe(`${prod.text.replaceAll('`', '')}${mustStatus(prod)}${prod.detail ?? ''}from: Do not touch prod/.set for TakoRemove`);
    expect(rows.slice(1, 3).every((t) => /Enforced · ./.test(t))).toBe(true);
    // The boundary line it came from says so, stays advice, and offers no second must.
    const made = within(panel).getByText('Do not touch prod/.', { selector: 'span' }).closest('li') as HTMLElement;
    expect(made.textContent).toContain('Made a must');
    expect(within(made).queryByRole('button', { name: 'Make it a must' })).toBeNull();
    // Sandbox off: under Not in force, no caveat.
    const sandboxOff = parseRules(JSON.parse(mustsText)).rules.find((r) => r.name === 'sandbox') as RuleRow;
    expect(rowsOf(panel, 'Not in force')[0]).toBe(`${sandboxOff.text}${sandboxOff.detail ?? ''}default`);

    const row = within(panel).getByText(rowText('Claude cannot change files in prod/**'));
    // Remove asks; the focus goes to the question's Cancel, and back to Remove when cancelled.
    within(row).getByRole('button', { name: 'Remove' }).focus();
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    expect(within(row).getByText(REMOVE_QUESTION)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(row).getByRole('button', { name: 'Cancel' })));
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(within(row).getByRole('button', { name: 'Remove' })));
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    expect(removes).toEqual([]);
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(removes).toEqual(['project:m-6c0d']));
    // The run keeps it: "Removed for new runs" in Remove's place, the focus on the row.
    await waitFor(() => expect(within(row).queryByRole('button', { name: 'Remove' })).toBeNull());
    expect(within(row).getByText('Removed for new runs')).toBeTruthy();
    expect(document.activeElement).toBe(row);
    expect(within(panel).getByText(rowText('Claude cannot change files in prod/**'))).toBeTruthy();
  });

  it('with the sandbox on a path must has no caveat: no status line at all, never a bare Enforced', async () => {
    const { server } = recording();
    await server.rules.set({ scope: 'project', project: FIRST_PROJECT, sandbox: true });
    render(<RulesPanel api={server.rules} project={FIRST_PROJECT} projectName="Tako" run={null} onClose={() => {}} />);
    const row = await screen.findByText(rowText('Claude cannot change files in prod/**'));
    expect(row.textContent).toBe('Claude cannot change files in prod/**permissions.deny: Edit(prod/**)from: Do not touch prod/.set for TakoRemove');
    // The command must keeps its caveat on the line.
    expect(screen.getByText(rowText('Claude cannot run git push')).textContent).toContain('Enforced · A script that runs it is not caught');
  });

  it('a new run no longer lists a removed must', async () => {
    window.history.replaceState(null, '', '/');
    const { server } = recording();
    render(<RulesPanel api={server.rules} project={FIRST_PROJECT} projectName="Tako" run={null} onClose={() => {}} />);
    const row = await screen.findByText(rowText('Claude cannot run git push'));
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText(rowText('Claude cannot run git push'))).toBeNull());
    // Its row is gone: the focus goes to the rows' heading, not the page.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'A new run in Tako gets these rules' })));
  });

  it('the sandbox toggles: turning it on shows its caveat first; Cancel sends nothing; Turn on sends E67', async () => {
    window.history.replaceState(null, '', '/?run=solo-chat');
    const { server, sets } = recording();
    open(server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of solo-chat');
    const sandbox = await within(panel).findByRole('group', { name: 'Sandbox' });
    // E66's caveat_on, the UI holds no copy of it.
    const SANDBOX_ON_CAVEAT = (await server.rules.read(FIRST_PROJECT, null)).sandboxCaveatOn;
    expect([box(sandbox, 'For me').checked, box(sandbox, 'For Tako').checked]).toEqual([false, false]);
    fireEvent.click(box(sandbox, 'For Tako'));
    expect(within(sandbox).getByText(SANDBOX_ON_CAVEAT)).toBeTruthy();
    expect(box(sandbox, 'For Tako').checked).toBe(false);
    fireEvent.click(within(sandbox).getByRole('button', { name: 'Cancel' }));
    expect(within(sandbox).queryByText(SANDBOX_ON_CAVEAT)).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(box(sandbox, 'For Tako')));
    fireEvent.click(box(sandbox, 'For me'));
    fireEvent.click(within(sandbox).getByRole('button', { name: 'Turn on for me' }));
    await waitFor(() => expect(box(sandbox, 'For me').checked).toBe(true));
    // The Turn on line is gone: the focus is back on the switch it turned on.
    await waitFor(() => expect(document.activeElement).toBe(box(sandbox, 'For me')));
    expect(sets).toEqual([{ scope: 'mine', sandbox: true }]);
    // Off again needs no confirm.
    fireEvent.click(box(sandbox, 'For me'));
    await waitFor(() => expect(sets.at(-1)).toEqual({ scope: 'mine', sandbox: false }));
  });
});

describe('the sandbox never goes on unasked, and a broken rules file is said', () => {
  const panelOf = (server: Server) => render(<RulesPanel api={server.rules} project={FIRST_PROJECT} projectName="Tako" run={null} onClose={() => {}} />);

  it("Use mine on the Sandbox, yours on and the project's off: caveat_on first, E67 null only after Turn on", async () => {
    const { server, sets } = recording();
    await server.rules.set({ scope: 'mine', sandbox: true });
    await server.rules.set({ scope: 'project', project: FIRST_PROJECT, sandbox: false });
    const caveat = (await server.rules.read(FIRST_PROJECT, null)).sandboxCaveatOn;
    sets.length = 0;
    panelOf(server);
    const sandbox = await screen.findByRole('group', { name: 'Sandbox' });
    await waitFor(() => expect([box(sandbox, 'For me').checked, box(sandbox, 'For Tako').checked]).toEqual([true, false]));
    fireEvent.click(within(sandbox).getByRole('button', { name: 'Use mine for Tako: Sandbox' }));
    expect(within(sandbox).getByText(caveat)).toBeTruthy();
    expect(sets).toEqual([]);
    fireEvent.click(within(sandbox).getByRole('button', { name: 'Cancel' }));
    expect(sets).toEqual([]);
    fireEvent.click(within(sandbox).getByRole('button', { name: 'Use mine for Tako: Sandbox' }));
    fireEvent.click(within(sandbox).getByRole('button', { name: 'Turn on for Tako' }));
    await waitFor(() => expect(box(sandbox, 'For Tako').checked).toBe(true));
    await waitFor(() => expect(document.activeElement).toBe(box(sandbox, 'For Tako')));
    expect(sets).toEqual([{ scope: 'project', project: FIRST_PROJECT, sandbox: null }]);
  });

  it('Use mine that leaves the sandbox off needs no Turn on', async () => {
    const { server, sets } = recording();
    await server.rules.set({ scope: 'project', project: FIRST_PROJECT, sandbox: true });
    sets.length = 0;
    panelOf(server);
    const sandbox = await screen.findByRole('group', { name: 'Sandbox' });
    await waitFor(() => expect(box(sandbox, 'For Tako').checked).toBe(true));
    fireEvent.click(within(sandbox).getByRole('button', { name: 'Use mine for Tako: Sandbox' }));
    await waitFor(() => expect(sets).toEqual([{ scope: 'project', project: FIRST_PROJECT, sandbox: null }]));
    expect(within(sandbox).queryByRole('button', { name: /^Turn on/ })).toBeNull();
  });

  it("a 409 from E67, E69 or E70 shows the server's words, like a 400", async () => {
    const words = '/Users/you/dev/Tako/.tako/rules.json is not valid JSON; fix or delete it first';
    fixtureBroken.scope = 'project';
    try {
      const { server } = recording();
      panelOf(server);
      // E67
      const coauthor = await screen.findByRole('group', { name: 'Remove co-author line' });
      fireEvent.click(box(coauthor, 'For Tako'));
      expect((await within(screen.getByRole('region', { name: 'New runs' })).findByRole('alert')).textContent).toBe(words);
      // E70
      const row = await screen.findByText(rowText('Claude cannot run git push'));
      fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
      fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
      expect((await within(row).findByRole('alert')).textContent).toBe(words);
    } finally {
      fixtureBroken.scope = null;
    }
  });

  it("a 409 on saving a must shows the server's words in the dialog", async () => {
    const words = '/Users/you/dev/Tako/.tako/rules.json is not valid JSON; fix or delete it first';
    const { server } = recording();
    render(<RulesPanel api={server.rules} project={FIRST_PROJECT} projectName="Tako" run="solo-chat" onClose={() => {}} />);
    const row = (await screen.findByText('Touch no file under lib/, bin/ or t/.')).closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Make it a must' }));
    const d = await screen.findByRole('region', { name: 'Make it a must' });
    await waitFor(() => expect(within(d).getByRole<HTMLInputElement>('radio', { name: 'Cannot be enforced' }).checked).toBe(true));
    fireEvent.click(within(d).getByRole('radio', { name: 'No writes in a path' }));
    fireEvent.change(within(d).getByRole('textbox', { name: 'Path in the project' }), { target: { value: 'lib/**' } });
    const save = within(d).getByRole<HTMLButtonElement>('button', { name: 'Make it a must' });
    await waitFor(() => expect(save.disabled).toBe(false));
    fixtureBroken.scope = 'project';
    try {
      fireEvent.click(save);
      expect((await within(d).findByRole('alert')).textContent).toBe(words);
      expect(screen.getByRole('region', { name: 'Make it a must' })).toBeTruthy();
    } finally {
      fixtureBroken.scope = null;
    }
  });
});

describe('Make it a must under pressure', () => {
  const line = 'Do not commit.';
  const panelOf = (api: RulesApi) => render(<RulesPanel api={api} project={FIRST_PROJECT} projectName="Tako" run="solo-chat" onClose={() => {}} />);
  const openDialog = async () => {
    const row = (await screen.findByText(line)).closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Make it a must' }));
    return { row, d: await screen.findByRole('region', { name: 'Make it a must' }) };
  };
  const radio = (d: HTMLElement, name: string) => within(d).getByRole<HTMLInputElement>('radio', { name });
  const save = (d: HTMLElement) => within(d).getByRole<HTMLButtonElement>('button', { name: 'Make it a must' });
  /** A promise the test settles. */
  function later<T>() {
    let settle: (v: T) => void = () => {};
    const promise = new Promise<T>((r) => {
      settle = r;
    });
    return { promise, settle };
  }

  it("a slow E68 pick does not undo the user's own template and value", async () => {
    const real = fixtureServer().rules;
    const pick = later<MustSuggest>();
    panelOf({ ...real, suggest: () => pick.promise });
    const { d } = await openDialog();
    fireEvent.click(radio(d, 'No writes in a path'));
    fireEvent.change(within(d).getByRole('textbox', { name: 'Path in the project' }), { target: { value: 'dist/**' } });
    pick.settle({ suggestion: { template: 'no-command', value: 'git push' }, why: null, cost: 0.0011 });
    await within(d).findByText('Picked by Claude · $0.001');
    expect(radio(d, 'No writes in a path').checked).toBe(true);
    expect(within(d).getByRole<HTMLInputElement>('textbox', { name: 'Path in the project' }).value).toBe('dist/**');
  });

  it("the value changed after a preview: the old preview goes, no save until the new one, and the save sends what it showed", async () => {
    const { server, musts } = recording();
    const held = later<void>();
    panelOf({
      ...server.rules,
      suggest: async () => ({ suggestion: null, why: null, cost: 0 }),
      must: async (body) => {
        if (body.value === 'b/**' && body.dryRun) await held.promise;
        return server.rules.must(body);
      },
    });
    const { d } = await openDialog();
    fireEvent.click(radio(d, 'No writes in a path'));
    const value = within(d).getByRole('textbox', { name: 'Path in the project' });
    fireEvent.change(value, { target: { value: 'a/**' } });
    await within(d).findByText(paraText(/^Claude cannot change files in a\/\*\*/));
    await waitFor(() => expect(save(d).disabled).toBe(false));
    fireEvent.change(value, { target: { value: 'b/**' } });
    expect(within(d).queryByText(paraText(/^Claude cannot change files in a\/\*\*/))).toBeNull();
    expect(save(d).disabled).toBe(true);
    held.settle();
    await within(d).findByText(paraText(/^Claude cannot change files in b\/\*\*/));
    fireEvent.click(save(d));
    fireEvent.click(save(d));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Make it a must' })).toBeNull());
    expect(musts.filter((b) => !b.dryRun).map((b) => b.value)).toEqual(['b/**']);
  });

  it('Escape closes the dialog only, not the Rules panel, and the focus goes back to its button', async () => {
    window.history.replaceState(null, '', '/?run=solo-chat');
    open(recording().server);
    fireEvent.click(await runHeader());
    const panel = await rulesPanel('Rules of solo-chat');
    await within(panel).findByText(line);
    const { row, d } = await openDialog();
    const field = within(d).getByRole('textbox', { name: 'Line' });
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Make it a must' })).toBeNull());
    expect(screen.getByRole('complementary', { name: 'Rules of solo-chat' })).toBe(panel);
    expect(document.activeElement).toBe(within(row).getByRole('button', { name: 'Make it a must' }));
  });
});

describe('Remove under pressure', () => {
  const panelOf = (api: RulesApi) => render(<RulesPanel api={api} project={FIRST_PROJECT} projectName="Tako" run={null} onClose={() => {}} />);

  it('a double click on Remove sends E70 once', async () => {
    const { server, removes } = recording();
    panelOf(server.rules);
    const row = await screen.findByText(rowText('Claude cannot run git push'));
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    const confirm = within(row).getByRole('button', { name: 'Remove' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByText(rowText('Claude cannot run git push'))).toBeNull());
    expect(removes).toEqual(['project:m-830b']);
  });

  it('already removed (404, another tab): no error, the rows read again without it', async () => {
    const { server } = recording();
    panelOf(server.rules);
    const row = await screen.findByText(rowText('Claude cannot run git push'));
    await server.rules.removeMust('m-830b', 'project', FIRST_PROJECT);
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText(rowText('Claude cannot run git push'))).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('plain words and where (api.md §40.5)', () => {
  const row = (over: Partial<RuleRow>): RuleRow => ({
    force: 'enforced', kind: 'mode', name: null, effect: null, text: 'x', caveat: null, detail: null, where: null, source: 'Tako',
    changed: null, must: null, madeMust: null, canMust: false, ...over,
  });
  const stages = Array.from({ length: 28 }, (_, i) => `s${i + 1}`);
  const panelWith = (rules: RuleRow[], stageCount: number | null) => {
    const real = fixtureServer().rules;
    const api: RulesApi = {
      ...real,
      read: async (p, r) => (r === null ? real.read(p, r) : { ...(await real.read(FIRST_PROJECT, null)), frozen: true, stageCount, rules }),
    };
    render(<RulesPanel api={api} project={FIRST_PROJECT} projectName="Tako" run="r1" nameOf={(id) => id.toUpperCase()} onClose={() => {}} />);
  };

  it('text as the headline, a value in backticks as code, then the caveat, then the exact setting muted', async () => {
    panelWith([row({
      kind: 'permission', effect: 'deny', text: 'Claude cannot run `git push --force …`', caveat: 'A script that runs it is not caught',
      detail: 'deny Bash(git push --force:*)', source: '.claude/settings.json',
    })], 1);
    const li = (await screen.findByText('git push --force …')).closest('li') as HTMLElement;
    expect(within(li).getByText('git push --force …').tagName).toBe('CODE');
    expect([...li.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'A script that runs it is not caught', 'deny Bash(git push --force:*)', '.claude/settings.json',
    ]);
    expect(li.textContent?.startsWith('Claude cannot run git push --force …')).toBe(true);
  });

  it('where: nothing for all stages, the names for 1 to 3, else "in N of M stages ▸" that opens to the names', async () => {
    panelWith([
      row({ text: 'Stages edit files without asking', where: stages }),
      row({ text: 'Two stages', where: ['fix', 'review'] }),
      row({ text: 'Five stages', where: ['a', 'b', 'c', 'd', 'e'] }),
      row({ text: 'Every stage', where: null }),
    ], 28);
    const liOf = async (text: string) => (await screen.findByText(text)).closest('li') as HTMLElement;
    expect((await liOf('Stages edit files without asking')).textContent).toMatch(/askingTako$/);
    expect((await liOf('Every stage')).textContent).toMatch(/stageTako$/);
    expect((await liOf('Two stages')).textContent).toContain('in FIX, REVIEW · Tako');
    const five = await liOf('Five stages');
    const fold = within(five).getByRole('button', { name: 'in 5 of 28 stages ▸' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(within(five).queryByText('A, B, C, D, E')).toBeNull();
    fireEvent.click(fold);
    expect(within(five).getByText('A, B, C, D, E')).toBeTruthy();
    expect(within(five).getByRole('button', { name: 'in 5 of 28 stages ▾' }).getAttribute('aria-expanded')).toBe('true');
    // The 28 names never show inline.
    expect(screen.queryByText(/S1, S2/)).toBeNull();
  });

  it('nothing about stages in a chat (stage_count 1)', async () => {
    panelWith([row({ text: 'Claude asks you before it edits a file or runs a command', where: ['work'] })], 1);
    const li = (await screen.findByText('Claude asks you before it edits a file or runs a command')).closest('li') as HTMLElement;
    expect(li.textContent).not.toMatch(/ in |stages|WORK/);
  });
});

describe('off switches, the exact setting and the badge (UX)', () => {
  it('a switch that is off sits under Not in force with its headline and caveat, never under Advice only', async () => {
    const { server } = recording();
    await server.rules.set({ scope: 'project', project: FIRST_PROJECT, commit_guard: false });
    render(<RulesPanel api={server.rules} project={FIRST_PROJECT} projectName="Tako" run={null} onClose={() => {}} />);
    const off = await screen.findByRole('region', { name: 'Not in force' });
    await waitFor(() => expect(rowsOf(document.body, 'Not in force').some((t) => t.startsWith('Claude commits without asking'))).toBe(true));
    const rows = rowsOf(document.body, 'Not in force');
    expect(rows.find((t) => t.startsWith('Claude commits without asking'))).toContain('.claude/settings.local.json allows git');
    expect(rows.find((t) => t.startsWith('Commands Claude runs can write anywhere and reach any site'))).toContain('Sandbox off');
    expect(within(off).getAllByRole('listitem').at(-1)?.textContent).toContain('~/.claude/settings.json');
    const advice = rowsOf(document.body, 'Advice only');
    expect(advice.some((t) => t.startsWith('Claude commits without asking') || t.startsWith('Commands Claude runs'))).toBe(false);
  });

  it('the exact setting is one cut line, all of it on hover (title) and focus', async () => {
    const { server } = recording();
    render(<RulesPanel api={server.rules} project={FIRST_PROJECT} projectName="Tako" run={null} onClose={() => {}} />);
    const detail = await screen.findByText("Tako's hook on git commit, merge, pull, cherry-pick, revert, rebase, am");
    expect(detail.getAttribute('title')).toBe(detail.textContent);
    expect(detail.tabIndex).toBe(0);
    expect(detail.className).toMatch(/detail/);
  });
});
