// Rename a run (E42) and a pipeline (E43) where their name shows (api.md §27), on the recorded server.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, Stale, type Server } from './data';
import { fixtureServer } from './fixtureSource';
import { pipelinesOf, showHistory, showPipelines } from './fixtures.test-util';

// jsdom draws no SVG: an edge's label in the builder measures itself with getBBox.
Object.defineProperty(SVGElement.prototype, 'getBBox', {
  configurable: true, value: () => ({ x: 0, y: 0, width: 0, height: 0 }),
});

const SHOP = '-Users-you-dev-shop';
const TAKO = '-Users-you-dev-Tako';
const RUN = 'solo-linear-ticket';

const open = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} />);
const runHeader = async () => {
  await waitFor(() => expect(document.querySelector('main > header')).not.toBeNull());
  return document.querySelector<HTMLElement>('main > header')!;
};
/** The run's name in its header: a button with the full id as tooltip. */
const headName = async (id = RUN) => within(await runHeader()).findByTitle(id);
const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Run name' });
const type = (input: HTMLElement, text: string, key: 'Enter' | 'Escape' = 'Enter') => {
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key });
};

/** The recorded server with E42 spied on. */
function spied(over: Partial<ReturnType<Server['runs']>> = {}) {
  const real = fixtureServer();
  const rename = vi.fn((id: string, name: string | null) => real.runs(SHOP).rename(id, name));
  const shop = { ...real.runs(SHOP), rename, ...over };
  const server: Server = { ...real, runs: (id) => (id === SHOP ? shop : real.runs(id)) };
  return { server, rename, real };
}

describe('a rename is not activity (api.md §27.1)', () => {
  it('the row\'s updated (its age) and the list order stay after a rename', async () => {
    const runs = fixtureServer().runs(SHOP);
    const before = (await runs.listRuns()).runs;
    await runs.rename(RUN, 'Discount field, third try');
    const after = (await runs.listRuns()).runs;
    expect(after.find((r) => r.id === RUN)?.name).toBe('Discount field, third try');
    expect(after.map((r) => [r.id, r.updated])).toEqual(before.map((r) => [r.id, r.updated]));
  });
});

describe('a run\'s name (api.md §27.1 to §27.3)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${SHOP}&run=${RUN}`));

  it('a click on the name in the run header makes it a field; Enter sends E42, and the header, tab and row follow its run-renamed', async () => {
    const { server, rename } = spied();
    open(server);
    const name = await headName();
    expect(name.textContent).toBe(RUN);
    expect(name.tagName).toBe('BUTTON'); // in the same field-like box as the builder header's name
    expect(name.className).toContain('nameEdit');
    fireEvent.click(name);
    expect(field().value).toBe(RUN);
    type(field(), '  Discount field, second try ');
    await waitFor(() => expect(rename).toHaveBeenCalledWith(RUN, 'Discount field, second try'));
    await waitFor(async () => expect((await headName()).textContent).toBe('Discount field, second try'));
    expect(screen.queryByRole('textbox', { name: 'Run name' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('tab', { selected: true }).getAttribute('aria-label')).toContain('Discount field, second try'));
    // The tooltip keeps the full id everywhere.
    const row = await waitFor(() => {
      const r = within(screen.getByRole('list', { name: 'Runs in shop' })).getByTitle(RUN);
      expect(r.textContent).toBe('Discount field, second try');
      return r;
    });
    expect(row.getAttribute('title')).toBe(RUN);
  });

  it('the UI changes on the event, never on the answer: a 200 without its event leaves the name as it was', async () => {
    const answered = vi.fn(() => Promise.resolve());
    const { server } = spied({ rename: answered });
    open(server);
    fireEvent.click(await headName());
    type(field(), 'Not yet');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Run name' })).toBeNull());
    expect(answered).toHaveBeenCalledWith(RUN, 'Not yet');
    expect((await headName()).textContent).toBe(RUN);
  });

  it('Escape cancels: nothing is sent and the run stays open; unchanged, Enter sends nothing', async () => {
    const { server, rename } = spied();
    open(server);
    fireEvent.click(await headName());
    type(field(), 'Something else', 'Escape');
    expect(screen.queryByRole('textbox', { name: 'Run name' })).toBeNull();
    fireEvent.click(await headName());
    type(field(), RUN);
    expect(rename).not.toHaveBeenCalled();
    expect(await headName()).toBeTruthy();
  });

  it('empty goes back to the id\'s name (name null)', async () => {
    const { server, rename, real } = spied();
    await real.runs(SHOP).rename(RUN, 'Mine');
    open(server);
    await waitFor(async () => expect((await headName()).textContent).toBe('Mine'));
    fireEvent.click(await headName());
    type(field(), '   ');
    await waitFor(() => expect(rename).toHaveBeenCalledWith(RUN, null));
    await waitFor(async () => expect((await headName()).textContent).toBe(RUN));
  });

  it('a refusal shows the server\'s words under the field, which stays', async () => {
    const text = "A run's name is one line of at most 80 characters.";
    const { server } = spied({ rename: () => Promise.reject(new Refused(400, text)) });
    open(server);
    fireEvent.click(await headName());
    type(field(), 'x'.repeat(81));
    expect((await screen.findByRole('alert')).textContent).toBe(text);
    expect(field()).toBeTruthy();
  });
});

