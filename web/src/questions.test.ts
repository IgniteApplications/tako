import { describe, expect, it } from 'vitest';
import type { Question } from './contract';
import { NOTHING, answerOf, answersOf, toggle, typeOther } from './questions';
import { parseQuestions } from './parse';
import { ev } from './fixtures.test-util';

const one: Question = {
  question: 'Which agent set should I write?', header: 'Agents', multiSelect: false,
  options: [{ label: 'Full set', description: 'Eight agents' }, { label: 'Minimal', description: 'Builder and QA' }],
};
const many: Question = {
  question: 'Which endpoints?', header: 'Endpoints', multiSelect: true,
  options: [{ label: 'POST /login', description: '' }, { label: 'GET /session', description: '' }, { label: 'a, b', description: '' }],
};

describe('answers (api.md §10.7)', () => {
  it('one answer: the label; Other: the typed text as is; nothing or blank Other: left out', () => {
    expect(answerOf(one, toggle(one, NOTHING, 'Minimal'))).toBe('Minimal');
    expect(answerOf(one, typeOther(one, toggle(one, NOTHING, 'Minimal'), ' Two agents '))).toBe(' Two agents ');
    expect(answerOf(one, NOTHING)).toBeNull();
    expect(answerOf(one, toggle(one, NOTHING, null))).toBeNull();
  });

  it('a radio replaces: picking an option after Other drops Other', () => {
    const other = typeOther(one, NOTHING, 'Mine');
    expect(toggle(one, other, 'Full set')).toEqual({ chosen: ['Full set'], other: null });
  });

  it('several: the labels in option order joined by ", ", Other last; a list when a label holds ", "', () => {
    let p = toggle(many, NOTHING, 'GET /session');
    p = toggle(many, p, 'POST /login');
    expect(answerOf(many, p)).toBe('POST /login, GET /session');
    expect(answerOf(many, typeOther(many, p, 'PUT /me'))).toBe('POST /login, GET /session, PUT /me');
    expect(answerOf(many, toggle(many, p, 'a, b'))).toEqual(['POST /login', 'GET /session', 'a, b']);
    expect(answerOf(many, toggle(many, toggle(many, p, 'GET /session'), 'POST /login'))).toBeNull();
  });

  it('keyed by the question text; a question left out is not sent', () => {
    expect(answersOf([one, many], [toggle(one, NOTHING, 'Full set'), NOTHING])).toEqual({ 'Which agent set should I write?': 'Full set' });
  });
});

describe('parseQuestions', () => {
  it('reads the input of an AskUserQuestion wait; header and description may be absent', () => {
    expect(parseQuestions({ questions: [{ question: 'Q?', options: [{ label: 'A' }] }] }))
      .toEqual([{ question: 'Q?', header: '', multiSelect: false, options: [{ label: 'A', description: '' }] }]);
  });

  it('null when the input breaks the form: the wait is then shown as any tool request', () => {
    expect(parseQuestions({ questions: [{ question: 'Q?' }] })).toBeNull();
    expect(parseQuestions({})).toBeNull();
    expect(parseQuestions(undefined)).toBeNull();
  });

  it('human-answered carries answers as sent: texts or lists', () => {
    const e = ev({ seq: 4, type: 'human-answered', block: 'work', waiting: 3, choice: 'allow', answers: { 'Q?': 'A', 'R?': ['x, y', 'z'] } });
    expect(e.type === 'human-answered' && e.answers).toEqual({ 'Q?': 'A', 'R?': ['x, y', 'z'] });
    expect(() => ev({ seq: 4, type: 'human-answered', block: 'work', waiting: 3, choice: 'allow', answers: { 'Q?': 1 } })).toThrow();
  });
});
