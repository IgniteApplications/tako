// A diff opened from a Files "changed by" line scrolls to the file (api.md §49.8).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { DiffText } from './DiffText';

const DIFF = [
  'diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1 +1 @@', '-a', '+b',
  'diff --git a/src/b.ts b/src/b.ts', '--- a/src/b.ts', '+++ b/src/b.ts', '@@ -1 +1 @@', '-c', '+d',
].join('\n');

const had = Element.prototype.scrollIntoView;
afterEach(() => {
  Element.prototype.scrollIntoView = had;
});

describe('DiffText scrollTo', () => {
  it('scrolls to the named file\'s first line; a file not in the diff scrolls to the diff', () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this);
    });
    const { container, rerender } = render(<DiffText text={DIFF} scrollTo={{ path: 'src/b.ts', at: 1 }} />);
    expect(scrolled.at(-1)?.getAttribute('data-file')).toBe('src/b.ts');
    expect(container.querySelectorAll('[data-file]')).toHaveLength(2);
    rerender(<DiffText text={DIFF} scrollTo={{ path: 'notes.md', at: 2 }} />);
    expect(scrolled.at(-1)?.hasAttribute('data-diff')).toBe(true);
  });
});
