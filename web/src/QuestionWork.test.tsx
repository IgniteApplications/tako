// Claude's questions in a chat (api.md §10.7) on the recorded server: the notes project's solo-question run.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { AnswerBody } from './contract';
import { Refused, type Server } from './data';
import { fixtureReply, fixtureServer } from './fixtureSource';

const NOTES = '-Users-you-dev-notes';
const STORE = 'Where should the login counters live?';
const ENDPOINTS = 'Which endpoints should be limited?';

let replyMs = 0;
beforeAll(() => {
  replyMs = fixtureReply.ms;
  fixtureReply.ms = 60_000; // Claude never answers by itself in these tests
});
afterAll(() => {
  fixtureReply.ms = replyMs;
});

/** The recorded server, every E5 of the notes project noted (and written, unless `write` is false). */
function recording(write = true) {
  const real = fixtureServer();
  const answers: AnswerBody[] = [];
  const notes = real.runs(NOTES);
  const server: Server = {
    ...real,
    runs: (id) => (id !== NOTES ? real.runs(id) : {
      ...notes,
      answer: async (run, body) => {
        answers.push(body);
        if (write) await notes.answer(run, body);
      },
    }),
  };
  return { server, answers };
}

const open = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} />);
const card = () => screen.findByRole('group', { name: 'Claude asks you' });

