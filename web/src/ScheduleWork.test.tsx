// Scheduled runs in the UI (api.md §44.11, §44.13): Schedule… on a pipeline row, the form, the Schedules group (next,
// last, On/Off, Install again, Edit, Delete, history), and a scheduled run's mark in the run list and the header.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Server } from './data';
import type { ScheduleBody, ScheduleSaved, Template } from './contract';
import { fixtureServer } from './fixtureSource';
import { fixtureLaunchctl, fixtureScheduleFile } from './fixtureSchedules';
import { PipelineList } from './PipelineList';
import { BELL_HINT, SchedulePanel } from './SchedulePanel';
import { pipelinesOf, showRuns } from './fixtures.test-util';

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(() => {
  fixtureLaunchctl.fails = null;
  fixtureScheduleFile.broken = null;
});

const TAKO = '-Users-you-dev-Tako';
/** The recorded server with `nightly`, a copy of quick in Tako: ready, offered, in its own worktree, so Run and
 *  Schedule… show (the recorded pipelines all have a problem). */
async function withNightly(): Promise<Server> {
  const server = fixtureServer();
  await server.createTemplate(TAKO, { name: 'nightly', from: 'quick' });
  return server;
}

const openApp = (server: Server = fixtureServer()) => render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} />);
const group = async () => within(await within(await screen.findByRole('navigation', { name: 'Pipelines' })).findByRole('region', { name: 'Schedules' }));
const row = async (name: RegExp) => within(await (await group()).findByRole('listitem', { name }));
const panel = (name: string) => within(screen.getByRole('complementary', { name }));
/** A line's words as read, the hidden signs left out. */
const said = (el: Element) => [...el.childNodes].map((n) => (n instanceof Element && n.getAttribute('aria-hidden') === 'true' ? '' : n.textContent)).join('').replace(/\s+/g, ' ').trim();

