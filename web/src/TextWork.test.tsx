// Editing texts in the builder (api.md §16): the Text panel as a CodeMirror editor saved through E30, the card's
// task box saved with set-text, a template that does not parse, and Esc. jsdom draws nothing: tests read the editor's state.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import { diagnosticCount } from '@codemirror/lint';
import { App } from './App';
import { choosePipe, pipelinesOf, showPipelines, showRuns } from './fixtures.test-util';
import { Builder } from './Builder';
import { type Send, type Server } from './data';
import { fixtureServer } from './fixtureSource';
import type { EditBody, TemplateFile, TextBody } from './contract';
import { SAVE_AFTER_MS } from './useSavedBox';
import { differsShown, textChange } from './takoEditor';

const TAKO = '-Users-you-dev-Tako';

// jsdom draws no SVG: an edge's label measures itself with getBBox.
Object.defineProperty(SVGElement.prototype, 'getBBox', {
  configurable: true, value: () => ({ x: 0, y: 0, width: 0, height: 0 }),
});

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(() => vi.useRealTimers());

/** The recorded server, with every E30 and E28 call recorded once answered. */
function spied(real = fixtureServer()) {
  const texts: TextBody[] = [];
  const edits: EditBody[] = [];
  const saveText = vi.fn(async (project: string, name: string, body: TextBody) => {
    texts.push(body);
    return real.saveText(project, name, body);
  });
  const editTemplate = vi.fn(async (project: string, name: string, body: EditBody, send?: Send) => {
    edits.push(body);
    return real.editTemplate(project, name, body, send);
  });
  return { real, server: { ...real, saveText, editTemplate } satisfies Server, texts, edits, saveText };
}

/** The builder on review-fix, the fixture's own template. */
async function builder(server: Server, onClose = () => {}): Promise<TemplateFile> {
  const file = await server.template(TAKO, 'review-fix');
  render(<Builder server={server} project={TAKO} projectName="Tako" projectPath="/x" name="review-fix" initial={file} framework="full" onRun={() => {}} onClose={onClose} />);
  return file;
}

/** Opens Text (unless it is open) and waits for CodeMirror. */
async function textEditor(): Promise<EditorView> {
  const panel = screen.queryByRole('complementary', { name: 'Text' }) ?? (fireEvent.click(screen.getByRole('button', { name: 'Text' })), await screen.findByRole('complementary', { name: 'Text' }));
  const dom = await waitFor(() => {
    const d = panel.querySelector<HTMLElement>('.cm-editor');
    if (!d) throw new Error('the editor is not loaded');
    return d;
  });
  const view = EditorView.findFromDOM(dom);
  if (!view) throw new Error('no editor view');
  return view;
}

/** Types `text` at `at` as a keystroke would. */
const type = (view: EditorView, at: number, text: string) =>
  act(() => view.dispatch({ changes: { from: at, insert: text }, userEvent: 'input.type' }));

