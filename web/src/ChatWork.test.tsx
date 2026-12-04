// Chats (api.md §10) on the recorded server: the conversation, its message box, permission prompts, Stop, Done,
// the mode, Continue as chat, the focus layout, and markdown.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { ChatView } from './ChatView';
import { Markdown } from './Markdown';
import type { AnswerBody, ChatBody, LiveMessage, NewRunBody, TakoEvent } from './contract';
import type { Source } from './data';
import { fixtureReply, fixtureServer, fixtureSource } from './fixtureSource';
import { fold } from './fold';
import { ev, recorded, serve } from './fixtures.test-util';

let replyMs = 0;
beforeAll(() => {
  replyMs = fixtureReply.ms;
  fixtureReply.ms = 60_000; // Claude never answers by itself in these tests
});
afterAll(() => {
  fixtureReply.ms = replyMs;
});

/** The recorded runs, every E5, E16 and E17 noted; `events` replaces a run's events. */
function recording(events?: (id: string, have: TakoEvent[]) => TakoEvent[], write = true) {
  const real = fixtureSource();
  const answers: AnswerBody[] = [];
  const chats: [string, ChatBody][] = [];
  const stops: string[] = [];
  const source: Source = {
    ...real,
    loadRun: async (id) => {
      const run = await real.loadRun(id);
      return events ? { ...run, events: events(id, run.events) } : run;
    },
    follow: (id, after, onEvent, onProblem) => (events ? () => {} : real.follow(id, after, onEvent, onProblem)),
    answer: async (id, body) => {
      answers.push(body);
      if (write) await real.answer(id, body);
    },
    chat: async (id, block, body) => {
      chats.push([block, body]);
      await real.chat(id, block, body);
    },
    interrupt: async (_id, block) => {
      stops.push(block);
    },
  };
  return { source, answers, chats, stops };
}

const open = (source: Source) => render(<App connectTo={() => Promise.resolve(serve(source))} />);
const talk = () => screen.findByRole('region', { name: 'Conversation' });
const messageBox = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Your message' });
const png = (name: string, bytes = [137, 80, 78, 71]) => new File([new Uint8Array(bytes)], name, { type: 'image/png' });

