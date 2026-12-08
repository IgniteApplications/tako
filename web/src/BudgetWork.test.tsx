// Usage estimate and budget in the UI (api.md §23.5, ADR-023): New run's estimate line and budget, a run paused at its budget.
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server } from './data';
import { fixtureServer, fixtureSource } from './fixtureSource';
import type { EstimateBody, NewRunBody } from './contract';
import { serve } from './fixtures.test-util';
import { localWhen } from './usage';

const newRunPanel = async () => within(await screen.findByRole('complementary', { name: /^New run in / }));
const openNewRun = async (server: Server) => {
  render(<App connectTo={() => Promise.resolve(server)} />);
  fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
  return newRunPanel();
};
/** The estimate line: the paragraph after Start's row (Start and its chips) and the account chip. */
const line = (panel: ReturnType<typeof within>) => {
  const next = panel.getByRole('button', { name: 'Start' }).parentElement?.nextElementSibling;
  return next?.hasAttribute('data-account-line') ? next.nextElementSibling : next;
};

beforeEach(() => window.history.replaceState(null, '', '/'));

describe('New run: the estimate line (E38)', () => {
  it('a template with no history is a guess; with history it gives the window share, today\'s level and the dollars; the '
    + 'tooltip says what it is based on', async () => {
    const panel = await openNewRun(fixtureServer());
    await waitFor(() => expect(line(panel)?.textContent)
      .toBe('A guess, no past runs to go by: ≈ 1–7% of your 5-hour window (now 43%) · about $0.50–2.00 · plus what you talk'));
    expect(line(panel)?.getAttribute('title')).toBe('work (claude): $0.50–2.00, a guess');

    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    await waitFor(() => expect(line(panel)?.textContent)
      .toBe('≈ 3–17% of your 5-hour window (now 43%) · about $1.28–5.30 · partly a guess: no past runs of qa-engineer'));
    expect(line(panel)?.getAttribute('title')?.split('\n')).toEqual([
      'fix (backend-engineer): $0.62–1.10, past runs in this project',
      'review (/code-review): $0.21–0.35, past runs in all projects',
      'qa (qa-engineer): $0.45–1.20, a guess',
      'loop:1: 1–2 rounds, from 5 past runs',
    ]);
  });

  it('asks again a moment after the template or an agent changes, never while the task is typed', async () => {
    const asked: EstimateBody[] = [];
    const real = fixtureServer();
    const panel = await openNewRun({ ...real, estimate: (p, body) => { asked.push(body); return real.estimate(p, body); } });
    await waitFor(() => expect(asked).toHaveLength(1));
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo in the README' } });
    await new Promise((r) => setTimeout(r, 450));
    expect(asked).toHaveLength(1);

    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'quick' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    await waitFor(() => expect(asked).toHaveLength(2)); // both changes within the delay: one question
    expect(asked[1]).toEqual({ template: 'quick', parameters: { builder: 'backend-engineer' }, skipped: [] });
    expect(line(panel)?.textContent).toBe('about $0.40–0.90 · window % unknown yet');
  });

  it('with a budget the run may reach, the line says it may pause there', async () => {
    const panel = await openNewRun(fixtureServer());
    fireEvent.click(panel.getByText('Budget (optional)'));
    fireEvent.change(panel.getByRole('spinbutton', { name: 'Pause at % of the 5-hour window' }), { target: { value: '45' } });
    await waitFor(() => expect(line(panel)?.textContent).toContain(' · may pause at your budget'));
  });
});

describe('New run: the budget (E11 `budget`)', () => {
  const capture = () => {
    const sent: NewRunBody[] = [];
    const real = fixtureServer();
    return { sent, server: { ...real, createRun: (p: string, body: NewRunBody) => { sent.push(body); return real.createRun(p, body); } } };
  };

  it('off by default: no `budget` is sent', async () => {
    const { sent, server } = capture();
    const panel = await openNewRun(server);
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect('budget' in sent[0]).toBe(false);
  });

  it('a percent and a dollar amount are sent as the run\'s budget; out of range, Start waits and the field says why', async () => {
    const { sent, server } = capture();
    const panel = await openNewRun(server);
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
    fireEvent.click(panel.getByText('Budget (optional)'));
    const percent = panel.getByRole('spinbutton', { name: 'Pause at % of the 5-hour window' });
    fireEvent.change(percent, { target: { value: '120' } });
    expect(panel.getByRole('alert').textContent).toBe('The 5-hour budget is a percent from 1 to 100.');
    expect(panel.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(true);
    fireEvent.change(percent, { target: { value: '70' } });
    fireEvent.change(panel.getByRole('spinbutton', { name: 'Pause at dollars for this run' }), { target: { value: '5' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].budget).toEqual({ five_hour: 0.7, cost: 5 });
  });
});

describe('a run paused at its budget (api.md §23.4)', () => {
  const at = localWhen('2026-11-28T12:51:00+01:00', new Date());
  const openPaused = () => {
    const runs = fixtureSource();
    window.history.replaceState(null, '', '/?run=budget-paused');
    render(<App connectTo={() => Promise.resolve(serve(runs))} />);
    return runs;
  };
  const card = async () => within(await screen.findByRole('region', { name: 'Budget reached' }));
  const head = async () => (await screen.findAllByRole('banner'))[0];
  const lastEvent = async (runs: ReturnType<typeof fixtureSource>) => (await runs.loadRun('budget-paused')).events.at(-1)?.raw;

  it('needs you in the header and the row, says why and when it resumes; the header offers Stop, not a plain Resume', async () => {
    openPaused();
    const c = await card();
    expect(c.getByText(/^The 5-hour window is at 72%/).closest('p')?.textContent)
      .toBe(`! Paused: budget reached. The 5-hour window is at 72%; this run's budget is 70%. The next stage, qa, has not started. It resumes on its own at ${at}, when the window resets.`);
    const h = within(await head());
    expect(h.getByText('waiting for you').closest('span')?.parentElement?.textContent).toContain(`waiting for you · budget reached · resumes ${at}`);
    expect(h.queryByRole('button', { name: 'Resume' })).toBeNull();
    expect(h.getByRole('button', { name: 'Stop' })).toBeTruthy();
    const row = within(screen.getByRole('navigation', { name: 'Runs' })).getByText('budget-paused').closest('button');
    expect(row?.textContent).toContain(`! waiting for you · budget reached · resumes ${at}`);
  });

  it('Raise and resume: refused, the server\'s words show; raised enough, E7 carries the new budget and the card goes', async () => {
    const runs = openPaused();
    const c = await card();
    const field = c.getByRole('spinbutton');
    expect((field as HTMLInputElement).value).toBe('87');
    fireEvent.change(field, { target: { value: '70' } });
    fireEvent.click(c.getByRole('button', { name: 'Raise to 70% and resume' }));
    expect((await c.findByRole('alert')).textContent).toBe('The 5-hour window is at 72% already; a budget of 70% would pause again at once.');
    fireEvent.change(field, { target: { value: '85' } });
    fireEvent.click(c.getByRole('button', { name: 'Raise to 85% and resume' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Budget reached' })).toBeNull());
    expect(await lastEvent(runs)).toMatchObject({ type: 'run-resumed', budget: { five_hour: 0.85 } });
    expect((await head()).textContent).not.toContain('budget reached');
  });

  it('Resume without budget: E7 with `budget: null`', async () => {
    const runs = openPaused();
    fireEvent.click((await card()).getByRole('button', { name: 'Resume without budget' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Budget reached' })).toBeNull());
    expect(await lastEvent(runs)).toMatchObject({ type: 'run-resumed', budget: null });
  });
});
