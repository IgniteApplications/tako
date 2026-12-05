// Usage polled for free and the daily budget (api.md §31, §32, ADR-031): the poll, the daily budget row and its setting (E55), a
// run paused at the daily budget, and New run's Start anyway.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, localIsoTime, type Server } from './data';
import { fixtureServer, fixtureSource } from './fixtureSource';
import type { ClaudeUsage, DailyBudget, NewRunBody } from './contract';
import { UsageLine } from './UsageLine';
import { DailyStartGuard } from './BudgetPauseCard';
import { elapse } from './fixtures.test-util';
import { localWhen } from './usage';

const usageLine = () => within(screen.getByRole('region', { name: 'Claude usage' }));
const MON_FRI: DailyBudget = { days: ['mon', 'tue', 'wed', 'thu', 'fri'], mode: 'warn' };
const ALL_DAYS: DailyBudget['days'] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const reading = (week: number, allowed: number): ClaudeUsage => ({
  fiveHour: null,
  sevenDay: { used: week, resetsAt: localIsoTime(new Date(Date.now() + 3 * 24 * 3600_000)) },
  seenAt: localIsoTime(new Date()),
  pace: { allowed, perDay: 0.2, next: localIsoTime(new Date(2026, 11, 1, 0, 0)) },
});

let visibility: DocumentVisibilityState = 'visible';
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('the poll (E35 with max_age, api.md §31.3)', () => {
  const counting = (answer: (maxAge?: number) => Promise<ClaudeUsage | null>) => {
    const asked: (number | undefined)[] = [];
    const server: Server = { ...fixtureServer(), refreshUsage: (maxAge) => { asked.push(maxAge); return answer(maxAge); } };
    return { asked, server };
  };

  it('asks with max_age 300 at once and every turn while visible; none while hidden; once when shown again', async () => {
    const { asked, server } = counting(() => Promise.resolve(reading(0.2, 0.4)));
    render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} usagePollMs={30} />);
    await waitFor(() => expect(asked.length).toBeGreaterThanOrEqual(3));
    expect(new Set(asked)).toEqual(new Set([300]));
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await elapse(60); // a poll already on its way may still land
    const hidden = asked.length;
    await elapse(150);
    expect(asked.length).toBe(hidden);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(asked.length).toBeGreaterThan(hidden));
  });

  it('one poll at a time: a poll that has not answered is not asked again', async () => {
    const { asked, server } = counting(() => new Promise(() => {}));
    render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} usagePollMs={20} />);
    await waitFor(() => expect(asked).toHaveLength(1));
    await elapse(150);
    expect(asked).toHaveLength(1);
  });

  it('unmounted (the tab closed): no more polls, and showing the page again asks nothing', async () => {
    const { asked, server } = counting(() => Promise.resolve(reading(0.2, 0.4)));
    const { unmount } = render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} usagePollMs={20} />);
    await waitFor(() => expect(asked.length).toBeGreaterThanOrEqual(2));
    unmount();
    const before = asked.length;
    document.dispatchEvent(new Event('visibilitychange'));
    await elapse(100);
    expect(asked).toHaveLength(before);
  });

  it('a failed poll shows no error, keeps the numbers, and is not retried before the next turn', async () => {
    const { asked, server } = counting(() => Promise.reject(new Refused(500, 'Claude Code not found')));
    render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} usagePollMs={60_000} />);
    await waitFor(() => expect(usageLine().getByText(/^5h 43%/)).toBeTruthy());
    await elapse(100);
    expect(asked).toEqual([300]);
    expect(usageLine().queryByRole('alert')).toBeNull();
    expect(usageLine().getByText(/^week 82%/)).toBeTruthy();
  });

  it('the recorded server answers a poll at once with its reading and pace; a max_age out of range is a 400', async () => {
    const s = fixtureServer();
    const before = (await s.allRuns()).usage!;
    const polled = (await s.refreshUsage(300))!;
    expect(polled.seenAt).toBe(before.seenAt);
    expect(polled.pace).not.toBeNull();
    await expect(s.refreshUsage(30)).rejects.toThrow('max_age: seconds between 60 and 3600, e.g. 300.');
  });
});

