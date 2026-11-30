// Scrolling inside the chat's panel only (ChatView): a card to the middle, an open question just into view.
import { describe, expect, it } from 'vitest';
import { bringIn, centreIn } from './ChatView';

/** A box at `top`..`bottom` on screen, scrolled to `scrollTop`; scrollTo records where it was asked to go. */
function box(top: number, bottom: number, scrollTop = 0) {
  const asked: number[] = [];
  const el = {
    scrollTop, clientHeight: bottom - top,
    getBoundingClientRect: () => ({ top, bottom }),
    scrollTo: ({ top: to }: { top: number }) => asked.push(to),
  };
  return { el: el as unknown as HTMLElement, asked };
}
const item = (top: number, bottom: number) => ({ offsetHeight: bottom - top, getBoundingClientRect: () => ({ top, bottom }) }) as unknown as HTMLElement;

describe('bringIn: an open question into view, the panel only', () => {
  it('below the fold: scrolled just enough for its bottom to show', () => {
    const b = box(250, 900, 300);
    bringIn(b.el, item(800, 1000));
    expect(b.asked).toEqual([400]);
  });
  it("above: its top at the panel's top; taller than the panel: its top too", () => {
    const above = box(250, 900, 300);
    bringIn(above.el, item(100, 200));
    expect(above.asked).toEqual([150]);
    const tall = box(250, 900, 300);
    bringIn(tall.el, item(800, 1600));
    expect(tall.asked).toEqual([850]);
  });
  it('already in view: nothing moves', () => {
    const b = box(250, 900, 300);
    bringIn(b.el, item(300, 600));
    expect(b.asked).toEqual([]);
  });
});

describe('centreIn: a card to the middle of the panel', () => {
  it("scrolls the panel, by the card's place in it", () => {
    const b = box(100, 700, 50);
    centreIn(b.el, item(900, 1000));
    expect(b.asked).toEqual([50 + 800 - (600 - 100) / 2]);
  });
});
