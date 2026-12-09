// The run header in two rows (maintainer 2026-12-09, api.md §45.11): row 1 the run, its state and Pause / Stop; row 2
// the setting chips in full, then folder and pipeline as quiet text, and a one-stage run's wait chip at the right end.
// jsdom lays nothing out, so "never cut" is checked on the classes and the CSS rules that would cut.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { fixtureReply, fixtureSource } from './fixtureSource';
import { serve } from './fixtures.test-util';

let replyMs = 0;
beforeAll(() => {
  replyMs = fixtureReply.ms;
  fixtureReply.ms = 60_000; // Claude never answers by itself here
});
afterAll(() => {
  fixtureReply.ms = replyMs;
});

async function appCss(): Promise<string> {
  const fs: { readFileSync: (path: string, encoding: 'utf8') => string } = await import(/* @vite-ignore */ `node:${'fs'}`);
  return fs.readFileSync('src/App.module.css', 'utf8'); // vitest runs in web/
}
const rule = (css: string, selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? null : css.slice(at, css.indexOf('}', at));
};

const open = () => render(<App connectTo={() => Promise.resolve(serve(fixtureSource()))} />);
const header = async () => (await screen.findAllByRole('banner'))[0];
const row = (head: HTMLElement, n: 'run' | 'settings') => {
  const el = head.querySelector<HTMLElement>(`[data-head-row="${n}"]`);
  if (!el) throw new Error(`no row ${n}`);
  return el;
};
/** Classes that cut a label with an ellipsis in the header's old one-row layout. */
const CUTTING = ['quiet', 'clip'];

describe('a chat: two rows', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('row 1: project · run name, Pause / Stop at the end; the wait only once, as row 2\'s chip; nothing of row 2 in it', async () => {
    open();
    const head = await header();
    const one = await waitFor(() => {
      const r = row(head, 'run');
      if (!within(r).queryByRole('button', { name: 'Stop' })) throw new Error('no Stop yet');
      return r;
    });
    expect(one.firstElementChild?.textContent).toMatch(/ ·$/);
    // The run's state is the one stage's wait, which row 2's chip says: no second pill in row 1 (maintainer 2026-12-09).
    expect(within(one).queryByRole('button', { name: /your turn/ })).toBeNull();
    expect(within(row(head, 'settings')).getByRole('button', { name: /work · your turn/ })).toBeTruthy();
    expect(one.lastElementChild?.textContent).toMatch(/Stop$/);
    expect(within(one).queryByRole('button', { name: /Set status|Rules|^Account: / })).toBeNull();
  });

  it('row 2: Set status, Rules, Ticket, Account, the model, the folder and the pipeline in that order, the wait chip last', async () => {
    open();
    const head = await header();
    const two = await waitFor(() => {
      const r = row(head, 'settings');
      if (!within(r).queryByRole('navigation', { name: 'Pipeline' })) throw new Error('no wait chip yet');
      return r;
    });
    const words = [...two.children].map((c) => c.textContent ?? '');
    const at = (re: RegExp) => words.findIndex((w) => re.test(w));
    const order = [/^Set status ▾$/, /^Rules$/, /^Ticket ▾$/, /^Account: Default ▾$/, /^from agent files$/, /^main folder$/, /^Just Claude$/, /work · your turn/].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The wait chip is the row's last part, and the strip no longer takes a line of its own.
    expect(two.lastElementChild?.getAttribute('aria-label')).toBe('Pipeline');
    expect(screen.getAllByRole('navigation', { name: 'Pipeline' })).toHaveLength(1);
    expect(within(two.lastElementChild as HTMLElement).getByRole('button', { name: /work · your turn/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('no control in either row sits in a cutting wrapper; the folder and pipeline are quiet text in full', async () => {
    open();
    const head = await header();
    await waitFor(() => expect(within(row(head, 'settings')).getByText('main folder')).toBeTruthy());
    for (const el of head.querySelectorAll('[data-head-row] *')) {
      for (const c of CUTTING) expect(el.classList.contains(c)).toBe(false);
    }
    const two = row(head, 'settings');
    expect(within(two).getByText('main folder').className).toBe('headQuiet');
    expect(within(two).getByText('Just Claude').className).toBe('headQuiet');
    // The model chip ("Opu…" before): its whole words, not inside a shrinking wrapper.
    const model = two.querySelector<HTMLElement>('[aria-label^="Model and effort: "]');
    expect(model?.textContent).toBe('from agent files');
    expect(model?.parentElement).toBe(two);
  });
});

describe('Rules or Accounts open beside a chat', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=solo-chat'));

  it('row 2 drops the quiet text (model words, folder, pipeline) and keeps every chip; closed, it is back', async () => {
    open();
    const head = await header();
    const two = await waitFor(() => {
      const r = row(head, 'settings');
      if (!within(r).queryByText('main folder')) throw new Error('no folder yet');
      return r;
    });
    const quiet = () => [within(two).queryByText('main folder'), within(two).queryByText('Just Claude'), within(two).queryByText('from agent files')];
    for (const panel of ['Rules', 'Claude accounts']) {
      fireEvent.click(screen.getByRole('button', { name: panel }));
      await waitFor(() => expect(quiet()).toEqual([null, null, null]));
      for (const chip of [/^Set status/, /^Rules$/, /^Ticket/, /^Account: Default/]) {
        expect(within(two).getByRole('button', { name: chip })).toBeTruthy();
      }
      expect(within(two).getByRole('button', { name: /work · your turn/ })).toBeTruthy();
      fireEvent.click(within(screen.getByRole('complementary', { name: panel === 'Rules' ? /Rules/ : /Accounts/ })).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(quiet().every((q) => q !== null)).toBe(true));
    }
  });
});

describe('the CSS that keeps labels whole', () => {
  it('each row wraps whole parts; row 2 never shrinks a control; the old shrinking quiet rule is gone', async () => {
    const css = await appCss();
    expect(rule(css, '.headRow')).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(css, '.headRow > *')).toMatch(/white-space:\s*nowrap/);
    expect(rule(css, ".headRow[data-head-row='settings'] > :not(.headQuiet)")).toMatch(/flex-shrink:\s*0/);
    expect(css).not.toMatch(/\.runHead > \.quiet/);
    expect(rule(css, '.runHead')).toMatch(/flex-direction:\s*column/);
  });

  it('the side column: a project name wraps whole; a run name wraps to two lines; a pipeline\'s actions sit tight', async () => {
    const css = await appCss();
    expect(rule(css, '.groupName')).not.toMatch(/ellipsis|nowrap/);
    expect(rule(css, '.groupName')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule(css, '.runId')).toMatch(/line-clamp:\s*2/);
    expect(rule(css, '.runId')).not.toMatch(/nowrap/);
    expect(rule(css, '.pipelineActions')).toMatch(/gap:\s*0/);
    expect(rule(css, '.pipelineActions > .rowAction')).toMatch(/border:\s*none/);
    expect(rule(css, '.usage.usageMany')).toMatch(/align-items:\s*stretch/);
  });
});

describe('a pipeline in the focus layout', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=bugfix-tkt-1234'));

  it('several stage chips keep their own line under the header, not in row 2', async () => {
    open();
    const panel = await screen.findByRole('complementary', { name: 'Details of approve' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Expand' }));
    const strip = await screen.findByRole('navigation', { name: 'Pipeline' });
    expect(strip.closest('header')).toBeNull();
    expect(within(strip).getAllByRole('button')).toHaveLength(5);
  });
});