describe('Schedule… on a pipeline row', () => {
  const t = (name: string, over: Partial<Template> = {}): Template => ({
    name, source: 'repository', purpose: '', task: 'task', context: null, tree: 'worktree', problem: null, account: null, priority: null, todos: [], parameters: [], optional: [], ...over,
  });

  it('shows only beside Run: a ready pipeline the framework offers, in its own worktree, with no problem', async () => {
    const real = await withNightly();
    const ready = await real.template(TAKO, 'nightly');
    const all = [t('nightly'), t('in-main', { tree: 'main' }), t('broken', { problem: 'line 2: …' }), t('draft'), t('not-offered')];
    const server: Server = {
      ...real,
      // E15 under the framework leaves `not-offered` out; under `full`, every one.
      templates: async (_, framework) => ({ templates: framework === 'full' ? all : all.filter((x) => x.name !== 'not-offered'), agents: [], archived: [], pipelinesProblem: null }),
      // E27: `draft` has no stages yet.
      template: async (_, name) => (name === 'draft' ? { ...ready, graph: ready.graph && { ...ready.graph, blocks: [] } } : ready),
    };
    render(
      <PipelineList
        server={server} project="-Users-you-dev-shop" framework="pipelines" again="" current={null}
        onOpen={() => {}} onKeep={() => {}} onRun={() => {}} onArchived={() => {}} onOrder={() => {}} onSchedule={() => {}}
      />,
    );
    expect((await screen.findByRole('button', { name: 'Schedule nightly' })).previousElementSibling?.getAttribute('aria-label')).toBe('Run nightly');
    expect(screen.getByRole('button', { name: 'Run in-main' })).toBeTruthy();
    for (const name of ['in-main', 'broken', 'draft', 'not-offered']) expect(screen.queryByRole('button', { name: `Schedule ${name}` })).toBeNull();
  });

  it('the dev app\'s notes has a ready `nightly`: Run and Schedule… show on its row', async () => {
    openApp();
    const notes = await pipelinesOf('notes');
    expect((await notes.findByRole('button', { name: 'Schedule nightly' })).previousElementSibling?.getAttribute('aria-label')).toBe('Run nightly');
    // The recorded pipelines keep their problem: no Schedule… there.
    expect(notes.queryByRole('button', { name: 'Schedule rate-limiter' })).toBeNull();
  });

  it('opens the form: Save waits for a budget; the three lines always show; saved, the group lists it', async () => {
    openApp(await withNightly());
    // The open run's gate opens its panel by itself first; then the form is opened by hand.
    await screen.findByRole('complementary', { name: 'Details of approve' });
    const tako = await pipelinesOf('Tako');
    const opener = await tako.findByRole('button', { name: 'Schedule nightly' });
    opener.focus();
    fireEvent.click(opener);
    const form = panel('Schedule nightly in Tako');
    const save = form.getByRole('button', { name: 'Save schedule' });
    expect(save).toHaveProperty('disabled', true);
    // Why, in plain words next to Save; the budget fields hold no sample number that would look filled in.
    expect(save.nextElementSibling?.textContent).toBe('Set a budget to save');
    expect(form.getByLabelText('Pause at dollars for this run').getAttribute('placeholder')).toBeNull();
    expect(form.getByLabelText('Pause at % of the 5-hour window').getAttribute('placeholder')).toBeNull();
    expect(form.getByText('Starts from your folder as it is then, uncommitted changes included.')).toBeTruthy();
    expect(form.getByText(/^At 07:00 if your Mac is awake, otherwise once when it next wakes\./)).toBeTruthy();
    expect(form.getByText('Skipped while its last run is still open: running, waiting for you, or with a result to merge.')).toBeTruthy();
    expect(form.queryByText(/daily budget pauses new runs/)).toBeNull();

    fireEvent.change(await form.findByLabelText('Task'), { target: { value: 'Check the limiter.' } });
    fireEvent.click(within(form.getByRole('group', { name: 'Days' })).getByRole('button', { name: 'Every day' }));
    fireEvent.change(form.getByLabelText('Time'), { target: { value: '08:30' } });
    expect(form.getByText(/^At 08:30 if your Mac is awake/)).toBeTruthy();
    expect(save).toHaveProperty('disabled', true);
    fireEvent.change(form.getByLabelText('Pause at dollars for this run'), { target: { value: '2' } });
    expect(save).toHaveProperty('disabled', false);
    expect(form.queryByText('Set a budget to save')).toBeNull();
    fireEvent.click(save);

    const added = await row(/^nightly · Tako · every day 08:30$/);
    // Line 1: what and when, with On, Edit and Delete; line 2, muted: where and the budget.
    const what = added.getByRole('button', { name: /^nightly/ });
    expect(said(what)).toBe('nightly · every day 08:30');
    expect(added.getByText('Tako · budget $2.00')).toBeTruthy();
    // Saved: the new row takes the focus.
    await waitFor(() => expect(document.activeElement).toBe(what));
    expect(added.getByText(/^next: .* \(or the first wake after\)$/)).toBeTruthy();
    expect(added.getByText(/not run yet/)).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: 'Schedule nightly in Tako' })).toBeNull();
    // The pipeline row says it on its own line, not inside the name's button.
    const line = await tako.findByText('scheduled · every day 08:30');
    expect(line.closest('button')).toBeNull();
    expect(line.closest('li')?.querySelector('[aria-label="Schedule nightly"]')).toBeTruthy();
  });

  it('says the daily budget\'s skip only when its mode is pause', async () => {
    const server = await withNightly();
    await server.saveDailyBudget({ days: ['mon', 'tue', 'wed', 'thu', 'fri'], mode: 'pause' });
    openApp(server);
    fireEvent.click(await (await pipelinesOf('Tako')).findByRole('button', { name: 'Schedule nightly' }));
    expect(await panel('Schedule nightly in Tako').findByText("When your daily budget pauses new runs, that day's run is skipped.")).toBeTruthy();
  });

  it('a 200 not installed shows launchctl\'s words and Try again (E77 on)', async () => {
    fixtureLaunchctl.fails = 'launchctl bootstrap: 5: Input/output error';
    openApp(await withNightly());
    fireEvent.click(await (await pipelinesOf('Tako')).findByRole('button', { name: 'Schedule nightly' }));
    const form = panel('Schedule nightly in Tako');
    fireEvent.change(await form.findByLabelText('Task'), { target: { value: 'Check.' } });
    fireEvent.change(form.getByLabelText('Pause at % of the 5-hour window'), { target: { value: '60' } });
    fireEvent.click(form.getByRole('button', { name: 'Save schedule' }));
    expect((await form.findByRole('alert')).textContent).toMatch(/^launchctl bootstrap: 5: Input\/output error/);
    fixtureLaunchctl.fails = null;
    fireEvent.click(form.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Schedule nightly in Tako' })).toBeNull());
    expect((await row(/^nightly · Tako · weekdays 07:00$/)).getByText(/^next: /)).toBeTruthy();
  });

  it('shows the server\'s refusal in its words', async () => {
    openApp(await withNightly());
    fireEvent.click(await (await pipelinesOf('Tako')).findByRole('button', { name: 'Schedule nightly' }));
    const form = panel('Schedule nightly in Tako');
    await form.findByLabelText('Task');
    fireEvent.change(form.getByLabelText('Pause at dollars for this run'), { target: { value: '1' } });
    fireEvent.click(form.getByRole('button', { name: 'Save schedule' }));
    expect((await form.findByRole('alert')).textContent).toBe('The task "task" is empty.');
  });

  it('Escape closes the form and the focus goes back to Schedule…', async () => {
    openApp(await withNightly());
    // The open run's gate opens its panel by itself first; then the form is opened by hand.
    await screen.findByRole('complementary', { name: 'Details of approve' });
    const opener = await (await pipelinesOf('Tako')).findByRole('button', { name: 'Schedule nightly' });
    opener.focus();
    fireEvent.click(opener);
    await panel('Schedule nightly in Tako').findByLabelText('Task');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Schedule nightly in Tako' })).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});

describe('the form keeps a draft', () => {
  it('Escape closes it with what was typed; Schedule… again shows it; saved, the next one starts empty', async () => {
    openApp(await withNightly());
    const tako = await pipelinesOf('Tako');
    fireEvent.click(await tako.findByRole('button', { name: 'Schedule nightly' }));
    let form = panel('Schedule nightly in Tako');
    fireEvent.change(await form.findByLabelText('Task'), { target: { value: 'Tidy the docs.' } });
    fireEvent.change(form.getByLabelText('Time'), { target: { value: '06:45' } });
    fireEvent.change(form.getByLabelText('Pause at dollars for this run'), { target: { value: '2' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Schedule nightly in Tako' })).toBeNull());
    fireEvent.click(tako.getByRole('button', { name: 'Schedule nightly' }));
    form = panel('Schedule nightly in Tako');
    expect((await form.findByLabelText<HTMLTextAreaElement>('Task')).value).toBe('Tidy the docs.');
    expect(form.getByLabelText<HTMLInputElement>('Time').value).toBe('06:45');
    expect(form.getByLabelText<HTMLInputElement>('Pause at dollars for this run').value).toBe('2');
    fireEvent.click(form.getByRole('button', { name: 'Save schedule' }));
    await row(/^nightly · Tako · weekdays 06:45$/);
    fireEvent.click(tako.getByRole('button', { name: 'Schedule nightly' }));
    form = panel('Schedule nightly in Tako');
    expect((await form.findByLabelText<HTMLTextAreaElement>('Task')).value).toBe('');
    expect(form.getByLabelText<HTMLInputElement>('Time').value).toBe('07:00');
  });
});

describe('the form, alone', () => {
  const t: Template = {
    name: 'nightly', source: 'repository', purpose: '', task: 'task', context: null, tree: 'worktree', problem: null, account: null, priority: null, todos: [],
    parameters: [{ name: 'task', kind: 'text', default: null }], optional: [],
  };
  const form = (save: (b: ScheduleBody) => Promise<ScheduleSaved>, bellHint?: boolean) => {
    render(
      <SchedulePanel
        project="p" projectName="shop" pipeline="nightly" editing={null} load={async () => ({ templates: [t], agents: [], archived: [], pipelinesProblem: null })}
        usage={null} dailyPause={false} bellHint={bellHint} save={save} switchOn={() => new Promise(() => {})} onSaved={() => {}} onClose={() => {}}
      />,
    );
    return panel('Schedule nightly in shop');
  };
  const fill = async (f: ReturnType<typeof panel>) => {
    fireEvent.change(await f.findByLabelText('Task'), { target: { value: 'Lint.' } });
    fireEvent.change(f.getByLabelText('Pause at dollars for this run'), { target: { value: '2' } });
  };

  it('a double-click on Save sends once; Save waits for the answer', async () => {
    const sent: ScheduleBody[] = [];
    const f = form((b) => {
      sent.push(b);
      return new Promise(() => {});
    });
    await fill(f);
    const save = f.getByRole('button', { name: 'Save schedule' });
    fireEvent.click(save);
    fireEvent.click(save);
    fireEvent.submit(save.closest('form') as HTMLFormElement);
    expect(sent).toHaveLength(1);
    // Busy, not disabled: the focus stays on Save.
    expect(save.getAttribute('aria-busy')).toBe('true');
    expect(save).toHaveProperty('disabled', false);
  });

  it('a warning stays in the server\'s words; saved again, it replaces under the id given, never a second one', async () => {
    const sent: ScheduleBody[] = [];
    const f = form(async (b) => {
      sent.push(b);
      return { id: 'shop-nightly-0700', installed: true, error: null, warning: 'claude is not on the PATH Tako would record.' };
    });
    await fill(f);
    fireEvent.click(f.getByRole('button', { name: 'Save schedule' }));
    expect((await f.findByRole('status')).textContent).toBe('claude is not on the PATH Tako would record.');
    fireEvent.click(f.getByRole('button', { name: 'Save schedule' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0].id).toBeUndefined();
    expect(sent[1].id).toBe('shop-nightly-0700');
  });

  it('a pipeline E15 does not list under the project\'s framework: Save sends, and E76\'s refusal shows in Run\'s words', async () => {
    const refusal = 'Framework pipelines does not offer the template nightly.';
    render(
      <SchedulePanel
        project="p" projectName="shop" pipeline="nightly" editing={null} load={async () => ({ templates: [], agents: [], archived: [], pipelinesProblem: null })}
        usage={null} dailyPause={false} save={() => Promise.reject(new Refused(400, refusal))} switchOn={() => new Promise(() => {})}
        onSaved={() => {}} onClose={() => {}}
      />,
    );
    const f = panel('Schedule nightly in shop');
    fireEvent.change(f.getByLabelText('Pause at dollars for this run'), { target: { value: '2' } });
    const save = f.getByRole('button', { name: 'Save schedule' });
    await waitFor(() => expect(save).toHaveProperty('disabled', false));
    // Said plainly, with the focus on it.
    const said_ = f.getByText('The pipeline nightly is not available in this project.');
    await waitFor(() => expect(document.activeElement).toBe(said_));
    save.focus();
    fireEvent.click(save);
    expect((await f.findByRole('alert')).textContent).toBe(refusal);
    // Refused: the focus is still on Save.
    expect(document.activeElement).toBe(save);
  });

  it('the bell could be turned on: one line says where it is', async () => {
    const f = form(() => new Promise(() => {}), true);
    await f.findByLabelText('Task');
    expect(f.getByText(BELL_HINT)).toBeTruthy();
  });

  it('the bell on or blocked: no bell line', async () => {
    const f = form(() => new Promise(() => {}), false);
    await f.findByLabelText('Task');
    expect(f.queryByText(BELL_HINT)).toBeNull();
  });

  it('no budget, 0 or a negative one: Save stays disabled', async () => {
    const f = form(() => new Promise(() => {}));
    fireEvent.change(await f.findByLabelText('Task'), { target: { value: 'Lint.' } });
    const save = f.getByRole('button', { name: 'Save schedule' });
    for (const [label, value] of [['Pause at dollars for this run', '0'], ['Pause at dollars for this run', '-1'], ['Pause at % of the 5-hour window', '0']]) {
      fireEvent.change(f.getByLabelText('Pause at dollars for this run'), { target: { value: '' } });
      fireEvent.change(f.getByLabelText('Pause at % of the 5-hour window'), { target: { value: '' } });
      fireEvent.change(f.getByLabelText(label), { target: { value } });
      expect(save).toHaveProperty('disabled', true);
    }
  });
});

describe('the Schedules group (the backend\'s recorded list)', () => {
  const NOTES = '-Users-you-dev-notes';

  it('words each last of the table; Open run is one click to the run\'s tab, which shows the mark', async () => {
    openApp();
    await pipelinesOf('Tako');
    const fired = await row(/^update-docs · notes · weekdays 07:30$/);
    expect(said(fired.getByText(/^last:/))).toMatch(/^last: \S+( \S+)? · ! waiting for you · result to merge · Open run$/);
    const open = await row(/^update-docs · notes · weekdays 07:00$/);
    expect(said(open.getByText(/^last:/))).toMatch(/· skipped: last run still open · Open run$/);
    const failed = await row(/^other · notes · weekdays 08:00$/);
    expect(failed.getByText(/^last:/).textContent).toMatch(/· failed: There is no template "other" in notes\.$/);
    const off = await row(/^update-docs · notes · weekdays 06:00$/);
    expect(off.getByText('off')).toBeTruthy();
    expect(off.getByText(/^last:/).textContent).toMatch(/· skipped: schedule was off$/);
    expect(off.queryByText(/^next:/)).toBeNull();

    fireEvent.click(fired.getByRole('link', { name: 'Open run' }));
    const head = await screen.findByText('scheduled · weekdays 07:30', { selector: 'header span' });
    expect(head.textContent).toBe('◷ scheduled · weekdays 07:30');
    expect(head.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    // The open run a skip names: one click to it too.
    fireEvent.click(within(await (await group()).findByRole('listitem', { name: /weekdays 07:00$/ })).getByRole('link', { name: 'Open run' }));
    expect((await screen.findByText('scheduled · weekdays 07:00', { selector: 'header span' })).textContent).toBe('◷ scheduled · weekdays 07:00');
  });

  it('a schedule never fired says so', async () => {
    const server = fixtureServer();
    await server.schedules.save({ project: NOTES, pipeline: 'quick', parameters: { task: 'Lint.' }, skipped: [], days: 'daily', time: '22:00', budget: { cost: 1 } });
    openApp(server);
    await pipelinesOf('Tako');
    expect((await row(/^quick · notes · every day 22:00$/)).getByText(/^last:/).textContent).toBe('last: not run yet');
  });

  it('On/Off is one click, no confirmation', async () => {
    openApp();
    await pipelinesOf('Tako');
    const r = await row(/^update-docs · notes · weekdays 07:00$/);
    // One name whatever the state; `aria-pressed` says it ("Schedule update-docs weekdays 07:00, pressed").
    const toggle = r.getByRole('button', { name: 'Schedule update-docs weekdays 07:00' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(said(toggle)).toBe('On');
    toggle.focus();
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-pressed')).toBe('false'));
    expect(said(toggle)).toBe('Off');
    // Never disabled while it sends: the focus stays on it.
    expect(document.activeElement).toBe(toggle);
    expect(await r.findByText('off')).toBeTruthy();
    fireEvent.click(toggle);
    expect(await r.findByText(/^next: /)).toBeTruthy();
  });

  it('on but not installed: Install again (E77 on)', async () => {
    openApp();
    await pipelinesOf('Tako');
    const r = await row(/^other · notes · weekdays 08:00$/);
    expect(said(r.getByText(/not installed/))).toBe('! waiting for you · not installed · Install again');
    const again = r.getByRole('button', { name: 'Install again' });
    again.focus();
    fireEvent.click(again);
    expect(await r.findByText(/^next: .* \(or the first wake after\)$/)).toBeTruthy();
    expect(r.queryByText(/not installed/)).toBeNull();
    // Install again gone: its row's On/Off has the focus.
    await waitFor(() => expect(document.activeElement).toBe(r.getByRole('button', { name: 'Schedule other weekdays 08:00' })));
  });

  it('Install again that fails again shows launchctl\'s words under the row', async () => {
    fixtureLaunchctl.fails = 'launchctl bootstrap: 5: Input/output error';
    openApp();
    await pipelinesOf('Tako');
    const r = await row(/^other · notes · weekdays 08:00$/);
    fireEvent.click(r.getByRole('button', { name: 'Install again' }));
    expect((await r.findByRole('alert')).textContent).toBe('launchctl bootstrap: 5: Input/output error');
    expect(said(r.getByText(/not installed/))).toBe('! waiting for you · not installed · Install again');
  });

  it('Delete asks first; Cancel keeps it, Delete removes it', async () => {
    openApp();
    await pipelinesOf('Tako');
    const r = await row(/^update-docs · notes · weekdays 06:00$/);
    const del = r.getByRole('button', { name: 'Delete' });
    del.focus();
    fireEvent.click(del);
    const ask = r.getByRole('alertdialog', { name: 'Delete update-docs weekdays 06:00' });
    expect(ask.textContent).toMatch(/^Delete this schedule\? Runs it started stay\./);
    // The focus goes to the question's Cancel, and back to Delete when cancelled (as Rules' Remove).
    await waitFor(() => expect(document.activeElement).toBe(within(ask).getByRole('button', { name: 'Cancel' })));
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(r.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(del));
    // Escape closes the question too, the focus back on Delete.
    fireEvent.click(del);
    fireEvent.keyDown(within(r.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }), { key: 'Escape' });
    expect(r.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(del);
    fireEvent.click(r.getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(r.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect((await group()).queryByRole('listitem', { name: /weekdays 06:00$/ })).toBeNull());
    // The focus goes to the row that took its place, never the page.
    const next = (await row(/^update-docs · notes · weekdays 07:00$/)).getByRole('button', { name: /^update-docs/ });
    await waitFor(() => expect(document.activeElement).toBe(next));
  });

  it('the last one deleted: the focus goes to the view\'s heading', async () => {
    const server = fixtureServer();
    for (const s of await server.schedules.list()) await server.schedules.remove(s.id);
    await server.schedules.save({ project: NOTES, pipeline: 'quick', parameters: { task: 'Lint.' }, skipped: [], days: 'daily', time: '22:00', budget: { cost: 1 } });
    openApp(server);
    await pipelinesOf('Tako');
    const r = await row(/^quick · notes · every day 22:00$/);
    fireEvent.click(r.getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(r.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    const nav = screen.getByRole('navigation', { name: 'Pipelines' });
    await waitFor(() => expect(within(nav).queryByRole('region', { name: 'Schedules' })).toBeNull());
    expect(document.activeElement).toBe(within(nav).getByRole('heading', { name: 'Pipelines' }));
  });

  it('a schedules file the server cannot read: its 409 words in the group, no rows', async () => {
    fixtureScheduleFile.broken = '/Users/you/.tako/schedules.json is not valid JSON; fix or delete it first.';
    openApp();
    await pipelinesOf('Tako');
    const g = await group();
    // Its 409 words after the `!` and the bold words (api.md §46.3).
    expect((await g.findByRole('alert')).textContent).toBe('! waiting for you · /Users/you/.tako/schedules.json is not valid JSON; fix or delete it first.');
    expect(g.queryAllByRole('listitem')).toHaveLength(0);
  });

  it('an older E75 answer that lands last does not undo a newer one', async () => {
    const server = fixtureServer();
    const real = server.schedules.list;
    let release = () => {};
    let calls = 0;
    server.schedules.list = async () => {
      const answer = await real();
      if (++calls > 1) return answer;
      // The first read is slow: it answers after the next one.
      await new Promise<void>((done) => {
        release = done;
      });
      return answer;
    };
    openApp(server);
    await pipelinesOf('Tako');
    await waitFor(() => expect(calls).toBe(1));
    await server.schedules.switch('notes-update-docs-0700', false);
    await showRuns();
    await pipelinesOf('Tako');
    const r = await row(/^update-docs · notes · weekdays 07:00$/);
    const toggle = r.getByRole('button', { name: 'Schedule update-docs weekdays 07:00' });
    await waitFor(() => expect(toggle.getAttribute('aria-pressed')).toBe('false'));
    release();
    await new Promise((done) => setTimeout(done, 20));
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
  });

  it('a click on the row folds out its history, in the same words', async () => {
    openApp();
    await pipelinesOf('Tako');
    const r = await row(/^update-docs · notes · weekdays 07:30$/);
    const what = r.getByRole('button', { name: /^update-docs/ });
    expect(what.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(what);
    const lines = within(r.getByRole('list', { name: 'History of notes-update-docs-0730' })).getAllByRole('listitem').map(said);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\w{3} \d+ Dec \d\d:\d\d · ! waiting for you · result to merge · Open run$/);
    expect(lines[1]).toMatch(/· skipped: daily budget reached$/);
    fireEvent.click(what);
    expect(r.queryByRole('list', { name: /^History/ })).toBeNull();
  });

  it('Edit opens the form filled in and replaces the schedule under its id', async () => {
    const server = fixtureServer();
    const { id } = await server.schedules.save({
      project: NOTES, pipeline: 'quick', parameters: { task: "Update the changelog from today's merges." }, skipped: [], days: 'daily', time: '22:00', budget: { cost: 1.5 },
    });
    await server.schedules.switch(id, false);
    openApp(server);
    await pipelinesOf('Tako');
    fireEvent.click((await row(/^quick · notes · every day 22:00$/)).getByRole('button', { name: 'Edit' }));
    const form = panel('Schedule quick in notes');
    expect(form.getByRole('heading', { name: 'edit schedule' })).toBeTruthy();
    expect((await form.findByLabelText('Task') as HTMLTextAreaElement).value).toBe("Update the changelog from today's merges.");
    expect(within(form.getByRole('group', { name: 'Days' })).getByRole('button', { name: 'Every day' }).getAttribute('aria-pressed')).toBe('true');
    expect((form.getByLabelText('Time') as HTMLInputElement).value).toBe('22:00');
    expect((form.getByLabelText('Pause at dollars for this run') as HTMLInputElement).value).toBe('1.5');
    fireEvent.change(form.getByLabelText('Time'), { target: { value: '21:00' } });
    fireEvent.click(form.getByRole('button', { name: 'Save schedule' }));
    const r = await row(/^quick · notes · every day 21:00$/);
    // Replaced, not added: still off, one row.
    expect(r.getByText('off')).toBeTruthy();
    expect((await group()).queryByRole('listitem', { name: /^quick · notes · every day 22:00$/ })).toBeNull();
  });

  it('Edit of a schedule whose pipeline is gone: Save shows the server\'s words', async () => {
    openApp();
    await pipelinesOf('Tako');
    fireEvent.click((await row(/^other · notes · weekdays 08:00$/)).getByRole('button', { name: 'Edit' }));
    const form = panel('Schedule other in notes');
    const save = form.getByRole('button', { name: 'Save schedule' });
    await waitFor(() => expect(save).toHaveProperty('disabled', false));
    expect(form.queryByLabelText('Task')).toBeNull();
    fireEvent.click(save);
    expect((await form.findByRole('alert')).textContent).toBe('There is no template "other" in notes.');
  });
});

describe('a scheduled run in the run list', () => {
  it('shows a clock mark and the muted words on its row', async () => {
    openApp();
    await showRuns();
    const runs = within(await screen.findByRole('list', { name: 'Runs in notes' }));
    const item = (await runs.findByTitle('scheduled-run')).closest('li') as HTMLElement;
    const mark = within(item).getByText('scheduled · weekdays 07:30', { exact: false, selector: 'span' });
    expect(mark.textContent).toBe('◷ scheduled · weekdays 07:30 · ');
    // A run started by hand has none.
    const open = (await runs.findByTitle('scheduled-open')).closest('li') as HTMLElement;
    expect(within(open).getByText('scheduled · weekdays 07:00', { exact: false, selector: 'span' }).textContent).toBe('◷ scheduled · weekdays 07:00 · ');
    const other = (await runs.findByTitle('solo-question')).closest('li') as HTMLElement;
    expect(within(other).queryByText(/scheduled ·/)).toBeNull();
  });
});