describe("Claude's questions", () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${NOTES}&run=solo-question`));

  it('show as a card: header, question, options with descriptions, radio or checkboxes, Other; Send and Deny, never Always', async () => {
    open(recording().server);
    const q = await card();
    expect(within(q).getByText('Claude asks you')).toBeTruthy();
    const store = within(q).getByRole('group', { name: `Store ${STORE}` });
    expect(within(store).getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual([
      'In memorySimple; counts reset when the server restarts', 'RedisShared by every server; needs the Redis client', 'Other',
    ]);
    const endpoints = within(q).getByRole('group', { name: `Endpoints ${ENDPOINTS} (pick any)` });
    expect(within(endpoints).getAllByRole('checkbox')).toHaveLength(4);
    expect(within(q).getByRole('textbox', { name: `Other answer to: ${STORE}` })).toBeTruthy();
    expect(within(q).getAllByRole('button').map((b) => b.textContent)).toEqual(['Send', 'Deny']);
    expect(within(q).getByRole('button', { name: 'Send' })).toHaveProperty('disabled', true); // nothing picked yet
    // The first option has the focus: the user's move, as on a tool request.
    await waitFor(() => expect(document.activeElement).toBe(within(store).getAllByRole('radio')[0]));
    // The canvas card says it in words too.
    expect(screen.getAllByText('asks you').length).toBeGreaterThan(0);
  });

  it('one Send answers every question in the contract format, once; then the answers show in place', async () => {
    const r = recording();
    open(r.server);
    const q = await card();
    fireEvent.click(within(q).getByRole('radio', { name: /^Redis/ }));
    fireEvent.click(within(q).getByRole('checkbox', { name: /^GET \/session/ }));
    fireEvent.click(within(q).getByRole('checkbox', { name: /^POST \/login/ }));
    act(() => {
      fireEvent.click(within(q).getByRole('button', { name: 'Send' }));
      fireEvent.click(within(q).getByRole('button', { name: 'Send' }));
    });
    await waitFor(() => expect(r.answers).toEqual([
      { waiting: 3, choice: 'allow', answers: { [STORE]: 'Redis', [ENDPOINTS]: 'POST /login, GET /session' } },
    ]));
    const done = await screen.findByLabelText('Claude asked you');
    expect(within(done).getByRole('list', { name: 'Your answers' }).textContent).toBe('Store: RedisEndpoints: POST /login, GET /session');
    expect(screen.queryByRole('group', { name: 'Claude asks you' })).toBeNull();
  });

  it('Other: typing picks it, and the text goes as typed; Send waits until every question has an answer', async () => {
    const r = recording();
    open(r.server);
    const q = await card();
    const send = () => within(q).getByRole<HTMLButtonElement>('button', { name: 'Send' });
    fireEvent.click(within(q).getByRole('radio', { name: /^Redis/ }));
    expect(send().disabled).toBe(true); // Endpoints still open
    fireEvent.change(within(q).getByRole('textbox', { name: `Other answer to: ${STORE}` }), { target: { value: 'SQLite table' } });
    expect(within(q).getByRole('radio', { name: 'Other' })).toHaveProperty('checked', true);
    expect(within(q).getByRole('radio', { name: /^Redis/ })).toHaveProperty('checked', false);
    // Other picked but blank is no answer.
    fireEvent.click(within(q).getByRole('checkbox', { name: 'Other' }));
    expect(send().disabled).toBe(true);
    fireEvent.change(within(q).getByRole('textbox', { name: `Other answer to: ${ENDPOINTS}` }), { target: { value: 'PUT /me' } });
    expect(send().disabled).toBe(false);
    fireEvent.click(send());
    await waitFor(() => expect(r.answers).toEqual([{ waiting: 3, choice: 'allow', answers: { [STORE]: 'SQLite table', [ENDPOINTS]: 'PUT /me' } }]));
  });

  it('while the card is open the message box (text, mode, Send) is hidden; it comes back once answered', async () => {
    const r = recording();
    open(r.server);
    const q = await card();
    expect(screen.queryByRole('form', { name: 'Message' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Your message' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Mode' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Send' })).toEqual([within(q).getByRole('button', { name: 'Send' })]);
    fireEvent.click(within(q).getByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(r.answers).toHaveLength(1));
    expect(await screen.findByRole('textbox', { name: 'Your message' })).toBeTruthy();
  });

  it('Send refused (the wait was answered elsewhere): the server words show, the picks stay, Send works again', async () => {
    const r = recording();
    let refuse = true;
    const notes = r.server.runs(NOTES);
    const server: Server = {
      ...r.server,
      runs: (id) => (id !== NOTES ? r.server.runs(id) : {
        ...notes,
        answer: async (run, body) => {
          if (refuse) throw new Refused(409, 'This wait is already answered.');
          await notes.answer(run, body);
        },
      }),
    };
    open(server);
    const q = await card();
    fireEvent.click(within(q).getByRole('radio', { name: /^Redis/ }));
    fireEvent.click(within(q).getByRole('checkbox', { name: /^POST \/login/ }));
    fireEvent.click(within(q).getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('This wait is already answered.')).toBeTruthy();
    expect(within(q).getByRole('radio', { name: /^Redis/ })).toHaveProperty('checked', true);
    await waitFor(() => expect(within(q).getByRole('button', { name: 'Send' })).toHaveProperty('disabled', false));
    refuse = false;
    fireEvent.click(within(q).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(r.answers).toEqual([{ waiting: 3, choice: 'allow', answers: { [STORE]: 'Redis', [ENDPOINTS]: 'POST /login' } }]));
  });

  it('Deny sends the optional message instead', async () => {
    const r = recording();
    open(r.server);
    const q = await card();
    fireEvent.change(within(q).getByRole('textbox', { name: 'What Claude should do instead (optional)' }), { target: { value: 'Ask me in plain text.' } });
    fireEvent.click(within(q).getByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(r.answers).toEqual([{ waiting: 3, choice: 'deny', text: 'Ask me in plain text.' }]));
    expect((await screen.findByLabelText('Claude asked you')).textContent).toContain('you denied it: Ask me in plain text.');
  });
});

describe('the recorded server on a question (api.md §10.3)', () => {
  it('refuses allow without answers, and answers on another wait', async () => {
    const runs = fixtureServer().runs(NOTES);
    await expect(runs.answer('solo-question', { waiting: 3, choice: 'allow' })).rejects.toBeInstanceOf(Refused);
    await runs.answer('solo-question', { waiting: 3, choice: 'allow', answers: { [STORE]: 'Redis' } });
    const events = (await runs.loadRun('solo-question')).events;
    expect(events.at(-2)?.raw).toMatchObject({ type: 'human-answered', choice: 'allow', answers: { [STORE]: 'Redis' } });
  });
});
