// The box a click on a snippet inserts into (api.md §39.4): kept while the page redraws, forgotten once it unmounts.
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { fixtureServer } from './fixtureSource';
import { SnippetsContext, useSnippetPicker, type SnippetBox, type SnippetHub } from './useSnippetPicker';

function Box() {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const p = useSnippetPicker({ ref, value: text, setValue: setText, project: null });
  return <textarea ref={ref} aria-label="Box" value={text} onChange={(ev) => setText(ev.target.value)} {...p.boxProps} />;
}

const hubOf = (last: { current: SnippetBox | null }): SnippetHub => ({
  api: fixtureServer().snippets, project: null, run: null, projectName: (id) => id, last, boxes: { current: new Map() }, saved: () => {},
});

describe('useSnippetPicker: the last box used', () => {
  it('stays the target when the hub is a new object (the page redrew), and is forgotten once unmounted', () => {
    const last: { current: SnippetBox | null } = { current: null };
    const page = (hub: SnippetHub, shown = true) => <SnippetsContext.Provider value={hub}>{shown && <Box />}</SnippetsContext.Provider>;
    const { rerender } = render(page(hubOf(last)));
    fireEvent.focus(screen.getByRole('textbox', { name: 'Box' }));
    expect(last.current).not.toBeNull();
    rerender(page(hubOf(last)));
    expect(last.current).not.toBeNull();
    rerender(page(hubOf(last), false));
    expect(last.current).toBeNull();
  });
});