describe('a chat stage', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('opens focused: the conversation fills the main area, the pipeline a strip of chips; Back and Escape return', async () => {
    open(recording().source);
    const panel = await screen.findByRole('complementary', { name: 'Details of work' });
    expect(within(panel).getByRole('button', { name: 'Back to pipeline' })).toBeTruthy();
    expect(document.querySelector('.react-flow')).toBeNull();
    const strip = screen.getByRole('navigation', { name: 'Pipeline' });
    expect(within(strip).getByRole('button', { name: /work · your turn/ }).getAttribute('aria-pressed')).toBe('true');

    const c = await talk();
    expect(within(c).getByText('Why does login fail? See the screenshot.')).toBeTruthy();
    expect(within(c).getByRole('img', { name: '1-login-error.png' }).getAttribute('src')).toMatch(/1-login-error\.png/);
    expect(await within(c).findByText(/All 12 login tests pass/)).toBeTruthy();
    expect(within(c).getByText(/you allowed it/)).toBeTruthy();

    fireEvent.click(within(panel).getByRole('button', { name: 'Back to pipeline' }));
    await waitFor(() => expect(document.querySelector('.react-flow')).not.toBeNull());
    const card = document.querySelector<HTMLElement>('.react-flow__node[data-id="work"]')!;
    expect(card.textContent).toContain('your turn');
    expect(card.textContent).toContain('chat · work');
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    await waitFor(() => expect(document.querySelector('.react-flow')).toBeNull());
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('.react-flow')).not.toBeNull());
  });

  it('Enter sends, Shift+Enter does not; the mode chosen goes with the message; your message then shows', async () => {
    const r = recording();
    open(r.source);
    const box = await messageBox();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Accept edits' }).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Plan' }));
    fireEvent.change(box, { target: { value: 'Now the logout.' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(r.answers).toEqual([]);
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(r.answers).toEqual([{ waiting: 9, choice: 'answer', text: 'Now the logout.', mode: 'plan' }]));
    const c = await talk();
    expect(await within(c).findByText('Now the logout.')).toBeTruthy();
    await waitFor(() => expect(box.value).toBe(''));
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Plan' }).checked).toBe(true);
    const working = within(c).getByText('Claude is working…');
    // How long the turn has been going, from its block-continued.
    expect(working.textContent).toMatch(/^Claude is working… for \d+(s|m \d+s|h \d+m)$/);
  });

  it('a pasted image shows as a thumbnail before sending and goes as base64; one over the limit is refused at once', async () => {
    const r = recording();
    open(r.source);
    const box = await messageBox();
    fireEvent.paste(box, { clipboardData: { files: [png('shot.png')] } });
    const list = await screen.findByRole('list', { name: 'Attached files' });
    expect(within(list).getByRole('img', { name: 'shot.png' })).toBeTruthy();

    fireEvent.paste(box, { clipboardData: { files: [new File([new Uint8Array(6 * 1024 * 1024)], 'huge.png', { type: 'image/png' })] } });
    expect((await screen.findByRole('alert')).textContent).toBe('huge.png is 6.0 MB. An image can be at most 5.0 MB.');
    expect(within(list).queryByRole('img', { name: 'huge.png' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Send' })); // a file alone is a message
    await waitFor(() => expect(r.answers).toHaveLength(1));
    expect(r.answers[0]).toEqual({ waiting: 9, choice: 'answer', attachments: [{ name: 'shot.png', type: 'image/png', data: 'iVBORw==' }] });
    expect(await within(await talk()).findByRole('img', { name: '2-shot.png' })).toBeTruthy();
  });

  it('Done with a verdict when the pipeline tests the block', async () => {
    const r = recording((id, have) => (id !== 'solo-chat' ? have : have.map((e) =>
      e.seq === 9 ? ev({ ...e.raw, verdicts: ['clean', 'blocking'] }) : e)), false);
    open(r.source);
    await messageBox();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done: blocking' }));
    await waitFor(() => expect(r.answers).toEqual([{ waiting: 9, choice: 'accept', verdict: 'blocking' }]));
  });

  it('Stop while Claude works sends E17 once', async () => {
    const r = recording((id, have) => (id === 'solo-chat' ? have.filter((e) => e.seq <= 5) : have));
    open(r.source);
    const stop = await screen.findByRole('button', { name: 'Stop Claude' });
    expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty('disabled', true);
    fireEvent.click(stop);
    await waitFor(() => expect(r.stops).toEqual(['work']));
    expect(stop).toHaveProperty('disabled', true);
    expect(within(await talk()).getByText('Stopping Claude…')).toBeTruthy();
  });
});

/** solo-chat up to `upTo`, its stream fed by the test (`push`); E5 only noted. */
function pushable(upTo: number) {
  const real = fixtureSource();
  const answers: AnswerBody[] = [];
  let feed: (e: TakoEvent) => void = () => {};
  const source: Source = {
    ...real,
    loadRun: async (id) => {
      const run = await real.loadRun(id);
      return id === 'solo-chat' ? { ...run, events: run.events.filter((e) => e.seq <= upTo) } : run;
    },
    follow: (id, after, onEvent, onProblem) => {
      if (id !== 'solo-chat') return real.follow(id, after, onEvent, onProblem);
      feed = onEvent;
      return () => {
        feed = () => {};
      };
    },
    answer: async (_id, body) => {
      answers.push(body);
    },
  };
  const later = recorded('solo-chat').events;
  return { source, answers, push: (...seqs: number[]) => act(() => seqs.forEach((n) => feed(later.find((e) => e.seq === n)!))) };
}

describe('sending exactly once', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));
  const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

  it('Enter pressed twice before the page updates sends one E5', async () => {
    const r = recording(undefined, false);
    open(r.source);
    const box = await messageBox();
    fireEvent.change(box, { target: { value: 'Now the logout.' } });
    act(() => {
      fireEvent.keyDown(box, { key: 'Enter' });
      fireEvent.keyDown(box, { key: 'Enter' });
    });
    await waitFor(() => expect(r.answers).toHaveLength(1));
    await settle();
    expect(r.answers).toEqual([{ waiting: 9, choice: 'answer', text: 'Now the logout.' }]);
  });

  it('Allow clicked twice, or Allow then Deny, sends one E5', async () => {
    const r = recording((id, have) => (id === 'solo-chat' ? have.filter((e) => e.seq <= 6) : have), false);
    open(r.source);
    const ask = await screen.findByRole('group', { name: 'Claude asks to run Bash' });
    act(() => {
      fireEvent.click(within(ask).getByRole('button', { name: 'Allow' }));
      fireEvent.click(within(ask).getByRole('button', { name: 'Allow' }));
      fireEvent.click(within(ask).getByRole('button', { name: 'Deny' }));
    });
    await waitFor(() => expect(r.answers).toHaveLength(1));
    await settle();
    expect(r.answers).toEqual([{ waiting: 6, choice: 'allow' }]);
    expect(within(ask).getByRole('button', { name: 'Allow' })).toHaveProperty('disabled', true);
  });

  it('a message typed while Claude works is kept, not sent; it goes once the turn ends', async () => {
    const p = pushable(5);
    open(p.source);
    const box = await messageBox();
    fireEvent.change(box, { target: { value: 'Then the logout.' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty('disabled', true);
    await settle();
    expect(p.answers).toEqual([]);
    expect(box.value).toBe('Then the logout.');

    p.push(6, 7, 8, 9);
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(p.answers).toEqual([{ waiting: 9, choice: 'answer', text: 'Then the logout.' }]));
  });

  it('a permission prompt arriving while you type leaves the focus in the message box', async () => {
    const p = pushable(5);
    open(p.source);
    const box = await messageBox();
    await waitFor(() => expect(document.activeElement).toBe(box));
    fireEvent.change(box, { target: { value: 'Then ' } });
    p.push(6);
    expect(await screen.findByRole('group', { name: 'Claude asks to run Bash' })).toBeTruthy();
    await settle();
    expect(document.activeElement).toBe(box);
  });
});

