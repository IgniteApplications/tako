// The Files tab (api.md §49.8), on the recorded answers of web/fixtures/files/ (§49.9).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { App } from './App';
import type { TakoEvent } from './contract';
import { Refused, type FilesApi, type Source } from './data';
import { FilesPanel, type FilesView } from './FilesPanel';
import { markedLine } from './fileEditor';
import { filesRecording, fixtureFiles, type FilesFixture } from './fixtureFiles';
import { fixtureServer } from './fixtureSource';
import { ev, pipelinesOf } from './fixtures.test-util';
import { fixtureGit } from './fixtureGit';
import { recording } from './gitFixtures.test-util';

const P = '-Users-you-dev-shop';
const RUN = '2026-12-10-feature-cart';

function files(which: FilesFixture = 'worktree'): FilesApi {
  return fixtureFiles(filesRecording, () => Promise.resolve(which));
}

/** A tab shown again with the tree in view: a run's Files opened for the first time starts on Changed only. */
const TREE: FilesView = { other: null, changedOnly: false, open: [], file: null, q: '', caseSensitive: false };

function panel(api: FilesApi, more: Partial<Parameters<typeof FilesPanel>[0]> = {}) {
  const onOpenDiff = vi.fn();
  const onOpenMain = vi.fn();
  const onView = vi.fn();
  const r = render(
    <FilesPanel
      api={api} project={P} run={RUN} label="feature-cart" pollMs={60_000} searchMs={10} onOpenDiff={onOpenDiff} onOpenMain={onOpenMain}
      mainHref="?project=p&files=1" view={TREE} onView={onView} {...more}
    />,
  );
  return { onOpenDiff, onOpenMain, onView, unmount: r.unmount, region: () => screen.findByRole('region', { name: 'Files · feature-cart' }) };
}
const item = (name: RegExp | string) => screen.findByRole('treeitem', { name });
const fileRegion = (path: string) => screen.findByRole('region', { name: `File ${path}` });
/** The viewer's CodeMirror, once loaded. */
async function viewer(path: string): Promise<EditorView> {
  const host = await within(await fileRegion(path)).findByTestId('file-text');
  return waitFor(() => {
    const content = host.querySelector<HTMLElement>('.cm-content');
    const view = content ? EditorView.findFromDOM(content) : null;
    if (!view || view.state.doc.length === 0) throw new Error('not loaded');
    return view;
  });
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('one click opens Files (api.md §49.8)', () => {
  it('from the run header\'s row 2, after To-dos: the run\'s main folder for a chat', async () => {
    window.history.replaceState(null, '', '/?run=solo-chat');
    const app = render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    const head = (await screen.findAllByRole('banner'))[0];
    const settings = await waitFor(() => {
      const row = head.querySelector<HTMLElement>('[data-head-row="settings"]');
      if (!row || !within(row).queryByRole('button', { name: 'Files' })) throw new Error('no Files yet');
      return row;
    });
    const buttons = within(settings).getAllByRole('button');
    const at = buttons.findIndex((b) => b.textContent === 'Files');
    expect(buttons[at - 1].textContent).toMatch(/to-do/i);
    fireEvent.click(buttons[at]);
    const tab = await screen.findByRole('tab', { selected: true });
    expect(tab.getAttribute('aria-label')).toMatch(/Files · /);
    // solo-chat works in the main folder and has changes: Changed only is on, each file with its "changed by".
    const changed = await screen.findByRole('list', { name: 'Changed files' });
    expect(screen.getByRole<HTMLInputElement>('switch', { name: /Changed only/ }).checked).toBe(true);
    expect(within(changed).getByRole('button', { name: "changed during Claude's turn 1" })).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: /Changed only/ }));
    expect((await item(/README\.md/)).textContent).toContain('M');
    expect(window.location.search).toContain('files=1');
    // A reload opens the same Files tab from the URL.
    const url = window.location.search;
    app.unmount();
    window.history.replaceState(null, '', `/${url}`);
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    expect(await screen.findByRole('region', { name: /^Files · / })).toBeTruthy();
    expect(within(await screen.findByRole('list', { name: 'Changed files' })).getByText('README.md')).toBeTruthy();
  });

  it('from a pipeline row\'s action line: the project\'s main folder, the same tab for every pipeline', async () => {
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    const group = await pipelinesOf('Tako');
    const buttons = await group.findAllByRole('button', { name: /^Files of / });
    fireEvent.click(buttons[0]);
    const region = await screen.findByRole('region', { name: /^Files · Tako/ });
    expect(await within(region).findByRole('treeitem', { name: /docs/ })).toBeTruthy();
    if (buttons.length > 1) {
      fireEvent.click(buttons[1]);
      await waitFor(() => expect(screen.getAllByRole('tab').filter((t) => /Files · /.test(t.getAttribute('aria-label') ?? ''))).toHaveLength(1));
    }
  });
});

