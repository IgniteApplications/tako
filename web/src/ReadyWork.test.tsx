// Make framework ready (api.md §14) on the recorded server: the readiness line and the button, in New run for its chosen
// project (api.md §18.8).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Server } from './data';
import { fixtureReply, fixtureServer } from './fixtureSource';
import { NO_CREATE_AGENTS } from './readiness';

const TAKO = '-Users-you-dev-Tako';
const SHOP = '-Users-you-dev-shop';
const NOTES = '-Users-you-dev-notes';

let replyMs = 0;
beforeAll(() => {
  replyMs = fixtureReply.ms;
  fixtureReply.ms = 60_000;
});
afterAll(() => {
  fixtureReply.ms = replyMs;
});

/** The recorded server with E11, E13 and E23 noted; `change` may replace parts of it. */
function spied(change: (real: Server) => Partial<Server> = () => ({})) {
  const real = fixtureServer();
  const createRun = vi.fn(real.createRun);
  const setFramework = vi.fn(real.setFramework);
  const listProjects = vi.fn(real.listProjects);
  const server: Server = { ...real, createRun, setFramework, listProjects, ...change(real) };
  render(<App connectTo={() => Promise.resolve(server)} />);
  return { createRun, setFramework, listProjects };
}
/** New run's project: the one of the last New run (tako.project), as it opens. */
const at = (project: string) => {
  window.history.replaceState(null, '', '/');
  window.localStorage.setItem('tako.project', project);
};
/** The readiness line in New run, opened when it is not. */
const readiness = async () => {
  const button = await screen.findByRole('button', { name: 'New run' });
  if (!screen.queryByRole('complementary', { name: /^New run in / })) fireEvent.click(button);
  return screen.findByRole('region', { name: 'Framework readiness' });
};
/** The button, named by what it does (api.md §14.4): the chat, or the switch. */
const ACTION = /^(Create agents \(chat\)|Switch to full)$/;
const button = async (name: string | RegExp = ACTION) => within(await readiness()).findByRole<HTMLButtonElement>('button', { name });

describe('the readiness line (api.md §14.4)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('ready: a sign and words with its agent count; no button, no templates list', async () => {
    at(NOTES);
    spied();
    const r = await readiness();
    expect(await within(r).findByText('Framework ready · 4 agents')).toBeTruthy();
    expect(within(r).queryByRole('button')).toBeNull();
    expect(r.querySelector('details')).toBeNull();
    expect(r.textContent).toBe('✓ Framework ready · 4 agents');
  });

  it('not ready: one line, folded; one click shows what is missing, line by line, and the button', async () => {
    at(SHOP);
    spied();
    const r = await readiness();
    const fold = r.querySelector('details')!;
    expect(fold.open).toBe(false);
    const summary = within(r).getByText('Not framework ready · details');
    expect(summary.tagName).toBe('SUMMARY');
    expect(summary.textContent).toBe('! Not framework ready · details');
    fireEvent.click(summary);
    expect(fold.open).toBe(true);
    expect(within(r).getByText('No agents of its own yet')).toBeTruthy();
    expect(within(r).getByText('Skill /walkthrough missing from ~/.claude/skills/')).toBeTruthy();
    // No agents: the button says it starts the chat.
    expect((await button('Create agents (chat)')).disabled).toBe(false);
  });

  it('without /create-agents the button is off and says why, visibly and as its description', async () => {
    at(SHOP);
    spied((real) => ({
      listProjects: async () => (await real.listProjects()).map((p) => (p.id !== SHOP || !p.readiness ? p : {
        ...p, readiness: { ...p.readiness, skills: p.readiness.skills.map((s) => (s.name === 'create-agents' ? { ...s, found: null } : s)) },
      })),
    }));
    const b = await button();
    expect(b.disabled).toBe(true);
    expect(within(await readiness()).getByText(NO_CREATE_AGENTS)).toBeTruthy();
    expect(document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent).toBe(NO_CREATE_AGENTS);
  });

  it('full with a problem (E24) turns the button off with the problem', async () => {
    at(TAKO);
    spied((real) => ({
      frameworks: async () => (await real.frameworks()).map((f) => (f.name === 'full' ? { ...f, problem: 'There is no ~/.claude/CLAUDE.md.' } : f)),
    }));
    await waitFor(async () => expect((await button()).disabled).toBe(true));
    expect(within(await readiness()).getByText('Framework full cannot be used: There is no ~/.claude/CLAUDE.md.')).toBeTruthy();
  });
});