describe('pasting and dropping files', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('a paste of text stays text: nothing is attached, the paste is not stopped', async () => {
    open(recording(undefined, false).source);
    const box = await messageBox();
    const notStopped = fireEvent.paste(box, { clipboardData: { files: [], types: ['text/plain'], getData: () => 'npm test' } });
    expect(notStopped).toBe(true);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.queryByRole('list', { name: 'Attached files' })).toBeNull();
  });

  it('two pastes read at once never pass 10 files together', async () => {
    open(recording(undefined, false).source);
    const box = await messageBox();
    const six = (p: string) => Array.from({ length: 6 }, (_, i) => png(`${p}${i}.png`));
    fireEvent.paste(box, { clipboardData: { files: six('a') } });
    fireEvent.paste(box, { clipboardData: { files: six('b') } });
    expect((await screen.findByRole('alert')).textContent).toMatch(/^At most 10 files per message/);
    const list = screen.getByRole('list', { name: 'Attached files' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(10);
  });
});

describe('Attach… (the file picker)', () => {
  /** The picker behind an "Attach…" button: its click opens it; files picked arrive as its change. */
  const pickerOf = (button: HTMLElement) => button.parentElement!.querySelector<HTMLInputElement>('input[type=file]')!;
  const pick = (button: HTMLElement, files: File[]) => fireEvent.change(pickerOf(button), { target: { files } });

  it('the chat composer: the button opens the picker; picked files take the paste path, limits and chips included', async () => {
    window.history.replaceState(null, '', '/?run=solo-chat');
    const r = recording();
    open(r.source);
    const box = await messageBox();
    expect(box.placeholder).toBe('Message Claude. Paste or drop images, PDFs or files');
    const button = screen.getByRole('button', { name: 'Attach…' });
    const input = pickerOf(button);
    expect(input.multiple).toBe(true);
    const opened = vi.spyOn(input, 'click').mockImplementation(() => {});
    button.focus();
    fireEvent.click(button);
    expect(opened).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(button);

    pick(button, [png('shot.png'), new File([new Uint8Array(6 * 1024 * 1024)], 'huge.png', { type: 'image/png' })]);
    const list = await screen.findByRole('list', { name: 'Attached files' });
    expect(within(list).getByRole('img', { name: 'shot.png' })).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toBe('huge.png is 6.0 MB. An image can be at most 5.0 MB.');
    expect(input.value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(r.answers).toHaveLength(1));
    expect(r.answers[0]).toEqual({ waiting: 9, choice: 'answer', attachments: [{ name: 'shot.png', type: 'image/png', data: 'iVBORw==' }] });
  });

  it('New run with a pipeline: Attach… on the Task line; the PDF picked goes with E11', async () => {
    window.history.replaceState(null, '', '/?run=quick-readme-typo');
    const server = fixtureServer();
    const bodies: NewRunBody[] = [];
    render(<App connectTo={() => Promise.resolve({ ...server, createRun: (p, b) => (bodies.push(b), server.createRun(p, b)) })} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    expect(within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).placeholder).toBe('What should Claude do? Paste or drop images, PDFs or files');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-9: login fails' } });
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Builder' }), { target: { value: 'claude' } });
    expect(within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'More information' }).placeholder).toBe('');
    const buttons = within(panel).getAllByRole('button', { name: 'Attach…' });
    expect(buttons).toHaveLength(1);
    pick(buttons[0], [new File([new Uint8Array([37, 80, 68, 70])], 'spec.pdf', { type: 'application/pdf' })]);
    const chip = await within(panel).findByText('spec.pdf · 1 KB');
    expect(chip.closest('details')).toBeNull(); // under Task, never inside the closed More information
    pick(buttons[0], [new File([new Uint8Array(11 * 1024 * 1024)], 'dump.log', { type: 'text/plain' })]);
    const refused = await within(panel).findByRole('alert');
    expect(refused.textContent).toBe('dump.log is 11.0 MB. A file can be at most 10.0 MB.');
    expect(refused.closest('details')).toBeNull();

    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].attachments).toEqual([{ name: 'spec.pdf', type: 'application/pdf', data: 'JVBERg==' }]);
  });
});

