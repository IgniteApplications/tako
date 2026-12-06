// A schedule that needs you, from anywhere (api.md §46.3, §46.4, ADR-045): the rail's `! N` on Runs counts it, one line
// per schedule atop the Runs list, a click opens its row in Pipelines, its row carries the marks, and the facts alone
// clear it (Install again, Off). On the recorded server: E33 reads the schedules from fixtureSchedules' memory.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server } from './data';
import type { AllRuns, Schedule } from './contract';
import { ScheduleList } from './ScheduleList';
import { fixtureServer } from './fixtureSource';
import { fixtureLaunchctl, fixtureScheduleFile } from './fixtureSchedules';
import { parseAllRuns } from './parse';
import { showRuns } from './fixtures.test-util';

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(() => {
  fixtureLaunchctl.fails = null;
  fixtureScheduleFile.broken = null;
});

const NOTES = '-Users-you-dev-notes';
const files = import.meta.glob('../fixtures/all-runs-schedules.json', { query: '?raw', import: 'default', eager: true });
/** E33's schedules as t/61 records them (api.md §46.4). */
const recorded = (): Pick<AllRuns, 'schedules' | 'schedulesError'> => {
  const text = files['../fixtures/all-runs-schedules.json'];
  if (typeof text !== 'string') throw new Error('no fixture all-runs-schedules.json');
  const { schedules, schedulesError } = parseAllRuns(JSON.parse(text), 'all-runs-schedules.json');
  return { schedules, schedulesError };
};

/** A stylesheet's text (as ListHygieneWork reads App.module.css): vitest runs in web/. */
const cssText = async (file: string) => {
  const fs: { readFileSync: (path: string, encoding: 'utf8') => string } = await import(/* @vite-ignore */ `node:${'fs'}`);
  return fs.readFileSync(`src/${file}`, 'utf8');
};
const openApp = (server: Server, pollMs = 60_000) => render(<App connectTo={() => Promise.resolve(server)} pollMs={pollMs} />);
const rail = () => within(screen.getByRole('navigation', { name: 'Views' }));
const showPipelines = () => fireEvent.click(rail().getByRole('button', { name: 'Pipelines' }));
/** The Runs item's name while another view shows: "Runs, N waiting for you". */
const runsCount = () => Number(/^Runs, (\d+) waiting for you$/.exec(rail().getByRole('button', { name: /^Runs/ }).getAttribute('aria-label') ?? '')?.[1] ?? 0);
const lines = () => within(screen.getByRole('list', { name: 'Schedules waiting for you' }));
/** A line's words as read, the hidden sign left out; and its `!` sign. */
const said = (el: Element) => [...el.querySelectorAll('*')].reduce((t, n) => (n.getAttribute('aria-hidden') === 'true' ? t.replace(n.textContent ?? '', '') : t), el.textContent ?? '').replace(/\s+/g, ' ').trim();
const schedulesGroup = async () => within(await within(await screen.findByRole('navigation', { name: 'Pipelines' })).findByRole('region', { name: 'Schedules' }));

