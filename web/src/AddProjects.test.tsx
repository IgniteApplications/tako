// "Add projects" (api.md §35.4) on its own: the path field's E56 timing and what its keys send.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { AddProjects, COMPLETION_MS } from './AddProjects';
import type { Folder, FolderQuery, Folders } from './contract';
import { Refused } from './data';

const DEV = '/Users/you/dev';
const repo = (name: string): Folder => ({ name, path: `${DEV}/${name}`, git: true, listed: null });

/** E56 whose answers come when the test says, one per call. */
function heldFolders() {
  const calls: { query: FolderQuery; answer: (folders: Folder[]) => void }[] = [];
  const folders = vi.fn((query: FolderQuery) => new Promise<Folders>((resolve) => {
    calls.push({ query, answer: (f) => resolve({ path: DEV, more: false, folders: f }) });
  }));
  return { calls, folders };
}

const field = () => screen.getByRole<HTMLInputElement>('combobox', { name: 'Add project by path' });
const options = () => within(screen.getByRole('listbox', { name: 'Folders' })).getAllByRole('option').map((o) => o.textContent);
const typeIn = (value: string) => fireEvent.change(field(), { target: { value } });
const wait = (ms: number) => act(async () => {
  await vi.advanceTimersByTimeAsync(ms);
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('completion (api.md §35.4)', () => {
  it('typed fast, E56 is asked once, 150 ms after the last key', async () => {
    const { calls, folders } = heldFolders();
    render(<AddProjects projects={[]} next={null} folders={folders} onAdd={vi.fn()} />);
    typeIn('~/dev/s');
    await wait(COMPLETION_MS - 1);
    typeIn('~/dev/sh');
    await wait(COMPLETION_MS - 1);
    typeIn('~/dev/sho');
    expect(folders).not.toHaveBeenCalled();
    await wait(COMPLETION_MS);
    expect(calls.map((c) => c.query)).toEqual([{ path: '~/dev', prefix: 'sho' }]);
  });

  it('an older answer coming late does not replace the newer one', async () => {
    const { calls, folders } = heldFolders();
    render(<AddProjects projects={[]} next={null} folders={folders} onAdd={vi.fn()} />);
    typeIn('~/dev/sh');
    await wait(COMPLETION_MS);
    typeIn('~/dev/s');
    await wait(COMPLETION_MS);
    expect(calls.map((c) => c.query.prefix)).toEqual(['sh', 's']);
    await act(async () => calls[1].answer([repo('search'), repo('shop')]));
    await act(async () => calls[0].answer([repo('shop')]));
    expect(options()).toEqual(['search repo', 'shop repo']);
  });
});

describe('keys (api.md §35.4)', () => {
  it('Enter twice on a repo sends one E14; an input method\'s Enter sends none', async () => {
    const { calls, folders } = heldFolders();
    let added: () => void = () => {};
    const onAdd = vi.fn(() => new Promise<void>((resolve) => {
      added = resolve;
    }));
    render(<AddProjects projects={[]} next={null} folders={folders} onAdd={onAdd} />);
    typeIn('~/dev/ショップ');
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    expect(onAdd).not.toHaveBeenCalled();
    typeIn('~/dev/sh');
    await wait(COMPLETION_MS);
    await act(async () => calls[0].answer([repo('shop')]));
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    fireEvent.keyDown(field(), { key: 'Enter' });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onAdd.mock.calls).toEqual([[[`${DEV}/shop`], 'path']]);
    await act(async () => added());
  });

  it('refused, the typed path stays and the server\'s words show under it', async () => {
    const words = '/Users/you/dev/My Repo is not a git repository (it has no .git folder).';
    const onAdd = vi.fn(() => Promise.reject(new Refused(400, words)));
    render(<AddProjects projects={[]} next={null} folders={heldFolders().folders} onAdd={onAdd} />);
    typeIn('~/dev/My Repo/ ');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onAdd.mock.calls).toEqual([[['~/dev/My Repo/'], 'path']]);
    await act(async () => {});
    expect(screen.getByRole('alert').textContent).toBe(words);
    expect(field().value).toBe('~/dev/My Repo/ ');
  });
});