describe('switching run in the middle of a chat', () => {
  it('closes the chat\'s event stream and its live text; nothing of it shows on the next run', async () => {
    window.history.replaceState(null, '', '/?run=solo-chat');
    const real = fixtureSource();
    const streams = new Set<string>();
    let n = 0;
    const track = (name: string, stop: () => void) => {
      const k = `${name}#${++n}`;
      streams.add(k);
      return () => {
        streams.delete(k);
        stop();
      };
    };
    const source: Source = {
      ...real,
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        return id === 'solo-chat' ? { ...run, events: run.events.filter((e) => e.seq <= 5) } : run;
      },
      follow: (id, after, onEvent, onProblem) => track(`follow ${id}`, id === 'solo-chat' ? () => {} : real.follow(id, after, onEvent, onProblem)),
      liveText: (id, block, exec, after, onMessage) => track(`live ${id}`, real.liveText(id, block, exec, after, onMessage)),
    };
    open(source);
    expect(await within(await talk()).findByText(/All 12 login tests pass/)).toBeTruthy();
    expect([...streams].map((k) => k.split('#')[0]).sort()).toEqual(['follow solo-chat', 'live solo-chat']);

    fireEvent.click(within(screen.getByRole('navigation', { name: 'Runs' })).getByText('bugfix-tkt-1234'));
    await screen.findByRole('complementary', { name: 'Details of approve' });
    expect([...streams].filter((k) => k.includes('solo-chat'))).toEqual([]);
    expect(screen.queryByText(/All 12 login tests pass/)).toBeNull();
  });
});

describe('a permission prompt', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));
  const upToTool = (id: string, have: TakoEvent[]) => (id === 'solo-chat' ? have.filter((e) => e.seq <= 6) : have);

  it.each([
    ['Allow', { waiting: 6, choice: 'allow' }],
    ['Always', { waiting: 6, choice: 'always' }],
  ])('%s answers the tool request', async (button, body) => {
    const r = recording(upToTool, false);
    open(r.source);
    const ask = await screen.findByRole('group', { name: 'Claude asks to run Bash' });
    expect(within(ask).getByText('Run the login tests')).toBeTruthy();
    expect(ask.closest('li')?.textContent).toContain('npm test -- login');
    await waitFor(() => expect(document.activeElement).toBe(within(ask).getByRole('button', { name: 'Allow' })));
    fireEvent.click(within(ask).getByRole('button', { name: button }));
    await waitFor(() => expect(r.answers).toEqual([body]));
  });

  it('Deny sends what Claude should do instead, when written', async () => {
    const r = recording(upToTool, false);
    open(r.source);
    const ask = await screen.findByRole('group', { name: 'Claude asks to run Bash' });
    fireEvent.change(within(ask).getByRole('textbox', { name: 'What Claude should do instead (optional)' }), { target: { value: 'Run only session.test.ts' } });
    fireEvent.click(within(ask).getByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(r.answers).toEqual([{ waiting: 6, choice: 'deny', text: 'Run only session.test.ts' }]));
  });

  it('a plan shows as markdown with Approve plan and Keep planning', async () => {
    const r = recording((id, have) => (id !== 'solo-chat' ? have : [
      ...have.filter((e) => e.seq <= 5),
      ev({ seq: 6, type: 'block-waiting', block: 'work', exec: 1, reason: 'tool', tool: 'ExitPlanMode', input: { plan: 'x' },
        text: '## Plan\n\n1. Change `maxAge`\n2. Run the tests', choices: ['allow', 'deny'] }),
    ]), false);
    open(r.source);
    const ask = await screen.findByRole('group', { name: 'Plan for approval' });
    expect(within(ask).getByRole('heading', { name: 'Plan' })).toBeTruthy();
    expect(within(ask).queryByRole('button', { name: 'Always' })).toBeNull();
    fireEvent.click(within(ask).getByRole('button', { name: 'Approve plan' }));
    await waitFor(() => expect(r.answers).toEqual([{ waiting: 6, choice: 'allow' }]));
  });
});

describe('Continue as chat (E16)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-readme-typo'));

  it('a finished stage opens a message box; the message goes with the mode and the run opens again', async () => {
    const r = recording();
    open(r.source);
    fireEvent.click(await screen.findByText('stage build'));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue as chat' }));
    const box = await messageBox();
    await waitFor(() => expect(document.activeElement).toBe(box));
    fireEvent.change(box, { target: { value: 'Also fix the second typo.' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(r.chats).toEqual([['build', { text: 'Also fix the second typo.', mode: 'manual' }]]));
    expect(await within(screen.getAllByRole('banner')[0]).findByText('running')).toBeTruthy();
    expect(await within(await talk()).findByText('Also fix the second typo.')).toBeTruthy();
  });
});

describe('the focus layout on a pipeline', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=bugfix-tkt-1234'));

  it('Expand opens the selected block in the main area, chips select others there; Back returns to the canvas', async () => {
    open(recording().source);
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    expect(document.querySelector('.react-flow')).not.toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Expand' }));
    await waitFor(() => expect(document.querySelector('.react-flow')).toBeNull());
    const strip = screen.getByRole('navigation', { name: 'Pipeline' });
    expect(within(strip).getAllByRole('button').map((b) => b.textContent))
      .toEqual(['✓ fix · done', '✓ review · done · pass', '✓ qa · done · clean', '! approve · waiting · approval', '– explain · skipped']);
    fireEvent.click(within(strip).getByRole('button', { name: /fix · done/ }));
    expect(await screen.findByRole('complementary', { name: 'Details of fix' })).toBeTruthy();
    expect(document.querySelector('.react-flow')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to pipeline' }));
    await waitFor(() => expect(document.querySelector('.react-flow')).not.toBeNull());
    expect(screen.getByRole('complementary', { name: 'Details of fix' })).toBeTruthy();
  });
});

