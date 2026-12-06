// ADR-020 phase 1 (api.md §19): the contract's new fields at the edge, the picker's pure parts, and E11 `projects` on
// the recorded server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseEvent, parseProjects, parseRunList } from './parse';
import { rowProjects, startedProjects } from './alsoProjects';
import { alsoChoices, withProjects } from './newRun';
import { fixtureReply, fixtureServer } from './fixtureSource';
import { Refused } from './data';
import type { Project, Template } from './contract';

const SHOP = '-Users-you-dev-shop';
const SHOP_WEB = '-Users-you-dev-shop-web';
const row = { id: 'r', pipeline: 'solo', state: 'ready', started: null, updated: null, cost: 0, problems: 0, imported: null, worktree: null };
const project = (id: string, name: string, handle: string | null): Project => ({
  id, name, label: name, path: `/Users/you/dev/${name}`, handle, source: 'added', used: null, orphans: { count: 0, folders: [], branches: [], pins: [] }, framework: 'full', readiness: null, account: null,
});
const solo = { name: 'solo', tree: 'main' } as Template;
const bugfix = { name: 'bugfix', tree: 'worktree' } as Template;

describe('the contract (api.md §19.1, §19.2, §19.7)', () => {
  it('an old row without `projects` still parses, as one repository; a new one keeps its ids', () => {
    const list = parseRunList({ runs: [row, { ...row, id: 's', projects: [SHOP_WEB] }] });
    expect(list.unreadable).toEqual([]);
    expect(list.runs.map((r) => r.projects)).toEqual([[], [SHOP_WEB]]);
    expect(parseRunList({ runs: [{ ...row, projects: 'shop-web' }] }).unreadable).toHaveLength(1);
  });

  it('E13 `handle`: absent from an older server is null', () => {
    const base = { id: SHOP, name: 'shop', path: '/Users/you/dev/shop', source: 'serve', used: null };
    expect(parseProjects({ projects: [base, { ...base, handle: 'shop' }] }).map((p) => p.handle)).toEqual([null, 'shop']);
  });

  it('run-started `projects`: handle -> path, frozen at start; anything but texts is refused', () => {
    const e = parseEvent({ seq: 1, time: 't', type: 'run-started', projects: { 'shop-web': '/Users/you/dev/shop-web' }, append_file: 'append.md' });
    expect(e.type === 'run-started' && e.projects).toEqual({ 'shop-web': '/Users/you/dev/shop-web' });
    expect(() => parseEvent({ seq: 1, time: 't', type: 'run-started', projects: { 'shop-web': 1 } })).toThrow(/projects\.shop-web/);
  });
});

describe('the other projects, named for their badges', () => {
  const projects = [project(SHOP, 'shop', 'shop'), project(SHOP_WEB, 'shop-web', 'shop-web')];

  it('a row names its ids as E13 does; one E13 no longer lists is left out', () => {
    expect(rowProjects([SHOP_WEB, '-gone'], projects)).toEqual([{ name: 'shop-web', path: '/Users/you/dev/shop-web' }]);
  });

  it('run-started names a folder as E13 does now, else by its handle; none for one repository', () => {
    const started = parseEvent({ seq: 1, time: 't', type: 'run-started', projects: { 'shop-web': '/Users/you/dev/shop-web', api: '/x/api' } });
    expect(startedProjects([started], projects)).toEqual([
      { name: 'shop-web', path: '/Users/you/dev/shop-web' }, { name: 'api', path: '/x/api' },
    ]);
    expect(startedProjects([parseEvent({ seq: 1, time: 't', type: 'run-started' })], projects)).toEqual([]);
  });
});

describe('New run\'s "Also work in" (api.md §19.3, §19.7)', () => {
  const projects = [project(SHOP, 'shop', 'shop'), project(SHOP_WEB, 'shop-web', 'shop-web'), project('-x', 'x', null)];
  const body = { template: 'solo', parameters: { task: 't' }, skipped: [] };

  it('offers the other projects with a handle', () => {
    expect(alsoChoices(projects, SHOP).map((p) => p.name)).toEqual(['shop-web']);
  });

  it('sends the ticked ones still offered, only for a template in the main tree; none ticked, no field', () => {
    const offered = alsoChoices(projects, SHOP);
    expect(withProjects(body, solo, offered, [SHOP_WEB, SHOP])).toEqual({ ...body, projects: [SHOP_WEB] });
    expect(withProjects(body, solo, offered, [])).toEqual(body);
    expect(withProjects(body, bugfix, offered, [SHOP_WEB])).toEqual(body);
  });
});

describe('the recorded server takes E11 `projects`', () => {
  let replyMs = 0;
  beforeEach(() => {
    replyMs = fixtureReply.ms;
    fixtureReply.ms = 60_000; // a new chat's turn keeps working: its main folders stay busy
  });
  afterEach(() => {
    fixtureReply.ms = replyMs;
  });
  const refused = (p: Promise<unknown>) => p.then(() => null, (err: unknown) => err as Refused);

  it('freezes them in run-started and lists the run under its home only, with their ids', async () => {
    const server = fixtureServer();
    const id = await server.createRun(SHOP, { template: 'solo', parameters: { task: 'Show the discount' }, skipped: [], projects: [SHOP_WEB] });
    const started = (await server.runs(SHOP).loadRun(id)).events.find((e) => e.type === 'run-started');
    expect(started?.type === 'run-started' && started.projects).toEqual({ 'shop-web': '/Users/you/dev/shop-web' });
    const all = (await server.allRuns()).projects;
    expect(all.find((p) => p.id === SHOP)?.runs.find((r) => r.id === id)?.projects).toEqual([SHOP_WEB]);
    expect(all.some((p) => p.id === SHOP_WEB)).toBe(false);
  });

  it('refuses them for a pipeline in a worktree, for the home project, and for one named twice', async () => {
    const server = fixtureServer();
    const start = (template: string, projects: string[]) =>
      refused(server.createRun(SHOP, { template, parameters: { task: 'x', ticket: 'x' }, skipped: [], projects }));
    expect((await start('bugfix', [SHOP_WEB]))?.message).toBe('Only Just Claude can work in a second repository for now; template bugfix works in a worktree.');
    expect((await start('solo', [SHOP]))?.status).toBe(400);
    expect((await start('solo', [SHOP_WEB, SHOP_WEB]))?.status).toBe(400);
  });

  it('409 while Claude works in the other project\'s main folder, naming that project', async () => {
    const server = fixtureServer();
    const busy = await server.createRun(SHOP_WEB, { template: 'solo', parameters: { task: 'Fix the cart CSS' }, skipped: [] });
    const err = await refused(server.createRun(SHOP, { template: 'solo', parameters: { task: 'x' }, skipped: [], projects: [SHOP_WEB] }));
    expect(err?.status).toBe(409);
    expect(err?.run).toBe(busy);
    expect(err?.message).toBe(`Claude is working in shop-web's main folder (${busy}). Wait for its turn to end, or press Stop.`);
  });

  it('and the other way round: a chat that also works in shop-web holds that main folder for shop-web\'s own new chat', async () => {
    const server = fixtureServer();
    const chat = await server.createRun(SHOP, { template: 'solo', parameters: { task: 'x' }, skipped: [], projects: [SHOP_WEB] });
    const err = await refused(server.createRun(SHOP_WEB, { template: 'solo', parameters: { task: 'y' }, skipped: [] }));
    expect(err?.status).toBe(409);
    expect(err?.run).toBe(chat);
  });
});