describe('Text saves on blur and after 1 s without typing (E30), never per keystroke', () => {
  it('1 s after the last change one save, with the whole text on the version it was made on; blur saves at once', async () => {
    const { server, texts } = spied();
    const file = await builder(server);
    const view = await textEditor();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const end = view.state.doc.length;
    await type(view, end, '#');
    await act(() => vi.advanceTimersByTimeAsync(SAVE_AFTER_MS - 200));
    await type(view, end + 1, ' a');
    await act(() => vi.advanceTimersByTimeAsync(SAVE_AFTER_MS - 1));
    expect(texts).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(texts).toEqual([{ version: file.version, text: `${file.text}# a` }]);
    expect(view.state.doc.toString()).toBe(`${file.text}# a`);

    await type(view, view.state.doc.length, 'b');
    await act(async () => {
      fireEvent.blur(view.contentDOM);
      await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(texts).toHaveLength(2);
    expect(texts[1].text).toBe(`${file.text}# ab`);
    expect(texts[1].version).not.toBe(file.version);
    // The timer of that change is gone: nothing is sent again.
    await act(() => vi.advanceTimersByTimeAsync(SAVE_AFTER_MS * 2));
    expect(texts).toHaveLength(2);
  });

  it('a save and a gesture share one queue and one version; the editor takes the gesture\'s text in one transaction, so undo goes back past it', async () => {
    const { server, edits, saveText } = spied();
    await builder(server);
    const view = await textEditor();
    await type(view, 0, '# mine\n');
    fireEvent.blur(view.contentDOM);
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' }));
    await waitFor(() => expect(edits).toHaveLength(1));
    await waitFor(() => expect(view.state.doc.toString()).toContain('gate approve-2'));
    expect(edits[0].version).toBe(await saveText.mock.results[0].value.then((f: TemplateFile) => f.version)); // the version the text's save returned
    // The fixture re-prints from the graph (api.md §16.7): the comment typed is gone from the file, and undo brings it back.
    act(() => void undo(view));
    expect(view.state.doc.toString()).toContain('# mine');
  });
});

describe('typing is not lost inside the 1 s', () => {
  it('a gesture while the editor still has the focus: the text is saved first, and the gesture goes on its version', async () => {
    const { server, texts, edits, saveText } = spied();
    await builder(server);
    const view = await textEditor();
    view.focus();
    await type(view, 0, '# mine\n');
    fireEvent.click(screen.getByRole('button', { name: 'Add approval step' })); // no blur first, as a canvas that keeps the focus
    await waitFor(() => expect(edits).toHaveLength(1));
    expect(texts).toHaveLength(1);
    expect(edits[0].version).toBe(await saveText.mock.results[0].value.then((f: TemplateFile) => f.version));
    expect(screen.queryByText('Not saved — the file changed on disk')).toBeNull();
  });

  it('leaving the page asks first (the browser\'s own prompt) only while typing is not saved', async () => {
    const { server, texts } = spied();
    await builder(server);
    const view = await textEditor();
    const leave = () => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    expect(leave()).toBe(false);
    await type(view, 0, '# x\n');
    expect(leave()).toBe(true);
    fireEvent.blur(view.contentDOM);
    await waitFor(() => expect(texts).toHaveLength(1));
    await waitFor(() => expect(leave()).toBe(false));
  });

  it('the Text panel closed before the timer: what was typed is saved', async () => {
    const { server, texts } = spied();
    const file = await builder(server);
    const view = await textEditor();
    await type(view, 0, '# closed\n');
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Text' })).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('complementary', { name: 'Text' })).toBeNull();
    await waitFor(() => expect(texts).toEqual([{ version: file.version, text: `# closed\n${file.text}` }]));
  });

  it('the tab hidden (or closed) before the timer: the card\'s box saves at once, not 1 s later', async () => {
    const { server, edits } = spied();
    await builder(server);
    const card = await waitFor(() => {
      const c = document.querySelector<HTMLElement>('.react-flow__node[data-id="approve"]');
      if (!c) throw new Error('no card');
      return c;
    });
    fireEvent.click(card);
    const box = within(await screen.findByRole('complementary', { name: 'Block' })).getByRole('textbox', { name: 'Message' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.change(box, { target: { value: 'Look at the diff.' } });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(edits.map((e) => e.ops)).toEqual([[{ op: 'set-text', block: 'approve', text: 'Look at the diff.' }]]);
      expect(server.editTemplate.mock.calls[0][3]).toEqual({ leaving: true }); // keepalive, when small enough (builderApi.test.ts)
      await act(() => vi.advanceTimersByTimeAsync(SAVE_AFTER_MS * 2));
      expect(edits).toHaveLength(1);
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState; // back to jsdom's own
    }
  });
});

describe('409 keeps what was typed', () => {
  const changedOnDisk = async () => {
    const s = spied();
    const file = await builder(s.server);
    const view = await textEditor();
    const disk = await s.real.saveText(TAKO, 'review-fix', { version: file.version, text: `${file.text}# by hand\n` });
    await type(view, 0, '# mine\n');
    fireEvent.blur(view.contentDOM);
    await screen.findByText('Not saved — the file changed on disk', undefined, { timeout: 5000 });
    expect(view.state.doc.toString()).toBe(`# mine\n${file.text}`);
    return { ...s, file, view, disk };
  };

  it('the prompt says how many lines differ and marks them in the editor, again after each change; answered, the marks go', async () => {
    const { view } = await changedOnDisk();
    // Typed "# mine" at the top, the disk has "# by hand" at the end: two places.
    expect(screen.getByText('2 lines differ')).toBeTruthy();
    expect(differsShown(view.state)).toEqual([1, view.state.doc.lines]);
    expect(view.dom.querySelectorAll('.cm-takoDiffersGutter .cm-gutterElement').length).toBeGreaterThan(0);
    await type(view, view.state.doc.length, '# by hand\n');
    await waitFor(() => expect(screen.getByText('1 line differs')).toBeTruthy());
    expect(differsShown(view.state)).toEqual([1]);
    fireEvent.click(screen.getByRole('button', { name: 'Take the file' }));
    await waitFor(() => expect(differsShown(view.state)).toEqual([]));
  });

  it('Keep mine saves what was typed on the file\'s new version', async () => {
    const { view, file, disk, texts, real } = await changedOnDisk();
    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    // Each step waits for its own condition, never for time: under load the save, the answer and the editor land late.
    const slow = { timeout: 5000 };
    await waitFor(() => expect(texts.length).toBeGreaterThanOrEqual(2), slow);
    expect(texts[1]).toEqual({ version: disk.version, text: `# mine\n${file.text}` });
    await waitFor(() => expect(screen.queryByText('Not saved — the file changed on disk')).toBeNull(), slow);
    await waitFor(async () => expect((await real.template(TAKO, 'review-fix')).text).toBe(`# mine\n${file.text}`), slow);
    await waitFor(() => expect(view.state.doc.toString()).toBe(`# mine\n${file.text}`), slow);
  });

  it('Keep mine clicked the moment the prompt shows saves on the file now, not a second 409', async () => {
    const { server, real, texts } = spied();
    const file = await builder(server);
    const view = await textEditor();
    const disk = await real.saveText(TAKO, 'review-fix', { version: file.version, text: `${file.text}# by hand\n` });
    // The click lands in the commit that draws the prompt, before passive effects run (a fast click, a busy machine).
    const kept = new Promise<void>((resolve) => {
      const seen = new MutationObserver(() => {
        const keep = screen.queryByRole('button', { name: 'Keep mine' });
        if (!keep) return;
        seen.disconnect();
        fireEvent.click(keep);
        resolve();
      });
      seen.observe(document.body, { childList: true, subtree: true });
    });
    await type(view, 0, '# mine\n');
    fireEvent.blur(view.contentDOM);
    await kept;
    await waitFor(() => expect(texts).toHaveLength(2));
    expect(texts[1]).toEqual({ version: disk.version, text: `# mine\n${file.text}` });
  });

  it('while the prompt shows, the panel stays: ×, Esc, another card and the builder\'s Close do not drop what was typed', async () => {
    const s = spied();
    const closed = vi.fn();
    const file = await builder(s.server, closed);
    const view = await textEditor();
    await s.real.saveText(TAKO, 'review-fix', { version: file.version, text: `${file.text}# by hand\n` });
    await type(view, 0, '# mine\n');
    fireEvent.blur(view.contentDOM);
    await screen.findByText('Not saved — the file changed on disk');
    const panel = screen.getByRole('complementary', { name: 'Text' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.click(document.querySelector<HTMLElement>('.react-flow__node[data-id="qa"]')!);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).find((b) => !panel.contains(b))!); // the builder's own
    expect(screen.getByRole('complementary', { name: 'Text' })).toBe(panel);
    expect(closed).not.toHaveBeenCalled();
    expect(view.state.doc.toString()).toBe(`# mine\n${file.text}`);
    // Answered, the panel closes as before.
    fireEvent.click(screen.getByRole('button', { name: 'Take the file' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('complementary', { name: 'Text' })).toBeNull();
  });

  it('Keep mine never puts the file it overrode in the editor: one undo goes back to before the typing, not to the disk\'s text', async () => {
    const { view, file, texts } = await changedOnDisk();
    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    await waitFor(() => expect(texts).toHaveLength(2));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(view.state.doc.toString()).toBe(`# mine\n${file.text}`);
    act(() => void undo(view));
    expect(view.state.doc.toString()).toBe(file.text);
  });

  it('Take the file puts the file\'s text in the editor, and nothing is sent', async () => {
    const { view, disk, texts } = await changedOnDisk();
    fireEvent.click(screen.getByRole('button', { name: 'Take the file' }));
    expect(view.state.doc.toString()).toBe(disk.text);
    expect(screen.queryByText('Not saved — the file changed on disk')).toBeNull();
    fireEvent.blur(view.contentDOM);
    await new Promise((r) => setTimeout(r, 20));
    expect(texts).toHaveLength(1);
  });
});

describe('the 409 prompt holds the builder (App)', () => {
  it('another template or a run is not opened until the prompt is answered', async () => {
    const real = fixtureServer();
    render(<App connectTo={() => Promise.resolve(real)} />);
    await showPipelines();
    const list = await (await pipelinesOf()).findByRole('list', { name: 'Pipelines' });
    fireEvent.click(await within(list).findByRole('button', { name: /^review-fix/ }));
    const view = await textEditor();
    const f = await real.template(TAKO, 'review-fix');
    await real.saveText(TAKO, 'review-fix', { version: f.version, text: `${f.text}# by hand\n` });
    await type(view, 0, '# mine\n');
    fireEvent.blur(view.contentDOM);
    await screen.findByText('Not saved — the file changed on disk');
    const otherName = /^[^\s✎!]+/.exec(within(list).getAllByRole('button').find((b) => b.textContent !== null && !/review-fix|Run|Archive|Priority|To-dos|^Files$/.test(b.textContent))!.textContent!)![0];
    const other = () => within(within(within(screen.getByRole('navigation', { name: 'Pipelines' })).getByRole('region', { name: 'Tako' })).getByRole('list', { name: 'Pipelines' })).getByRole('button', { name: new RegExp(`^${otherName}`) });
    fireEvent.click(other());
    await showRuns();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Runs' })).getByText('bugfix-tkt-1234'));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(within(screen.getByRole('main')).getByText('pipeline review-fix')).toBeTruthy();
    expect(view.state.doc.toString()).toBe(`# mine\n${f.text}`);
    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    await within(screen.getByRole('main')).findByText(/^pipeline /);
    await showPipelines();
    fireEvent.click(other());
    await waitFor(() => expect(within(screen.getByRole('main')).queryByText('pipeline review-fix')).toBeNull());
  });
});

describe('problems in Text', () => {
  it('a text that does not parse is saved; its problem is a lint marker on its line and a button that puts the cursor there', async () => {
    const { server } = spied();
    const file = await builder(server);
    const view = await textEditor();
    const at = file.text.indexOf('<- build.diff, qa') + '<- build.diff, qa'.length;
    await type(view, at, ' "Look');
    fireEvent.blur(view.contentDOM);
    const button = await screen.findByRole('button', { name: /review-fix\.tako line 7: this text has no closing quote\./ });
    await waitFor(() => expect(diagnosticCount(view.state)).toBe(1));
    expect(screen.getByText(/This file does not parse — fix it in Text/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Run' }).disabled).toBe(true);
    act(() => view.dispatch({ selection: { anchor: 0 } }));
    fireEvent.click(button);
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(7);
    // The panel stays open while the file does not parse, and once it is fixed.
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Text' })).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('complementary', { name: 'Text' })).toBeTruthy();
    await type(view, at, '"');
    fireEvent.blur(view.contentDOM);
    await waitFor(() => expect(screen.queryByText(/This file does not parse/)).toBeNull());
    expect(screen.getByRole('complementary', { name: 'Text' })).toBeTruthy();
    // Back to the problems the file had before: the parse problem's marker is gone.
    expect(diagnosticCount(view.state)).toBe(file.problems.length);
  });

  it('textChange changes only what differs, so the cursor before it stays', () => {
    expect(textChange('stage a\nstage b\n', 'stage a\nstage bc\n')).toEqual({ from: 15, to: 15, insert: 'c' });
    expect(textChange('abc', 'abc')).toEqual({ from: 3, to: 3, insert: '' });
    expect(textChange('aXa', 'aa')).toEqual({ from: 1, to: 2, insert: '' });
  });
});

describe('the card\'s task box (E28 set-text)', () => {
  it('a stage\'s task: multi-line, saved with set-text on blur; empty, the agent\'s standard task is the placeholder', async () => {
    const { server, edits } = spied();
    await builder(server);
    const card = await waitFor(() => {
      const c = document.querySelector<HTMLElement>('.react-flow__node[data-id="qa"]');
      if (!c) throw new Error('no card');
      return c;
    });
    fireEvent.click(card);
    const panel = await screen.findByRole('complementary', { name: 'Block' });
    const box = within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' });
    const agents = await server.agents(TAKO);
    expect(box.placeholder).toBe(agents.agents.find((a) => a.name === 'qa-tester')?.task ?? '');
    fireEvent.change(box, { target: { value: 'Test it.\nTwice.' } });
    expect(edits).toEqual([]);
    fireEvent.blur(box);
    await waitFor(() => expect(edits).toHaveLength(1));
    expect(edits[0].ops).toEqual([{ op: 'set-text', block: 'qa', text: 'Test it.\nTwice.' }]);
    await waitFor(() => expect(within(panel).queryByText('Saving…')).toBeNull());
    expect(box.value).toBe('Test it.\nTwice.');
    // Quietly said next to the box's name; gone again with the next change.
    expect(within(panel).getByText('Saved')).toBeTruthy();
    fireEvent.change(box, { target: { value: 'Test it.' } });
    expect(within(panel).queryByText('Saved')).toBeNull();
  });

  it('a gate\'s message is saved 1 s after the last change; a refusal is told under the box, which keeps what was typed', async () => {
    const { server, edits } = spied();
    await builder(server);
    const card = await waitFor(() => {
      const c = document.querySelector<HTMLElement>('.react-flow__node[data-id="approve"]');
      if (!c) throw new Error('no card');
      return c;
    });
    fireEvent.click(card);
    const panel = await screen.findByRole('complementary', { name: 'Block' });
    const box = within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.change(box, { target: { value: 'Look at the diff.' } });
    await act(() => vi.advanceTimersByTimeAsync(SAVE_AFTER_MS - 1));
    expect(edits).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(edits.map((e) => e.ops)).toEqual([[{ op: 'set-text', block: 'approve', text: 'Look at the diff.' }]]);
  });
});

describe('a template that does not parse', () => {
  it('shows "! problem" in the Pipelines list, has no Run, and opens in the builder with the editor ready', async () => {
    const real = fixtureServer();
    const f = await real.template(TAKO, 'review-fix');
    await real.saveText(TAKO, 'review-fix', { version: f.version, text: f.text.replace('pipeline review-fix(', 'pipeline review-fix(\n  "oops,') });
    render(<App connectTo={() => Promise.resolve(real)} />);
    await showPipelines();
    const list = await (await pipelinesOf()).findByRole('list', { name: 'Pipelines' });
    const row = await within(list).findByRole('button', { name: /^review-fix/ });
    await waitFor(() => expect(row.textContent).toBe('review-fix! problem'));
    expect(within(row).getByTitle('line 4: this text has no closing quote.')).toBeTruthy();
    expect(within(list).queryByRole('button', { name: 'Run review-fix' })).toBeNull();
    fireEvent.click(row);
    const view = await textEditor();
    expect(view.state.doc.toString()).toContain('"oops,');
    expect(screen.getByText(/This file does not parse — fix it in Text/)).toBeTruthy();
  });
});

describe('the Inputs panel', () => {
  it('"Edit parameters in Text." opens Text; the parameter New run\'s Task box fills is marked, the others are not', async () => {
    const { server } = spied();
    await builder(server);
    const inputs = await waitFor(() => {
      const c = document.querySelector<HTMLElement>('.react-flow__node[data-id="#inputs"]');
      if (!c) throw new Error('no inputs node');
      return c;
    });
    fireEvent.click(inputs);
    const panel = within(await screen.findByRole('complementary', { name: 'Inputs' }));
    expect(panel.getByText('task').nextElementSibling?.textContent).toContain('the Task box at New run');
    expect(panel.getByText('context').nextElementSibling?.textContent).not.toContain('Task box');
    fireEvent.click(panel.getByRole('button', { name: 'Edit parameters in Text.' }));
    const view = await textEditor();
    expect(view.state.doc.toString()).toContain('pipeline review-fix(task: text, context: text = "")');
  });
});

describe('saved, and each problem said once', () => {
  it('the Text header says "Saving…" while the save is on its way, then "Saved"; typing again clears it', async () => {
    const { server } = spied();
    await builder(server);
    const view = await textEditor();
    const head = within(screen.getByRole('complementary', { name: 'Text' }).querySelector('header') as HTMLElement);
    expect(head.queryByText('Saved')).toBeNull();
    await type(view, 0, '# x\n');
    fireEvent.blur(view.contentDOM);
    expect(head.getByText('Saving…')).toBeTruthy();
    await waitFor(() => expect(head.getByText('Saved')).toBeTruthy());
    await type(view, 0, '#');
    expect(head.queryByText('Saved')).toBeNull();
  });

  it('with Text open the canvas\'s problem banner is hidden: the line marks and the list under the editor stay', async () => {
    const { server } = spied();
    const file = await builder(server);
    expect(file.problems.length).toBeGreaterThan(0);
    expect(screen.getByRole('region', { name: 'Problems' })).toBeTruthy();
    const view = await textEditor();
    expect(screen.queryByRole('region', { name: 'Problems' })).toBeNull();
    expect(screen.getByRole('list', { name: 'Problems in the text' })).toBeTruthy();
    await waitFor(() => expect(diagnosticCount(view.state)).toBe(file.problems.length));
    fireEvent.click(screen.getByRole('button', { name: 'Text' }));
    expect(screen.getByRole('region', { name: 'Problems' })).toBeTruthy();
  });
});

describe('New run', () => {
  it('a template that does not parse says "! problem" with the problem as its tooltip, and Start is off', async () => {
    const real = fixtureServer();
    const f = await real.template(TAKO, 'review-fix');
    await real.saveText(TAKO, 'review-fix', { version: f.version, text: f.text.replace('pipeline review-fix(', 'pipeline review-fix(\n  "oops,') });
    render(<App connectTo={() => Promise.resolve(real)} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: /New run/ });
    await choosePipe(panel, 'review-fix');
    expect(within(panel).getByRole('combobox', { name: 'Pipe' }).textContent).toContain('review-fix (problem)');
    expect(within(panel).getByTitle('line 4: this text has no closing quote.').textContent).toBe('! problem');
    const task = within(panel).queryByRole('textbox', { name: 'Task' });
    if (task) fireEvent.change(task, { target: { value: 'Fix it.' } });
    expect(within(panel).getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(true);
  });
});

describe('Esc', () => {
  it('in the editor the first Esc leaves it (and saves); the next one closes the panel', async () => {
    const { server, texts } = spied();
    await builder(server);
    const view = await textEditor();
    view.focus();
    expect(document.activeElement).toBe(view.contentDOM);
    await type(view, 0, '# x\n');
    fireEvent.keyDown(view.contentDOM, { key: 'Escape' });
    expect(screen.getByRole('complementary', { name: 'Text' })).toBeTruthy();
    expect(document.activeElement).not.toBe(view.contentDOM);
    await waitFor(() => expect(texts).toHaveLength(1));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('complementary', { name: 'Text' })).toBeNull();
  });
});
