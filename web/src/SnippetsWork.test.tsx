// Text snippets (api.md §39) on the recorded server: the Snippets view beside an open chat, drag and click to insert,
// `#` in the chat and New run boxes, New / Edit / Rename / Delete, Save as snippet, the empty state.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { AnswerBody } from './contract';
import type { Server, Source } from './data';
import { fixtureReply, fixtureServer, fixtureSource } from './fixtureSource';
import { fixtureSnippets } from './fixtureSnippets';
import { parseCommands, parseSnippetList } from './parse';
import { SNIPPET_DRAG } from './snippets';
import { NO_BOX, NO_PROJECT } from './SnippetsView';
import { FIRST_PROJECT, elapse, serve } from './fixtures.test-util';
import emptyText from '../fixtures/snippets/empty.json?raw';
import commandsText from '../fixtures/snippets/commands.json?raw';

let replyMs = 0;
beforeAll(() => {
  replyMs = fixtureReply.ms;
  fixtureReply.ms = 60_000; // Claude never answers by itself in these tests
});
afterAll(() => {
  fixtureReply.ms = replyMs;
});

/** The recorded runs with every E5 noted. */
function recording() {
  const real = fixtureSource();
  const answers: AnswerBody[] = [];
  const source: Source = {
    ...real,
    answer: async (id, body) => {
      answers.push(body);
      await real.answer(id, body);
    },
  };
  return { server: serve(source), answers };
}

const open = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} />);
const messageBox = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Your message' });
const showSnippets = async () => {
  const rail = within(await screen.findByRole('navigation', { name: 'Views' }));
  fireEvent.click(rail.getByRole('button', { name: 'Snippets' }));
  return within(await screen.findByRole('list', { name: 'Snippets' }));
};
const row = (list: ReturnType<typeof within>, title: string, tag: 'mine' | 'project') =>
  list.getAllByRole('listitem').find((li: HTMLElement) => li.textContent?.startsWith(title) && within(li).queryByText(tag, { selector: 'span' }) !== null)!;
/** Types `text` with the cursor at its end, as a key would; the box has the focus. */
const type = (box: HTMLTextAreaElement, text: string) => {
  box.focus();
  fireEvent.change(box, { target: { value: text } });
  box.setSelectionRange(text.length, text.length);
  fireEvent.select(box);
};
/** A drag's data, as the browser hands it over. */
function transfer(data: Record<string, string> = {}) {
  const store = new Map(Object.entries(data));
  return {
    setData: (k: string, v: string) => void store.set(k, v),
    getData: (k: string) => store.get(k) ?? '',
    get types() {
      return [...store.keys()];
    },
    files: [] as File[],
    effectAllowed: 'none',
    dropEffect: 'none',
    store,
  };
}
const PLAIN = 'Answer in plain words: one idea per sentence, no jargon, the outcome first.';

