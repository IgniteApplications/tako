// ADR-025 (api.md §25): subagents as cards in a chat and a stage view, and as child lines under their stage on the
// canvas, on the recorded server (web/fixtures/solo-subagents, web/fixtures/bugfix-subagents).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server, Source } from './data';
import { fixtureReply, fixtureServer } from './fixtureSource';

const NOTES = '-Users-you-dev-notes';

const open = (server: Server = fixtureServer()) => render(<App connectTo={() => Promise.resolve(server)} />);
/** A project's runs, its group opened first (a group that needs nothing starts closed). */
const runList = async (name: string) => {
  const group = within(await screen.findByRole('navigation', { name: 'Runs' })).findByRole('region', { name });
  const toggle = (await group).querySelector('[aria-expanded="false"]');
  if (toggle) fireEvent.click(toggle);
  return within(await group).findByRole('list', { name: `Runs in ${name}` });
};
const openRun = async (id: string, project = 'notes') => fireEvent.click(within(await runList(project)).getByText(id));
/** The recorded server with the notes project's source changed by `wrap`. */
const withNotes = (wrap: (s: Source) => Source): Server => {
  const real = fixtureServer();
  const notes = wrap(real.runs(NOTES));
  return { ...real, runs: (id) => (id === NOTES ? notes : real.runs(id)) };
};
const card = (name: string) => screen.findByRole('listitem', { name: `Subagent ${name}` });
const node = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
/** The stage's child lines on the canvas, once drawn. */
const strip = async (id: string) => within(await waitFor(() => {
  const list = node(id)?.querySelector<HTMLElement>(`[aria-label="Subagents of ${id}"]`);
  if (!list) throw new Error(`no child lines under ${id}`);
  return list;
}));

let replyMs = 0;
const scrolled: Element[] = [];
/** The boxes scrolled with scrollTo: the chat's panel, never the page (ChatView `centreIn`). */
const scrolledTo: Element[] = [];
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  replyMs = fixtureReply.ms;
  fixtureReply.ms = 60_000; // Claude never ends the turn by itself here
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
  scrolledTo.length = 0;
  Element.prototype.scrollTo = function (this: Element) {
    scrolledTo.push(this);
  } as Element['scrollTo'];
});
afterEach(() => {
  fixtureReply.ms = replyMs;
});