describe('a ready run renamed (api.md §27.1, 27.6 #1)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1288`));

  it('stays ready: its Start panel stays open, its row says "ready to start", every block pending', async () => {
    open(fixtureServer());
    const panel = await screen.findByRole('complementary', { name: 'Start bugfix' });
    fireEvent.click(await headName('bugfix-tkt-1288'));
    type(field(), 'Digest lists archived teams');
    await waitFor(async () => expect((await headName('bugfix-tkt-1288')).textContent).toBe('Digest lists archived teams'));
    expect(screen.getByRole('complementary', { name: 'Start bugfix' })).toBe(panel);
    expect(within(panel).getByRole('button', { name: /^Start/ })).toBeTruthy();
    const row = within(screen.getByRole('list', { name: 'Runs in Tako' })).getByTitle('bugfix-tkt-1288').closest('button')!;
    await waitFor(() => expect(row.textContent).toContain('Digest lists archived teams'));
    expect(row.textContent).toContain('ready to start');
    expect([...document.querySelectorAll('[data-status]')].every((n) => n.getAttribute('data-status') === 'pending')).toBe(true);
  });
});

describe('a renamed run in History (api.md §27.3)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('its History row shows the name, the id as tooltip', async () => {
    const server = fixtureServer();
    await server.runs(TAKO).rename('quick-readme-typo', 'README typo');
    open(server);
    await showHistory();
    const row = await within(await screen.findByRole('list', { name: 'Runs in History' })).findByTitle('quick-readme-typo');
    expect(row.textContent).toBe('README typo');
  });
});

