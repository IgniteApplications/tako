// Comments on diff lines, sent to the agent (research idea #1, docs/notes/research-deep-dive.md "#1"): line numbers,
// the comment box, drafts in the browser, and where Send goes: a turn wait (E5), a finished stage (E16), a gate (Reject's
// message), the whole-run diff (E16 to the stage that changed the file).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { AnswerBody, ChatBody, MergeCheck } from './contract';
import type { Server, Source } from './data';
import type { Block } from './contract';
import { fixtureReply, fixtureServer, fixtureSource } from './fixtureSource';
import { parseMergeCheck } from './parse';
import { ev, serve } from './fixtures.test-util';
import ok from '../fixtures/quick-worktree/merge-ok.json';

let replyMs = 0;
beforeAll(() => {
  replyMs = fixtureReply.ms;
  fixtureReply.ms = 60_000; // Claude never answers by itself in these tests
});
afterAll(() => {
  fixtureReply.ms = replyMs;
});

/** The recorded runs, every E5 and E16 noted. */
function recording(check?: MergeCheck) {
  const real = fixtureSource();
  const answers: AnswerBody[] = [];
  const chats: [string, ChatBody][] = [];
  const source: Source = {
    ...real,
    answer: async (id, body) => {
      answers.push(body);
      await real.answer(id, body);
    },
    chat: async (id, block, body) => {
      chats.push([block, body]);
      await real.chat(id, block, body);
    },
    ...(check ? { mergeCheck: vi.fn(() => Promise.resolve(check)) } : {}),
  };
  return { source, answers, chats };
}

const open = (source: Source) => render(<App connectTo={() => Promise.resolve(serve(source))} />);
const box = (place: string) => screen.findByRole<HTMLTextAreaElement>('textbox', { name: `Comment on ${place}` });
const type = (el: HTMLTextAreaElement, text: string, key: Partial<KeyboardEvent> = {}) => {
  fireEvent.change(el, { target: { value: text } });
  fireEvent.keyDown(el, { key: 'Enter', ...key });
};
const bar = () => screen.findByRole('group', { name: 'Comments' });
/** The chat's message box Send, which carries the comments too. */
const composerSend = async () => within(await screen.findByRole('form', { name: 'Message' })).getByRole<HTMLButtonElement>('button', { name: 'Send' });
const pending = (n: number) => screen.queryByText(`+ ${n} comment${n === 1 ? '' : 's'}`);
const storedKeys = () => Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i) ?? '');
/** The diff-comment drafts kept in the browser, and nothing else. */
const drafts = () => storedKeys().filter((k) => k.startsWith('tako.diff-comments:')).map((k) => window.localStorage.getItem(k)).join();

beforeEach(() => window.localStorage.clear());

