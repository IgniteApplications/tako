// Quit Tako in the rail and "Tako is stopped" on every page (api.md §37.5, §37.6; ADR-036).
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { QuitAnswer } from './contract';
import { Refused, type Server, type Source } from './data';
import { fixtureServer, fixtureSource } from './fixtureSource';
import { elapse, serve } from './fixtures.test-util';
import { ParseError, parseQuitWorking } from './parse';
import type { ReachSignal } from './presence';
import workingText from '../fixtures/quit/working.json?raw';


const LINE = 'Tako is stopped. Open Tako.app, or run tako serve in a terminal. This page reconnects by itself.';
const GRACE = 50;

/** The recorded server as a live one: the test says what requests and E58 hear, and answers E57. */
function live(quit: (force: boolean, emit: (s: ReachSignal) => void) => Promise<QuitAnswer>, base: Server = fixtureServer()) {
  const listeners = new Set<(s: ReachSignal) => void>();
  const emit = (s: ReachSignal) => listeners.forEach((l) => l(s));
  let held = 0;
  const allRuns = vi.fn(base.allRuns);
  const sent = vi.fn((force: boolean) => quit(force, emit));
  const server: Server = {
    ...base,
    kind: 'live',
    allRuns,
    quit: sent,
    watch: (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    holdPresence: () => {
      held++;
      return () => void held--;
    },
  };
  return { server, sent, allRuns, held: () => held, hear: (s: ReachSignal) => act(() => emit(s)) };
}

const rail = async () => within(await screen.findByRole('navigation', { name: 'Views' }));
/** The one line across the top (api.md §37.5), or null. */
const line = () => screen.queryAllByRole('status').find((p) => p.textContent === LINE) ?? null;

beforeEach(() => window.history.replaceState(null, '', '/'));

describe('Quit Tako', () => {
  it('sits at the rail\'s foot with a live server, not a view; the recorded runs have none', async () => {
    const { unmount } = render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    await screen.findByText('recorded runs');
    expect((await rail()).queryByRole('button', { name: 'Quit Tako' })).toBeNull();
    unmount();
    render(<App connectTo={() => Promise.resolve(live(() => Promise.resolve({ stopping: true })).server)} />);
    const quit = await (await rail()).findByRole('button', { name: 'Quit Tako' });
    expect(quit.getAttribute('title')).toBe('Quit Tako');
    expect(quit.hasAttribute('aria-pressed')).toBe(false);
  });

  it('with nothing working one click quits at once, no question asked; the page then says Tako is stopped', async () => {
    const t = live(async (_force, emit) => {
      emit('quit');
      return { stopping: true };
    });
    render(<App connectTo={() => Promise.resolve(t.server)} />);
    const quit = await (await rail()).findByRole('button', { name: 'Quit Tako' });
    // A double click sends it once: the button is disabled while E57 is in flight.
    fireEvent.click(quit);
    fireEvent.click(quit);
    await screen.findByText('Tako is stopped.');
    expect(t.sent.mock.calls).toEqual([[false]]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(line()).not.toBeNull();
    // A poll answered before the server went does not hide the line.
    t.hear('up');
    expect(line()).not.toBeNull();
  });

  it('while Claude works: one sentence and the work by name; Cancel has the focus, Cancel and Escape send nothing more, Quit anyway sends force', async () => {
    const working = parseQuitWorking(JSON.parse(workingText));
    const t = live(async (force, emit) => {
      if (!force) return working;
      emit('quit');
      return { stopping: true };
    });
    render(<App connectTo={() => Promise.resolve(t.server)} />);
    const quit = await (await rail()).findByRole('button', { name: 'Quit Tako' });
    fireEvent.click(quit);
    const dialog = within(await screen.findByRole('alertdialog'));
    // The server's words name the rows again: one sentence of ours instead.
    expect(dialog.queryByText(working.message)).toBeNull();
    // And what quitting does to the work.
    // The rows do not tell a stage from a chat: both outcomes are said.
    expect(dialog.getByText(
      'Claude is working in 2 runs. Claude stops now. Stages continue where they were when Tako starts again; a chat answer in progress is lost. Quit anyway?',
    )).toBeTruthy();
    expect(dialog.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'shop · fix-login · stage review', 'Tako · bugfix-tkt-1300 · stage fix',
    ]);
    // The safe answer has the focus; Escape is Cancel.
    expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(dialog.getByRole('button', { name: 'Cancel' }), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(quit);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(t.sent.mock.calls).toEqual([[false], [false]]);
    expect(line()).toBeNull();

    fireEvent.click(quit);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Quit anyway' }));
    await screen.findByText('Tako is stopped.');
    expect(t.sent.mock.calls).toEqual([[false], [false], [false], [true]]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('refused otherwise (403): the server\'s words, closed with Close; Tako keeps running', async () => {
    const words = 'A POST must come from Tako\'s own page.';
    const t = live(() => Promise.reject(new Refused(403, words)));
    render(<App connectTo={() => Promise.resolve(t.server)} />);
    fireEvent.click(await (await rail()).findByRole('button', { name: 'Quit Tako' }));
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(dialog.getByText(words)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(line()).toBeNull();
  });

  it('an answer that breaks the contract says so; a network error says nothing here, the page\'s line does', async () => {
    const answers = [new ParseError('quit 409.working: expected an array'), new Error('Tako is stopped.')];
    const t = live(() => Promise.reject(answers.shift()!));
    render(<App connectTo={() => Promise.resolve(t.server)} />);
    const quit = await (await rail()).findByRole('button', { name: 'Quit Tako' });
    fireEvent.click(quit);
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(dialog.getByText('quit 409.working: expected an array')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    fireEvent.click(quit);
    await waitFor(() => expect(t.sent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect((quit as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('Tako is stopped', () => {
  it('E58 is held while the page is open and let go when it closes', async () => {
    const t = live(() => Promise.resolve({ stopping: true }));
    const { unmount } = render(<App connectTo={() => Promise.resolve(t.server)} />);
    await rail();
    await vi.waitFor(() => expect(t.held()).toBe(1));
    unmount();
    expect(t.held()).toBe(0);
  });

  it('a blip never shows the line; a second failure after the grace does, over every view; an answer removes it and reads E33 again', async () => {
    const t = live(() => Promise.resolve({ stopping: true }));
    render(<App connectTo={() => Promise.resolve(t.server)} stoppedGraceMs={GRACE} pollMs={60_000} />);
    await rail();
    await vi.waitFor(() => expect(t.allRuns).toHaveBeenCalled());

    t.hear('down');
    t.hear('up');
    await elapse(GRACE * 2);
    t.hear('down');
    expect(line()).toBeNull();

    // The doubt is checked with an E33 read just after the grace; its failure confirms it.
    const asked = t.allRuns.mock.calls.length;
    await elapse(GRACE * 2);
    expect(t.allRuns.mock.calls.length).toBe(asked + 1);
    t.hear('down');
    expect(line()).not.toBeNull();

    fireEvent.click((await rail()).getByRole('button', { name: 'Pipelines' }));
    expect(line()).not.toBeNull();

    const before = t.allRuns.mock.calls.length;
    t.hear('up');
    expect(line()).toBeNull();
    await vi.waitFor(() => expect(t.allRuns.mock.calls.length).toBeGreaterThan(before));
  });

  it('the run view\'s "Lost the live connection" is hidden meanwhile; back, the open run is read and followed again', async () => {
    const real = fixtureSource();
    const followed: [string, number][] = [];
    const loads: string[] = [];
    let problem: (text: string | null) => void = () => {};
    const watched: Source = {
      ...real,
      loadRun: (id) => {
        loads.push(id);
        return real.loadRun(id);
      },
      follow: (id, after, onEvent, onProblem) => {
        followed.push([id, after]);
        problem = onProblem;
        return real.follow(id, after, onEvent, onProblem);
      },
    };
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1234');
    const t = live(() => Promise.resolve({ stopping: true }), serve(watched));
    render(<App connectTo={() => Promise.resolve(t.server)} stoppedGraceMs={GRACE} pollMs={60_000} />);
    expect(await screen.findByText('approval · approve')).toBeTruthy();
    expect(followed).toEqual([['bugfix-tkt-1234', 22]]);

    t.hear('down');
    await elapse(GRACE * 2);
    t.hear('down');
    act(() => problem('Lost the live connection to the server: reconnecting.'));
    expect(line()).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    const read = loads.length;
    t.hear('up');
    await vi.waitFor(() => expect(followed).toEqual([['bugfix-tkt-1234', 22], ['bugfix-tkt-1234', 22]]));
    expect(loads.length).toBe(read + 1);
  });

  it('back, the live text streams the browser gave up on open again: the canvas\'s and the open stage\'s', async () => {
    const real = fixtureServer();
    const NOTES = '-Users-you-dev-notes';
    const calls: string[] = [];
    const notes = real.runs(NOTES);
    const watched: Source = {
      ...notes,
      liveSubagents: (id, block, exec, after, onMessage) => {
        calls.push(`subagents ${block}.${exec}`);
        return notes.liveSubagents(id, block, exec, after, onMessage);
      },
      liveText: (id, block, exec, after, onMessage) => {
        calls.push(`text ${block}.${exec}`);
        return notes.liveText(id, block, exec, after, onMessage);
      },
    };
    const t = live(() => Promise.resolve({ stopping: true }), { ...real, runs: (id) => (id === NOTES ? watched : real.runs(id)) });
    render(<App connectTo={() => Promise.resolve(t.server)} stoppedGraceMs={GRACE} pollMs={60_000} />);
    const group = await within(await screen.findByRole('navigation', { name: 'Runs' })).findByRole('region', { name: 'notes' });
    const toggle = group.querySelector('[aria-expanded="false"]');
    if (toggle) fireEvent.click(toggle);
    fireEvent.click(within(await within(group).findByRole('list', { name: 'Runs in notes' })).getByText('bugfix-subagents'));
    await waitFor(() => expect(calls).toContain('subagents review.1'));

    const stopAndBack = async () => {
      t.hear('down');
      await elapse(GRACE * 2);
      t.hear('down');
      expect(line()).not.toBeNull();
      calls.length = 0;
      t.hear('up');
    };
    await stopAndBack();
    await waitFor(() => expect(calls).toEqual(['subagents review.1']));

    fireEvent.click(await screen.findByRole('button', { name: /test-checker/ }));
    await screen.findByRole('listitem', { name: 'Subagent test-checker' });
    await waitFor(() => expect(calls).toContain('text review.1'));
    await stopAndBack();
    await waitFor(() => expect(calls).toEqual(['text review.1']));
  });

  it('an action that met no server leaves it to the line, never in the panel; another refusal stays after Tako is back', async () => {
    const real = fixtureSource();
    const refusals = [new Error('Tako is stopped.'), new Refused(409, 'The gate was answered already.')];
    const failing: Source = { ...real, answer: () => Promise.reject(refusals.shift()!) };
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1234');
    const t = live(() => Promise.resolve({ stopping: true }), serve(failing));
    render(<App connectTo={() => Promise.resolve(t.server)} stoppedGraceMs={GRACE} pollMs={60_000} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Details of approve' }));
    const stopAndBack = async () => {
      t.hear('down');
      await elapse(GRACE * 2);
      t.hear('down');
      expect(line()).not.toBeNull();
      t.hear('up');
    };

    fireEvent.click(panel.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(refusals).toHaveLength(1));
    await elapse(GRACE);
    expect(panel.queryByText('Tako is stopped.')).toBeNull();
    await stopAndBack();
    expect(panel.queryByText('Tako is stopped.')).toBeNull();

    fireEvent.click(panel.getByRole('button', { name: 'Approve' }));
    expect(await panel.findByText('The gate was answered already.')).toBeTruthy();
    await stopAndBack();
    expect(panel.getByText('The gate was answered already.')).toBeTruthy();
  });
});

describe('while Tako is stopped', () => {
  it('a New run opened meanwhile leaves "Tako is stopped" to the line; back, its lists are read again', async () => {
    const base = fixtureServer();
    let down = true;
    const fail = () => Promise.reject(new Error('Tako is stopped.'));
    const t = live(() => Promise.resolve({ stopping: true }), {
      ...base,
      frameworks: () => (down ? fail() : base.frameworks()),
      templates: (id, f) => (down ? fail() : base.templates(id, f)),
    });
    render(<App connectTo={() => Promise.resolve(t.server)} stoppedGraceMs={GRACE} pollMs={60_000} />);
    await rail();
    await vi.waitFor(() => expect(t.allRuns).toHaveBeenCalled());
    t.hear('down');
    await elapse(GRACE * 2);
    t.hear('down');
    expect(line()).not.toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = within(await screen.findByRole('complementary', { name: /^New run in / }));
    await elapse(GRACE);
    expect(panel.queryByText('Tako is stopped.')).toBeNull();

    down = false;
    t.hear('up');
    expect(await panel.findByRole('combobox', { name: 'Pipe' })).toBeTruthy();
    expect(panel.queryByText('Tako is stopped.')).toBeNull();
  });

  it('Add projects opened meanwhile leaves it to the line too; back, E56 is read again', async () => {
    const base = fixtureServer();
    let down = true;
    const folders = vi.fn((q: Parameters<Server['folders']>[0]) => (down ? Promise.reject(new Error('Tako is stopped.')) : base.folders(q)));
    const t = live(() => Promise.resolve({ stopping: true }), { ...base, folders });
    render(<App connectTo={() => Promise.resolve(t.server)} stoppedGraceMs={GRACE} pollMs={60_000} />);
    await rail();
    await vi.waitFor(() => expect(t.allRuns).toHaveBeenCalled());
    t.hear('down');
    await elapse(GRACE * 2);
    t.hear('down');

    fireEvent.click(await screen.findByRole('button', { name: '+ Add project' }));
    const panel = within(await screen.findByRole('region', { name: 'Add projects' }));
    await vi.waitFor(() => expect(folders).toHaveBeenCalled());
    await elapse(GRACE);
    expect(panel.queryByText('Tako is stopped.')).toBeNull();

    const asked = folders.mock.calls.length;
    down = false;
    t.hear('up');
    await vi.waitFor(() => expect(folders.mock.calls.length).toBeGreaterThan(asked));
    expect(await panel.findByRole('list', { name: /^Repos next to / })).toBeTruthy();
    expect(panel.queryByText('Tako is stopped.')).toBeNull();
  });

  it('an output that could not be read leaves it to the line; back, it is read again', async () => {
    const real = fixtureSource();
    let down = true;
    const blockFile = vi.fn((...a: Parameters<Source['blockFile']>) => (down ? Promise.reject(new Error('Tako is stopped.')) : real.blockFile(...a)));
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1234');
    const t = live(() => Promise.resolve({ stopping: true }), serve({ ...real, blockFile }));
    render(<App connectTo={() => Promise.resolve(t.server)} stoppedGraceMs={GRACE} pollMs={60_000} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Details of approve' }));
    t.hear('down');
    await elapse(GRACE * 2);
    t.hear('down');
    await vi.waitFor(() => expect(blockFile).toHaveBeenCalled());
    await elapse(GRACE);
    expect(panel.queryByText('Tako is stopped.')).toBeNull();

    const asked = blockFile.mock.calls.length;
    down = false;
    t.hear('up');
    await vi.waitFor(() => expect(blockFile.mock.calls.length).toBeGreaterThan(asked));
    expect(panel.queryByText('Tako is stopped.')).toBeNull();
  });

  it('a running stage is on hold: no "running" anywhere, no ticking clock; back, it runs again', async () => {
    const real = fixtureSource();
    const working: Source = {
      ...real,
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        return id === 'bugfix-tkt-1234' ? { ...run, state: 'running', events: run.events.filter((e) => e.seq <= 13) } : run;
      },
      follow: () => () => {},
    };
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1234');
    const t = live(() => Promise.resolve({ stopping: true }), serve(working));
    render(<App connectTo={() => Promise.resolve(t.server)} stoppedGraceMs={GRACE} pollMs={60_000} />);
    const card = () => screen.getByText('stage fix').closest<HTMLElement>('[data-status]')!;
    await screen.findByText('stage fix');
    expect(card().textContent).toContain('running');
    expect(card().textContent).toMatch(/\d+[hms]/);

    t.hear('quit');
    expect(line()).not.toBeNull();
    expect(card().textContent).toContain('on hold');
    expect(card().textContent).not.toMatch(/\d+[hms]/);
    const main = screen.getByRole('main');
    expect(main.textContent).not.toContain('running');
    expect(screen.getByRole('navigation', { name: 'Runs' }).textContent).not.toContain('running');

    t.hear('down');
    t.hear('up');
    expect(line()).toBeNull();
    expect(card().textContent).toContain('running');
  });
});

describe('the stopped line\'s look', () => {
  // The style sheets as text (Vitest leaves CSS out of jsdom): their rules, not a layout jsdom cannot compute.
  let appCss = '';
  let indexCss = '';
  beforeAll(async () => {
    // Relative to web/, where Vitest runs.
    const fs: { readFileSync(path: string, encoding: 'utf8'): string } = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
    appCss = fs.readFileSync('src/App.module.css', 'utf8');
    indexCss = fs.readFileSync('src/index.css', 'utf8');
  });
  const css = (text: string, selector: string) => new RegExp(`(^|\\n)${selector.replace('.', '\\.')} \\{([^}]*)\\}`).exec(text)?.[2] ?? '';
  it('covers the whole header row: as tall as the side column\'s head and the tab strip\'s row', () => {
    const px = (rule: string, prop: string) => Number(new RegExp(`(^|\\s)${prop}:\\s*(\\d+)px`).exec(rule)?.[2] ?? NaN);
    const line = px(css(appCss, '.stoppedLine'), 'height');
    expect(line).toBeGreaterThanOrEqual(px(css(appCss, '.sideHead'), 'height'));
    expect(line).toBeGreaterThanOrEqual(Number(/grid-template-rows:\s*(\d+)px/.exec(css(appCss, '.app'))?.[1]));
  });

  it('lies over the page, fixed at the top: nothing below moves 28 px', () => {
    const rule = css(appCss, '.stoppedLine');
    expect(rule).toContain('position: fixed');
    expect(rule).toContain('top: 0');
    expect(appCss).not.toMatch(/\+\s*\.app\b/);
  });

  it('reads with real contrast in light and dark (WCAG AA, 4.5:1)', () => {
    const [light, dark] = indexCss.split('@media (prefers-color-scheme: dark)');
    const hex = (block: string, token: string) => new RegExp(`${token}:\\s*(#[0-9a-f]{6})`, 'i').exec(block)?.[1] ?? '';
    const lum = (h: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
      return (x + 0.05) / (y + 0.05);
    };
    for (const block of [light, dark]) expect(contrast(hex(block, '--stopped-bg'), hex(block, '--on-stopped'))).toBeGreaterThanOrEqual(4.5);
  });
});
