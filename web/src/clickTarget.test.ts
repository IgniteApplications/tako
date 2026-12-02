// Where a click on a snippet inserts (api.md §39.4): the last box used while it shows; before any, the chat's box in
// view, then New run's Task.
import { describe, expect, it } from 'vitest';
import { clickTarget, type BoxPlace, type SnippetBox } from './useSnippetPicker';

const box = (shown = true): SnippetBox => ({ insert: () => {}, shown: () => shown });
const hub = (last: SnippetBox | null, boxes: [SnippetBox, BoxPlace][]) => ({ last: { current: last }, boxes: { current: new Map(boxes) } });

describe('clickTarget', () => {
  const chat = box();
  const task = box();
  it('the last box used, while it shows', () => {
    expect(clickTarget(hub(task, [[chat, 'chat'], [task, 'task']]))).toBe(task);
  });
  it('none used yet: the chat box first, then the Task', () => {
    expect(clickTarget(hub(null, [[task, 'task'], [chat, 'chat']]))).toBe(chat);
    expect(clickTarget(hub(null, [[task, 'task']]))).toBe(task);
  });
  it('a box put away (hidden) is skipped, the last one too', () => {
    const hidden = box(false);
    expect(clickTarget(hub(hidden, [[hidden, 'chat'], [task, 'task']]))).toBe(task);
    expect(clickTarget(hub(null, []))).toBeNull();
  });
});