describe('Just Claude', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-readme-typo'));

  it('the Task box takes files; after Start the chat opens focused, the task and its file as the first message', async () => {
    const server = fixtureServer();
    const bodies: NewRunBody[] = [];
    render(<App connectTo={() => Promise.resolve({ ...server, createRun: (p, b) => (bodies.push(b), server.createRun(p, b)) })} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    const task = within(panel).getByRole('textbox', { name: 'Task' });
    fireEvent.change(task, { target: { value: 'Why does the build fail?' } });
    fireEvent.paste(task, { clipboardData: { files: [png('error.png')] } });
    expect(await within(panel).findByRole('img', { name: 'error.png' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));

    const work = await screen.findByRole('complementary', { name: 'Details of work' });
    expect(bodies[0].attachments).toEqual([{ name: 'error.png', type: 'image/png', data: 'iVBORw==' }]);
    expect(within(work).getByRole('button', { name: 'Back to pipeline' })).toBeTruthy();
    const c = await talk();
    expect(await within(c).findByText('Why does the build fail?')).toBeTruthy();
    expect(within(c).getByRole('img', { name: '1-error.png' })).toBeTruthy();
    expect(within(c).getByText('Claude is working…')).toBeTruthy();
  });
});

describe('ChatView', () => {
  it('follows the newest line unless the reader scrolled up', () => {
    const solo = recorded('solo-chat');
    const events = solo.events.filter((e) => e.seq <= 5);
    const view = fold(solo.graph, events).blocks.get('work')!;
    let send: (m: LiveMessage) => void = () => {};
    const { container } = render(
      <aside data-panel>
        <ChatView
          block="work" exec={1} events={events} view={view} firstMessage="Hi" reopen={0} sentFor={null} canContinue={false} root={null}
          open={(_after, onMessage) => { send = onMessage; return () => {}; }}
          loadFile={() => Promise.resolve(null)} attachmentUrl={() => null}
          onAnswer={() => Promise.resolve(true)} onContinue={() => Promise.resolve(true)} onInterrupt={() => Promise.resolve(true)}
        />
      </aside>,
    );
    const box = container.querySelector<HTMLElement>('[data-panel]')!;
    Object.defineProperty(box, 'clientHeight', { configurable: true, get: () => 100 });
    Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => box.querySelectorAll('li').length * 40 });
    act(() => send({ id: 50, turn: 2, parts: [{ text: 'One.' }] }));
    act(() => send({ id: 51, turn: 2, parts: [{ text: 'Two.' }] }));
    const followed = box.scrollTop;
    expect(followed).toBe(box.scrollHeight);

    box.scrollTop = 0;
    fireEvent.scroll(box);
    act(() => send({ id: 52, turn: 2, parts: [{ text: 'Three.' }] }));
    expect(box.scrollTop).toBe(0);

    box.scrollTop = box.scrollHeight - 100; // back at the bottom
    fireEvent.scroll(box);
    act(() => send({ id: 53, turn: 2, delta: 'Fo' }));
    expect(box.scrollTop).toBe(box.scrollHeight);
  });
});

describe('Markdown', () => {
  it('renders headings, bold, lists, inline code and code blocks; never raw HTML', () => {
    const { container } = render(
      <Markdown text={'# Title\n\n**bold** and `code`\n\n- one\n- two\n\n```ts\nconst x = 1;\n```\n\n<img src=x onerror="alert(1)"><script>alert(1)</script><b>raw</b>'} />,
    );
    expect(screen.getByRole('heading', { name: 'Title' })).toBeTruthy();
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(screen.getByText('code').tagName).toBe('CODE');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(container.querySelector('pre code')?.textContent).toBe('const x = 1;\n');
    expect(container.querySelector('img, script, b')).toBeNull();
  });

  it('empties javascript: links; an image is a link, never loaded by itself', () => {
    const { container } = render(<Markdown text={'[click](javascript:alert(1)) and ![secret](https://example.com/x.png?d=token)'} />);
    expect(screen.getByText('click').getAttribute('href')).toBe('');
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('link', { name: 'secret' }).getAttribute('href')).toBe('https://example.com/x.png?d=token');
  });
});

