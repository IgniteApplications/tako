// The editor's chunk is loaded with import() (api.md §16.4a); when it cannot be, the panel says so instead of staying blank.
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TextEditor } from './TextEditor';

vi.mock('./takoEditor', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

describe('TextEditor', () => {
  it('names the error when CodeMirror cannot be loaded, and saves nothing', async () => {
    const save = vi.fn();
    const file = {
      name: 'p', file: '.tako/p.tako', source: 'repository' as const, editable: true, version: 'v1', text: 'pipeline p() {\n}\n',
      graph: null, problems: [],
    };
    render(<TextEditor file={file} save={save} onStale={() => {}} onState={() => {}} />);
    // Vitest wraps the mock's error in its own words; the browser's are shown as they come.
    expect((await screen.findByRole('alert')).textContent).not.toBe('');
    expect(screen.queryByText('Saving…')).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });
});