describe('E33\'s schedules as recorded: the count and the lines', () => {
  it('the rail\'s `! N` counts the three that need you beside the runs; one line each atop Runs, in §46.3\'s words', async () => {
    const real = fixtureServer();
    let facts: Pick<AllRuns, 'schedules' | 'schedulesError'> = { schedules: [], schedulesError: null };
    openApp({ ...real, allRuns: async () => ({ ...(await real.allRuns()), ...facts }) }, 20);
    await screen.findByRole('navigation', { name: 'Runs' });
    showPipelines();
    await screen.findByRole('navigation', { name: 'Pipelines' });
    // The recorded runs that need you, counted first, without any schedule.
    await waitFor(() => expect(runsCount()).toBeGreaterThan(0));
    const runs = runsCount();
    facts = recorded();
    await waitFor(() => expect(runsCount()).toBe(runs + 3));
    await showRuns();
    const shown = (await screen.findByRole('list', { name: 'Schedules waiting for you' })).querySelectorAll('li');
    // The line's own words (its button); a not-installed line's Install again sits apart.
    expect([...shown].map((li) => said(li.querySelector('button') ?? li))).toEqual([
      expect.stringMatching(/^waiting for you · schedule update-docs · notes · skipped (\w{3} )?\d\d:\d\d: daily budget reached$/),
      expect.stringMatching(/^waiting for you · schedule gone · notes · failed (\w{3} )?\d\d:\d\d: There is no template "gone" in notes\.$/),
      'waiting for you · schedule update-docs · notes · not installed',
    ]);
    // Readable without colour: the `!` sign and the bold words.
    for (const li of shown) {
      expect(li.querySelector('[aria-hidden="true"]')?.textContent).toBe('!');
      expect(li.querySelector('strong')?.textContent).toBe('waiting for you');
    }
  });

  it('a schedules.json that does not read: one line in the server\'s words, counted once; a click opens Pipelines with them', async () => {
    const words = 'schedules.json line 3: "days" must be weekdays or daily.';
    const server = fixtureServer();
    fixtureScheduleFile.broken = words;
    openApp(server, 20);
    const line = await screen.findByRole('button', { name: /schedules: / });
    expect(said(line)).toBe(`waiting for you · schedules: ${words}`);
    expect(lines().getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(line);
    expect(said(await (await schedulesGroup()).findByRole('alert'))).toBe(`waiting for you · ${words}`);
    // Counted once: the file reads again with no schedule that needs you, and the count drops by one.
    const broken = runsCount();
    fixtureScheduleFile.broken = null;
    await server.schedules.switch('notes-other-0800', false);
    await waitFor(() => expect(runsCount()).toBe(broken - 1));
  });
});

describe('the recorded server: a click opens the row, the facts clear it', () => {
  it('a click opens Pipelines and focuses the schedule\'s row, which carries `!` and the bold words', async () => {
    // schedules/list.json: notes' `other` 08:00 is on and not installed (its last fire failed too).
    openApp(fixtureServer());
    const line = await screen.findByRole('button', { name: /schedule other · notes/ });
    expect(said(line)).toBe('waiting for you · schedule other · notes · not installed');
    fireEvent.click(line);
    const row = await (await schedulesGroup()).findByRole('listitem', { name: 'other · notes · weekdays 08:00' });
    await waitFor(() => expect(document.activeElement).toBe(within(row).getByRole('button', { name: 'other · weekdays 08:00' })));
    expect(within(row).getByText('waiting for you').tagName).toBe('STRONG');
    expect(said(within(row).getByText(/not installed ·/))).toMatch(/^waiting for you · not installed · Install again$/);
  });

  it('Install again clears the line and the count at the next E33 read; nothing is dismissed', async () => {
    const server = fixtureServer();
    fixtureLaunchctl.fails = 'launchctl bootstrap: 5: Input/output error';
    await server.schedules.save({ project: NOTES, pipeline: 'quick', parameters: { task: 'Lint.' }, skipped: [], days: 'daily', time: '22:00', budget: { cost: 1 } });
    fixtureLaunchctl.fails = null;
    openApp(server, 20);
    const line = await screen.findByRole('button', { name: /schedule quick · notes/ });
    expect(said(line)).toBe('waiting for you · schedule quick · notes · not installed');
    fireEvent.click(line);
    const row = within(await (await schedulesGroup()).findByRole('listitem', { name: 'quick · notes · every day 22:00' }));
    const before = runsCount();
    fireEvent.click(row.getByRole('button', { name: 'Install again' }));
    await waitFor(() => expect(runsCount()).toBe(before - 1));
    expect(row.queryByText('waiting for you')).toBeNull();
    await showRuns();
    await waitFor(() => expect(screen.queryByRole('button', { name: /schedule quick · notes/ })).toBeNull());
    // `other` still needs you: its facts did not change.
    expect(screen.getByRole('button', { name: /schedule other · notes/ })).toBeTruthy();
  });

  it('Off clears it too', async () => {
    openApp(fixtureServer(), 20);
    fireEvent.click(await screen.findByRole('button', { name: /schedule other · notes/ }));
    const row = within(await (await schedulesGroup()).findByRole('listitem', { name: 'other · notes · weekdays 08:00' }));
    fireEvent.click(row.getByRole('button', { name: 'Schedule other weekdays 08:00' }));
    await showRuns();
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Schedules waiting for you' })).toBeNull());
  });
});

describe('a Schedules row that needs you: the marks go on the line that says why (api.md §46.3)', () => {
  const base: Schedule = {
    id: 's', project: NOTES, pipeline: 'gone', parameters: {}, skipped: [], days: 'weekdays', time: '09:00', budget: { cost: 1 },
    on: true, installed: true, budgetPauses: true, next: '2026-12-10T09:00:00+01:00', history: [],
    last: { time: '2026-12-09T09:00:05+01:00', outcome: 'failed', error: 'There is no template "gone" in notes.', facts: null },
  };
  const row = (s: Schedule) => {
    const { unmount } = render(
      <ScheduleList schedules={[s]} error={null} projectName={() => 'notes'} statusOf={() => null} onOpenRun={() => {}} onEdit={() => {}}
        onSwitch={() => Promise.reject(new Error('no'))} onDelete={() => Promise.resolve()} now={new Date('2026-12-14T12:00:00')} />,
    );
    const li = screen.getByRole('listitem', { name: /^gone · notes/ });
    const marked = [...li.querySelectorAll('p')].filter((p) => p.querySelector('strong')?.textContent === 'waiting for you').map((p) => said(p));
    unmount();
    return marked;
  };

  it('installed, last fire failed: on "last:" only', () => {
    expect(row(base)).toEqual([expect.stringMatching(/^waiting for you · last: /)]);
  });

  it('not installed and failed: on "not installed" only, never twice', () => {
    expect(row({ ...base, installed: false })).toEqual(['waiting for you · not installed · Install again']);
  });

  it('skipped for the daily budget: marks while that budget pauses, none once it is warn or off', () => {
    const skip = { time: base.last?.time ?? '', outcome: 'skipped' as const, why: 'daily-budget' as const, run: null, error: null, facts: null };
    expect(row({ ...base, last: skip })).toEqual([expect.stringMatching(/^waiting for you · last: /)]);
    expect(row({ ...base, last: skip, budgetPauses: false })).toEqual([]);
  });

  it('off with a failed last fire, or fired: no marks', () => {
    expect(row({ ...base, on: false, installed: false })).toEqual([]);
    expect(row({ ...base, last: { time: base.last?.time ?? '', outcome: 'fired', run: 'r', facts: null } })).toEqual([]);
  });
});

describe('UX review polish (api.md §46.3)', () => {
  /** A group head's `! N` in Runs, 0 when it shows none. */
  const groupNeeds = (label: string) => {
    const head = [...screen.getByRole('navigation', { name: 'Runs' }).querySelectorAll('button[aria-expanded]')]
      .find((b) => b.querySelector('[class*="groupName"]')?.textContent === label);
    if (!head) throw new Error(`no group ${label}`);
    return Number(/! (\d+)/.exec(head.textContent ?? '')?.[1] ?? 0);
  };

  it('a not-installed line has its own Install again: one click installs it, clears the line and the count', async () => {
    const server = fixtureServer();
    fixtureLaunchctl.fails = 'launchctl bootstrap: 5: Input/output error';
    await server.schedules.save({ project: NOTES, pipeline: 'quick', parameters: { task: 'Lint.' }, skipped: [], days: 'daily', time: '22:00', budget: { cost: 1 } });
    fixtureLaunchctl.fails = null;
    openApp(server, 20);
    await screen.findByRole('button', { name: /schedule quick · notes/ });
    showPipelines();
    await screen.findByRole('navigation', { name: 'Pipelines' });
    await waitFor(() => expect(runsCount()).toBeGreaterThan(0));
    const before = runsCount();
    await showRuns();
    const install = await screen.findByRole('button', { name: 'Install again quick · notes' });
    expect(install.textContent).toBe('Install again');
    fireEvent.click(install);
    await waitFor(() => expect(screen.queryByRole('button', { name: /schedule quick · notes/ })).toBeNull());
    // The fix stays in Runs: it does not open the row.
    expect(screen.queryByRole('navigation', { name: 'Pipelines' })).toBeNull();
    showPipelines();
    await waitFor(() => expect(runsCount()).toBe(before - 1));
  });

  it('Install again refused on a line: launchctl\'s words under it', async () => {
    openApp(fixtureServer(), 20);
    const install = await screen.findByRole('button', { name: 'Install again other · notes' });
    fixtureLaunchctl.fails = 'launchctl bootstrap: 5: Input/output error';
    fireEvent.click(install);
    const alert = await within(install.closest('li') as HTMLElement).findByRole('alert');
    expect(alert.textContent).toBe('launchctl bootstrap: 5: Input/output error');
    expect(screen.getByRole('button', { name: /schedule other · notes/ })).toBeTruthy();
  });

  it('only a not-installed line gets Install again; a failed or skipped one has its words only', async () => {
    const real = fixtureServer();
    openApp({ ...real, allRuns: async () => ({ ...(await real.allRuns()), ...recorded() }) });
    const shown = [...(await screen.findByRole('list', { name: 'Schedules waiting for you' })).querySelectorAll(':scope > li')];
    expect(shown.map((li) => within(li as HTMLElement).queryAllByRole('button').map((b) => b.textContent === 'Install again'))).toEqual([
      [false], [false], [false, true],
    ]);
  });

  it('the row a line lands on is marked as a selected run row (aria-current), after a mouse click; only that one', async () => {
    openApp(fixtureServer());
    fireEvent.click(await screen.findByRole('button', { name: /schedule other · notes/ }));
    const g = await schedulesGroup();
    const row = await g.findByRole('listitem', { name: 'other · notes · weekdays 08:00' });
    await waitFor(() => expect(row.getAttribute('aria-current')).toBe('true'));
    expect(g.getAllByRole('listitem').filter((li) => li.getAttribute('aria-current') !== null)).toEqual([row]);
  });

  it('the CSS: a landed row has the selected background; two adjacent flagged rows each their own bar; the line breaks anywhere', async () => {
    const [scheduleCss, appCss] = [await cssText('Schedule.module.css'), await cssText('App.module.css')];
    const rule = (css: string, selector: string) => new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    expect(rule(scheduleCss, ".row[aria-current='true']")).toMatch(/background:\s*var\(--sel\)/);
    expect(rule(scheduleCss, '.needs + .needs')).toMatch(/margin-top:\s*2px/);
    expect(rule(scheduleCss, '.needs')).toMatch(/border-radius/);
    expect(rule(appCss, '.runs .scheduleNeeds li > button')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule(appCss, '.runs .scheduleNeeds li + li')).toMatch(/margin-top:\s*2px/);
  });

  it('a broken schedules.json in Pipelines: the same `!` and bold "waiting for you" as its line', async () => {
    fixtureScheduleFile.broken = '/Users/you/.tako/schedules.json is not valid JSON; fix or delete it first.';
    openApp(fixtureServer(), 20);
    fireEvent.click(await screen.findByRole('button', { name: /schedules: / }));
    const alert = await (await schedulesGroup()).findByRole('alert');
    expect(alert.querySelector('[aria-hidden="true"]')?.textContent).toBe('!');
    expect(alert.querySelector('strong')?.textContent).toBe('waiting for you');
    expect(said(alert)).toBe('waiting for you · /Users/you/.tako/schedules.json is not valid JSON; fix or delete it first.');
  });

  it('a group head\'s `! N` counts its project\'s schedules that need you; one elsewhere and the file error stay rail-only', async () => {
    const real = fixtureServer();
    let facts: Pick<AllRuns, 'schedules' | 'schedulesError'> = { schedules: [], schedulesError: null };
    openApp({ ...real, allRuns: async () => ({ ...(await real.allRuns()), ...facts }) }, 20);
    await screen.findByRole('navigation', { name: 'Runs' });
    const runsOnly = await waitFor(() => groupNeeds('notes'));
    showPipelines();
    await screen.findByRole('navigation', { name: 'Pipelines' });
    await waitFor(() => expect(runsCount()).toBeGreaterThan(0));
    const rail = runsCount();
    const rec = recorded();
    const elsewhere = { ...rec.schedules[0], id: 'elsewhere', project: '-Users-you-dev-elsewhere', on: true, installed: false };
    facts = { schedules: [...rec.schedules, elsewhere], schedulesError: 'schedules.json line 3: "days" must be weekdays or daily.' };
    // The rail: the three in notes, the one elsewhere, the file error once.
    await waitFor(() => expect(runsCount()).toBe(rail + 5));
    await showRuns();
    // The notes head: its three only.
    await waitFor(() => expect(groupNeeds('notes')).toBe(runsOnly + 3));
  });
});