describe('Make framework ready (api.md §14.3)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('agents exist, framework not full: only E23 full; the project is then ready', async () => {
    at(TAKO);
    const s = spied();
    expect(within(await readiness()).getByText('Framework is pipelines, needs full')).toBeTruthy();
    // Agents there, only the framework wrong: the button says it switches.
    fireEvent.click(await button('Switch to full'));
    await waitFor(() => expect(s.setFramework).toHaveBeenCalledWith(TAKO, 'full'));
    expect(s.createRun).not.toHaveBeenCalled();
    expect(await within(await readiness()).findByText('Framework ready · 6 agents')).toBeTruthy();
  });

  it('no agents: the /create-agents chat with framework full (E11), which opens; no E23 when already full', async () => {
    at(SHOP);
    const s = spied();
    fireEvent.click(await button());
    await waitFor(() => expect(s.createRun).toHaveBeenCalledWith(SHOP, { template: 'solo', framework: 'full', parameters: { task: '/create-agents' }, skipped: [] }));
    expect(await screen.findByRole('region', { name: 'Conversation' })).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get('run')).toMatch(/solo-create-agents/);
    expect(s.setFramework).not.toHaveBeenCalled();
  });

  it('both needed: E11 first, then E23', async () => {
    const pipelines = (real: Server) => async () => (await real.listProjects()).map((p) => (p.id === SHOP ? { ...p, framework: 'pipelines' } : p));
    at(SHOP);
    const ok = spied((real) => ({ listProjects: pipelines(real) }));
    fireEvent.click(await button());
    await waitFor(() => expect(ok.setFramework).toHaveBeenCalledWith(SHOP, 'full'));
    expect(ok.createRun.mock.invocationCallOrder[0]).toBeLessThan(ok.setFramework.mock.invocationCallOrder[0]);
  });

  it('E11 refused: the server words show and E23 is never sent', async () => {
    const busy = "Claude is working in shop's main tree (x). Wait for its turn to end, or press Stop.";
    at(SHOP);
    const s = spied((real) => ({
      listProjects: async () => (await real.listProjects()).map((p) => (p.id === SHOP ? { ...p, framework: 'pipelines' } : p)),
      createRun: () => Promise.reject(new Refused(409, busy, 'x')),
    }));
    fireEvent.click(await button());
    expect((await within(await readiness()).findByRole('alert')).textContent).toContain("Claude is working in shop's main");
    expect(s.setFramework).not.toHaveBeenCalled();
  });

  it('E23 refused after the chat started: the chat still opens, the refusal shows', async () => {
    at(SHOP);
    const s = spied((real) => ({
      listProjects: async () => (await real.listProjects()).map((p) => (p.id === SHOP ? { ...p, framework: 'pipelines' } : p)),
      setFramework: () => Promise.reject(new Refused(400, 'Framework full cannot be used: gone.')),
    }));
    fireEvent.click(await button());
    // The chat's tab opens behind New run, which stays open with the refusal.
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('run')).toMatch(/solo-create-agents/));
    expect((await within(await readiness()).findByRole('alert')).textContent).toBe('Framework full cannot be used: gone.');
    expect(s.createRun).toHaveBeenCalledTimes(1);
  });

  it('a double click starts one chat', async () => {
    at(SHOP);
    const s = spied();
    const b = await button();
    fireEvent.click(b);
    fireEvent.click(b);
    await screen.findByRole('region', { name: 'Conversation' });
    expect(s.createRun).toHaveBeenCalledTimes(1);
  });

  it('a turn of the chat ends with agents written: E13 again, the button goes while the chat is still open', async () => {
    at(SHOP);
    fixtureReply.ms = 1;
    let written = false;
    spied((real) => ({
      listProjects: async () => (await real.listProjects()).map((p) => (p.id !== SHOP || !p.readiness || !written ? p : {
        ...p, readiness: { ...p.readiness, agents: { ...p.readiness.agents, repository: ['builder'] } },
      })),
      createRun: async (p, body) => {
        const id = await real.createRun(p, body);
        written = true;
        return id;
      },
    }));
    fireEvent.click(await button());
    await screen.findByRole('region', { name: 'Conversation' });
    expect(await screen.findByRole('button', { name: 'Done' })).toBeTruthy(); // the turn ended; the chat is still open
    await waitFor(async () => expect(within(await readiness()).queryByText('No agents of its own yet')).toBeNull());
    expect(within(await readiness()).queryByRole('button', { name: ACTION })).toBeNull();
    fixtureReply.ms = 60_000;
  });

  it('while the /create-agents chat is open the button and its note are gone; the waiting run row is the way back', async () => {
    at(SHOP);
    const s = spied();
    fireEvent.click(await button('Create agents (chat)'));
    await screen.findByRole('region', { name: 'Conversation' });
    const id = new URLSearchParams(window.location.search).get('run')!;
    const nav = screen.getByRole('navigation', { name: 'Runs' });
    expect(await within(await within(nav).findByRole('list', { name: 'Runs in shop' })).findByTitle(id)).toBeTruthy();
    const r = await readiness();
    await waitFor(() => expect(within(r).queryByRole('button')).toBeNull());
    expect(r.querySelector('[id]')).toBeNull(); // no note either
    expect(within(r).getByText('No agents of its own yet')).toBeTruthy();
    expect(s.createRun).toHaveBeenCalledTimes(1);
  });

  it('an E13 read before E23 answers late: it does not undo the new framework', async () => {
    at(TAKO);
    let release = () => {};
    let held = false;
    const s = spied((real) => ({
      listProjects: async () => {
        const read = await real.listProjects();
        if (!held) return read;
        await new Promise<void>((go) => {
          release = go;
        });
        return read;
      },
    }));
    await button();
    held = true;
    fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: '#add' } });
    fireEvent.change(await screen.findByRole('combobox', { name: 'Add project by path' }), { target: { value: '/Users/you/dev/shop-api' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(await button());
    await waitFor(() => expect(s.setFramework).toHaveBeenCalledWith(TAKO, 'full'));
    expect(await within(await readiness()).findByText('Framework ready · 6 agents')).toBeTruthy();
    held = false;
    act(() => release());
    await waitFor(() => expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project' }).value).toBe('-Users-you-dev-shop-api'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: TAKO } });
    expect(await within(await readiness()).findByText('Framework ready · 6 agents')).toBeTruthy();
  });

  it('when a run of the project ends, E13 is read again: the files decide', async () => {
    at(SHOP);
    fixtureReply.ms = 1; // Claude's first turn ends at once: Done is offered
    const s = spied();
    fireEvent.click(await button());
    await screen.findByRole('region', { name: 'Conversation' });
    fixtureReply.ms = 60_000;
    const before = s.listProjects.mock.calls.length;
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    await waitFor(() => expect(s.listProjects.mock.calls.length).toBeGreaterThan(before));
  });
});