describe('a pipeline\'s name (api.md §27.4)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  async function builder(server: Server) {
    open(server);
    await showPipelines();
    fireEvent.click(await (await pipelinesOf()).findByRole('button', { name: /^review-fix/ }));
    return within(screen.getByRole('main')).findByRole('button', { name: 'pipeline review-fix' });
  }
  const pipeField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Pipeline name' });

  it('a click on the name in the builder header sends E43 with the builder\'s version; the tab follows the answer\'s name', async () => {
    const real = fixtureServer();
    const renameTemplate = vi.fn(real.renameTemplate);
    const version = (await real.template(TAKO, 'review-fix')).version;
    fireEvent.click(await builder({ ...real, renameTemplate }));
    expect(pipeField().value).toBe('review-fix');
    type(pipeField(), 'build-and-check');
    await waitFor(() => expect(renameTemplate).toHaveBeenCalledWith(TAKO, 'review-fix', { version, name: 'build-and-check' }));
    expect(await within(screen.getByRole('main')).findByRole('button', { name: 'pipeline build-and-check' })).toBeTruthy();
    const tab = screen.getByRole('tab', { selected: true });
    expect(tab.getAttribute('aria-label')).toContain('pipeline build-and-check');
    expect(screen.queryByRole('tab', { name: /pipeline review-fix/ })).toBeNull();
    expect(new URLSearchParams(window.location.search).get('pipeline')).toBe('build-and-check');
    expect(screen.queryByRole('status')).toBeNull(); // nothing still names it
  });

  it('says what still names the old name and that it won\'t start until changed: each run and each template a link', async () => {
    const real = fixtureServer();
    const renameTemplate: Server['renameTemplate'] = async (p, n, body) =>
      ({ ...(await real.renameTemplate(p, n, body)), stillNamed: { runs: ['2026-11-29-review-fix-login'], templates: ['rate-limiter'] } });
    fireEvent.click(await builder({ ...real, renameTemplate }));
    type(pipeField(), 'build-and-check');
    const said = await screen.findByRole('status');
    expect(said.textContent).toBe("Still named review-fix — won't start until changed: run review-fix-login, template rate-limiter.");
    expect(within(said).getByRole('link', { name: 'review-fix-login' }).getAttribute('title')).toBe('2026-11-29-review-fix-login');
    const template = within(said).getByRole('link', { name: 'rate-limiter' });
    expect(template.getAttribute('href')).toBe(`?project=${TAKO}&pipeline=rate-limiter`);
    fireEvent.click(template);
    expect(await within(screen.getByRole('main')).findByRole('button', { name: 'pipeline rate-limiter' })).toBeTruthy();
    expect(screen.getByRole('tab', { selected: true }).getAttribute('aria-label')).toContain('pipeline rate-limiter');
  });

  it('on the recorded server: rate-limiter\'s ready run is named; its link opens it', async () => {
    open(fixtureServer());
    await showPipelines();
    fireEvent.click(await (await pipelinesOf()).findByRole('button', { name: /^rate-limiter/ }));
    fireEvent.click(await within(screen.getByRole('main')).findByRole('button', { name: 'pipeline rate-limiter' }));
    type(pipeField(), 'limiter');
    const said = await screen.findByRole('status');
    expect(said.textContent).toBe("Still named rate-limiter — won't start until changed: run rate-limiter.");
    fireEvent.click(within(said).getByRole('link', { name: 'rate-limiter' }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('run')).toBe('2026-11-25-rate-limiter'));
    // As the server checks it: C12, the problem state of a run file that does not check, no Start (api.md §27.4).
    expect(await screen.findByText('there is no pipeline "rate-limiter"', { exact: false })).toBeTruthy();
    expect(document.querySelector('.react-flow')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
  });

  it('on the recorded server: the ready run lists one problem and is refused Start; renamed back, it is whole again', async () => {
    const server = fixtureServer();
    const runs = server.runs(TAKO);
    const row = async () => (await runs.listRuns()).runs.find((r) => r.id === '2026-11-25-rate-limiter');
    const v1 = (await server.template(TAKO, 'rate-limiter')).version;
    const renamed = await server.renameTemplate(TAKO, 'rate-limiter', { version: v1, name: 'limiter' });
    expect((await row())?.problems).toBe(1);
    expect((await runs.loadRun('2026-11-25-rate-limiter')).problems.map((p) => p.check)).toEqual(['C12']);
    await expect(runs.start('2026-11-25-rate-limiter', { parameters: {}, skipped: [] })).rejects.toThrow(/there is no pipeline "rate-limiter"/);
    await server.renameTemplate(TAKO, 'limiter', { version: renamed.version, name: 'rate-limiter' });
    expect((await row())?.problems).toBe(0);
    expect((await runs.loadRun('2026-11-25-rate-limiter')).problems).toEqual([]);
  });

  it('the name in the builder header rests in the same field-like box as the run header\'s', async () => {
    expect((await builder(fixtureServer())).className).toContain('nameEdit');
  });

  it('a file changed on disk (409 with the file): its words as they are, the field stays, the tab keeps the old name', async () => {
    const real = fixtureServer();
    const now = await real.template(TAKO, 'review-fix');
    const text = 'The file changed on disk; nothing was renamed.';
    const renameTemplate = vi.fn(() => Promise.reject(new Stale(text, now)));
    fireEvent.click(await builder({ ...real, renameTemplate }));
    type(pipeField(), 'build-and-check');
    expect((await screen.findByRole('alert')).textContent).toBe(text);
    expect(pipeField()).toBeTruthy();
    expect(renameTemplate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('tab', { selected: true }).getAttribute('aria-label')).toContain('pipeline review-fix');
  });

  it('a 409 shows the server\'s words as they are; the field stays', async () => {
    fireEvent.click(await builder(fixtureServer()));
    type(pipeField(), 'bugfix');
    expect((await screen.findByRole('alert')).textContent).toBe('There is already a template "bugfix" (shipped). Pick another name.');
    expect(pipeField()).toBeTruthy();
  });
});
