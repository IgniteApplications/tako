import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { Canvas } from './Canvas';
import { cardText } from './card';
import { fold } from './fold';
import { recorded } from './fixtures.test-util';

vi.mock('./card', async (load) => {
  const card = await load<typeof import('./card')>();
  return { ...card, cardText: vi.fn(card.cardText) };
});

const bugfix = recorded('bugfix-tkt-1234');

describe('Canvas clock', () => {
  afterEach(() => vi.useRealTimers());

  it('a tick redraws only the running card, and its time goes on', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(Date.parse('2026-11-25T09:31:05+01:00'));
    const run = fold(bugfix.graph, bugfix.events.filter((e) => e.seq <= 13)); // fix is running
    render(<Canvas graph={bugfix.graph} run={run} values={new Map()} selectedId={null} onSelect={() => {}} />);
    const fix = () => document.querySelector('.react-flow__node[data-id="fix"]')?.textContent;
    expect(fix()).toContain('2m 13s');

    vi.mocked(cardText).mockClear();
    act(() => vi.advanceTimersByTime(1000));
    expect(fix()).toContain('2m 14s');
    expect(vi.mocked(cardText).mock.calls.map(([view]) => view.status)).toEqual(['running']);
  });
});