describe('a chat and the rest of the project (api.md §10.1)', () => {
  it('a chat on "your turn" holds nothing: no busy line, and a new run starts', async () => {
    window.history.replaceState(null, '', '/?run=solo-chat');
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    await messageBox();
    fireEvent.click(screen.getByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    expect(within(panel).queryByRole('alert')).toBeNull();
  });

  it('a chat waiting on a permission holds the project: the busy line names it', async () => {
    window.history.replaceState(null, '', '/?run=solo-chat');
    const r = recording((id, have) => (id === 'solo-chat' ? have.filter((e) => e.seq <= 6) : have), false);
    open(r.source);
    await screen.findByRole('group', { name: 'Claude asks to run Bash' });
    fireEvent.click(screen.getByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    expect((await within(panel).findByRole('alert')).textContent).toBe("Claude is working in Tako's main folder (solo-chat). Wait for its turn to end, or press Stop.");
  });
});

describe('text and an image on one clipboard (Word, Excel, Pages)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));
  /** The browser puts the text into the box itself; jsdom does not, so the test does it as the browser would. */
  const pasteBoth = (box: HTMLElement, text: string, file: File) => {
    fireEvent.paste(box, { clipboardData: { files: [file], getData: (type: string) => (type === 'text/plain' ? text : '') } });
    fireEvent.change(box, { target: { value: `Look: ${text}` } });
  };

  it('pastes the text; "Attach as image instead" attaches the image and takes the pasted text out', async () => {
    const r = recording();
    open(r.source);
    const box = await messageBox();
    pasteBoth(box, 'Q3\r\nrevenue 12', png('table.png'));
    expect(screen.queryByRole('list', { name: 'Attached files' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Attach as image instead' }));
    const list = await screen.findByRole('list', { name: 'Attached files' });
    expect(within(list).getByRole('img', { name: 'table.png' })).toBeTruthy();
    expect(box.value).toBe('Look: ');
    expect(screen.queryByRole('button', { name: 'Attach as image instead' })).toBeNull();
  });

  it('an image alone (a screenshot) attaches at once, with no offer', async () => {
    open(recording().source);
    const box = await messageBox();
    fireEvent.paste(box, { clipboardData: { files: [png('shot.png')], getData: () => '' } });
    expect(within(await screen.findByRole('list', { name: 'Attached files' })).getByRole('img', { name: 'shot.png' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Attach as image instead' })).toBeNull();
  });

  it('the New-run Task box offers the same', async () => {
    window.history.replaceState(null, '', '/?run=quick-readme-typo');
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    const task = within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' });
    pasteBoth(task, 'cell A1', png('sheet.png'));
    fireEvent.click(within(panel).getByRole('button', { name: 'Attach as image instead' }));
    expect(await within(panel).findByRole('img', { name: 'sheet.png' })).toBeTruthy();
    expect(task.value).toBe('Look: ');
  });
});

describe('Escape in the focused stage', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('in the message box only leaves the box; the next Escape goes back to the pipeline', async () => {
    open(recording().source);
    const box = await messageBox();
    // The panel puts the focus in the box once it opens (DetailPanel `focusFirst`), a render after the box shows. Escape
    // before that lands would be undone by it: wait for the app's own focus, as a user who sees the box can.
    await waitFor(() => expect(document.activeElement).toBe(box));
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(document.activeElement).not.toBe(box);
    expect(screen.getByRole('button', { name: 'Back to pipeline' })).toBeTruthy();
    expect(document.querySelector('.react-flow')).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('.react-flow')).not.toBeNull());
  });
});

describe('while Claude works', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('Send waits, the text stays, and a hint says why', async () => {
    const r = recording((id, have) => (id === 'solo-chat' ? have.filter((e) => e.seq <= 5) : have));
    open(r.source);
    const box = await messageBox();
    fireEvent.change(box, { target: { value: 'Also check logout.' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty('disabled', true);
    expect(screen.getByText('Claude is working — send when the turn ends, or Stop Claude')).toBeTruthy();
    expect(box.value).toBe('Also check logout.');
    expect(r.answers).toEqual([]);
  });

  it('on "your turn" there is no hint', async () => {
    open(recording().source);
    await messageBox();
    expect(screen.queryByText(/send when the turn ends/)).toBeNull();
  });
});

describe('Continue as chat after Done (UX blocker, 17-continue-noreload)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('Claude\'s first reply shows without a reload, even when E12 ends at once on a reopened run', async () => {
    const real = fixtureSource();
    const solo = recorded('solo-chat');
    const events: TakoEvent[] = [
      ...solo.events,
      ev({ seq: 10, type: 'human-answered', block: 'work', exec: 1, waiting: 9, choice: 'accept' }),
      ev({ seq: 11, type: 'block-finished', block: 'work', exec: 1, duration: 210 }),
      ev({ seq: 12, type: 'run-finished' }),
    ];
    const lines: LiveMessage[] = [{ id: 61, turn: 2, parts: [{ text: 'All 12 login tests pass.' }] }];
    let push: (e: TakoEvent) => void = () => {};
    const write = (e: TakoEvent) => {
      events.push(e);
      push(e);
    };
    const source: Source = {
      ...real,
      loadRun: async (id) => ({ ...(await real.loadRun(id)), state: 'finished', events: [...events] }),
      follow: (_id, after, onEvent) => {
        push = onEvent;
        events.filter((e) => e.seq > after).forEach(onEvent);
        return () => {};
      },
      // As the server does on a run that has a run-finished: what is there now, then the stream ends.
      liveText: (_id, _block, _exec, after, onMessage) => {
        lines.filter((m) => m.id > after).forEach(onMessage);
        return () => {};
      },
      chat: async () => {
        write(ev({ seq: 13, type: 'block-continued', block: 'work', exec: 1, reason: 'chat', turn: 3, message: 'Reply with just: pineapple', stream: 61 }));
      },
    };
    open(source);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue as chat' }));
    const box = await messageBox();
    fireEvent.change(box, { target: { value: 'Reply with just: pineapple' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    const c = await talk();
    await within(c).findByText('Reply with just: pineapple');
    // Claude answers; the turn ends.
    lines.push({ id: 63, turn: 3, parts: [{ text: 'pineapple' }] });
    act(() => write(ev({ seq: 14, type: 'block-waiting', block: 'work', exec: 1, reason: 'turn', turn: 3, cost: 0.01, duration: 2, choices: ['answer', 'accept'] })));
    expect(await within(c).findByText('pineapple')).toBeTruthy();
  });
});

/** solo-chat up to `upTo`, then `more`; its stream fed by the test; E5 only noted. */
function feeding(upTo: number, more: TakoEvent[] = []) {
  const real = fixtureSource();
  const answers: AnswerBody[] = [];
  let feed: (e: TakoEvent) => void = () => {};
  const source: Source = {
    ...real,
    loadRun: async (id) => {
      const run = await real.loadRun(id);
      return id === 'solo-chat' ? { ...run, events: [...run.events.filter((e) => e.seq <= upTo), ...more] } : run;
    },
    follow: (id, after, onEvent, onProblem) => {
      if (id !== 'solo-chat') return real.follow(id, after, onEvent, onProblem);
      feed = onEvent;
      return () => {};
    },
    answer: async (_id, body) => {
      answers.push(body);
    },
  };
  return { source, answers, push: (e: TakoEvent) => act(() => feed(e)) };
}
const toolWait = (seq: number, tool: string, input: Record<string, unknown>, choices = ['allow', 'always', 'deny']) =>
  ev({ seq, type: 'block-waiting', block: 'work', exec: 1, reason: 'tool', tool, input, text: `Use ${tool}`, choices });

describe('what a permission would do (UX 2)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('Write shows the file content, 40 lines first, all on request', async () => {
    const content = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`).join('\n');
    open(feeding(5, [toolWait(6, 'Write', { file_path: '/Users/you/dev/Tako/src/new.ts', content })]).source);
    const ask = await screen.findByRole('group', { name: 'Claude asks to run Write' });
    const file = within(ask).getByLabelText('File content');
    expect(file.textContent?.split('\n')).toHaveLength(40);
    fireEvent.click(within(ask).getByRole('button', { name: 'Show all 50 lines' }));
    expect(within(ask).getByLabelText('File content').textContent?.split('\n')).toHaveLength(50);
  });

  it('Edit shows its change as - and + lines', async () => {
    open(feeding(5, [toolWait(6, 'Edit', { file_path: 'src/auth/session.ts', old_string: 'a\nb', new_string: 'c' })]).source);
    const ask = await screen.findByRole('group', { name: 'Claude asks to run Edit' });
    const change = within(ask).getByLabelText('Change');
    expect([...change.querySelectorAll('span')].map((s) => [s.className, s.textContent])).toEqual([
      ['del', '-a\n'], ['del', '-b\n'], ['add', '+c\n'],
    ]);
  });
});

describe('a tool or plan wait is the user\'s move (UX 3)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('no "Claude is working", no hint; the focus goes to Allow, so Enter allows', async () => {
    const f = feeding(5);
    open(f.source);
    expect(await screen.findByText('Claude is working…')).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Your message')); // empty: not writing
    f.push(toolWait(6, 'Bash', { command: 'npm test' }));
    const ask = await screen.findByRole('group', { name: 'Claude asks to run Bash' });
    expect(screen.queryByText('Claude is working…')).toBeNull();
    expect(screen.queryByText(/send when the turn ends/)).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(within(ask).getByRole('button', { name: 'Allow' })));
  });

  it('never takes the focus from someone writing in the message box', async () => {
    const f = feeding(5);
    open(f.source);
    const box = await messageBox();
    box.focus();
    fireEvent.change(box, { target: { value: 'next I want' } });
    f.push(toolWait(6, 'ExitPlanMode', { plan: 'p' }, ['allow', 'deny']));
    await screen.findByRole('group', { name: 'Plan for approval' });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe('next I want');
  });
});

describe('small things (UX 6)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('tool lines show paths relative to the project', async () => {
    const real = fixtureSource();
    open({
      ...real,
      liveText: (_id, _block, _exec, after, onMessage) => {
        if (after < 70) onMessage({ id: 70, turn: 2, parts: [{ tool: 'Read', about: '/Users/you/dev/Tako/src/auth/session.ts' }] });
        return () => {};
      },
    });
    const c = await talk();
    expect(await within(c).findByText('src/auth/session.ts')).toBeTruthy();
    expect(within(c).queryByText(/\/Users\/you/)).toBeNull();
  });

  it('an opened diff scrolls into view', async () => {
    const seen: Element[] = [];
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scroll(this: Element) { seen.push(this); };
    try {
      open(recording().source);
      const c = await talk();
      const changes = await within(c).findAllByRole('button', { name: 'Changes' });
      fireEvent.click(changes[1]); // turn 2
      await waitFor(() => expect(seen.some((e) => e.querySelector('[data-diff]'))).toBe(true));
    } finally {
      Element.prototype.scrollIntoView = before;
    }
  });

  it('the run\'s cost in the run list grows with each turn, not only at the end', async () => {
    const f = feeding(5);
    open(f.source);
    const runs = await screen.findByRole('navigation', { name: 'Runs' });
    await waitFor(() => expect(within(runs).getByText('solo-chat').closest('button')?.textContent).toContain('$0.04'));
    f.push(ev({ seq: 6, type: 'block-waiting', block: 'work', exec: 1, reason: 'turn', turn: 2, cost: 0.118, choices: ['answer', 'accept'] }));
    await waitFor(() => expect(within(runs).getByText('solo-chat').closest('button')?.textContent).toContain('$0.16'));
  });
});

describe('Markdown tables (UX 4)', () => {
  it('renders GitHub tables, strikethrough and task lists', () => {
    const { container } = render(<Markdown text={'| File | Lines |\n|---|---|\n| a.ts | 3 |\n\n~~old~~\n\n- [x] done\n- [ ] open'} />);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['File', 'Lines']);
    expect(container.querySelector('del')?.textContent).toBe('old');
    expect([...container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].map((i) => i.checked)).toEqual([true, false]);
  });
});

describe('files with any kind of task (PO check)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-readme-typo'));

  it('a bugfix takes a screenshot dropped into More information; it shows under Task, and E11 sends it', async () => {
    const server = fixtureServer();
    const bodies: NewRunBody[] = [];
    render(<App connectTo={() => Promise.resolve({ ...server, createRun: (p, b) => (bodies.push(b), server.createRun(p, b)) })} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-9: login fails' } });
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Builder' }), { target: { value: 'claude' } });
    const more = within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'More information' });
    fireEvent.drop(more, { dataTransfer: { files: [png('login.png')], types: ['Files'] } });
    const shot = await within(panel).findByRole('img', { name: 'login.png' });
    expect(shot.closest('details')).toBeNull();

    // Text and an image pasted here: "Attach as image instead" takes the text out of this box, not Task.
    fireEvent.paste(more, { clipboardData: { files: [png('cells.png')], getData: (type: string) => (type === 'text/plain' ? 'A1 B1' : '') } });
    fireEvent.change(more, { target: { value: 'Seen since Monday. A1 B1' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Attach as image instead' }));
    expect(await within(panel).findByRole('img', { name: 'cells.png' })).toBeTruthy();
    expect(more.value).toBe('Seen since Monday. ');
    expect(within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe('TKT-9: login fails');

    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].template).toBe('bugfix');
    expect(bodies[0].attachments?.map((a) => a.name)).toEqual(['login.png', 'cells.png']);
  });
});

describe('an unsent message (api.md §18.6)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));
  const tab = (run: string) => screen.getAllByRole('tab').find((t) => t.getAttribute('aria-label')?.includes(` · ${run}`));

  it('typing keeps the preview tab: a single click elsewhere opens beside it, and the text is still there on return', async () => {
    open(recording().source);
    const box = await messageBox();
    expect(tab('solo-chat')?.getAttribute('aria-label')).toContain('(preview)');
    fireEvent.change(box, { target: { value: 'Half a thought' } });
    await waitFor(() => expect(tab('solo-chat')?.getAttribute('aria-label')).not.toContain('(preview)'));

    const runs = within(screen.getByRole('navigation', { name: 'Runs' }));
    fireEvent.click(within(await runs.findByRole('list', { name: 'Runs in Tako' })).getByText('bugfix-tkt-1234'));
    await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(2));
    await screen.findByRole('complementary', { name: 'Details of approve' });
    expect(screen.queryByRole('textbox', { name: 'Your message' })).toBeNull();

    fireEvent.click(tab('solo-chat')!);
    await waitFor(async () => expect((await messageBox()).value).toBe('Half a thought'));
  });

  it('a sent message is gone from memory; a closed tab takes its unsent text with it', async () => {
    const r = recording();
    open(r.source);
    fireEvent.change(await messageBox(), { target: { value: 'Send this' } });
    fireEvent.keyDown(await messageBox(), { key: 'Enter' });
    await waitFor(() => expect(r.answers).toHaveLength(1));
    fireEvent.click(within(screen.getByRole('list', { name: 'Runs in Tako' })).getByText('bugfix-tkt-1234'));
    await screen.findByRole('complementary', { name: 'Details of approve' });
    fireEvent.click(tab('solo-chat')!);
    await waitFor(async () => expect((await messageBox()).value).toBe(''));

    fireEvent.change(await messageBox(), { target: { value: 'Not this' } });
    fireEvent.click(screen.getByRole('button', { name: /^Close .*solo-chat/ }));
    fireEvent.click(within(screen.getByRole('list', { name: 'Runs in Tako' })).getByText('solo-chat'));
    await waitFor(async () => expect((await messageBox()).value).toBe(''));
  });
});