describe('a chat on its turn: comments are the answer (E5)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('numbers the lines; a number clicked opens the box; Enter adds; "Send 2 comments" answers with one message', async () => {
    const { source, answers } = recording();
    open(source);
    const talk = await screen.findByRole('region', { name: 'Conversation' });
    const changes = await within(talk).findAllByRole('button', { name: 'Changes' });
    fireEvent.click(changes[changes.length - 1]);
    const added = await within(talk).findByRole('button', { name: 'Comment on src/auth/session.ts:15' });
    expect(added.textContent).toBe('15');
    fireEvent.click(added);
    type(await box('src/auth/session.ts:15'), 'ms, not seconds');
    // A deleted line takes a comment too, by its old number.
    fireEvent.click(within(talk).getByRole('button', { name: 'Comment on src/auth/session.ts:~15 (deleted)' }));
    type(await box('src/auth/session.ts:~15 (deleted)'), 'was this right before?');
    expect(within(talk).getAllByText(/ms, not seconds|was this right before\?/)).toHaveLength(2);
    expect(answers).toEqual([]); // drafts are not sent, and not in the log

    // One Send: the message box's, showing the comments it carries.
    expect(pending(2)).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Comments' })).toBeNull();
    fireEvent.click(await composerSend());
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0]).toMatchObject({
      waiting: 9,
      choice: 'answer',
      text: [
        'src/auth/session.ts:~15 (deleted): was this right before?',
        '>     maxAge: SESSION_SECONDS,',
        '',
        'src/auth/session.ts:15: ms, not seconds',
        '>     maxAge: SESSION_SECONDS * 1000,',
      ].join('\n'),
    });
    // Sent, the drafts go.
    await waitFor(() => expect(pending(2)).toBeNull());
    expect(within(talk).queryByText('ms, not seconds')).toBeNull();
  });

  it('a draft on an earlier execution\'s diff is not counted or sent: no line of it is shown', async () => {
    const { source, answers } = recording();
    const first = open(source);
    const talk = await screen.findByRole('region', { name: 'Conversation' });
    const changes = await within(talk).findAllByRole('button', { name: 'Changes' });
    fireEvent.click(changes[changes.length - 1]);
    fireEvent.click(await within(talk).findByRole('button', { name: 'Comment on src/auth/session.ts:15' }));
    type(await box('src/auth/session.ts:15'), 'now');
    const key = storedKeys().find((k) => k.startsWith('tako.diff-comments:'));
    if (key === undefined) throw new Error('no drafts kept');
    const kept = JSON.parse(window.localStorage.getItem(key) ?? '{}') as { comments: { where: string }[] };
    const stale = { ...kept.comments[0], id: 'old', where: kept.comments[0].where.replace(/\/(\d+)\//, '/0/'), text: 'old exec' };
    window.localStorage.setItem(key, JSON.stringify({ ...kept, comments: [...kept.comments, stale] }));
    first.unmount();
    open(source);
    await waitFor(() => expect(pending(1)).toBeTruthy());
    fireEvent.click(await composerSend());
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0].text).not.toContain('old exec');
  });

  it('a draft is kept in the browser: the panel closed and opened again still has it; Edit and Delete change it', async () => {
    const { source } = recording();
    const first = open(source);
    let talk = await screen.findByRole('region', { name: 'Conversation' });
    let changes = await within(talk).findAllByRole('button', { name: 'Changes' });
    fireEvent.click(changes[changes.length - 1]);
    fireEvent.click(await within(talk).findByRole('button', { name: 'Comment on src/auth/session.ts:12' }));
    type(await box('src/auth/session.ts:12'), 'first try');
    first.unmount();

    open(source);
    talk = await screen.findByRole('region', { name: 'Conversation' });
    await waitFor(() => expect(pending(1)).toBeTruthy());
    changes = await within(talk).findAllByRole('button', { name: 'Changes' });
    fireEvent.click(changes[changes.length - 1]);
    expect(await within(talk).findByText('first try')).toBeTruthy();
    fireEvent.click(within(talk).getByRole('button', { name: 'Edit comment on src/auth/session.ts:12' }));
    const editing = await box('src/auth/session.ts:12');
    // The caret at the end: typing goes on where the comment stops.
    expect([editing.selectionStart, editing.selectionEnd]).toEqual(['first try'.length, 'first try'.length]);
    type(editing, 'second try');
    expect(await within(talk).findByText('second try')).toBeTruthy();
    fireEvent.click(within(talk).getByRole('button', { name: 'Delete comment on src/auth/session.ts:12' }));
    await waitFor(() => expect(pending(1)).toBeNull());
  });

  it('typed text and the comments go as one message: the text first', async () => {
    const { source, answers } = recording();
    open(source);
    const talk = await screen.findByRole('region', { name: 'Conversation' });
    const changes = await within(talk).findAllByRole('button', { name: 'Changes' });
    fireEvent.click(changes[changes.length - 1]);
    fireEvent.click(await within(talk).findByRole('button', { name: 'Comment on src/auth/session.ts:15' }));
    type(await box('src/auth/session.ts:15'), 'ms');
    fireEvent.change(await screen.findByRole('textbox', { name: 'Your message' }), { target: { value: 'Two notes:' } });
    fireEvent.click(await composerSend());
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0].text).toBe('Two notes:\n\nsrc/auth/session.ts:15: ms\n>     maxAge: SESSION_SECONDS * 1000,');
  });

  it('Esc in the box cancels: no draft, and the panel stays open', async () => {
    open(recording().source);
    const talk = await screen.findByRole('region', { name: 'Conversation' });
    const changes = await within(talk).findAllByRole('button', { name: 'Changes' });
    fireEvent.click(changes[changes.length - 1]);
    fireEvent.click(await within(talk).findByRole('button', { name: 'Comment on src/auth/session.ts:13' }));
    const b = await box('src/auth/session.ts:13');
    fireEvent.change(b, { target: { value: 'never mind' } });
    fireEvent.keyDown(b, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Comment on src/auth/session.ts:13' })).toBeNull());
    // The focus is back on the line's number.
    expect(document.activeElement).toBe(within(talk).getByRole('button', { name: 'Comment on src/auth/session.ts:13' }));
    expect(pending(1)).toBeNull();
    expect(screen.getByRole('region', { name: 'Conversation' })).toBeTruthy();
    // Added, too.
    fireEvent.click(within(talk).getByRole('button', { name: 'Comment on src/auth/session.ts:13' }));
    type(await box('src/auth/session.ts:13'), 'kept');
    await waitFor(() => expect(document.activeElement).toBe(within(talk).getByRole('button', { name: 'Comment on src/auth/session.ts:13' })));
  });
});