describe('the daily budget row (api.md §32.7)', () => {
  it('under: words and a bar, not amber, a link at rest; the tooltip says what it is based on and when it was read', () => {
    render(<UsageLine usage={reading(0.22, 0.4)} refresh={() => Promise.resolve(null)} onUsage={() => {}} dailyBudget={MON_FRI} />);
    const row = usageLine().getByRole('button', { name: 'daily budget: week 22% · 40% by tonight' });
    expect(row.parentElement!.hasAttribute('data-high')).toBe(false);
    expect(row.getAttribute('title')).toBe(`weekdays, 20% a day; unused days carry over · as of ${localWhen(localIsoTime(new Date()), new Date())}`);
  });

  it('over: amber (data-high) with the word; in pause mode it says until when; off: no row', () => {
    const { rerender } = render(<UsageLine usage={reading(0.42, 0.4)} refresh={() => Promise.resolve(null)} onUsage={() => {}} dailyBudget={MON_FRI} />);
    const row = usageLine().getByRole('button', { name: 'daily budget: week 42% · 40% by tonight · over' });
    expect(row.parentElement!.hasAttribute('data-high')).toBe(true);
    rerender(<UsageLine usage={reading(0.42, 0.4)} refresh={() => Promise.resolve(null)} onUsage={() => {}} dailyBudget={{ ...MON_FRI, mode: 'pause' }} />);
    expect(usageLine().getByRole('button', { name: `daily budget: week 42% · 40% by tonight · new stages wait till ${localWhen('2026-12-01T00:01:00', new Date())}` })).toBeTruthy();
    rerender(<UsageLine usage={reading(0.42, 0.4)} refresh={() => Promise.resolve(null)} onUsage={() => {}} dailyBudget={{ ...MON_FRI, mode: 'off' }} />);
    expect(usageLine().queryByRole('button', { name: /^daily budget/ })).toBeNull();
  });

  it('the row folds out the setting: Custom shows the days; none ticked, Save waits; a refusal shows the server\'s words', async () => {
    const saved: DailyBudget[] = [];
    let refuse = true;
    render(
      <UsageLine
        usage={reading(0.22, 0.4)} refresh={() => Promise.resolve(null)} onUsage={() => {}} dailyBudget={MON_FRI}
        onSaveDailyBudget={(b) => {
          saved.push(b);
          return refuse ? Promise.reject(new Refused(400, 'mode: one of warn, pause, off.')) : Promise.resolve();
        }}
      />,
    );
    const row = usageLine().getByRole('button', { name: /^daily budget:/ });
    fireEvent.click(row);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    const form = within(usageLine().getByRole('form', { name: 'Daily budget' }));
    expect(form.getByRole<HTMLInputElement>('radio', { name: 'Weekdays' }).checked).toBe(true);
    expect(form.getByRole<HTMLInputElement>('radio', { name: 'Warn only' }).checked).toBe(true);
    expect(form.queryByRole('checkbox')).toBeNull();
    fireEvent.click(form.getByRole('radio', { name: 'Custom' }));
    for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) fireEvent.click(form.getByRole('checkbox', { name: d }));
    expect(form.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
    fireEvent.click(form.getByRole('checkbox', { name: 'Sat' }));
    fireEvent.click(form.getByRole('radio', { name: 'Pause stages and new runs' }));
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    expect((await form.findByRole('alert')).textContent).toBe('mode: one of warn, pause, off.');
    expect(saved).toEqual([{ days: ['sat'], mode: 'pause' }]);
    refuse = false;
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(usageLine().queryByRole('form', { name: 'Daily budget' })).toBeNull());
  });

  it('in the app: E33 gives the row; Save sends E55, the fold closes and the row follows the new setting', async () => {
    const real = fixtureServer();
    const sent: DailyBudget[] = [];
    const server: Server = { ...real, saveDailyBudget: (b) => { sent.push(b); return real.saveDailyBudget(b); } };
    render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} />);
    await screen.findByRole('region', { name: 'Claude usage' });
    fireEvent.click(await usageLine().findByRole('button', { name: /^daily budget: week \d+% · \d+% by tonight/ }));
    const form = within(usageLine().getByRole('form', { name: 'Daily budget' }));
    fireEvent.click(form.getByRole('radio', { name: 'Every day' }));
    fireEvent.click(form.getByRole('radio', { name: 'Pause stages and new runs' }));
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(usageLine().queryByRole('form', { name: 'Daily budget' })).toBeNull());
    expect(sent).toEqual([{ days: ALL_DAYS, mode: 'pause' }]);
    // The recorded week (82%) is over any 7-day daily budget three days in.
    await waitFor(() => expect(usageLine().getByRole('button', { name: /^daily budget: week 82% · \d+% by tonight · new stages wait till \w{3} 00:01$/ }).getAttribute('title'))
      .toMatch(/^every day, 14% a day; unused days carry over · as of /));
  });

  it('Off: no row, only a quiet "daily budget off" that opens the same setting, so it can be turned on again', async () => {
    const saved: DailyBudget[] = [];
    const save = (b: DailyBudget) => { saved.push(b); return Promise.resolve(); };
    const { rerender } = render(
      <UsageLine usage={reading(0.22, 0.4)} refresh={() => Promise.resolve(null)} onUsage={() => {}} dailyBudget={MON_FRI} onSaveDailyBudget={save} />,
    );
    fireEvent.click(usageLine().getByRole('button', { name: /^daily budget: week 22%/ }));
    fireEvent.click(usageLine().getByRole('radio', { name: 'Off' }));
    fireEvent.click(usageLine().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toEqual([{ ...MON_FRI, mode: 'off' }]));
    rerender(
      <UsageLine usage={reading(0.22, 0.4)} refresh={() => Promise.resolve(null)} onUsage={() => {}} dailyBudget={{ ...MON_FRI, mode: 'off' }} onSaveDailyBudget={save} />,
    );
    expect(usageLine().queryByRole('button', { name: /^daily budget:/ })).toBeNull();
    const back = usageLine().getByRole('button', { name: 'daily budget off' });
    expect(back.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(back);
    const form = within(usageLine().getByRole('form', { name: 'Daily budget' }));
    expect(form.getByRole<HTMLInputElement>('radio', { name: 'Off' }).checked).toBe(true);
    fireEvent.click(form.getByRole('radio', { name: 'Warn only' }));
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toEqual([{ ...MON_FRI, mode: 'off' }, MON_FRI]));
  });

  it('no pace in the reading yet (a poll backing off): a quiet "daily budget" still opens the setting', () => {
    render(
      <UsageLine
        usage={{ ...reading(0.22, 0.4), pace: null }} refresh={() => Promise.resolve(null)} onUsage={() => {}} dailyBudget={MON_FRI}
        onSaveDailyBudget={() => Promise.resolve()}
      />,
    );
    expect(usageLine().queryByRole('button', { name: /^daily budget:/ })).toBeNull();
    fireEvent.click(usageLine().getByRole('button', { name: 'daily budget' }));
    expect(within(usageLine().getByRole('form', { name: 'Daily budget' })).getByRole<HTMLInputElement>('radio', { name: 'Warn only' }).checked).toBe(true);
  });

  it('in the app: saved Off, the row gives way to "daily budget off"; Warn from there brings the row back', async () => {
    render(<App connectTo={() => Promise.resolve(fixtureServer())} pollMs={60_000} />);
    await screen.findByRole('region', { name: 'Claude usage' });
    fireEvent.click(await usageLine().findByRole('button', { name: /^daily budget: week \d+%/ }));
    fireEvent.click(usageLine().getByRole('radio', { name: 'Off' }));
    fireEvent.click(usageLine().getByRole('button', { name: 'Save' }));
    fireEvent.click(await usageLine().findByRole('button', { name: 'daily budget off' }));
    fireEvent.click(usageLine().getByRole('radio', { name: 'Warn only' }));
    fireEvent.click(usageLine().getByRole('button', { name: 'Save' }));
    expect(await usageLine().findByRole('button', { name: /^daily budget: week \d+% · \d+% by tonight/ })).toBeTruthy();
    expect(usageLine().queryByRole('button', { name: 'daily budget off' })).toBeNull();
  });

  it('the recorded E55 checks both keys as the server does', async () => {
    const s = fixtureServer();
    expect((await s.allRuns()).dailyBudget).toEqual(MON_FRI);
    await expect(s.saveDailyBudget({ days: [], mode: 'warn' })).rejects.toThrow('days: pick at least one of mon, tue, wed, thu, fri, sat, sun.');
    expect(await s.saveDailyBudget({ days: ['fri', 'mon'], mode: 'off' })).toEqual({ days: ['mon', 'fri'], mode: 'off' });
    expect((await s.allRuns()).dailyBudget).toEqual({ days: ['mon', 'fri'], mode: 'off' });
  });
});