describe('a "changed by" line opens that diff in the run (api.md §49.8)', () => {
  it('a chat turn\'s line opens the run at that block, the turn\'s Changes open', async () => {
    window.history.replaceState(null, '', '/?run=solo-chat');
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    const head = (await screen.findAllByRole('banner'))[0];
    fireEvent.click(await within(head).findByRole('button', { name: 'Files' }));
    const changed = await screen.findByRole('list', { name: 'Changed files' });
    fireEvent.click(within(changed).getByRole('button', { name: "changed during Claude's turn 2 (explore edited it)" }));
    const panel = await screen.findByRole('complementary', { name: 'Details of work' });
    const pressed = await waitFor(() => {
      const on = within(panel).getAllByRole('button', { name: 'Changes' }).filter((b) => b.getAttribute('aria-pressed') === 'true');
      if (on.length !== 1) throw new Error('no turn open');
      return on[0];
    });
    // Turn 2's line holds the pressed button, and its diff is shown.
    expect(pressed.closest('li')?.textContent).toMatch(/^Turn 2/);
    await waitFor(() => expect(panel.querySelector('[data-file="src/auth/session.ts"]')).not.toBeNull());
  });
});

describe('a Files tab shown again (api.md §49.8)', () => {
  it('keeps Changed only, the open folders, the open file at its line and the search', async () => {
    const first = panel(files());
    fireEvent.click(await item(/^src/));
    await item(/^cart\.ts/);
    const box = await screen.findByRole('searchbox', { name: 'Search files' });
    fireEvent.change(box, { target: { value: 'applyCoupon(total' } });
    const results = await screen.findByRole('region', { name: 'Search results' });
    fireEvent.click(within(results).getByRole('button', { name: /line 5/ }));
    const view = await viewer('src/cart.ts');
    fireEvent.scroll(view.scrollDOM);
    fireEvent.click(screen.getByRole('switch', { name: /Changed only/ }));
    first.unmount();
    const kept = first.onView.mock.calls.at(-1)?.[0] as FilesView;
    expect(kept).toEqual({
      other: null, changedOnly: true, open: ['src'], q: 'applyCoupon(total', caseSensitive: false,
      file: { path: 'src/cart.ts', at: { line: 5, from: expect.any(Number), to: expect.any(Number) }, top: expect.any(Number) },
    });

    const api = files();
    const list = vi.spyOn(api, 'list');
    panel(api, { view: kept });
    expect((await screen.findByRole<HTMLInputElement>('searchbox', { name: 'Search files' })).value).toBe('applyCoupon(total');
    expect(await screen.findByRole('region', { name: 'Search results' })).toBeTruthy();
    const again = await viewer('src/cart.ts');
    await waitFor(() => expect(markedLine(again.state)).toBe(5));
    // The open folder is read with the top, no click needed.
    await waitFor(() => expect(list.mock.calls.map((c) => c[1])).toEqual(['', 'src']));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search files' }), { target: { value: '' } });
    expect(await screen.findByRole('list', { name: 'Changed files' })).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: /Changed only/ }));
    expect(await item(/^cart\.ts/)).toBeTruthy();
  });

  it('in the app: switching to the run and back keeps the Files tab as it was', async () => {
    window.history.replaceState(null, '', '/?run=solo-chat');
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    const head = (await screen.findAllByRole('banner'))[0];
    fireEvent.click(await within(head).findByRole('button', { name: 'Files' }));
    await screen.findByRole('list', { name: 'Changed files' });
    fireEvent.click(screen.getByRole('switch', { name: /Changed only/ }));
    fireEvent.click(await item(/^README\.md/));
    await fileRegion('README.md');
    const tabs = screen.getAllByRole('tab');
    fireEvent.click(tabs.find((t) => !/Files · /.test(t.getAttribute('aria-label') ?? ''))!);
    await screen.findByRole('complementary', { name: /Details of/ });
    fireEvent.click(screen.getAllByRole('tab').find((t) => /Files · /.test(t.getAttribute('aria-label') ?? ''))!);
    expect(await fileRegion('README.md')).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('switch', { name: /Changed only/ }).checked).toBe(false);
  });
});

