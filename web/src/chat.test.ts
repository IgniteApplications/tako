import { describe, expect, it } from 'vitest';
import { chatOf, stageMode, toolAbout, type ChatItem } from './chat';
import type { LiveMessage } from './contract';
import { parseEvent, parseRecordedLive } from './parse';
import { ev, recorded } from './fixtures.test-util';

const live = import.meta.glob('../fixtures/solo-chat/blocks/*.jsonl', { query: '?raw', import: 'default', eager: true });
const messages: LiveMessage[] = String(live['../fixtures/solo-chat/blocks/work.1.live.jsonl'])
  .split('\n').filter((l) => l.trim()).map((l) => parseRecordedLive(JSON.parse(l)));
const solo = recorded('solo-chat');
const TASK = 'Why does login fail? See the screenshot.';

const shape = (items: ChatItem[]) => items.map((i) => {
  switch (i.kind) {
    case 'you': return `you: ${i.text ?? ''}${i.attachments.length ? ` [${i.attachments.join(', ')}]` : ''}`;
    case 'claude': return `claude${i.draft ? ' (draft)' : ''}: ${i.text.split('\n')[0]}`;
    case 'tool': return `tool ${i.tool} ${i.about ?? ''}${i.ask ? ` asked:${i.ask.answer?.choice ?? 'open'}` : ''}`;
    case 'turn-end': return `turn ${i.turn} ends · $${i.cost}`;
    case 'note': return `note: ${i.text}`;
    case 'done': return `done ${i.verdict ?? ''}`;
  }
});

describe('chatOf: the solo-chat recording', () => {
  it('your messages from the events, Claude\'s from E12 by turn, each prompt on its tool line, each turn\'s end', () => {
    const chat = chatOf(solo.events, 'work', 1, messages, TASK);
    expect(shape(chat.items)).toEqual([
      `you: ${TASK} [1-login-error.png]`,
      'claude: Looking at the screenshot: the login form says "Session expired" right after sign-in. Let me look at the session code.',
      'tool Read src/auth/session.ts',
      'tool Grep maxAge',
      'claude: **Cause** — `createSession` sets `maxAge` in seconds, but the cookie library expects milliseconds, so the cookie expires a thousand times too soon.',
      'turn 1 ends · $0.042',
      'you: Fix it and run the tests.',
      "claude: Changing the cookie's `maxAge` to milliseconds.",
      'tool Edit src/auth/session.ts',
      'tool Bash npm test -- login asked:allow',
      'claude: All 12 login tests pass. The session cookie now lives for 8 hours, as `SESSION_SECONDS` says.',
      'turn 2 ends · $0.118',
    ]);
    expect(chat.mode).toBe('acceptEdits');
    expect(chat.turn).toBe(2);
    // Turn 2 began with the answer, not with the later "allow" (which goes on within the turn).
    expect(chat.since).toBe(solo.events.find((e) => e.seq === 5)?.time);
    expect(chatOf(solo.events.filter((e) => e.type !== 'block-continued'), 'work', 1, [], TASK).since)
      .toBe(solo.events.find((e) => e.type === 'block-started')?.time);
  });

  it('deltas build a draft that the next full message replaces', () => {
    const upToDelta = messages.filter((m) => m.id <= 20);
    const items = chatOf(solo.events.filter((e) => e.seq <= 2), 'work', 1, upToDelta, TASK).items;
    expect(shape(items).at(-1)).toBe('claude (draft): **Cause** — `createSession` sets ');
    const later = chatOf(solo.events.filter((e) => e.seq <= 2), 'work', 1, messages.filter((m) => m.id <= 38), TASK).items;
    expect(later.some((i) => i.kind === 'claude' && i.draft)).toBe(false);
  });

  it('an open tool request without its line yet comes last in the turn, open', () => {
    const items = chatOf(solo.events.filter((e) => e.seq <= 6), 'work', 1, messages.filter((m) => m.id <= 44), TASK).items;
    expect(shape(items).at(-1)).toBe('tool Bash npm test -- login asked:open');
  });

  it('two prompts in one turn: the answered one stays on its line; the next, arriving mid-stream, keeps its key when its line comes', () => {
    const events = [
      ...solo.events.filter((e) => e.seq <= 8),
      ev({ seq: 9, type: 'block-waiting', block: 'work', exec: 1, reason: 'tool', tool: 'Bash', input: { command: 'npm test -- logout' }, choices: ['allow', 'always', 'deny'] }),
    ];
    const upTo47 = messages.filter((m) => m.id <= 47);
    const before = chatOf(events, 'work', 1, [...upTo47, { id: 48, turn: 2, delta: 'Now the logout' }], TASK).items;
    expect(shape(before).slice(-4)).toEqual([
      'tool Edit src/auth/session.ts', 'tool Bash npm test -- login asked:allow', 'claude (draft): Now the logout', 'tool Bash npm test -- logout asked:open',
    ]);
    const open = before.at(-1)!;
    const after = chatOf(events, 'work', 1, [...upTo47, { id: 49, turn: 2, parts: [{ text: 'Now the logout.' }, { tool: 'Bash', about: 'npm test -- logout' }] }], TASK).items;
    expect(shape(after).slice(-2)).toEqual(['claude: Now the logout.', 'tool Bash npm test -- logout asked:open']);
    expect(after.at(-1)!.key).toBe(open.key);
  });

  it('Stop and Done show as their own lines', () => {
    const events = [
      ...solo.events,
      ev({ seq: 10, type: 'human-answered', block: 'work', exec: 1, waiting: 9, choice: 'answer', text: 'And the logout?' }),
      ev({ seq: 11, type: 'block-continued', block: 'work', exec: 1, reason: 'answer', message: 'And the logout?', turn: 3, stream: 61 }),
      ev({ seq: 12, type: 'block-interrupted', block: 'work', exec: 1 }),
      ev({ seq: 13, type: 'block-waiting', block: 'work', exec: 1, reason: 'turn', turn: 3, choices: ['answer', 'accept'] }),
      ev({ seq: 14, type: 'block-finished', block: 'work', exec: 1, verdict: 'clean' }),
    ];
    expect(shape(chatOf(events, 'work', 1, messages, TASK).items).slice(-4))
      .toEqual(['you: And the logout?', 'note: You stopped Claude.', 'turn 3 ends · $null', 'done clean']);
  });

  it('a stage that is no chat: one turn, its live text without turn numbers, its task only when given', () => {
    const items = chatOf(
      [ev({ seq: 1, type: 'block-started', block: 'build', exec: 1 }), ev({ seq: 2, type: 'block-finished', block: 'build', exec: 1 })],
      'build', 1, [{ id: 3, parts: [{ text: 'Fixed the typo.' }] }], null,
    ).items;
    expect(shape(items)).toEqual(['you: ', 'claude: Fixed the typo.', 'done ']);
  });

  it('names a tool request as E12 names its tool', () => {
    expect(toolAbout('Bash', { command: 'x'.repeat(200) })).toHaveLength(120);
    expect(toolAbout('Edit', { file_path: 'a.ts' })).toBe('a.ts');
    expect(toolAbout('ExitPlanMode', { plan: 'p' })).toBeNull();
  });
});