describe('a run paused at the daily budget (api.md §32.5, §32.6)', () => {
  const at = localWhen('2026-12-01T00:01:00+01:00', new Date()) ?? '';
  const resumes = /^\d/.test(at) ? `at ${at}` : at;
  // The recorded run is blog's (fixtures/blog.runs.json), so `npm run dev` shows it too.
  const BLOG = '-Users-you-dev-blog';
  const openPaused = () => {
    const server = fixtureServer();
    window.history.replaceState(null, '', `/?project=${BLOG}&run=daily-budget-paused`);
    render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} />);
    return server.runs(BLOG);
  };
  const card = async () => within(await screen.findByRole('region', { name: 'Daily budget reached' }));
  const head = async () => (await screen.findAllByRole('banner'))[0];

  it('needs you in the header and the row, says why and when it lifts; the header offers Stop, not a plain Resume', async () => {
    openPaused();
    const c = await card();
    expect(c.getByText(/^The week is at 21%/).closest('p')?.textContent)
      .toBe(`! Paused: daily budget reached. The week is at 21%; the daily budget allows 20% by tonight. The next stage, qa, has not started. It resumes on its own ${resumes}.`);
    const h = within(await head());
    expect(h.getByText('waiting for you').closest('span')?.parentElement?.textContent).toContain(`waiting for you · daily budget reached · resumes ${at}`);
    expect(h.queryByRole('button', { name: 'Resume' })).toBeNull();
    expect(h.getByRole('button', { name: 'Stop' })).toBeTruthy();
    const row = within(screen.getByRole('navigation', { name: 'Runs' })).getByText('daily-budget-paused').closest('button');
    expect(row?.textContent).toContain(`! waiting for you · daily budget reached · resumes ${at}`);
  });

  it('Go on anyway: E7 with `daily_budget: false`, and the card goes', async () => {
    const runs = openPaused();
    fireEvent.click((await card()).getByRole('button', { name: 'Go on anyway' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Daily budget reached' })).toBeNull());
    expect((await runs.loadRun('daily-budget-paused')).events.at(-1)?.raw).toMatchObject({ type: 'run-resumed', daily_budget: false });
  });

  it('the recorded E7 without "anyway" is refused while the week is over the daily budget', async () => {
    const runs = fixtureSource('blog.runs.json');
    await expect(runs.control('daily-budget-paused', 'resume', {})).rejects.toThrow('The week is at 21%; the daily budget allows 20% by tonight.');
  });
});

const words = 'The week is at 42%; the daily budget allows 40% by tonight. Start anyway, or wait until Tue 00:01.';

describe('New run while the week is over the daily budget in pause mode (E11 409 `daily_budget`, api.md §32.5)', () => {

  it('Start shows the server\'s words and Start anyway, which sends `daily_budget: false`', async () => {
    const real = fixtureServer();
    const sent: NewRunBody[] = [];
    const server: Server = {
      ...real,
      createRun: (p, body) => {
        sent.push(body);
        if (body.daily_budget !== false) return Promise.reject(new Refused(409, words, null, null, null, 'daily_budget'));
        return real.createRun(p, body);
      },
    };
    render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = within(await screen.findByRole('complementary', { name: /^New run in / }));
    fireEvent.change(await panel.findByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    // The pause card's look and words, from the page's own reading: the same resume time as the row and the card.
    const guard = await panel.findByRole('region', { name: 'Daily budget reached' });
    expect(within(guard).getByRole('alert').textContent)
      .toMatch(/^! Daily budget reached\. The week is at 82%; the daily budget allows \d+% by tonight\. Start anyway, or wait until \w{3} 00:01\.$/);
    expect(within(guard).getByRole('alert').classList.length).toBe(0);
    expect('daily_budget' in sent[0]).toBe(false);
    fireEvent.click(panel.getByRole('button', { name: 'Start anyway' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].daily_budget).toBe(false);
    await waitFor(() => expect(screen.queryByRole('complementary', { name: /^New run in / })).toBeNull());
  });

  it('another 409 (a run already busy) names that run and offers no Start anyway', async () => {
    const real = fixtureServer();
    const sent: NewRunBody[] = [];
    const server: Server = {
      ...real,
      createRun: (_p, body) => {
        sent.push(body);
        return Promise.reject(new Refused(409, 'bugfix-tkt-1234 is running in this folder.', 'bugfix-tkt-1234'));
      },
    };
    render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = within(await screen.findByRole('complementary', { name: /^New run in / }));
    fireEvent.change(await panel.findByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect((await panel.findByRole('alert')).textContent).toBe('bugfix-tkt-1234 is running in this folder.');
    expect(panel.getByRole('link', { name: 'bugfix-tkt-1234' })).toBeTruthy();
    expect(panel.queryByRole('button', { name: 'Start anyway' })).toBeNull();
  });

  it('the recorded E11 refuses a pipeline, never Just Claude, and starts it anyway', async () => {
    const s = fixtureServer();
    const tako = (await s.listProjects())[0].id;
    await s.saveDailyBudget({ days: ALL_DAYS, mode: 'pause' });
    const quick: NewRunBody = { template: 'quick', parameters: { task: 'Fix the typo', builder: 'backend-engineer' }, skipped: [] };
    const refused = await s.createRun(tako, quick).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(Refused);
    expect((refused as Refused).code).toBe('daily_budget');
    expect((refused as Refused).message).toMatch(/^The week is at 82%; the daily budget allows \d+% by tonight\. Start anyway, or wait until \w{3} 00:01\.$/);
    expect(await s.createRun(tako, { ...quick, daily_budget: false })).toEqual(expect.any(String));
    expect(await s.createRun(tako, { template: 'solo', parameters: { task: 'Hello' }, skipped: [] })).toEqual(expect.any(String));
  });
});

describe('the refusal under Start (DailyStartGuard)', () => {
  it('without a reading that has a pace, it shows the server\'s words', () => {
    render(<DailyStartGuard usage={null} refusal={words} disabled={false} onAnyway={() => {}} />);
    expect(screen.getByRole('alert').textContent).toBe(`! Daily budget reached. ${words}`);
  });
});

describe('a ready run\'s Start while the week is over the daily budget in pause mode (E4 409 `daily_budget`, api.md §32.5)', () => {
  it('Start shows the server\'s words and Start anyway; Start anyway starts it with `daily_budget: false`', async () => {
    const s = fixtureServer();
    await s.saveDailyBudget({ days: ALL_DAYS, mode: 'pause' });
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    render(<App connectTo={() => Promise.resolve(s)} pollMs={60_000} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    const guard = await panel.findByRole('region', { name: 'Daily budget reached' });
    expect(within(guard).getByRole('alert').textContent)
      .toMatch(/^! Daily budget reached\. The week is at 82%; the daily budget allows \d+% by tonight\. Start anyway, or wait until \w{3} 00:01\.$/);
    fireEvent.click(panel.getByRole('button', { name: 'Start anyway' }));
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Start bugfix' })).toBeNull());
    const tako = (await s.listProjects())[0].id;
    const started = (await s.runs(tako).loadRun('bugfix-tkt-1288')).events.find((e) => e.type === 'run-started');
    expect(started?.raw).toMatchObject({ daily_budget: false });
  });

  it('another 409 shows the server\'s words with no Start anyway, and Start sends no `daily_budget`', async () => {
    const real = fixtureServer();
    const tako = (await real.listProjects())[0].id;
    const runs = real.runs(tako);
    const bodies: unknown[] = [];
    const server: Server = {
      ...real,
      runs: (id) => (id !== tako ? real.runs(id) : {
        ...runs,
        start: (_run, body) => {
          bodies.push(body);
          return Promise.reject(new Refused(409, 'The run has already started.'));
        },
      }),
    };
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    expect((await panel.findByRole('alert')).textContent).toBe('The run has already started.');
    expect(panel.queryByRole('button', { name: 'Start anyway' })).toBeNull();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty('daily_budget');
  });
});