describe('a finished stage: comments continue it as a chat (E16)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=bugfix-tkt-1234'));

  it('a click on the line opens the box; Cmd+Enter adds the comment and sends all to the stage', async () => {
    const { source, chats } = recording();
    open(source);
    fireEvent.click(await screen.findByText('stage fix'));
    const talk = await screen.findByRole('region', { name: 'Conversation' });
    fireEvent.click(within(talk).getByRole('button', { name: 'Changes' }));
    const line = await within(talk).findByText((_, el) => el?.tagName === 'SPAN' && el.textContent === '+        if (note.reminderSentAt != null) return\n');
    fireEvent.click(line);
    type(await box('src/main/kotlin/reminder/ReminderJob.kt:14'), 'log the skip', { metaKey: true });
    await waitFor(() => expect(chats).toHaveLength(1));
    expect(chats[0][0]).toBe('fix');
    expect(chats[0][1].text).toBe('src/main/kotlin/reminder/ReminderJob.kt:14: log the skip\n>         if (note.reminderSentAt != null) return');
  });

  it('sent once from the message box: the chat it opens has no drafts left and nothing to send again', async () => {
    const { source, chats } = recording();
    open(source);
    fireEvent.click(await screen.findByText('stage fix'));
    const talk = await screen.findByRole('region', { name: 'Conversation' });
    fireEvent.click(within(talk).getByRole('button', { name: 'Changes' }));
    fireEvent.click(await within(talk).findByRole('button', { name: 'Comment on src/main/kotlin/reminder/ReminderJob.kt:14' }));
    type(await box('src/main/kotlin/reminder/ReminderJob.kt:14'), 'log the skip');
    // A finished stage with comments: the message box is there, "+ 1 comment" by its Send.
    expect(pending(1)).toBeTruthy();
    const send = await composerSend();
    fireEvent.click(send);
    fireEvent.click(send); // a double click sends once
    await waitFor(() => expect(chats).toHaveLength(1));
    // The panel drawn anew (the chat working): nothing left, everywhere.
    await waitFor(() => expect(screen.queryByText('log the skip')).toBeNull());
    expect(pending(1)).toBeNull();
    expect(drafts()).toBe('');
    const again = screen.queryByRole('form', { name: 'Message' });
    if (again) fireEvent.click(within(again).getByRole('button', { name: 'Send' }));
    expect(chats).toHaveLength(1);
  });
});