describe('a chat\'s subagents as cards (api.md §25.3)', () => {
  it('each is a card in start order, on the line of the Agent call: name, job, status as sign and word', async () => {
    open();
    await openRun('solo-subagents');
    const links = await card('link-checker');
    const note = await card('note-writer');
    expect(links.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(links.textContent).toContain('link-checker · Check the docs links · ✓ done');
    expect(note.textContent).toContain('note-writer · Write the release note · ! asks you');
    // The Agent lines are the cards: no "Agent" tool line is left in the main thread.
    expect(screen.queryByText('link-checker — Check the docs links')).toBeNull();
    expect(links.dataset.status).toBe('done');
  });

  it('its tool calls fold into one line that opens; its messages show whole; the summary and numbers come from ended', async () => {
    open();
    await openRun('solo-subagents');
    const links = within(await card('link-checker'));
    const fold = links.getByRole('button', { name: '3 tool calls' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(links.queryByText('Glob')).toBeNull();
    fireEvent.click(fold);
    expect(fold.textContent).toBe('▾ 3 tool calls');
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect(links.getByText('Glob')).toBeTruthy();
    expect(links.getByText('docs/setup.md', { selector: '.about' })).toBeTruthy(); // relative to the project's folder
    fireEvent.click(fold);
    expect(links.queryByText('Glob')).toBeNull();
    expect(links.getByText(/One broken link: /, { selector: '.claude p' }).textContent).toContain('which was renamed to installing.md');
    expect(links.getByText('Summary: One broken link: docs/setup.md → install.md (now installing.md).')).toBeTruthy();
    expect(links.getByText('18.4k tokens · 3 tool uses · 6s')).toBeTruthy();
    expect(links.queryByText(/\$/)).toBeNull(); // no cost per subagent
  });

  it('a click on its job shows the prompt it was given', async () => {
    open();
    await openRun('solo-subagents');
    const links = within(await card('link-checker'));
    fireEvent.click(links.getByRole('button', { name: 'Check the docs links' }));
    expect(links.getByLabelText('Prompt').textContent).toContain('Check every relative link in docs/.');
  });

  it('a chat recorded before subagent data has no cards', async () => {
    open();
    await openRun('solo-chat', 'Tako');
    await screen.findByRole('region', { name: 'Conversation' }).catch(() => null);
    await screen.findAllByText('Read');
    expect(document.querySelector('[data-subagent]')).toBeNull();
  });
});

describe('a permission request from inside a subagent (api.md §25.4)', () => {
  it('shows in its card and on the chat\'s approval line, naming the subagent; one answer clears both', async () => {
    let answer: ReturnType<typeof vi.fn> | null = null;
    open(withNotes((s) => {
      const spy = vi.fn(s.answer);
      answer = spy;
      return { ...s, answer: spy };
    }));
    await openRun('solo-subagents');
    await card('note-writer');
    const asks = await waitFor(() => {
      const found = screen.getAllByRole('group', { name: 'note-writer asks to run Write' });
      if (found.length < 2) throw new Error(document.querySelector('[data-chat]')?.textContent ?? 'no chat');
      return found;
    });
    const note = await card('note-writer');
    expect(note.contains(asks[0])).toBe(true);
    const line = asks[1].closest('li')!;
    expect(line.textContent).toMatch(/^note-writer asks to run Write RELEASE\.md/);
    fireEvent.click(within(asks[0]).getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(screen.queryAllByRole('group', { name: 'note-writer asks to run Write' })).toHaveLength(0));
    expect(answer!).toHaveBeenCalledTimes(1);
    expect(answer!.mock.calls[0][1]).toMatchObject({ waiting: 3, choice: 'allow' });
    expect(line.textContent).toContain('you allowed it');
    // The subagent goes on: its end arrives on the live text opened again after the answer.
    await waitFor(() => expect((note as HTMLElement).dataset.status).toBe('done'));
    expect(note.textContent).toContain('Summary: RELEASE.md written for 1.5: 2 fixed, 1 added.');
  });
});

describe('a stage\'s subagents under its card on the canvas (api.md §25.7)', () => {
  it('at most 3 lines: asks you first, then running, then the latest finished, each with name and sign; then "+N more"', async () => {
    open();
    await openRun('bugfix-subagents');
    const review = await strip('review');
    await waitFor(() => expect(review.getAllByRole('button').map((b) => b.textContent)).toEqual([
      '├test-checker◐ running', '├docs-checker◐ running', '├naming-checker✕ failed · error', '└+2 more',
    ]));
    expect(review.getByRole('button', { name: /test-checker/ }).getAttribute('title')).toBe('Check the tests');
    // A finished stage's children, read once.
    const fix = await strip('fix');
    expect(fix.getAllByRole('button').map((b) => b.textContent)).toEqual(['└explorer✓ done']);
    // The node grows by its lines: 4 under review, 1 under fix.
    expect(Number.parseFloat(node('review')!.style.height)).toBeGreaterThan(Number.parseFloat(node('fix')!.style.height));
  });

  it('a click on a line opens the stage\'s view scrolled to that card, marked; "+N more" to the first card', async () => {
    open();
    await openRun('bugfix-subagents');
    fireEvent.click(await (await strip('review')).findByRole('button', { name: /docs-checker/ }));
    const docs = await card('docs-checker');
    await waitFor(() => expect(docs.className).toContain('marked'));
    expect(scrolledTo).toContain(docs.closest('[data-panel]'));
    expect(scrolled).not.toContain(docs); // the panel scrolls, not the page
    expect(screen.getAllByRole('listitem', { name: /^Subagent / }).map((c) => c.getAttribute('aria-label'))).toEqual([
      'Subagent explorer', 'Subagent style-checker', 'Subagent test-checker', 'Subagent naming-checker', 'Subagent docs-checker',
    ]);
    await waitFor(() => expect(docs.className).not.toContain('marked'), { timeout: 4000 });
    fireEvent.click(await (await strip('review')).findByRole('button', { name: '+2 more' }));
    await waitFor(() => expect(screen.getByRole('listitem', { name: 'Subagent explorer' }).className).toContain('marked'));
  });

  it('live (?only=subagents) only for the running stage, read once for the finished one; the open stage\'s from its own view', async () => {
    const calls: string[] = [];
    open(withNotes((s) => ({
      ...s,
      liveSubagents: (id, block, exec, after, onMessage) => {
        calls.push(`live ${block}.${exec} after ${after}`);
        const stop = s.liveSubagents(id, block, exec, after, onMessage);
        return () => {
          calls.push(`stop ${block}.${exec}`);
          stop();
        };
      },
      readSubagents: (id, block, exec) => {
        calls.push(`read ${block}.${exec}`);
        return s.readSubagents(id, block, exec);
      },
      liveText: (id, block, exec, after, onMessage) => {
        calls.push(`text ${block}.${exec}`);
        return s.liveText(id, block, exec, after, onMessage);
      },
    })));
    await openRun('bugfix-subagents');
    await waitFor(() => expect(calls).toEqual(expect.arrayContaining(['live review.1 after 0', 'read fix.1'])));
    expect(calls.filter((c) => c.startsWith('read'))).toEqual(['read fix.1']);
    expect(calls.some((c) => c.startsWith('text'))).toBe(false);
    calls.length = 0;
    fireEvent.click(await (await strip('review')).findByRole('button', { name: /test-checker/ }));
    await card('test-checker');
    // One stream per stage: the view's full live text replaces the canvas's.
    expect(calls).toEqual(expect.arrayContaining(['stop review.1', 'text review.1']));
    expect(calls.filter((c) => c.startsWith('live') || c.startsWith('read'))).toEqual([]);
    await waitFor(async () => expect((await strip('review')).getAllByRole('button')).toHaveLength(4));
  });
});
