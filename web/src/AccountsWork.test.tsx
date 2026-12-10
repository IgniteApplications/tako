// Claude accounts in the UI (api.md §45.11, §45.13): with one account nothing changes; with two or more, the picker on
// the pipeline row (E84), in New run and Start (their "Account: … ▾" chip), per stage and in a chat; the account on rows and
// headers; the usage line per account; Accounts… with the login command; the managed row in Rules.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server } from './data';
import type { Account, AnswerBody, EstimateBody, NewRunBody, SpendRange, StartBody } from './contract';
import { AccountsContext } from './AccountPicker';
import { SpendView } from './SpendView';
import { fixtureAccountWeek, fixtureProjectsFile, fixtureServer, fixtureSource } from './fixtureSource';
import { WEEKDAYS, type MergeCheck, type TakoEvent } from './contract';
import { parseEvent, parseEventLines, parseMergeCheck } from './parse';
import lostLog from '../fixtures/account-switch-lost/events.jsonl?raw';
import type { Source } from './data';
import conflict from '../fixtures/quick-worktree/merge-conflict.json';
import { AccountsPanel, LOGIN_HINT } from './AccountsPanel';
import { RulesPanel } from './RulesPanel';
import { pipelinesOf } from './fixtures.test-util';

const TAKO = '-Users-you-dev-Tako';
beforeEach(() => window.history.replaceState(null, '', '/'));

const openApp = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} usagePollMs={60_000} />);
const newRunPanel = async () => within(await screen.findByRole('complementary', { name: /^New run in / }));
const usageLine = async () => within(await screen.findByRole('region', { name: 'Claude usage' }));
const shown = (el: HTMLElement) => (el as HTMLSelectElement).selectedOptions[0]?.textContent;
type Scope = ReturnType<typeof within>;
/** New run's or Start's "Account: … ▾" (maintainer 2026-12-08), as every header's, and its open menu. */
const panelChip = (panel: Scope, name: RegExp | string = /^Account: /) => panel.findByRole('button', { name });
const chipMenu = () => within(screen.getByRole('menu', { name: 'Claude account' }));
/** The chip's items after the accounts ("Save Work for bugfix", "Saved for bugfix", "Set Work for Tako", Add, Manage),
 *  each with whether it is greyed out. Opens the menu, reads it and closes it again, so it can be waited for. */
async function chipSaves(panel: Scope): Promise<[string | null, boolean][]> {
  const chip = await panelChip(panel);
  fireEvent.click(chip);
  const items = chipMenu().getAllByRole('menuitem').map((el): [string | null, boolean] => [el.textContent, el.getAttribute('aria-disabled') === 'true']);
  fireEvent.click(chip);
  return items;
}
/** Picks an account on the chip by its menu words, "Private · Max". */
async function pickOnChip(panel: Scope, account: string) {
  fireEvent.click(await panelChip(panel));
  fireEvent.click(chipMenu().getByRole('menuitemradio', { name: account }));
}
/** One of the chip's saves, "Save Private for nightly": it saves the account the chip shows, at once. */
async function saveVia(panel: Scope, item: string) {
  fireEvent.click(await panelChip(panel));
  fireEvent.click(chipMenu().getByRole('menuitem', { name: item }));
}
const ADD_MANAGE: [string, boolean][] = [['Add account…', false], ['Manage accounts…', false]];

/** The recorded server with three accounts and `nightly`, a ready copy of quick in Tako (its row has Run and Account…).
 *  `sent` collects E11's bodies. */
async function withAccounts(): Promise<{ server: Server; sent: NewRunBody[] }> {
  const real = fixtureServer({ accounts: true });
  await real.createTemplate(TAKO, { name: 'nightly', from: 'quick' });
  const sent: NewRunBody[] = [];
  return { server: { ...real, createRun: (p, body) => { sent.push(body); return real.createRun(p, body); } }, sent };
}