describe('a waiting gate: comments fill Reject\'s message', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=bugfix-tkt-1234'));

  it('"Add 1 comment to Reject" fills the message, warns that Reject stops the run, and nothing goes until Reject', async () => {
    const { source, answers } = recording();
    open(source);
    fireEvent.click(await screen.findByText('approval · approve'));
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    const diff = await within(panel).findByRole('region', { name: 'Diff of fix' });
    fireEvent.click(await within(diff).findByRole('button', { name: 'Comment on src/main/kotlin/reminder/ReminderJob.kt:9' }));
    type(await box('src/main/kotlin/reminder/ReminderJob.kt:9'), 'inject the clock in the constructor test too');

    const comments = await bar();
    // Outside a loop that tests it, a rejected gate stops the run (runner.md R1).
    expect(comments.textContent).toContain('Reject stops the run, so no agent gets these comments.');
    fireEvent.click(within(comments).getByRole('button', { name: 'Add 1 comment to Reject' }));
    const message = await within(panel).findByRole<HTMLTextAreaElement>('textbox', { name: 'Reject message' });
    expect(message.value).toBe('src/main/kotlin/reminder/ReminderJob.kt:9: inject the clock in the constructor test too\n>     private val clock: Clock,');
    // The warning now sits right under the message; nothing new to add, so no bar.
    expect(message.parentElement?.textContent).toContain('Reject stops the run, so no agent gets these comments.');
    expect(screen.queryByRole('group', { name: 'Comments' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(message));
    expect(answers).toEqual([]);

    fireEvent.click(within(panel).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0]).toMatchObject({ choice: 'reject', text: message.value });
    expect(await within(panel).findByText('done · rejected')).toBeTruthy();
  });

  /** The gate with one comment in the Reject message and one added after it, not in the message. */
  async function oneInOneOut() {
    const rec = recording();
    open(rec.source);
    fireEvent.click(await screen.findByText('approval · approve'));
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    const diff = await within(panel).findByRole('region', { name: 'Diff of fix' });
    fireEvent.click(await within(diff).findByRole('button', { name: 'Comment on src/main/kotlin/reminder/ReminderJob.kt:9' }));
    type(await box('src/main/kotlin/reminder/ReminderJob.kt:9'), 'in the message');
    fireEvent.click(within(await bar()).getByRole('button', { name: 'Add 1 comment to Reject' }));
    fireEvent.click(within(diff).getByRole('button', { name: 'Comment on src/main/kotlin/reminder/ReminderJob.kt:14' }));
    type(await box('src/main/kotlin/reminder/ReminderJob.kt:14'), 'typed later');
    return { ...rec, panel };
  }

  it('Reject with a comment not in the message asks first; "Add and reject" sends both, and none is left in the browser', async () => {
    const { answers, panel } = await oneInOneOut();
    fireEvent.click(within(panel).getByRole('button', { name: 'Reject' }));
    const ask = within(panel).getByRole('group', { name: 'Reject without the comments?' });
    expect(ask.textContent).toContain('Reject without 1 comment?');
    expect(answers).toEqual([]);
    fireEvent.click(within(ask).getByRole('button', { name: 'Add and reject' }));
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0].choice).toBe('reject');
    expect(answers[0].text).toContain('in the message');
    expect(answers[0].text).toContain('typed later');
    await waitFor(() => expect(drafts()).toBe(''));
  });

  it('"Reject without them" sends the message as it is and drops the comment left out: deleted, never left hidden', async () => {
    const { answers, panel } = await oneInOneOut();
    fireEvent.click(within(panel).getByRole('button', { name: 'Reject' }));
    fireEvent.click(within(within(panel).getByRole('group', { name: 'Reject without the comments?' })).getByRole('button', { name: 'Reject without them' }));
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0].text).toContain('in the message');
    expect(answers[0].text).not.toContain('typed later');
    await waitFor(() => expect(drafts()).toBe(''));
  });

  it('Cancel on the question sends nothing and keeps both comments', async () => {
    const { answers, panel } = await oneInOneOut();
    fireEvent.click(within(panel).getByRole('button', { name: 'Reject' }));
    fireEvent.click(within(within(panel).getByRole('group', { name: 'Reject without the comments?' })).getByRole('button', { name: 'Cancel' }));
    expect(within(panel).getByRole('button', { name: 'Reject' })).toBeTruthy();
    expect(answers).toEqual([]);
    expect(drafts()).toContain('typed later');
  });

  it('a draft on an earlier round\'s diff is not counted or added: it has no line shown to sit under', async () => {
    const { source } = recording();
    open(source);
    fireEvent.click(await screen.findByText('approval · approve'));
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    const diff = await within(panel).findByRole('region', { name: 'Diff of fix' });
    fireEvent.click(await within(diff).findByRole('button', { name: 'Comment on src/main/kotlin/reminder/ReminderJob.kt:9' }));
    type(await box('src/main/kotlin/reminder/ReminderJob.kt:9'), 'now');
    const key = storedKeys().find((k) => k.startsWith('tako.diff-comments:'));
    if (key === undefined) throw new Error('no drafts kept');
    const kept = JSON.parse(window.localStorage.getItem(key) ?? '{}') as { comments: { where: string }[] };
    const stale = { ...kept.comments[0], id: 'old', where: kept.comments[0].where.replace(/\/(\d+)\//, '/0/'), text: 'old round' };
    window.localStorage.setItem(key, JSON.stringify({ ...kept, comments: [...kept.comments, stale] }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    fireEvent.click(await screen.findByText('approval · approve'));
    const again = await screen.findByRole('complementary', { name: 'Details of approve' });
    fireEvent.click(within(await bar()).getByRole('button', { name: 'Add 1 comment to Reject' }));
    const message = await within(again).findByRole<HTMLTextAreaElement>('textbox', { name: 'Reject message' });
    expect(message.value).not.toContain('old round');
  });

  it('"Add to Reject" again appends only the new comments; what was written in the message stays', async () => {
    const { source } = recording();
    open(source);
    fireEvent.click(await screen.findByText('approval · approve'));
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    const diff = await within(panel).findByRole('region', { name: 'Diff of fix' });
    fireEvent.click(await within(diff).findByRole('button', { name: 'Comment on src/main/kotlin/reminder/ReminderJob.kt:9' }));
    type(await box('src/main/kotlin/reminder/ReminderJob.kt:9'), 'first');
    fireEvent.click(within(await bar()).getByRole('button', { name: 'Add 1 comment to Reject' }));
    const message = await within(panel).findByRole<HTMLTextAreaElement>('textbox', { name: 'Reject message' });
    const edited = `Not yet.\n\n${message.value}`;
    fireEvent.change(message, { target: { value: edited } });
    fireEvent.click(within(diff).getByRole('button', { name: 'Comment on src/main/kotlin/reminder/ReminderJob.kt:14' }));
    type(await box('src/main/kotlin/reminder/ReminderJob.kt:14'), 'second');
    fireEvent.click(within(await bar()).getByRole('button', { name: 'Add 1 comment to Reject' }));
    await waitFor(() => expect(message.value).toBe(`${edited}\n\nsrc/main/kotlin/reminder/ReminderJob.kt:14: second\n>         if (note.reminderSentAt != null) return`));
  });

  it('Approve with comments asks "Approve and drop N comments?"; then sends no comment text and drops them', async () => {
    const { source, answers } = recording();
    open(source);
    fireEvent.click(await screen.findByText('approval · approve'));
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    const diff = await within(panel).findByRole('region', { name: 'Diff of fix' });
    fireEvent.click(await within(diff).findByRole('button', { name: 'Comment on src/main/kotlin/reminder/ReminderJob.kt:9' }));
    type(await box('src/main/kotlin/reminder/ReminderJob.kt:9'), 'nit');
    fireEvent.click(within(await bar()).getByRole('button', { name: 'Add 1 comment to Reject' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Approve' }));
    // Comments waiting: Approve asks once, like Merge.
    const ask = within(panel).getByRole('group', { name: 'Approve and drop the comments?' });
    expect(ask.textContent).toContain('Approve and drop 1 comment?');
    expect(answers).toEqual([]);
    fireEvent.click(within(ask).getByRole('button', { name: 'Approve and drop' }));
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0]).toEqual({ waiting: 22, choice: 'approve' });
    await waitFor(() => expect(drafts()).toBe(''));
  });
});

describe('the whole-run diff: each file\'s comments go to a stage', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-worktree'));

  it('"to build" on the file (the last stage that changed it); Send continues build as a chat and opens it', async () => {
    const { source, chats } = recording(parseMergeCheck(ok));
    open(source);
    const panel = await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    const diff = await within(panel).findByRole('region', { name: 'Diff of quick-worktree' });
    fireEvent.click(await within(diff).findByRole('button', { name: 'Comment on README.md:14' }));
    // One stage to choose from (check is a `run` step): no dropdown; the Send button names it.
    expect(within(diff).queryByRole('combobox')).toBeNull();
    type(await box('README.md:14'), 'say npm ci');
    // The main action next to Merge, before it.
    const send = await within(panel).findByRole('button', { name: 'Send 1 comment to build' });
    expect(send.nextElementSibling?.textContent).toBe('Merge into main');
    fireEvent.click(send);
    await waitFor(() => expect(chats).toHaveLength(1));
    expect(chats[0]).toEqual(['build', { text: 'README.md:14: say npm ci\n> Run `npm install` in the project folder, then `make verify`.', mode: 'manual' }]);
    expect(await screen.findByRole('complementary', { name: 'Details of build' })).toBeTruthy();
  });

  it('a draft whose line left the diff (read again) is never sent with the others: listed as outdated, Send anyway marks it', async () => {
    const first = recording(parseMergeCheck(ok));
    const one = open(first.source);
    let panel = await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    let diff = await within(panel).findByRole('region', { name: 'Diff of quick-worktree' });
    fireEvent.click(await within(diff).findByRole('button', { name: 'Comment on README.md:14' }));
    type(await box('README.md:14'), 'say npm ci');
    fireEvent.click(within(diff).getByRole('button', { name: 'Comment on README.md:12' }));
    type(await box('README.md:12'), 'heading ok');
    one.unmount();

    // The diff read again: two lines added above, so line 14 is now 16; line 12 stays.
    const moved = [
      'diff --git a/README.md b/README.md', '--- a/README.md', '+++ b/README.md', '@@ -12,6 +12,8 @@',
      ' ## Install', '+', '+Clone first.', ' ',
      '-Run `npm instal` in the project folder, then `make verfy`.',
      '+Run `npm install` in the project folder, then `make verify`.', '',
    ].join('\n');
    const again = recording(parseMergeCheck(ok));
    open({ ...again.source, runDiff: async () => moved });
    panel = await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    diff = await within(panel).findByRole('region', { name: 'Diff of quick-worktree' });
    const old = await within(panel).findByRole('region', { name: 'Outdated comments' });
    expect(within(old).getByRole('heading').textContent).toBe('Outdated comments (1)');
    expect(old.textContent).toContain('README.md:14 say npm ci');
    // Under its line, never: line 16 has no draft; the bar sends only the one still shown.
    expect(within(diff).queryByText('say npm ci')).toBeNull();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Send 1 comment to build' }));
    await waitFor(() => expect(again.chats).toHaveLength(1));
    expect(again.chats[0][1].text).toBe('README.md:12: heading ok\n> ## Install');
  });

  it('Send anyway sends the outdated one alone, marked; Delete drops it', async () => {
    const first = recording(parseMergeCheck(ok));
    const one = open(first.source);
    const panel1 = await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    const diff1 = await within(panel1).findByRole('region', { name: 'Diff of quick-worktree' });
    fireEvent.click(await within(diff1).findByRole('button', { name: 'Comment on README.md:14' }));
    type(await box('README.md:14'), 'say npm ci');
    one.unmount();

    const gone = ['diff --git a/README.md b/README.md', '--- a/README.md', '+++ b/README.md', '@@ -1 +1 @@', '-a', '+b', ''].join('\n');
    const again = recording(parseMergeCheck(ok));
    const two = open({ ...again.source, runDiff: async () => gone });
    let old = await screen.findByRole('region', { name: 'Outdated comments' });
    expect(screen.queryByRole('button', { name: /^Send 1 comment/ })).toBeNull();
    fireEvent.click(within(old).getByRole('button', { name: 'Send anyway to build: README.md:14' }));
    await waitFor(() => expect(again.chats).toHaveLength(1));
    expect(again.chats[0][1].text).toBe('README.md:14 (outdated): say npm ci\n> Run `npm install` in the project folder, then `make verify`.');
    two.unmount();

    // A fresh draft made outdated, then deleted.
    window.localStorage.clear();
    const third = open(recording(parseMergeCheck(ok)).source);
    const panel3 = await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    fireEvent.click(await within(panel3).findByRole('button', { name: 'Comment on README.md:14' }));
    type(await box('README.md:14'), 'drop me');
    third.unmount();
    open({ ...recording(parseMergeCheck(ok)).source, runDiff: async () => gone });
    old = await screen.findByRole('region', { name: 'Outdated comments' });
    fireEvent.click(within(old).getByRole('button', { name: 'Delete comment on README.md:14' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Outdated comments' })).toBeNull());
  });

  it('Merge with comments waiting asks once: Cancel keeps them; "Merge and drop" merges and drops them', async () => {
    const { source, chats } = recording(parseMergeCheck(ok));
    open(source);
    const panel = await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Comment on README.md:14' }));
    type(await box('README.md:14'), 'later');
    fireEvent.click(await within(panel).findByRole('button', { name: 'Merge into main' }));
    let ask = within(panel).getByRole('group', { name: 'Merge and drop the comments?' });
    expect(ask.textContent).toContain('Merge and drop 1 comment?');
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(within(panel).getByRole('button', { name: 'Send 1 comment to build' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Merge into main' }));
    ask = within(panel).getByRole('group', { name: 'Merge and drop the comments?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Merge and drop' }));
    await within(panel).findByText(/Merged into main as/);
    await waitFor(() => expect(drafts()).toBe(''));
    expect(within(panel).queryByText('later')).toBeNull();
    expect(chats).toEqual([]);
  });

  it('merged elsewhere with drafts left: they can be read and deleted, not sent, edited or added to', async () => {
    const first = recording(parseMergeCheck(ok));
    const one = open(first.source);
    const p1 = await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    fireEvent.click(await within(p1).findByRole('button', { name: 'Comment on README.md:14' }));
    type(await box('README.md:14'), 'left over');
    one.unmount();

    const again = recording(parseMergeCheck(ok));
    const loadRun: Source['loadRun'] = async (id) => {
      const r = await again.source.loadRun(id);
      if (id !== 'quick-worktree') return r;
      const n = r.events.length;
      return {
        ...r,
        events: [
          ...r.events,
          ev({ seq: n + 1, type: 'worktree-merged', into: 'main', onto: 'd41f0c3a', commit: 'b40a1c2d3e4f' }),
          ev({ seq: n + 2, type: 'worktree-removed' }),
        ],
      };
    };
    open({ ...again.source, loadRun, follow: () => () => {} });
    const header = await waitFor(() => {
      const h = document.querySelector<HTMLElement>('main > header');
      if (!h) throw new Error('no header');
      return h;
    });
    const resultButton = within(header).queryByRole('button', { name: /result/ });
    if (resultButton) fireEvent.click(resultButton);
    const panel = await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    const comments = await within(panel).findByRole('group', { name: 'Comments' });
    expect(comments.textContent).toContain('This result was merged, so no stage can be continued: the comments reach no agent.');
    expect((within(comments).getByRole('button', { name: 'Send 1 comment to build' }) as HTMLButtonElement).disabled).toBe(true);
    const diff = within(panel).getByRole('region', { name: 'Diff of quick-worktree' });
    expect(await within(diff).findByText('left over')).toBeTruthy();
    expect(within(diff).queryByRole('button', { name: /^Edit comment/ })).toBeNull();
    expect(within(diff).queryByRole('button', { name: /^Comment on/ })).toBeNull();
    fireEvent.click(within(diff).getByRole('button', { name: 'Delete comment on README.md:14' }));
    await waitFor(() => expect(drafts()).toBe(''));
    expect(again.chats).toEqual([]);
  });

  it('a stage of a merged run: its drafts stay, Send is off and says the worktree is gone', async () => {
    const { source, chats } = recording(parseMergeCheck(ok));
    open(source);
    fireEvent.click(await screen.findByText('stage build'));
    const talk = await screen.findByRole('region', { name: 'Conversation' });
    fireEvent.click(within(talk).getByRole('button', { name: 'Changes' }));
    fireEvent.click(await within(talk).findByRole('button', { name: 'Comment on README.md:14' }));
    type(await box('README.md:14'), 'one more thing');
    expect(pending(1)).toBeTruthy();
    expect((await composerSend()).disabled).toBe(false);
    // Merge from the result panel, then back to build.
    const header = document.querySelector<HTMLElement>('main > header')!;
    fireEvent.click(within(header).getByRole('button', { name: 'waiting for you · result to merge' }));
    // The result panel has no drafts of its own: Merge asks nothing.
    fireEvent.click(await screen.findByRole('button', { name: 'Merge into main' }));
    await screen.findByText(/Merged into main as/);
    fireEvent.click(await screen.findByText('stage build'));
    const talk2 = await screen.findByRole('region', { name: 'Conversation' });
    expect(await within(talk2).findByText("1 comment not sent. The worktree of this run is gone: it was merged. Claude can't get these comments.")).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Message' })).toBeNull();
    fireEvent.click(within(talk2).getByRole('button', { name: 'Changes' }));
    expect(await within(talk2).findByText('one more thing')).toBeTruthy();
    expect(within(talk2).queryByRole('button', { name: /^Edit comment/ })).toBeNull();
    expect(chats).toEqual([]);
  });
});

describe('diffs that span two repositories (ADR-020): each path carries its project, as `project/agent` does', () => {
  const SHOP = '-Users-you-dev-shop';
  const CHAT = '2026-11-27-solo-add-the-discount-field';
  const RUN = '2026-11-27-fullstack-discount';
  /** The recorded server with shop's E5 and E16 noted; `shop` changes its source. */
  function spied(shopOf: (s: Source) => Partial<Source> = () => ({})) {
    const real = fixtureServer();
    const shop = real.runs(SHOP);
    const answers: AnswerBody[] = [];
    const chats: [string, ChatBody][] = [];
    const source: Source = {
      ...shop,
      answer: async (id, body) => {
        answers.push(body);
        await shop.answer(id, body);
      },
      chat: async (id, block, body) => {
        chats.push([block, body]);
        await shop.chat(id, block, body);
      },
      ...shopOf(shop),
    };
    const server: Server = { ...real, runs: (id) => (id === SHOP ? source : real.runs(id)) };
    return { server, answers, chats };
  }
  const openServer = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} />);

  it('a chat in two repos: a comment in shop-web reads shop-web/src/Cart.tsx:11, one in home shop/…', async () => {
    window.history.replaceState(null, '', `/?project=${SHOP}&run=${CHAT}`);
    const { server, answers } = spied();
    openServer(server);
    const turn = (await screen.findByText(/^Turn 1/)).closest('li')!;
    fireEvent.click(within(turn).getByRole('button', { name: 'Changes in shop-web' }));
    fireEvent.click(await within(turn).findByRole('button', { name: 'Comment on shop-web/src/Cart.tsx:11' }));
    type(await box('shop-web/src/Cart.tsx:11'), 'format the cents');
    fireEvent.click(within(turn).getByRole('button', { name: 'Changes in shop' }));
    fireEvent.click(await within(turn).findByRole('button', { name: 'Comment on shop/src/main/kotlin/Order.kt:5' }));
    type(await box('shop/src/main/kotlin/Order.kt:5'), 'cents, not BigDecimal');
    fireEvent.click(await composerSend());
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0].text).toBe([
      'shop-web/src/Cart.tsx:11: format the cents',
      '>       <p>Discount {order.discount}</p>',
      '',
      'shop/src/main/kotlin/Order.kt:5: cents, not BigDecimal',
      '>     val discount: BigDecimal = BigDecimal.ZERO,',
    ].join('\n'));
  });

  it('the result in two repositories: each section\'s comments carry its handle', async () => {
    window.history.replaceState(null, '', `/?project=${SHOP}&run=${RUN}`);
    const { server, chats } = spied();
    openServer(server);
    const panel = await screen.findByRole('complementary', { name: `Result of ${RUN}` });
    const web = await within(panel).findByRole('region', { name: `Diff of ${RUN} in shop-web` });
    fireEvent.click(await within(web).findByRole('button', { name: 'Comment on shop-web/src/Cart.tsx:20' }));
    type(await box('shop-web/src/Cart.tsx:20'), 'a class per state');
    const home = within(panel).getByRole('region', { name: `Diff of ${RUN} in shop` });
    expect(await within(home).findByRole('button', { name: 'Comment on shop/src/order.ts:7' })).toBeTruthy();
    // Two stages: each file has its dropdown.
    expect(within(web).getByRole('combobox', { name: 'Comments on src/Cart.tsx go to' })).toBeTruthy();
    const webSection = within(panel).getByRole('region', { name: 'Result in shop-web' });
    const send = await within(webSection).findByRole('button', { name: /^Send 1 comment to / });
    fireEvent.click(send);
    await waitFor(() => expect(chats).toHaveLength(1));
    expect(chats[0][1].text).toBe('shop-web/src/Cart.tsx:20: a class per state\n>         <p className="discount">Discount: {formatCents(order.discount)}</p>');
  });

  it('a gate over diffs of two repositories: each comment names its repository; Reject\'s message says it', async () => {
    window.history.replaceState(null, '', `/?project=${SHOP}&run=${RUN}`);
    const gate: Block = {
      id: 'approve', kind: 'gate', name: 'approve', line: 8, optional: false, message: 'Ship both?', when: null,
      inputs: [{ ref: 'build', result: 'diff', maybe: false }, { ref: 'ui', result: 'diff', maybe: false }],
    };
    const { server } = spied((shop) => ({
      loadRun: async (id) => {
        const r = await shop.loadRun(id);
        if (id !== RUN || !r.graph) return r;
        const events = [
          ...r.events.filter((e) => e.seq <= 7),
          ev({ seq: 8, type: 'block-started', block: 'approve', exec: 1 }),
          ev({ seq: 9, type: 'block-waiting', block: 'approve', exec: 1, reason: 'gate', choices: ['approve', 'reject'], message: 'Ship both?' }),
        ];
        return { ...r, state: 'waiting', graph: { ...r.graph, blocks: [...r.graph.blocks, gate] }, events };
      },
      follow: () => () => {},
    }));
    openServer(server);
    const panel = await screen.findByRole('complementary', { name: /approve/ });
    const ui = await within(panel).findByRole('region', { name: 'Diff of ui · shop-web' });
    fireEvent.click(await within(ui).findByRole('button', { name: 'Comment on shop-web/src/Cart.tsx:19' }));
    type(await box('shop-web/src/Cart.tsx:19'), 'why the guard?');
    const build = within(panel).getByRole('region', { name: 'Diff of build' });
    expect(await within(build).findByRole('button', { name: 'Comment on shop/src/order.ts:6' })).toBeTruthy();
    fireEvent.click(within(await bar()).getByRole('button', { name: 'Add 1 comment to Reject' }));
    const message = await within(panel).findByRole<HTMLTextAreaElement>('textbox', { name: 'Reject message' });
    expect(message.value).toBe('shop-web/src/Cart.tsx:19: why the guard?\n>       {order.discount > 0 && (');
  });

  it('a diff from one repository stays unprefixed', async () => {
    window.history.replaceState(null, '', '/?run=quick-worktree');
    open(recording(parseMergeCheck(ok)).source);
    const panel = await screen.findByRole('complementary', { name: 'Result of quick-worktree' });
    expect(await within(panel).findByRole('button', { name: 'Comment on README.md:14' })).toBeTruthy();
  });
});