describe('the Snippets view beside a chat', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('shows next to an open chat: the list and the message box are both on screen, the rows tagged mine or project', async () => {
    open(recording().server);
    await messageBox();
    const list = await showSnippets();
    expect(screen.getByRole('textbox', { name: 'Your message' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Conversation' })).toBeTruthy();
    expect(within(row(list, 'Leverage our agents', 'project')).getByText('project')).toBeTruthy();
    expect(within(row(list, 'Leverage our agents', 'mine')).getByText('mine')).toBeTruthy();
    expect(within(row(list, 'Plain words', 'mine')).getByText(PLAIN)).toBeTruthy();
    expect(screen.getByText('Skipped My notes.md: File names take letters, digits, . _ - only.')).toBeTruthy();
  });

  it('a drag carries the text and the snippet; a drop on the chat box is no attachment and its text reaches Send', async () => {
    const r = recording();
    open(r.server);
    const box = await messageBox();
    const list = await showSnippets();
    const drag = transfer();
    fireEvent.dragStart(row(list, 'Plain words', 'mine'), { dataTransfer: drag });
    expect(drag.store.get('text/plain')).toBe(PLAIN);
    expect(JSON.parse(drag.store.get(SNIPPET_DRAG) ?? '')).toEqual({ scope: 'mine', name: 'plain-words' });

    // The browser takes the drop (nothing stops it) and puts the text in the box; React's state follows.
    expect(fireEvent.dragOver(box, { dataTransfer: drag })).toBe(true);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(box, PLAIN);
    expect(fireEvent.drop(box, { dataTransfer: drag })).toBe(true);
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false));
    expect(screen.queryByRole('list', { name: 'Attached files' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(r.answers).toEqual([expect.objectContaining({ choice: 'answer', text: PLAIN })]));
    expect(r.answers[0].attachments).toBeUndefined();
  });

  it('a click inserts at the cursor of the last box used and gives it the focus', async () => {
    open(recording().server);
    const box = await messageBox();
    type(box, 'Hi  there');
    box.setSelectionRange(3, 3);
    const list = await showSnippets();
    const button = within(row(list, 'Plain words', 'mine')).getByRole('button', { name: /^Plain words/ });
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(box.value).toBe(`Hi ${PLAIN} there`));
    expect(document.activeElement).toBe(box);
    expect(box.selectionStart).toBe(3 + PLAIN.length);
  });
});

describe('# in the chat box (api.md §39.5)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('#lev lists the snippets; Enter inserts in place of #lev and does not send', async () => {
    const r = recording();
    open(r.server);
    const box = await messageBox();
    type(box, 'Please #lev');
    const picker = await screen.findByRole('listbox', { name: 'Insert' });
    const snippets = within(within(picker).getByRole('group', { name: 'Snippets' })).getAllByRole('option');
    expect(snippets.map((o) => o.textContent)).toEqual([
      expect.stringMatching(/^Leverage our agents project/), expect.stringMatching(/^Leverage our agents mine/),
    ]);
    expect(box.getAttribute('aria-activedescendant')).toBe(snippets[0].id);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box.getAttribute('aria-activedescendant')).toBe(snippets[1].id);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box.value).toBe('Please Use the agents you have for this; plan first, then build, then review.');
    expect(box.selectionStart).toBe(box.value.length);
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Insert' })).toBeNull());
    await elapse(100);
    expect(r.answers).toEqual([]);
  });

  it('Claude Code commands under their own heading; one goes to the start as /name, replacing a /word there', async () => {
    const r = recording();
    open(r.server);
    const box = await messageBox();
    type(box, '/release-notes since v2 #rev');
    const picker = await screen.findByRole('listbox', { name: 'Insert' });
    const commands = within(await within(picker).findByRole('group', { name: 'Claude Code commands' })).getAllByRole('option');
    expect(commands.map((o) => o.textContent)).toEqual(['/review Review the diff against main command project']);
    fireEvent.click(commands[0]);
    expect(box.value).toBe('/review since v2 ');
    expect(box.selectionStart).toBe('/review '.length);
    expect(r.answers).toEqual([]);
  });

  it('Escape closes and keeps #query; Enter then sends as typed', async () => {
    const r = recording();
    open(r.server);
    const box = await messageBox();
    type(box, '#pla');
    await screen.findByRole('listbox', { name: 'Insert' });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox', { name: 'Insert' })).toBeNull();
    expect(box.value).toBe('#pla');
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(r.answers).toEqual([expect.objectContaining({ text: '#pla' })]));
  });

  it('a #query Escape closed, once cleared, does not keep the next # at that place closed', async () => {
    open(recording().server);
    const box = await messageBox();
    type(box, '#pla');
    await screen.findByRole('listbox', { name: 'Insert' });
    fireEvent.keyDown(box, { key: 'Escape' });
    type(box, '');
    type(box, '#pla');
    expect(await screen.findByRole('listbox', { name: 'Insert' })).toBeTruthy();
  });

  it('# , #1, C#a and x#a stay plain text', async () => {
    open(recording().server);
    const box = await messageBox();
    for (const text of ['# plain', '#1', 'C#a', 'x#a']) {
      type(box, text);
      await elapse(250);
      expect(screen.queryByRole('listbox', { name: 'Insert' })).toBeNull();
    }
  });
});