describe('the tree (api.md §49.3, §49.8)', () => {
  it('opens folders lazily; a changed file is bold with M or A and its word; a folder says "· 3"; ignored entries are greyed and never read; a link shows its target', async () => {
    const api = files();
    const list = vi.spyOn(api, 'list');
    const read = vi.spyOn(api, 'file');
    const { region } = panel(api);
    await region();
    const src = await item(/^src/);
    expect(src.textContent).toContain('· 3');
    expect(src.getAttribute('aria-expanded')).toBe('false');
    expect(list.mock.calls.map((c) => c[1])).toEqual(['']);
    // A link Tako did not make shows its target, shortened (no run events here to say Tako linked it).
    expect((await item(/^node_modules/)).textContent).toContain('node_modules → …/shop/node_modules');
    const env = await item(/^\.env/);
    expect(env.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(env);
    fireEvent.click(src);
    const cart = await item(/^cart\.ts/);
    expect(list.mock.calls.map((c) => c[1])).toEqual(['', 'src']);
    expect(read).not.toHaveBeenCalled();
    expect(src.getAttribute('aria-expanded')).toBe('true');
    expect(within(cart).getByRole('img', { name: 'modified' }).textContent).toBe('M');
    expect(within(await item(/^coupon\.ts/)).getByRole('img', { name: 'new' }).textContent).toBe('A');
    expect(within(await item(/^logo\.png/)).queryByRole('img')).toBeNull();
    expect((await item(/^shared/)).textContent).toContain('shared → ../../shared');
    const generated = await item(/^generated/);
    expect(generated.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(generated);
    expect(list.mock.calls.map((c) => c[1])).toEqual(['', 'src']);
  });

  it('arrows move through the tree, Right opens a folder, Enter opens a file', async () => {
    panel(files());
    const first = await item(/^\.claude/);
    act(() => first.focus());
    for (const next of ['docs', 'fixtures', 'src']) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
      await waitFor(() => expect(document.activeElement?.getAttribute('data-path')).toBe(next));
    }
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await item(/^cart\.ts/);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => expect(document.activeElement?.getAttribute('data-path')).toBe('src/generated'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement?.getAttribute('data-path')).toBe('src/cart.ts'));
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect((await viewer('src/cart.ts')).state.doc.toString()).toContain('applyCoupon');
  });

  it('"Changed only" is the flat E94 list, deleted files struck through, each with its "changed by" lines opening that diff', async () => {
    const { region, onOpenDiff } = panel(files());
    await region();
    fireEvent.click(screen.getByRole('switch', { name: /Changed only/ }));
    const list = await screen.findByRole('list', { name: 'Changed files' });
    const rows = [...list.children] as HTMLElement[];
    expect(rows.map((r) => r.querySelector('button')?.textContent)).toEqual(['package-lock.json', 'src/cart.ts', 'src/coupon.ts', 'src/old-cart.ts']);
    const old = within(rows[3]).getByText('src/old-cart.ts');
    expect(old.className).toContain('deleted');
    expect(within(rows[3]).getByRole('img', { name: 'deleted' }).textContent).toBe('D');
    const cartBy = within(rows[1]).getByRole('list', { name: 'Changed by' });
    expect(within(cartBy).getAllByRole('button').map((b) => b.textContent)).toEqual(['changed by build (raku-engineer)', 'changed by explore in fix']);
    fireEvent.click(within(cartBy).getByRole('button', { name: 'changed by explore in fix' }));
    expect(onOpenDiff).toHaveBeenCalledWith(expect.objectContaining({ block: 'fix', exec: 1, turn: null, project: null, path: 'src/cart.ts' }));
  });

  it('a run\'s Files opened for the first time starts on Changed only when the run has changes; a tab shown again keeps its choice', async () => {
    const first = panel(files(), { view: null });
    await screen.findByRole('list', { name: 'Changed files' });
    expect(screen.getByRole<HTMLInputElement>('switch', { name: /Changed only/ }).checked).toBe(true);
    first.unmount();
    panel(files());
    expect(await item(/^src/)).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('switch', { name: /Changed only/ }).checked).toBe(false);
  });

  it('a run with no changes starts on the tree', async () => {
    const api = files();
    const real = api.changes.bind(api);
    vi.spyOn(api, 'changes').mockImplementation(async (root) => ({ ...(await real(root)), files: [] }));
    panel(api, { view: null });
    expect(await item(/^src/)).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('switch', { name: /Changed only/ }).checked).toBe(false);
  });

  it('a folder Tako linked into the worktree says "(linked)", no target', async () => {
    const real = fixtureServer().runs(P);
    const made = ev({ seq: 1, type: 'worktree-created', path: '/w', branch: 'b', base: 'x', head: null, setup: [{ path: 'node_modules', how: 'link' }] });
    const s: Source = {
      ...real,
      loadRun: () => Promise.resolve({ id: RUN, state: 'running', source: '', graph: null, start: null, problems: [], events: [made], archived: null, resume: null }),
      follow: () => () => {},
    };
    panel(files(), { source: s });
    await waitFor(async () => expect((await item(/^node_modules/)).textContent).toBe(' node_modules (linked)'));
  });
});