describe('stageMode: the mode a stage is continued in from outside its chat (E16)', () => {
  const at = (o: object, i: number) => parseEvent({ seq: i + 1, time: '2026-11-29T10:00:00+01:00', ...o });
  it('its last execution\'s last mode, as "Continue as chat" reads it; manual when it never had one', () => {
    const events = [
      { type: 'block-started', block: 'fix', exec: 1, mode: 'plan' },
      { type: 'block-finished', block: 'fix', exec: 1 },
      { type: 'block-started', block: 'fix', exec: 2, mode: 'manual' },
      { type: 'block-continued', block: 'fix', exec: 2, reason: 'chat', mode: 'acceptEdits' },
      { type: 'block-finished', block: 'fix', exec: 2 },
      { type: 'block-started', block: 'build', exec: 1, mode: 'plan' },
      { type: 'block-finished', block: 'build', exec: 1 },
      { type: 'block-started', block: 'build', exec: 2 },
    ].map(at);
    expect(stageMode(events, 'fix')).toBe('acceptEdits');
    expect(stageMode(events, 'build')).toBe('manual'); // a new execution starts afresh
    expect(stageMode(events, 'review')).toBe('manual');
  });
});


describe('a nested call\'s card (api.md §34.3)', () => {
  it('sits under its caller\'s card in stream order, never after Claude\'s last message', async () => {
    const { default: text } = await import('../fixtures/solo-flow/blocks/work.1.live.jsonl?raw');
    const lines = text.split('\n').filter((l) => l.trim()).map((l) => parseRecordedLive(JSON.parse(l)));
    const flow = recorded('solo-flow');
    const order = chatOf(flow.events, 'work', 1, lines, null).items
      .flatMap((i) => (i.kind === 'subagent' ? [i.card.agent ?? ''] : i.kind === 'claude' ? ['Claude'] : []));
    expect(order.slice(-8)).toEqual([
      'Claude', 'react-engineer', 'explorer', 'frontend-qa', 'Claude', 'react-engineer', 'frontend-qa', 'Claude',
    ]);
  });
});