describe('# in New run', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('Task takes a snippet; no Claude Code commands there', async () => {
    open(fixtureServer());
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const task = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Task' });
    type(task, 'Fix it. #shop');
    const picker = await screen.findByRole('listbox', { name: 'Insert' });
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringMatching(/^We have 3 repos project/)]);
    await elapse(100);
    expect(within(picker).queryByRole('group', { name: 'Claude Code commands' })).toBeNull();
    fireEvent.keyDown(task, { key: 'Tab' });
    expect(task.value).toBe('Fix it. Check shop-web, shop-api and shop-infra.');
  });

  it('Escape in Task closes the picker only: New run stays open', async () => {
    open(fixtureServer());
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const task = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Task' });
    type(task, '#shop');
    await screen.findByRole('listbox', { name: 'Insert' });
    fireEvent.keyDown(task, { key: 'Escape' });
    expect(screen.queryByRole('listbox', { name: 'Insert' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Task' })).toBe(task);
    expect(task.value).toBe('#shop');
  });
});

describe('managing snippets', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('New snippet, Edit, Rename and Delete', async () => {
    open(fixtureServer());
    await messageBox();
    await showSnippets();
    fireEvent.click(screen.getByRole('button', { name: 'New snippet' }));
    const form = within(await screen.findByRole('form', { name: 'New snippet' }));
    fireEvent.change(form.getByRole('textbox', { name: 'Title' }), { target: { value: 'Ship it' } });
    fireEvent.change(form.getByRole('textbox', { name: 'Text' }), { target: { value: 'Merge when green.' } });
    const scope = form.getByRole<HTMLSelectElement>('combobox', { name: 'Scope' });
    expect(scope.value).toBe('mine');
    expect([...scope.options].map((o) => o.textContent)).toEqual(['Mine', 'Project · Tako']);
    fireEvent.change(scope, { target: { value: 'project' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    let list = within(await screen.findByRole('list', { name: 'Snippets' }));
    await waitFor(() => expect(row(list, 'Ship it', 'project')).toBeTruthy());

    fireEvent.click(list.getByRole('button', { name: 'Edit Ship it' }));
    const edit = within(await screen.findByRole('form', { name: 'Edit Ship it' }));
    expect(edit.queryByRole('textbox', { name: 'Title' })).toBeNull();
    fireEvent.change(edit.getByRole('textbox', { name: 'Text' }), { target: { value: 'Merge when CI is green.' } });
    fireEvent.click(edit.getByRole('button', { name: 'Save' }));
    list = within(await screen.findByRole('list', { name: 'Snippets' }));
    await waitFor(() => expect(within(row(list, 'Ship it', 'project')).getByText('Merge when CI is green.')).toBeTruthy());

    fireEvent.click(list.getByRole('button', { name: 'Rename Ship it' }));
    const field = list.getByRole('textbox', { name: 'Snippet title' });
    fireEvent.change(field, { target: { value: 'Ship when green' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(row(list, 'Ship when green', 'project')).toBeTruthy());

    fireEvent.click(list.getByRole('button', { name: 'Delete Ship when green' }));
    expect(list.getByText('Delete Ship when green? This cannot be undone.')).toBeTruthy();
    fireEvent.click(within(list.getByRole('group', { name: 'Delete Ship when green' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(list.queryByText('Ship when green')).toBeNull());
  });

  it('a New snippet cancelled does not open again when the view is shown again', async () => {
    open(fixtureServer());
    await messageBox();
    await showSnippets();
    fireEvent.click(screen.getByRole('button', { name: 'New snippet' }));
    fireEvent.click(within(await screen.findByRole('form', { name: 'New snippet' })).getByRole('button', { name: 'Cancel' }));
    const rail = within(screen.getByRole('navigation', { name: 'Views' }));
    fireEvent.click(rail.getByRole('button', { name: /^Runs/ }));
    await showSnippets();
    expect(screen.queryByRole('form', { name: 'New snippet' })).toBeNull();
  });

  it('Delete clicked twice sends E64 once', async () => {
    const real = fixtureServer();
    let removes = 0;
    const snippets = { ...real.snippets, remove: (...a: Parameters<typeof real.snippets.remove>) => (removes++, real.snippets.remove(...a)) };
    open({ ...real, snippets });
    await messageBox();
    const list = await showSnippets();
    fireEvent.click(list.getByRole('button', { name: 'Delete Feedback flow' }));
    const confirm = within(list.getByRole('group', { name: 'Delete Feedback flow' })).getByRole('button', { name: 'Delete' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(list.queryByText('Feedback flow')).toBeNull());
    expect(removes).toBe(1);
    expect(list.queryByRole('alert')).toBeNull();
  });

  it('a title already taken is named as typed, in New snippet and in Rename', async () => {
    open(fixtureServer());
    await messageBox();
    await showSnippets();
    fireEvent.click(screen.getByRole('button', { name: 'New snippet' }));
    const form = within(await screen.findByRole('form', { name: 'New snippet' }));
    fireEvent.change(form.getByRole('textbox', { name: 'Title' }), { target: { value: 'PLAIN words' } });
    fireEvent.change(form.getByRole('textbox', { name: 'Text' }), { target: { value: 'x' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    expect((await form.findByRole('alert')).textContent).toBe('There is already a snippet Plain words.');
    fireEvent.click(form.getByRole('button', { name: 'Cancel' }));
    const list = within(await screen.findByRole('list', { name: 'Snippets' }));
    fireEvent.click(list.getByRole('button', { name: 'Rename Plain words' }));
    const field = list.getByRole('textbox', { name: 'Snippet title' });
    fireEvent.change(field, { target: { value: 'feedback FLOW' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect((await list.findByRole('alert')).textContent).toBe('There is already a snippet Feedback flow.');
  });

  it('Save as snippet: text selected in one chat message opens the form, title its first line', async () => {
    open(fixtureServer());
    const talk = await screen.findByRole('region', { name: 'Conversation' });
    const said = await within(talk).findByText('Why does login fail? See the screenshot.');
    await showSnippets();
    const range = document.createRange();
    range.setStart(said.firstChild!, 0);
    range.setEnd(said.firstChild!, 'Why does login fail?'.length);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    fireEvent(document, new Event('selectionchange'));
    fireEvent.click(await screen.findByRole('button', { name: 'Save as snippet' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Save as snippet' }));
    expect(dialog.getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe('Why does login fail?');
    expect(dialog.getByRole<HTMLTextAreaElement>('textbox', { name: 'Text' }).value).toBe('Why does login fail?');
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Your message' }));
    const list = within(await screen.findByRole('list', { name: 'Snippets' }));
    await waitFor(() => expect(row(list, 'Why does login fail?', 'mine')).toBeTruthy());
    document.getSelection()?.removeAllRanges();
  });
});

describe('the empty state and no project', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('no snippets: how to make one, with both folders; a search with none says so', async () => {
    const real = fixtureServer();
    const snippets = fixtureSnippets(parseSnippetList(JSON.parse(emptyText)), parseCommands(JSON.parse(commandsText)), FIRST_PROJECT, () => '/Users/you/dev/Tako');
    window.history.replaceState(null, '', '/?run=solo-chat');
    open({ ...serve(real.runs(FIRST_PROJECT)), snippets });
    await messageBox();
    const rail = within(await screen.findByRole('navigation', { name: 'Views' }));
    fireEvent.click(rail.getByRole('button', { name: 'Snippets' }));
    const empty = await screen.findByText(/^No snippets yet\./);
    expect(empty.textContent).toBe(
      'No snippets yet. Select text in a chat and choose Save as snippet, use New snippet, or put a .md file in ~/.tako/snippets/ or Tako/.tako/snippets/. Its first line is the title.',
    );
    expect(within(empty).getByText('Tako/.tako/snippets/').getAttribute('title')).toBe('/Users/you/dev/Tako/.tako/snippets');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search snippets' }), { target: { value: 'zzz' } });
    expect(await screen.findByText('No snippet has "zzz".')).toBeTruthy();
  });

  it('no tab open: personal snippets only, and why; a click with no box says to click in one', async () => {
    open(fixtureServer());
    // The first run that needs you opens by itself; closed, nothing is open.
    fireEvent.click(await screen.findByRole('button', { name: 'Close bugfix-tkt-1234' }));
    await screen.findByText('Nothing open. Pick a run on the left, or New run.');
    const list = await showSnippets();
    expect(screen.getByText(NO_PROJECT)).toBeTruthy();
    expect(list.queryByText('project')).toBeNull();
    fireEvent.click(within(row(list, 'Plain words', 'mine')).getByRole('button', { name: /^Plain words/ }));
    expect((await screen.findByText(NO_BOX)).getAttribute('role')).toBe('status');
  });
});

describe('the fixes after the UX check', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('a click before any box was used goes into the open chat\'s box', async () => {
    // The Snippets view shows from the start, its Search has the focus: the chat opens without taking it.
    window.localStorage.setItem('tako.fixtures.workspace', JSON.stringify({ v: 1, view: 'snippets', tabs: [], active: null, open: {} }));
    open(recording().server);
    const list = within(await screen.findByRole('list', { name: 'Snippets' }));
    const box = await messageBox();
    expect(document.activeElement).not.toBe(box);
    fireEvent.click(within(row(list, 'Plain words', 'mine')).getByRole('button', { name: /^Plain words/ }));
    await waitFor(() => expect(box.value).toBe(PLAIN));
    expect(document.activeElement).toBe(box);
    expect(screen.queryByText(NO_BOX)).toBeNull();
  });

  it('the picker opens on the side with more room and is no taller than that room', async () => {
    open(recording().server);
    const box = await messageBox();
    const panel = box.closest<HTMLElement>('[data-panel]')!;
    panel.getBoundingClientRect = () => new DOMRect(0, 130, 800, 430); // 130 to 560: a small window
    const at = (top: number) => {
      box.getBoundingClientRect = () => new DOMRect(0, top, 600, 65);
    };
    at(455); // 317 px above, 32 below: above, capped to fit
    type(box, '#pla');
    let picker = await screen.findByRole('listbox', { name: 'Insert' });
    expect(picker.classList.contains('below')).toBe(false);
    expect(picker.style.maxHeight).toBe('317px');
    fireEvent.keyDown(box, { key: 'Escape' });
    at(150); // 12 px above, 337 below: below
    type(box, '#we');
    picker = await screen.findByRole('listbox', { name: 'Insert' });
    await waitFor(() => expect(picker.classList.contains('below')).toBe(true));
    expect(picker.style.maxHeight).toBe('320px');
  });

  it('opening the Snippets view puts the focus in Search', async () => {
    open(recording().server);
    await messageBox();
    await showSnippets();
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search snippets' }));
  });

  it('/ starting the chat message lists Claude Code commands only; Enter takes one, nothing is sent', async () => {
    const r = recording();
    open(r.server);
    const box = await messageBox();
    type(box, '/');
    const picker = await screen.findByRole('listbox', { name: 'Insert' });
    expect(within(picker).queryByRole('group', { name: 'Snippets' })).toBeNull();
    expect(within(within(picker).getByRole('group', { name: 'Claude Code commands' })).getAllByRole('option').map((o) => o.textContent?.split(' ')[0]))
      .toEqual(['/release-notes', '/review', '/tako-user:walkthrough', '/write-adr']);
    type(box, '/rev');
    await waitFor(() => expect(within(screen.getByRole('listbox', { name: 'Insert' })).getAllByRole('option')).toHaveLength(1));
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box.value).toBe('/review ');
    await elapse(100);
    expect(r.answers).toEqual([]);
  });

  it('/ in New run\'s Task stays plain text', async () => {
    window.history.replaceState(null, '', '/');
    open(fixtureServer());
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const task = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Task' });
    type(task, '/rev');
    await elapse(250);
    expect(screen.queryByRole('listbox', { name: 'Insert' })).toBeNull();
  });
});