describe('search (api.md §49.5)', () => {
  it('Enter sends it; results are grouped by file; a click opens the file at that line with the match marked', async () => {
    const api = files();
    const search = vi.spyOn(api, 'search');
    panel(api, { searchMs: 60_000 });
    const box = await screen.findByRole('searchbox', { name: 'Search files' });
    // The recorded query has a bracket: sent as typed, matched literally.
    fireEvent.change(box, { target: { value: 'applyCoupon(total' } });
    fireEvent.submit(box.closest('form')!);
    const results = await screen.findByRole('region', { name: 'Search results' });
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith({ project: P, run: RUN, other: null }, 'applyCoupon(total', false);
    const groups = within(results).getAllByRole('region');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['src/cart.ts', 'src/coupon.ts']);
    const line5 = within(groups[0]).getByRole('button', { name: /line 5/ });
    // From a few characters before the match, the match in bold.
    expect(line5.textContent).toBe('line 5 … Math.round(applyCoupon(total, code));');
    expect(line5.querySelector('strong')?.textContent).toBe('applyCoupon(total');
    fireEvent.click(line5);
    const view = await viewer('src/cart.ts');
    await waitFor(() => expect(markedLine(view.state)).toBe(5));
    await waitFor(() => expect([...view.dom.querySelectorAll('.cm-filesMatch')].map((e) => e.textContent).join('')).toBe('applyCoupon(total'));
  });

  it('a result\'s line and a file\'s text are text, never markup (HTML, SVG, markdown)', async () => {
    const markup = '<svg onload="alert(1)"><script>alert(2)</script></svg><img src=x onerror="alert(3)"><b>bold</b>';
    const api = files();
    vi.spyOn(api, 'search').mockResolvedValue({
      q: '<b>', caseSensitive: false, files: 1, truncated: null, matches: [{ path: 'src/icon.svg', line: 1, text: markup }],
    });
    vi.spyOn(api, 'file').mockResolvedValue({
      path: 'src/icon.svg', kind: 'file', size: markup.length, mtime: null, change: null, text: `${markup}\n# A heading\n`, lines: 2,
      binary: false, image: null, tooLarge: false, lossy: false, target: null,
    });
    const { region } = panel(api, { searchMs: 60_000 });
    const r = await region();
    const box = await screen.findByRole('searchbox', { name: 'Search files' });
    fireEvent.change(box, { target: { value: '<b>' } });
    fireEvent.submit(box.closest('form')!);
    const hit = await within(await screen.findByRole('region', { name: 'Search results' })).findByRole('button', { name: /line 1/ });
    expect(hit.textContent).toContain(markup.slice(markup.indexOf('<b>') - 12));
    expect(hit.querySelector('strong')?.textContent).toBe('<b>');
    fireEvent.click(hit);
    const view = await viewer('src/icon.svg');
    expect(view.state.doc.toString()).toContain(markup);
    expect(r.querySelector('svg, script, b, h1')).toBeNull();
    expect(r.querySelector('img')).toBeNull();
  });

  it('is sent 300 ms after typing stops; Cmd+Shift+F takes the focus to it', async () => {
    const api = files();
    const search = vi.spyOn(api, 'search');
    panel(api);
    const box = await screen.findByRole('searchbox', { name: 'Search files' });
    fireEvent.keyDown(document, { key: 'F', metaKey: true, shiftKey: true });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: 'the line' } });
    expect(await screen.findByText('First 500 matches only.')).toBeTruthy();
    expect(search).toHaveBeenCalledTimes(1);
  });
});