describe('one account: nothing changes (api.md §45.11)', () => {
  it('no picker in New run (its chip shows the one account), no Account… on a pipeline row, no row mark, the usage line as before; Accounts… is there', async () => {
    const real = fixtureServer();
    await real.createTemplate(TAKO, { name: 'nightly', from: 'quick' });
    openApp(real);
    const usage = await usageLine();
    expect(usage.queryAllByRole('group')).toEqual([]);
    expect(usage.getByRole('button', { name: 'Accounts…' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    await panel.findByRole('combobox', { name: 'Model' });
    expect(panel.queryByRole('combobox', { name: 'Account' })).toBeNull();
    // The chip shows the one account, as every header; nothing to save with one.
    fireEvent.click(await panelChip(panel, 'Account: Default'));
    expect(chipMenu().getAllByRole('menuitem').map((el) => el.textContent)).toEqual(['Add account…', 'Manage accounts…']);
    const tako = await pipelinesOf('Tako');
    await tako.findByRole('button', { name: 'Run nightly' });
    expect(tako.queryByRole('button', { name: 'Account of nightly' })).toBeNull();
  });
});

describe('two or more accounts', () => {
  it("the pipeline row saves its account (E84) and shows it; New run preselects it with (pipeline); a change goes into E11's `account` and is not saved", async () => {
    const { server, sent } = await withAccounts();
    openApp(server);
    const tako = await pipelinesOf('Tako');
    fireEvent.click(await tako.findByRole('button', { name: 'Account of nightly' }));
    fireEvent.change(tako.getByRole('combobox', { name: 'Saved account of nightly' }), { target: { value: 'private' } });
    // On the row's second line, since it is not the default.
    await waitFor(() => expect(tako.getByRole('button', { name: /^nightly/ }).querySelector('[data-pipeline-account]')?.textContent).toBe('Private'));
    expect((await server.templates(TAKO, 'full')).templates.find((t) => t.name === 'nightly')?.account).toBe('private');

    fireEvent.click(tako.getByRole('button', { name: 'Run nightly' }));
    const panel = await newRunPanel();
    expect(await panelChip(panel, 'Account: Private')).toBeTruthy();
    // Saved for the pipeline: the chip's menu says so, greyed out.
    expect(await chipSaves(panel)).toEqual([['Saved for nightly', true], ['Set Private for Tako', false], ...ADD_MANAGE]);
    // Not logged in: greyed out, saying so.
    fireEvent.click(await panelChip(panel));
    expect(chipMenu().getByRole('menuitemradio', { name: 'Spare · not logged in' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(chipMenu().getByRole('menuitemradio', { name: 'Work · Team' }));
    expect(panel.getByRole('button', { name: 'account Work' })).toBeTruthy();
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'Nightly check' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].account).toBe('default');
    expect((await server.templates(TAKO, 'full')).templates.find((t) => t.name === 'nightly')?.account).toBe('private');
  });

  it('the chip saves the account it shows for the pipeline (E84), named: "Save Private for nightly", then "Saved for nightly"; E11 sends no `account`', async () => {
    const { server, sent } = await withAccounts();
    openApp(server);
    const tako = await pipelinesOf('Tako');
    fireEvent.click(await tako.findByRole('button', { name: 'Run nightly' }));
    const panel = await newRunPanel();
    // Nothing saved: the chip shows the project's account, and its item saves that one, by name.
    await panelChip(panel, 'Account: Work');
    expect(await chipSaves(panel)).toEqual([['Save Work for nightly', false], ['Set Work for Tako', false], ...ADD_MANAGE]);
    await pickOnChip(panel, 'Private · Max');
    await saveVia(panel, 'Save Private for nightly');
    await waitFor(async () => expect((await server.templates(TAKO, 'full')).templates.find((t) => t.name === 'nightly')?.account).toBe('private'));
    // Saved: the chip names Private and has the focus back; its item says it is saved.
    await waitFor(() => expect(document.activeElement).toBe(panel.getByRole('button', { name: 'Account: Private' })));
    await waitFor(async () => expect((await chipSaves(panel))[0]).toEqual(['Saved for nightly', true]));
    // The row reads E15 again and shows it.
    await waitFor(async () => expect((await pipelinesOf('Tako')).getByRole('button', { name: /^nightly/ }).querySelector('[data-pipeline-account]')?.textContent).toBe('Private'));
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'Nightly check' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect('account' in sent[0]).toBe(false);
  });

  it('untouched, New run sends no `account`: the server resolves it', async () => {
    const { server, sent } = await withAccounts();
    openApp(server);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    await panelChip(panel);
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect('account' in sent[0]).toBe(false);
  });

  it('New run shows the account as every header does: "Account: Work ▾", its menu the accounts, the saves, Add and Manage; a pick sets this run\'s', async () => {
    const { server } = await withAccounts();
    openApp(server);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    // Just Claude (solo) is saved on private in the recording.
    expect(await panelChip(panel, 'Account: Private')).toBeTruthy();
    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    const button = await panelChip(panel, 'Account: Work');
    // No sentence about the work seat any more.
    expect(panel.queryByText(/settings apply/)).toBeNull();
    fireEvent.click(button);
    const items = chipMenu();
    expect(items.getAllByRole('menuitemradio').map((el) => [el.textContent, el.getAttribute('aria-checked')]))
      .toEqual([['✓Work · Team', 'true'], ['Private · Max', 'false'], ['Spare · not logged in', 'false']]);
    expect(items.getAllByRole('menuitem').map((el) => el.textContent))
      .toEqual(['Save Work for bugfix', 'Set Work for Tako', 'Add account…', 'Manage accounts…']);
    fireEvent.click(items.getByRole('menuitemradio', { name: 'Private · Max' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(await panelChip(panel, 'Account: Private'));
    // This run's change, as a pick in Options: Start's row says it.
    expect(panel.getByRole('button', { name: 'account Private' })).toBeTruthy();
    // Back to the preset: no change.
    fireEvent.click(panel.getByRole('button', { name: 'Account: Private' }));
    fireEvent.click(chipMenu().getByRole('menuitemradio', { name: 'Work · Team' }));
    expect(panel.queryByRole('button', { name: /^account / })).toBeNull();
  });

  it("New run's chip: a refused save says the server's words under the chip, and nothing is saved", async () => {
    const { server: real } = await withAccounts();
    const server: Server = { ...real, accounts: { ...real.accounts, setProject: () => Promise.reject(new Error('Tako cannot write projects.json')) } };
    openApp(server);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(await panel.findByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    await panelChip(panel, 'Account: Work');
    await saveVia(panel, 'Set Work for Tako');
    expect((await panel.findByRole('alert')).textContent).toBe(' Tako cannot write projects.json');
    await waitFor(() => expect(document.activeElement).toBe(panel.getByRole('button', { name: 'Account: Work' })));
    expect((await real.listProjects()).find((p) => p.id === TAKO)?.account ?? null).toBeNull();
  });

  it('the chip\'s "Set Private for Tako" saves the account it shows for the project (E83); then "Saved for Tako"', async () => {
    const { server } = await withAccounts();
    openApp(server);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(await panel.findByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    await panelChip(panel, 'Account: Work');
    await pickOnChip(panel, 'Private · Max');
    await saveVia(panel, 'Set Private for Tako');
    await waitFor(async () => expect((await server.listProjects()).find((p) => p.id === TAKO)?.account).toBe('private'));
    await waitFor(async () => expect(await chipSaves(panel)).toEqual([['Save Private for bugfix', false], ['Saved for Tako', true], ...ADD_MANAGE]));
    expect(await panelChip(panel, 'Account: Private')).toBeTruthy();
    // The project's account is the preset now: no change for this run.
    expect(panel.queryByRole('button', { name: /^account / })).toBeNull();
  });

  it('"Per stage…" gains an account column; a stage set apart goes into `stages`', async () => {
    const { server, sent } = await withAccounts();
    openApp(server);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    fireEvent.click(await panel.findByRole('button', { name: 'Per stage…' }));
    const review = await panel.findByRole('combobox', { name: 'Account of review' });
    expect(shown(review)).toBe('as for the run (Work)');
    fireEvent.change(review, { target: { value: 'private' } });
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-1: totals' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].stages).toEqual({ review: { account: 'private' } });
  });

  it('the Schedule… form shows the pipeline\'s account as text', async () => {
    const { server } = await withAccounts();
    await server.accounts.setPipeline(TAKO, 'nightly', 'private');
    openApp(server);
    const tako = await pipelinesOf('Tako');
    fireEvent.click(await tako.findByRole('button', { name: 'Schedule nightly' }));
    const form = within(await screen.findByRole('complementary', { name: 'Schedule nightly in Tako' }));
    expect(await form.findByText('Account: Private (pipeline). Change it on the pipeline row.')).toBeTruthy();
    expect(form.queryByRole('combobox', { name: 'Account' })).toBeNull();
  });

  it("the Schedule… estimate on Private says Private's window level, never Work's", async () => {
    const { server } = await withAccounts();
    await server.accounts.setPipeline(TAKO, 'nightly', 'private');
    const work = (await server.allRuns()).accounts?.find((a) => a.id === 'default')?.usage?.fiveHour?.used;
    const priv = (await server.allRuns()).accounts?.find((a) => a.id === 'private')?.usage?.fiveHour?.used;
    expect(work).not.toBe(priv);
    openApp(server);
    const tako = await pipelinesOf('Tako');
    fireEvent.click(await tako.findByRole('button', { name: 'Schedule nightly' }));
    const form = await screen.findByRole('complementary', { name: 'Schedule nightly in Tako' });
    fireEvent.change(within(form).getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    const line = await waitFor(() => {
      const p = [...form.querySelectorAll<HTMLElement>('p[title]')].find((x) => x.textContent?.includes('5-hour window'));
      if (!p) throw new Error('no estimate yet');
      return p;
    });
    expect(line.textContent).toContain(`(now ${Math.round((priv ?? 0) * 100)}%)`);
  });

  it('a pipeline row is two lines: the whole name with its saved account as "· Private", then ▶ Run, Schedule…, Account…, Files, Archive', async () => {
    const { server } = await withAccounts();
    await server.accounts.setPipeline(TAKO, 'nightly', 'private');
    openApp(server);
    const tako = await pipelinesOf('Tako');
    const open = await tako.findByRole('button', { name: /^nightly/ });
    // Line 1 (maintainer 2026-12-09): the name and the account in one text, nothing that cuts it.
    await waitFor(() => expect(open.querySelector('.pipelineName')?.textContent).toBe('nightly · Private'));
    expect(open.querySelector('[data-pipeline-account]')?.textContent).toBe('Private');
    expect(open.querySelector('.pipelineName')?.className).toBe('pipelineName');
    // Beside it, priority and to-dos as two small chips (api.md §48.8).
    const chips = open.nextElementSibling as HTMLElement;
    expect(chips.className).toBe('pipelineChips');
    expect([...chips.children].map((b) => b.getAttribute('aria-label'))).toEqual(['Priority of nightly', 'To-dos of nightly']);
    // Line 2: the actions, in their own box after them, in this order.
    const actions = chips.nextElementSibling as HTMLElement;
    expect(actions.className).toBe('pipelineActions');
    expect([...actions.children].map((b) => b.getAttribute('aria-label'))).toEqual(['Run nightly', 'Schedule nightly', 'Account of nightly', 'Files of nightly', 'Archive nightly']);
  });

  it('the usage box: a full block for every logged-in account, each with its name, rows and ↻; a logged-out one is a line with Log in…', async () => {
    const { server } = await withAccounts();
    openApp(server);
    const usage = await usageLine();
    await waitFor(() => expect(usage.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Work usage', 'Private usage', 'Spare usage']));
    // Maintainer 2026-12-09: nothing folded; each block whole, as the default's.
    const privat = within(usage.getByRole('group', { name: 'Private usage' }));
    expect(privat.getByRole('heading', { name: 'Private' })).toBeTruthy();
    expect(privat.getByText('5h 3%', { exact: false })).toBeTruthy();
    expect(privat.getByRole('button', { name: 'Refresh usage of Private' })).toBeTruthy();
    // Spare is not logged in: one line, no ↻ that could only fail; Log in… opens Accounts (conductor 2026-12-09).
    const spare = within(usage.getByRole('group', { name: 'Spare usage' }));
    expect(spare.getByText(/· not logged in/)).toBeTruthy();
    expect(spare.queryByRole('button', { name: 'Refresh usage of Spare' })).toBeNull();
    fireEvent.click(spare.getByRole('button', { name: 'Log in…' }));
    expect(await screen.findByRole('complementary', { name: 'Accounts' })).toBeTruthy();
  });
});

describe('Start (E4): the account (api.md §45.11)', () => {
  /** The recorded server with accounts and Tako's recorded runs; `bodies` collects E4. */
  function startOn(prepare: (server: Server) => Promise<unknown>) {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    const real = fixtureServer({ accounts: true });
    const runs = real.runs(TAKO);
    const bodies: StartBody[] = [];
    const source = { ...runs, start: (id: string, body: StartBody) => { bodies.push(body); return runs.start(id, body); } };
    void prepare(real).then(() => openApp({ ...real, runs: (id) => (id === TAKO ? source : real.runs(id)) }));
    return bodies;
  }

  it("preselects the pipeline's saved account with (pipeline); untouched, E4 has no `account`", async () => {
    const bodies = startOn((s) => s.accounts.setPipeline(TAKO, 'bugfix', 'private'));
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    expect(await panelChip(panel, 'Account: Private')).toBeTruthy();
    await waitFor(async () => expect((await chipSaves(panel))[0]).toEqual(['Saved for bugfix', true]));
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect('account' in bodies[0]).toBe(false);
  });

  it("Start's chip: picking Private sends `account`", async () => {
    const bodies = startOn(async () => {});
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    fireEvent.click(await panelChip(panel, 'Account: Work'));
    fireEvent.click(chipMenu().getByRole('menuitemradio', { name: 'Private · Max' }));
    expect(await panelChip(panel, 'Account: Private')).toBeTruthy();
    expect(panel.queryByRole('combobox', { name: 'Account' })).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].account).toBe('private');
  });

  it("Start's chip: \"Save Private for bugfix\" (E84) and \"Set Private for Tako\" (E83) save the account it shows; E4 then sends no `account`", async () => {
    const holder: { server?: Server } = {};
    const bodies = startOn(async (s) => { holder.server = s; });
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    await panelChip(panel, 'Account: Work');
    await pickOnChip(panel, 'Private · Max');
    await saveVia(panel, 'Save Private for bugfix');
    await waitFor(async () => expect((await holder.server!.templates(TAKO, 'full')).templates.find((t) => t.name === 'bugfix')?.account).toBe('private'));
    await waitFor(async () => expect(await chipSaves(panel)).toEqual([['Saved for bugfix', true], ['Set Private for Tako', false], ...ADD_MANAGE]));
    await saveVia(panel, 'Set Private for Tako');
    await waitFor(async () => expect((await holder.server!.listProjects()).find((p) => p.id === TAKO)?.account).toBe('private'));
    await waitFor(async () => expect(await chipSaves(panel)).toEqual([['Saved for bugfix', true], ['Saved for Tako', true], ...ADD_MANAGE]));
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect('account' in bodies[0]).toBe(false);
  });
});

describe('a run on accounts (api.md §45.11)', () => {
  /** The recorded server with accounts, Tako's runs being account-switch and mixed-accounts; `answers` collects E5. */
  function accountRuns(run: string) {
    window.history.replaceState(null, '', `/?run=${run}`);
    const real = fixtureServer({ accounts: true });
    const runs = fixtureSource('accounts/runs.json', TAKO);
    const answers: AnswerBody[] = [];
    const source = { ...runs, answer: (id: string, body: AnswerBody) => { answers.push(body); return runs.answer(id, body); } };
    openApp({ ...real, runs: (id) => (id === TAKO ? source : real.runs(id)) });
    return answers;
  }

  it("a chat's account is the header's chip (AccountChipWork), not a picker of its own next to the model", async () => {
    accountRuns('account-switch');
    expect(await screen.findByRole('button', { name: 'Account: Private' })).toBeTruthy();
    await screen.findByRole('combobox', { name: 'Model' });
    expect(screen.queryByRole('combobox', { name: 'Account' })).toBeNull();
  });

  it('the run row shows its account, muted; the header says mixed with each stage in the tooltip', async () => {
    accountRuns('mixed-accounts');
    const head = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-run-account]');
      if (!el) throw new Error('no account in the header yet');
      return el;
    });
    expect(head.textContent).toBe('Account: mixed');
    expect(head.title).toContain('review: Work');
    // Stage details name where the account came from (§45.2 `from`).
    fireEvent.click(document.querySelector<HTMLElement>('.react-flow__node[data-id="review"]')!);
    const details = await screen.findByRole('complementary', { name: 'Details of review' });
    expect(details.querySelector('[data-account]')?.textContent).toBe('Account: Work (this run)');
    const list = within(await screen.findByRole('list', { name: 'Runs in Tako' }));
    // On the status line, and only a non-default account: account-switch is on Private now, mixed-accounts on Work.
    await waitFor(() => expect([...list.getAllByRole('listitem')].map((li) => li.querySelector('[data-row-account]')?.textContent ?? null))
      .toEqual(['Private · ', 'Private · ', null]));
  });
});

describe('the usage box follows the active tab (api.md §45.11)', () => {
  it("the tab's account comes first, marked in use; another tab moves the mark", async () => {
    window.history.replaceState(null, '', '/?run=account-switch');
    const real = fixtureServer({ accounts: true });
    openApp({ ...real, runs: (id) => (id === TAKO ? fixtureSource('accounts/runs.json', TAKO) : real.runs(id)) });
    const usage = await usageLine();
    const marked = () => usage.getAllByRole('group').filter((g) => g.hasAttribute('data-in-use')).map((g) => g.getAttribute('aria-label'));
    await waitFor(() => expect(usage.getAllByRole('group')[0].getAttribute('aria-label')).toBe('Private usage'));
    expect(marked()).toEqual(['Private usage']);
    const list = within(await screen.findByRole('list', { name: 'Runs in Tako' }));
    const row = (await list.findAllByRole('listitem')).find((li) => li.textContent?.includes('mixed-accounts'));
    fireEvent.click(within(row!).getAllByRole('button')[0]);
    await waitFor(() => expect(usage.getAllByRole('group')[0].getAttribute('aria-label')).toBe('Work usage'));
    expect(marked()).toEqual(['Work usage']);
  });
});

describe('Accounts… (api.md §45.11)', () => {
  it('lists each account; Add shows the one login command with Copy and Check', async () => {
    const server = fixtureServer({ accounts: true });
    const copied: string[] = [];
    let lists = 0;
    render(<AccountsPanel api={server.accounts} onChange={() => { lists++; }} onClose={() => {}} copy={async (t) => { copied.push(t); }} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Accounts' }));
    expect(await panel.findByText('Work · you@corp.example · Team (default)')).toBeTruthy();
    expect(panel.getByText('Private · you@example.com · Max')).toBeTruthy();
    // E82 ran when it opened.
    await waitFor(() => expect(lists).toBeGreaterThan(0));

    fireEvent.click(panel.getByRole('button', { name: 'Add account…' }));
    fireEvent.change(panel.getByRole('textbox', { name: 'Account name' }), { target: { value: 'Side job' } });
    fireEvent.click(panel.getByRole('button', { name: 'Add' }));
    const command = "CLAUDE_CONFIG_DIR='/Users/you/.tako/accounts/side-job' claude auth login";
    expect(await panel.findByText(command)).toBeTruthy();
    const row = within(panel.getByText(command).closest('li') as HTMLElement);
    expect(row.getByText(LOGIN_HINT)).toBeTruthy();
    fireEvent.click(row.getByRole('button', { name: 'Copy the login command of Side job' }));
    await waitFor(() => expect(copied).toEqual([command]));
    fireEvent.click(row.getByRole('button', { name: 'Check Side job' }));
    await waitFor(() => expect(row.getByRole('button', { name: 'Check Side job' })).toHaveProperty('disabled', false));
  });

  it("E80 answering after E82 does not put back the unchecked list: the check's `problem` and login stay", async () => {
    const server = fixtureServer({ accounts: true });
    const before = await server.accounts.list();
    const checked = before.map((a) => (a.id === 'private' ? { ...a, loggedIn: false, problem: 'Claude Code reads /x instead of /y for this account.' } : a));
    let answerList: (l: Account[]) => void = () => {};
    const api = { ...server.accounts, list: () => new Promise<Account[]>((ok) => { answerList = ok; }), check: () => Promise.resolve(checked) };
    render(<AccountsPanel api={api} onChange={() => {}} onClose={() => {}} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Accounts' }));
    expect(await panel.findByText('Claude Code reads /x instead of /y for this account.')).toBeTruthy();
    answerList(before);
    await new Promise((r) => setTimeout(r, 0));
    expect(panel.getByText('Claude Code reads /x instead of /y for this account.')).toBeTruthy();
  });

  it('Rename changes the name only (E81 with id)', async () => {
    const server = fixtureServer({ accounts: true });
    render(<AccountsPanel api={server.accounts} onChange={() => {}} onClose={() => {}} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Accounts' }));
    fireEvent.click(await panel.findByRole('button', { name: 'Rename Private' }));
    fireEvent.change(panel.getByRole('textbox', { name: 'Name of Private' }), { target: { value: 'Home' } });
    fireEvent.click(panel.getByRole('button', { name: 'Save' }));
    expect(await panel.findByText('Home · you@example.com · Max')).toBeTruthy();
    expect((await server.accounts.list()).find((a) => a.id === 'private')?.name).toBe('Home');
    // The focus is back on the renamed row's Rename, not the page body.
    await waitFor(() => expect(document.activeElement).toBe(panel.getByRole('button', { name: 'Rename Home' })));
  });

  it("Cancel puts the focus back on the row's Rename", async () => {
    const server = fixtureServer({ accounts: true });
    render(<AccountsPanel api={server.accounts} onChange={() => {}} onClose={() => {}} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Accounts' }));
    fireEvent.click(await panel.findByRole('button', { name: 'Rename Work' }));
    fireEvent.click(panel.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(panel.getByRole('button', { name: 'Rename Work' })));
  });
});

describe('Rules: the managed row (api.md §45.9)', () => {
  it("a new run on the work seat shows that Corp's managed settings may apply", async () => {
    const server = fixtureServer({ accounts: true });
    render(<RulesPanel api={server.rules} project={TAKO} projectName="Tako" run={null} onClose={() => {}} />);
    expect(await screen.findByText("Corp's managed settings may apply to runs on Work (Team). Tako cannot list them.")).toBeTruthy();
  });

  it('one account: no such row', async () => {
    const answer = await fixtureServer().rules.read(TAKO, null);
    expect(answer.rules.some((r) => r.kind === 'managed')).toBe(false);
  });
});

describe('usage counts per account: the estimate and Spend (api.md §45.6)', () => {
  it("E38 takes the stages' accounts; the line names each account's window share", async () => {
    const real = fixtureServer({ accounts: true });
    const asked: EstimateBody[] = [];
    openApp({ ...real, estimate: (p, body) => { asked.push(body); return real.estimate(p, body); } });
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    fireEvent.click(await panel.findByRole('button', { name: 'Per stage…' }));
    fireEvent.change(await panel.findByRole('combobox', { name: 'Account of review' }), { target: { value: 'private' } });
    await waitFor(() => expect(asked.at(-1)?.stages).toEqual({ review: { account: 'private' } }));
    const line = await waitFor(() => {
      const p = [...document.querySelectorAll<HTMLElement>('p[title]')].find((x) => x.textContent?.includes("Private's 5-hour window"));
      if (!p) throw new Error('no line for two accounts yet');
      return p;
    });
    expect(line.textContent).toMatch(/^.*≈ .* of Work's 5-hour window \(now \d+%\) · ≈ .* of Private's 5-hour window · about \$/);
    expect(line.title).toMatch(/^review \(.*\): .*, on Private$/m);
  });

  it('the recorded server splits E38 by account: the run\'s share, and one entry per other account', async () => {
    const e = await fixtureServer({ accounts: true }).estimate(TAKO, {
      template: 'bugfix', parameters: { builder: 'backend-engineer' }, skipped: [], stages: { review: { account: 'private' } },
    });
    expect(e.account).toBe('default');
    expect(e.stages.find((x) => x.block === 'review')?.account).toBe('private');
    expect(e.otherAccounts.map((o) => o.account)).toEqual(['private']);
    // One account: the answer as before, nothing split.
    expect((await fixtureServer().estimate(TAKO, { template: 'bugfix', parameters: { builder: 'backend-engineer' }, skipped: [] })).otherAccounts).toEqual([]);
  });

  it("Spend has an account switch; another account's answer is asked with `account` and shown only under it", async () => {
    const real = fixtureServer({ accounts: true });
    const accounts: Account[] = await real.accounts.list();
    const calls: [SpendRange, string | undefined][] = [];
    render(
      <AccountsContext.Provider value={accounts}>
        <SpendView load={(range, account) => { calls.push([range, account]); return real.spend(range, account); }} pollMs={60_000} />
      </AccountsContext.Provider>,
    );
    const view = within(await screen.findByRole('region', { name: 'Spend' }));
    const switcher = within(view.getByRole('group', { name: 'Account' }));
    expect(switcher.getByRole('button', { name: 'Work' }).getAttribute('aria-pressed')).toBe('true');
    expect(await view.findByRole('list', { name: 'Spend by project' })).toBeTruthy();
    fireEvent.click(switcher.getByRole('button', { name: 'Private' }));
    await waitFor(() => expect(calls.at(-1)).toEqual(['week', 'private']));
    await waitFor(() => expect(view.queryByRole('list', { name: 'Spend by project' })).toBeNull());
    expect(calls[0]).toEqual(['week', undefined]);
  });

  it('one account: Spend has no account switch', async () => {
    const real = fixtureServer();
    render(<SpendView load={real.spend} pollMs={60_000} />);
    const view = within(await screen.findByRole('region', { name: 'Spend' }));
    await view.findByRole('list', { name: 'Spend by project' });
    expect(view.queryByRole('group', { name: 'Account' })).toBeNull();
  });
});

describe('the daily budget per account (api.md §45.6)', () => {
  afterEach(() => fixtureAccountWeek.clear());
  const EVERY_DAY = { days: [...WEEKDAYS], mode: 'pause' as const };

  /** The recorded server with accounts and `nightly`; `started` collects the E11 bodies the server took. */
  async function paused(which: 'private' | 'default') {
    if (which === 'private') fixtureAccountWeek.set('private', 0.95);
    const real = fixtureServer({ accounts: true });
    await real.createTemplate(TAKO, { name: 'nightly', from: 'quick' });
    // The one paused account pauses every day; the other keeps its default setting (warn).
    await real.saveDailyBudget(EVERY_DAY, which === 'default' ? undefined : which);
    const started: NewRunBody[] = [];
    const server: Server = { ...real, createRun: (p, body) => real.createRun(p, body).then((id) => { started.push(body); return id; }) };
    return { server, started };
  }
  const guard = () => screen.queryByRole('region', { name: 'Daily budget reached' });
  async function startBugfix(account?: string) {
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    if (account) await pickOnChip(panel, account);
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-1: totals' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
  }

  it("Private paused, Work not: a run on Work starts; on Private, Start anyway says Private's week", async () => {
    const { server, started } = await paused('private');
    openApp(server);
    await startBugfix();
    await waitFor(() => expect(started).toHaveLength(1));
    expect(guard()).toBeNull();
    await startBugfix('Private · Max');
    const card = await screen.findByRole('region', { name: 'Daily budget reached' });
    expect(card.textContent).toContain('The week is at 95%');
    expect(started).toHaveLength(1);
  });

  it("Work paused, Private not: a run on Work gets Start anyway with Work's week; on Private it starts", async () => {
    const { server, started } = await paused('default');
    openApp(server);
    await startBugfix();
    const card = await screen.findByRole('region', { name: 'Daily budget reached' });
    expect(card.textContent).toContain('The week is at 82%');
    await pickOnChip(await newRunPanel(), 'Private · Max');
    fireEvent.click((await newRunPanel()).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(started).toHaveLength(1));
    expect(started[0].account).toBe('private');
  });

  const SKIPPED = "When your daily budget pauses new runs, that day's run is skipped.";
  async function scheduleForm(server: Server) {
    openApp(server);
    const tako = await pipelinesOf('Tako');
    fireEvent.click(await tako.findByRole('button', { name: 'Schedule nightly' }));
    const form = within(await screen.findByRole('complementary', { name: 'Schedule nightly in Tako' }));
    await form.findByText(/^Account: /);
    return form;
  }

  it("Schedule…: a pipeline on Private says the skip when Private pauses, though Work does not", async () => {
    const { server } = await paused('private');
    await server.accounts.setPipeline(TAKO, 'nightly', 'private');
    expect((await scheduleForm(server)).getByText(SKIPPED)).toBeTruthy();
  });

  it('Schedule…: a pipeline on Private says no skip when only Work pauses; one on Work does', async () => {
    const { server } = await paused('default');
    await server.accounts.setPipeline(TAKO, 'nightly', 'private');
    expect((await scheduleForm(server)).queryByText(SKIPPED)).toBeNull();
  });

  it('Schedule…: a pipeline on Work says the skip when Work pauses', async () => {
    const { server } = await paused('default');
    expect((await scheduleForm(server)).getByText(SKIPPED)).toBeTruthy();
  });
});

describe('a follow-up from a run keeps its account (api.md §45.2, §45.6)', () => {
  it('"Ask Claude to merge it" on a run of a pipeline saved on Private, in a project with no account: the chat goes to Private', async () => {
    window.history.replaceState(null, '', '/?run=quick-worktree');
    const real = fixtureServer({ accounts: true });
    await real.accounts.setPipeline(TAKO, 'quick', 'private');
    expect((await real.listProjects()).find((p) => p.id === TAKO)?.account).toBeNull();
    // The run started after that save: run-started froze Private from the pipeline, as E11 resolves it.
    const runs = fixtureSource('runs.json', TAKO);
    const frozen = (events: readonly TakoEvent[]) => events.map((e) => (e.type === 'run-started'
      ? parseEvent({ ...e.raw, account: { id: 'private', from: 'pipeline' } }) : e));
    const check: MergeCheck = parseMergeCheck(conflict);
    const source: Source = {
      ...runs,
      loadRun: async (id) => {
        const d = await runs.loadRun(id);
        return id === 'quick-worktree' ? { ...d, events: frozen(d.events) } : d;
      },
      follow: (id, after, onEvent, onProblem, ends) =>
        runs.follow(id, after, (e) => onEvent(id === 'quick-worktree' ? frozen([e])[0] : e), onProblem, ends),
      mergeCheck: () => Promise.resolve(check),
    };
    const created: NewRunBody[] = [];
    openApp({
      ...real,
      runs: (id) => (id === TAKO ? source : real.runs(id)),
      createRun: (_p, body) => { created.push(body); return Promise.resolve('2026-11-26-solo-cherry-pick'); },
    });
    const panel = await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Ask Claude to merge it' }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({ template: 'solo', account: 'private' });
  });
});

describe('an unreadable ~/.tako/projects.json (api.md §45.2)', () => {
  const BROKEN = '/Users/you/.tako/projects.json is not valid JSON; fix or delete it first';
  afterEach(() => {
    fixtureProjectsFile.broken = null;
  });

  it("New run shows the 409 in the server's words and starts nothing", async () => {
    fixtureProjectsFile.broken = BROKEN;
    const { server, sent } = await withAccounts();
    openApp(server);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect((await panel.findByRole('alert')).textContent).toBe(BROKEN);
    expect(screen.getByRole('complementary', { name: /^New run in / })).toBeTruthy();
  });

  it("Start shows the 409 in the server's words", async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    fixtureProjectsFile.broken = BROKEN;
    openApp(fixtureServer({ accounts: true }));
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    expect((await panel.findByRole('alert')).textContent).toBe(BROKEN);
  });
});

describe('after the UX check (api.md §45.11)', () => {
  it('Accounts… opens over a block panel and Escape closes it, the focus back on ⋯', async () => {
    openApp(fixtureServer({ accounts: true }));
    await screen.findByRole('complementary', { name: 'Details of approve' });
    const opener = (await usageLine()).getByRole('button', { name: 'Accounts…' });
    opener.focus();
    fireEvent.click(opener);
    expect(await screen.findByRole('complementary', { name: 'Accounts' })).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: 'Details of approve' })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Accounts' })).toBeNull());
    expect(document.activeElement).toBe(opener);
    expect(await screen.findByRole('complementary', { name: 'Details of approve' })).toBeTruthy();
  });

  it('a chat whose copy to another account failed says so by name, and each turn after the switch says its account', async () => {
    window.history.replaceState(null, '', '/?run=account-switch');
    const real = fixtureServer({ accounts: true });
    const runs = fixtureSource('accounts/runs.json', TAKO);
    const lost = parseEventLines(lostLog);
    const source: Source = {
      ...runs,
      loadRun: async (id) => ({ ...(await runs.loadRun(id)), ...(id === 'account-switch' ? { events: lost } : {}) }),
      follow: (id, after, onEvent, onProblem, ends) =>
        (id === 'account-switch' ? (lost.filter((e) => e.seq > after).forEach(onEvent), () => {}) : runs.follow(id, after, onEvent, onProblem, ends)),
    };
    openApp({ ...real, runs: (id) => (id === TAKO ? source : real.runs(id)) });
    expect(await screen.findByText('The conversation could not move to Private; Claude started fresh with a recap')).toBeTruthy();
    // Said once: the turn's own "starts fresh" words are not repeated, and no account id shows.
    expect(screen.queryByText('Claude lost the earlier conversation; it starts fresh from here.')).toBeNull();
    expect(screen.queryByText(/to private\b/)).toBeNull();
    const footers = [...document.querySelectorAll('li')].map((li) => li.textContent ?? '').filter((t) => /^Turn \d/.test(t));
    expect(footers.map((t) => /on Private/.test(t))).toEqual([false, false, true, true]);
  });

  it('Remove asks first, never offers the default, and a pipeline saved on it shows it missing', async () => {
    const server = fixtureServer({ accounts: true });
    await server.createTemplate(TAKO, { name: 'nightly', from: 'quick' });
    await server.accounts.setPipeline(TAKO, 'nightly', 'private');
    openApp(server);
    fireEvent.click((await usageLine()).getByRole('button', { name: 'Accounts…' }));
    const panel = within(await screen.findByRole('complementary', { name: 'Accounts' }));
    await panel.findByText('Private · you@example.com · Max');
    expect(panel.queryByRole('button', { name: 'Remove Work' })).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: 'Remove Private' }));
    const confirm = within(panel.getByRole('group', { name: 'Remove Private?' }));
    fireEvent.click(confirm.getByRole('button', { name: 'Keep' }));
    expect((await server.accounts.list()).some((a) => a.id === 'private')).toBe(true);
    fireEvent.click(panel.getByRole('button', { name: 'Remove Private' }));
    fireEvent.click(within(panel.getByRole('group', { name: 'Remove Private?' })).getByRole('button', { name: 'Remove Private' }));
    await waitFor(() => expect(panel.queryByText('Private · you@example.com · Max')).toBeNull());
    expect((await server.accounts.list()).map((a) => a.id)).toEqual(['default', 'spare']);
    await expect(server.accounts.remove('default')).rejects.toThrow("default is Claude Code's own login; it cannot be removed.");
    fireEvent.click(panel.getByRole('button', { name: 'Close' }));
    const tako = await pipelinesOf('Tako');
    await waitFor(() => expect(tako.getByRole('button', { name: /^nightly/ }).querySelector('[data-pipeline-account]')?.textContent).toBe('private (missing)'));
  });

  it('Add puts the focus in the new row, listed after the default', async () => {
    const server = fixtureServer({ accounts: true });
    render(<AccountsPanel api={server.accounts} onChange={() => {}} onClose={() => {}} copy={async () => {}} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Accounts' }));
    await panel.findByText('Private · you@example.com · Max');
    fireEvent.click(panel.getByRole('button', { name: 'Add account…' }));
    fireEvent.change(panel.getByRole('textbox', { name: 'Account name' }), { target: { value: 'Side job' } });
    fireEvent.click(panel.getByRole('button', { name: 'Add' }));
    const copy = await panel.findByRole('button', { name: 'Copy the login command of Side job' });
    await waitFor(() => expect(document.activeElement).toBe(copy));
    expect([...document.querySelectorAll('[data-account]')].map((li) => li.getAttribute('data-account'))).toEqual(['default', 'private', 'spare', 'side-job']);
  });

  it("Escape closes a pipeline row's Account… and gives its button the focus back", async () => {
    const { server } = await withAccounts();
    openApp(server);
    const tako = await pipelinesOf('Tako');
    const button = await tako.findByRole('button', { name: 'Account of nightly' });
    fireEvent.click(button);
    const picker = tako.getByRole('combobox', { name: 'Saved account of nightly' });
    expect(shown(picker)).toBe("Project's account (Work)");
    fireEvent.keyDown(picker, { key: 'Escape' });
    expect(tako.queryByRole('combobox', { name: 'Saved account of nightly' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(tako.getByRole('button', { name: 'Account of nightly' })));
  });

  it('a built-in pipeline saves its account from New run (E84 takes shipped names)', async () => {
    const { server } = await withAccounts();
    openApp(server);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    await pickOnChip(panel, 'Private · Max');
    await saveVia(panel, 'Save Private for bugfix');
    await waitFor(async () => expect((await server.templates(TAKO, 'full')).templates.find((t) => t.name === 'bugfix')?.account).toBe('private'));
    await waitFor(async () => expect((await chipSaves(panel))[0]).toEqual(['Saved for bugfix', true]));
  });

  it('Spend offers only logged-in accounts', async () => {
    const real = fixtureServer({ accounts: true });
    render(
      <AccountsContext.Provider value={await real.accounts.list()}>
        <SpendView load={real.spend} pollMs={60_000} />
      </AccountsContext.Provider>,
    );
    const switcher = within(await screen.findByRole('group', { name: 'Account' }));
    expect(switcher.getAllByRole('button').map((b) => b.textContent)).toEqual(['Work', 'Private']);
  });

  it("the dev app's recorded server lists the account runs and answers Rules for them", async () => {
    const server = fixtureServer({ accounts: true });
    const ids = (await server.runs(TAKO).listRuns()).runs.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining(['account-switch', 'account-switch-lost', 'mixed-accounts']));
    const rules = await server.rules.read(TAKO, 'account-switch');
    expect(rules.account?.id).toBe('default');
    expect(rules.rules.some((r) => r.kind === 'managed')).toBe(true);
    const mixed = await server.rules.read(TAKO, 'mixed-accounts');
    expect(mixed.account?.id).toBe('private');
    // As recorded: only review runs on the work seat, and its managed row names it.
    expect(mixed.rules.filter((r) => r.kind === 'managed').map((r) => r.where)).toEqual([['review']]);
    render(<RulesPanel api={server.rules} project={TAKO} projectName="Tako" run="mixed-accounts" onClose={() => {}} />);
    const row = (await screen.findByText("Corp's managed settings may apply to runs on Work (Team). Tako cannot list them.")).closest('li');
    expect(row?.textContent).toContain('review');
  });
});

describe('after the UX re-check (api.md §45.11)', () => {
  it('the estimate is asked again when the resolved account changes: saved for the pipeline, it names Private', async () => {
    const { server } = await withAccounts();
    openApp(server);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    const estimateLine = (name: string) => waitFor(() => {
      const p = [...document.querySelectorAll<HTMLElement>('p[title]')].find((x) => x.textContent?.includes(`${name}'s 5-hour window`));
      if (!p) throw new Error(`no line for ${name} yet`);
      return p;
    });
    await estimateLine('Work');
    await pickOnChip(panel, 'Private · Max');
    await saveVia(panel, 'Save Private for bugfix');
    await waitFor(async () => expect((await chipSaves(panel))[0]).toEqual(['Saved for bugfix', true]));
    expect((await estimateLine('Private')).textContent).not.toContain("Work's");
  });

  it("a stage on another account than the run's says it on its card, after the model", async () => {
    window.history.replaceState(null, '', '/?run=mixed-accounts');
    openApp(fixtureServer({ accounts: true }));
    await waitFor(() => expect(document.querySelector('[data-id="review"] [data-card-account]')?.textContent).toBe(' · Work'));
    expect(document.querySelector('[data-id="fix"] [data-card-account]')).toBeNull();
  });

  it("Escape on Remove's confirm cancels only the confirm: the panel stays, Remove has the focus", async () => {
    const server = fixtureServer({ accounts: true });
    openApp(server);
    fireEvent.click((await usageLine()).getByRole('button', { name: 'Accounts…' }));
    const panel = within(await screen.findByRole('complementary', { name: 'Accounts' }));
    fireEvent.click(await panel.findByRole('button', { name: 'Remove Private' }));
    const keep = within(panel.getByRole('group', { name: 'Remove Private?' })).getByRole('button', { name: 'Keep' });
    fireEvent.keyDown(keep, { key: 'Escape' });
    expect(panel.queryByRole('group', { name: 'Remove Private?' })).toBeNull();
    expect(screen.getByRole('complementary', { name: 'Accounts' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(panel.getByRole('button', { name: 'Remove Private' })));
    expect((await server.accounts.list()).some((a) => a.id === 'private')).toBe(true);
  });
});