describe('the file (api.md §49.4, §49.8)', () => {
  it('is read only: no way to type', async () => {
    panel(files());
    fireEvent.click(await item(/^src/));
    fireEvent.click(await item(/^cart\.ts/));
    const view = await viewer('src/cart.ts');
    expect(view.state.readOnly).toBe(true);
    expect(view.contentDOM.getAttribute('contenteditable')).toBe('false');
    const before = view.state.doc.toString();
    fireEvent.keyDown(view.contentDOM, { key: 'x' });
    expect(view.state.doc.toString()).toBe(before);
  });

  it('binary, a link and too large are one line each; a link out is the server\'s 403; an image is E92 in an <img>', async () => {
    const api = files();
    panel(api);
    fireEvent.click(await item(/^vendor/));
    fireEvent.click(await item(/^data\.bin/));
    expect((await within(await fileRegion('vendor/data.bin')).findByText(/A binary file/)).textContent).toBeTruthy();
    fireEvent.click(await item(/^fixtures/));
    fireEvent.click(await item(/^huge\.json/));
    const huge = await fileRegion('fixtures/huge.json');
    expect(await within(huge).findByText('Over 1 MiB: too large to show here.')).toBeTruthy();
    expect(within(huge).getByRole('link', { name: 'Open in editor' }).getAttribute('href')).toMatch(/\/fixtures\/huge\.json$/);
    fireEvent.click(await item(/^src/));
    fireEvent.click(await item(/^link-to-cart\.ts/));
    expect(await within(await fileRegion('src/link-to-cart.ts')).findByText('A link to cart.ts; Tako does not follow it.')).toBeTruthy();
    fireEvent.click(await item(/^shared/));
    expect((await within(await fileRegion('src/shared')).findByRole('alert')).textContent)
      .toBe('src/shared points outside this folder; Tako does not follow it.');
    fireEvent.click(await item(/^logo\.png/));
    const img = await within(await fileRegion('src/logo.png')).findByRole<HTMLImageElement>('img', { name: 'src/logo.png' });
    expect(img.getAttribute('src')).toBe(api.imageUrl({ project: P, run: RUN, other: null }, 'src/logo.png'));
  });

  it('an unreadable file shows the server\'s words', async () => {
    const api = files();
    vi.spyOn(api, 'file').mockRejectedValue(new Refused(409, 'Tako cannot read src/cart.ts: Permission denied.'));
    panel(api);
    fireEvent.click(await item(/^src/));
    fireEvent.click(await item(/^cart\.ts/));
    expect((await within(await fileRegion('src/cart.ts')).findByRole('alert')).textContent).toBe('Tako cannot read src/cart.ts: Permission denied.');
  });

  it('above it: who changed it, each a link to that diff, and "Open in editor" at the line', async () => {
    const { onOpenDiff } = panel(files());
    fireEvent.click(await item(/^src/));
    fireEvent.click(await item(/^cart\.ts/));
    const region = await fileRegion('src/cart.ts');
    const by = await within(region).findByRole('list', { name: 'Changed by' });
    const lines = within(by).getAllByRole('button').map((b) => b.textContent);
    expect(lines).toEqual(['changed by build (raku-engineer)', 'changed by explore in fix']);
    fireEvent.click(within(by).getByRole('button', { name: 'changed by explore in fix' }));
    expect(onOpenDiff).toHaveBeenCalledWith(expect.objectContaining({ block: 'fix', exec: 1, turn: null, project: null, path: 'src/cart.ts' }));
    const link = within(region).getByRole('link', { name: 'Open in editor' });
    expect(link.getAttribute('href')).toBe('vscode://file/Users/you/.tako/worktrees/-Users-you-dev-shop/2026-12-10-feature-cart/src/cart.ts');
    expect(link.getAttribute('title')).toBeNull();
  });

  it('while Claude works in that tree, "Open in editor" says so', async () => {
    panel(files('working'));
    fireEvent.click(await item(/^src/));
    fireEvent.click(await item(/^cart\.ts/));
    const region = await fileRegion('src/cart.ts');
    // Working has no diff yet: plain text, no link.
    expect((await within(region).findByText('changing now in fix (explore edited it)')).tagName).toBe('LI');
    expect(within(region).getByRole('link', { name: 'Open in editor' }).getAttribute('title')).toBe('Claude is working here; what you change now lands in its diff.');
  });

  it('is read again only when its size or modified time changes', async () => {
    const api = files();
    let size = 191;
    const real = api.list.bind(api);
    vi.spyOn(api, 'list').mockImplementation(async (root, dir) => {
      const f = await real(root, dir);
      return { ...f, entries: f.entries.map((e) => (e.kind === 'file' && e.name === 'cart.ts' ? { ...e, size } : e)) };
    });
    const read = vi.spyOn(api, 'file');
    panel(api, { pollMs: 20 });
    fireEvent.click(await item(/^src/));
    fireEvent.click(await item(/^cart\.ts/));
    await viewer('src/cart.ts');
    const lists = (api.list as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    await waitFor(() => expect((api.list as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBeGreaterThan(lists + 4));
    expect(read).toHaveBeenCalledTimes(1);
    size = 200;
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });
});

describe('polling (api.md §49.7)', () => {
  it('a slow read is never doubled: ticks while it is out ask for one more after it; a folder opened meanwhile keeps its entries', async () => {
    const api = files();
    const real = api.list.bind(api);
    const held: (() => void)[] = [];
    let tops = 0;
    const list = vi.spyOn(api, 'list').mockImplementation(async (root, dir) => {
      if (dir === '' && ++tops > 1) await new Promise<void>((r) => held.push(r));
      return real(root, dir);
    });
    const changes = vi.spyOn(api, 'changes');
    panel(api, { pollMs: 10 });
    const src = await item(/^src/);
    await waitFor(() => expect(held).toHaveLength(1));
    fireEvent.click(src);
    await item(/^cart\.ts/);
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(list.mock.calls.filter((c) => c[1] === '')).toHaveLength(2);
    expect(changes).toHaveBeenCalledTimes(2);
    await act(async () => held[0]());
    await waitFor(() => expect(held).toHaveLength(2));
    expect(screen.getByRole('treeitem', { name: /^cart\.ts/ })).toBeTruthy();
    expect(list.mock.calls.filter((c) => c[1] === '')).toHaveLength(3);
  });

  it('stops once the tab closes: no tick, no focus read', async () => {
    const api = files();
    const list = vi.spyOn(api, 'list');
    const { unmount } = render(<FilesPanel api={api} project={P} run={RUN} label="feature-cart" pollMs={10} view={TREE} />);
    await item(/^src/);
    unmount();
    const n = list.mock.calls.length;
    fireEvent.focus(window);
    await act(() => new Promise((r) => setTimeout(r, 60)));
    expect(list).toHaveBeenCalledTimes(n);
  });
});

describe('a run\'s events and projects (api.md §49.7, §49.1)', () => {
  /** A source whose run names another project and whose stream can be fed by the test. */
  function source(): { source: Source; push: (e: TakoEvent) => void } {
    let listener: ((e: TakoEvent) => void) | null = null;
    const real = fixtureServer().runs(P);
    const started = ev({ seq: 1, type: 'run-started', pipeline: 'feature', parameters: {}, projects: { 'shop-web': '/Users/you/dev/shop-web' } });
    return {
      source: {
        ...real,
        loadRun: () => Promise.resolve({ id: RUN, state: 'running', source: '', graph: null, start: null, problems: [], events: [started], archived: null, resume: null }),
        follow: (_id, after, onEvent) => {
          expect(after).toBe(1);
          listener = onEvent;
          return () => {
            listener = null;
          };
        },
      },
      push: (e) => listener?.(e),
    };
  }

  it('a finished block reads the tree again; a question does not', async () => {
    const api = files();
    const list = vi.spyOn(api, 'list');
    const s = source();
    panel(api, { source: s.source });
    await item(/^src/);
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    s.push(ev({ seq: 2, type: 'block-waiting', block: 'build', exec: 1, reason: 'question', choices: [] }));
    s.push(ev({ seq: 3, type: 'block-finished', block: 'build', exec: 1, cost: 0, tokens: 0, duration: 1 }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('a multi-repo run picks its project at the top', async () => {
    const api = files();
    const list = vi.spyOn(api, 'list');
    panel(api, { source: source().source });
    const picker = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Project' });
    fireEvent.change(picker, { target: { value: 'shop-web' } });
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ project: P, run: RUN, other: 'shop-web' }, ''));
  });
});

describe('a run with no tree (api.md §49.1)', () => {
  it('merged: the server\'s words, E94\'s list with "changed by", and the main folder\'s Files; no tree, no search', async () => {
    const { region, onOpenMain, onOpenDiff } = panel(files('merged'));
    const r = await region();
    expect(await within(r).findByText("This run's worktree is gone: it was merged into main on 10 Dec. Its changes are kept as diffs.")).toBeTruthy();
    const list = await within(r).findByRole('list', { name: 'Changed files' });
    expect(within(list).getAllByText(/^src\/|^package/).map((e) => e.textContent)).toEqual(['package-lock.json', 'src/cart.ts', 'src/coupon.ts', 'src/old-cart.ts']);
    // package-lock.json (npm install) and src/old-cart.ts (deleted by a command): no Claude edit names them in build.
    const commands = within(r).getAllByRole('button', { name: 'changed in build, not by a Claude edit (a command or you)' });
    expect(commands).toHaveLength(2);
    expect(within(r).queryByRole('tree')).toBeNull();
    expect(within(r).queryByRole('searchbox')).toBeNull();
    fireEvent.click(commands[0]);
    expect(onOpenDiff).toHaveBeenCalledWith(expect.objectContaining({ block: 'build', exec: 1, path: 'package-lock.json' }));
    fireEvent.click(within(r).getByRole('link', { name: 'see the files in the main folder' }));
    expect(onOpenMain).toHaveBeenCalled();
  });

  it('a main-folder chat\'s lines name its turns', async () => {
    panel(files('main'));
    fireEvent.click(await item(/^README\.md/));
    expect(await within(await fileRegion('README.md')).findByText("changed during Claude's turn 1")).toBeTruthy();
    fireEvent.click(await item(/^notes\.md/));
    expect(await within(await fileRegion('notes.md')).findByText("changed during Claude's turn 2 (explore edited it)")).toBeTruthy();
  });

  it('in the main folder, an uncommitted change no diff of the run names is "uncommitted, not from this run", with no diff link', async () => {
    const api = files('main');
    const real = api.changes.bind(api);
    vi.spyOn(api, 'changes').mockImplementation(async (root) => {
      const c = await real(root);
      return { ...c, files: [...c.files, { path: 'package.json', now: 'modified', by: [{ kind: 'uncommitted', block: null, exec: null, turn: null, stage: null, agent: null }] }] };
    });
    panel(api);
    fireEvent.click(await item(/^package\.json/));
    const line = await within(await fileRegion('package.json')).findByText('uncommitted, not from this run');
    expect(line.tagName).toBe('LI');
  });

  it('a conducted run\'s command names the conductor\'s turn', async () => {
    panel(files('conducted'));
    fireEvent.click(await item(/package-lock\.json/));
    expect(await within(await fileRegion('package-lock.json')).findByText("changed in the conductor's turn 2, not by a Claude edit (a command or you)")).toBeTruthy();
  });
});

describe('a pipeline\'s Files (api.md §49.1)', () => {
  it('is the project\'s main folder; Changed only is E46\'s list, with no "changed by"', async () => {
    const api = files();
    const changes = vi.spyOn(api, 'changes');
    render(<FilesPanel api={api} project={P} run={null} label="shop" git={fixtureGit(recording())} pollMs={60_000} />);
    // A pipeline's tab never starts on Changed only.
    expect(await screen.findByRole('treeitem', { name: /docs/ })).toBeTruthy();
    const region = await screen.findByRole('region', { name: 'Files · shop' });
    expect(await within(region).findByRole('treeitem', { name: /docs/ })).toBeTruthy();
    fireEvent.click(within(region).getByRole('switch', { name: /Changed only/ }));
    const list = await within(region).findByRole('list', { name: 'Changed files' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['docs/new.md', 'src/app.ts', 'src/cart.ts']);
    expect(changes).not.toHaveBeenCalled();
    expect(within(region).queryByRole('list', { name: 'Changed by' })).toBeNull();
  });
});
