// ADR-020 phase 2 (api.md §19.9 to §19.12): a pipeline with a stage in another repository, on the recorded server. One
// result per repository, each merged or discarded on its own; the canvas badge of a stage in another project; the
// builder's agent list grouped by project, and a stage dropped from another project's agents.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Server, type Source } from './data';
import type { Block, EditBody } from './contract';
import { fixtureServer } from './fixtureSource';
import { ev, pipelinesOf, showPipelines } from './fixtures.test-util';
import { INPUTS_NODE } from './builderRules';

const SHOP = '-Users-you-dev-shop';
const RUN = '2026-11-27-fullstack-discount';

/** The recorded server with shop's E19 to E22 counted. */
function spied() {
  const real = fixtureServer();
  const shop = real.runs(SHOP);
  const runDiff = vi.fn(shop.runDiff);
  const mergeCheck = vi.fn(shop.mergeCheck);
  const merge = vi.fn(shop.merge);
  const discard = vi.fn(shop.discard);
  const source: Source = { ...shop, runDiff, mergeCheck, merge, discard };
  const server: Server = { ...real, runs: (id) => (id === SHOP ? source : real.runs(id)) };
  return { server, runDiff, mergeCheck, merge, discard };
}

const open = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} />);
const panel = () => screen.findByRole('complementary', { name: `Result of ${RUN}` });
const section = async (name: string) => within(await panel()).findByRole('region', { name: `Result in ${name}` });
const runHeader = async () => {
  await waitFor(() => expect(document.querySelector('main > header')).not.toBeNull());
  return document.querySelector<HTMLElement>('main > header')!;
};
const shopRow = async () => {
  const group = await within(await screen.findByRole('navigation', { name: 'Runs' })).findByRole('region', { name: 'shop' });
  return within(group).queryByTitle(RUN)?.closest('button') ?? null;
};

describe('one result per repository (api.md §19.12)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${SHOP}&run=${RUN}`));

  it('opens by itself with one section per repository, home first, each with its badge, files and diff (E19 ?project=)', async () => {
    const s = spied();
    open(s.server);
    const regions = within(await panel()).getAllByRole('region', { name: /^Result in / });
    expect(regions.map((r) => r.getAttribute('aria-label'))).toEqual(['Result in shop', 'Result in shop-web']);
    const home = await section('shop');
    const web = await section('shop-web');
    expect(within(home).getByRole('heading', { level: 3 }).textContent).toBe('SH shop · tako/2026-11-27-fullstack-discount');
    expect(within(web).getByRole('heading', { level: 3 }).textContent).toBe('SW shop-web · tako/2026-11-27-fullstack-discount');
    expect(within(home).getByRole('listitem').textContent).toBe('src/order.ts');
    expect(within(web).getByRole('listitem').textContent).toBe('src/Cart.tsx');
    const webDiff = within(web).getByRole('region', { name: `Diff of ${RUN} in shop-web` });
    await waitFor(() => expect(webDiff.textContent).toContain('Discount: {formatCents(order.discount)}'));
    const homeDiff = within(home).getByRole('region', { name: `Diff of ${RUN} in shop` });
    await waitFor(() => expect(homeDiff.textContent).toContain('discount: number;'));
    expect(s.runDiff.mock.calls).toEqual(expect.arrayContaining([[RUN, undefined], [RUN, 'shop-web']]));
    // E20 per repository: each section has its own Merge.
    expect(await within(home).findByRole('button', { name: 'Merge shop into main' })).toBeTruthy();
    expect(await within(web).findByRole('button', { name: 'Merge shop-web into main' })).toBeTruthy();
    expect(s.mergeCheck.mock.calls).toEqual(expect.arrayContaining([[RUN, undefined], [RUN, 'shop-web']]));
  });

  it('the run header names both worktrees, each branch in the tooltip', async () => {
    open(spied().server);
    const header = await runHeader();
    // With the result open beside it, the header drops its quiet text; closed, it names where the run works.
    await panel();
    expect(within(header).queryByText('worktrees · shop, shop-web')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    const where = await within(header).findByText('worktrees · shop, shop-web');
    expect(where.getAttribute('title')).toBe('shop: tako/2026-11-27-fullstack-discount\nshop-web: tako/2026-11-27-fullstack-discount');
  });

  it('a result to merge in any repository needs you; the words name the repositories not all of them have one', async () => {
    open(spied().server);
    const header = await runHeader();
    await within(header).findByRole('button', { name: 'waiting for you · result to merge' });
    expect((await shopRow())?.textContent).toContain('! waiting for you · result to merge');
  });

  it('merge shop-web, discard shop: each acts on its repository only; the run reads as done only once both are settled', async () => {
    const s = spied();
    open(s.server);
    fireEvent.click(await within(await section('shop-web')).findByRole('button', { name: 'Merge shop-web into main' }));
    await within(await section('shop-web')).findByText('Merged into main as 0b6e95d', { exact: false });
    expect(s.merge).toHaveBeenCalledTimes(1);
    expect(s.merge).toHaveBeenLastCalledWith(RUN, 'shop-web');
    // The home result is still there to merge: the run stays listed and needs you, named by its repository.
    const header = await runHeader();
    await within(header).findByRole('button', { name: 'waiting for you · result to merge · shop' });
    await waitFor(async () => expect((await shopRow())?.textContent).toContain('! waiting for you · result to merge · shop'));
    expect(within(await section('shop')).getByRole('button', { name: 'Merge shop into main' })).toBeTruthy();

    const home = await section('shop');
    fireEvent.click(within(home).getByRole('button', { name: "Discard shop's result" }));
    const confirm = within(home).getByRole('group', { name: "Discard shop's result?" });
    expect(confirm.textContent).toContain("Discard shop's result? Its worktree and branch tako/2026-11-27-fullstack-discount in shop are deleted.");
    fireEvent.click(within(confirm).getByRole('button', { name: 'Discard' }));
    await within(await section('shop')).findByText('Discarded');
    expect(s.discard).toHaveBeenCalledTimes(1);
    expect(s.discard).toHaveBeenLastCalledWith(RUN, undefined, undefined);
    // Both settled: done, each named, and the run goes to History by itself (api.md §17.1).
    await within(header).findByRole('button', { name: 'result · shop discarded, shop-web merged' });
    await waitFor(async () => expect(await shopRow()).toBeNull());
  });

  it('Discard on one repository leaves the other\'s result as it was', async () => {
    const s = spied();
    open(s.server);
    const web = await section('shop-web');
    fireEvent.click(await within(web).findByRole('button', { name: "Discard shop-web's result" }));
    expect(within(web).getByRole('group', { name: "Discard shop-web's result?" }).textContent)
      .toContain("Discard shop-web's result? Its worktree and branch tako/2026-11-27-fullstack-discount in shop-web are deleted.");
    fireEvent.click(within(within(web).getByRole('group', { name: "Discard shop-web's result?" })).getByRole('button', { name: 'Discard' }));
    await within(await section('shop-web')).findByText('Discarded');
    expect(s.discard).toHaveBeenLastCalledWith(RUN, undefined, 'shop-web');
    expect(within(await section('shop')).getByRole('button', { name: 'Merge shop into main' })).toBeTruthy();
    await within(await runHeader()).findByRole('button', { name: 'waiting for you · result to merge · shop' });
  });

  it('merge shop-web, then E21 409 on shop: the refusal shows in shop only, sent once; shop-web stays merged', async () => {
    const s = spied();
    const recorded = s.merge.getMockImplementation()!;
    const conflict = "The run's change conflicts with main: src/order.ts. Merge it yourself: git cherry-pick tako/x, then press Clean up.";
    s.merge.mockImplementation((id, project) => (project === undefined ? Promise.reject(new Refused(409, conflict)) : recorded(id, project)));
    open(s.server);
    fireEvent.click(await within(await section('shop-web')).findByRole('button', { name: 'Merge shop-web into main' }));
    await within(await section('shop-web')).findByText('Merged into main as 0b6e95d', { exact: false });

    const merge = await within(await section('shop')).findByRole('button', { name: 'Merge shop into main' });
    fireEvent.click(merge);
    fireEvent.click(merge);
    expect(await within(await section('shop')).findByText(conflict)).toBeTruthy();
    expect(s.merge.mock.calls).toEqual([[RUN, 'shop-web'], [RUN, undefined]]);
    const web = await section('shop-web');
    expect(within(web).queryByRole('alert')).toBeNull();
    expect(within(web).getByText('Merged into main as 0b6e95d', { exact: false })).toBeTruthy();
    expect(within(web).queryByRole('button', { name: /Merge|Discard/ })).toBeNull();
    await within(await runHeader()).findByRole('button', { name: 'waiting for you · result to merge · shop' });
  });

  it('opened with shop-web already merged: shop-web reads merged with no Merge or Discard, shop offers both', async () => {
    const s = spied();
    const shop = s.server.runs(SHOP);
    const loadRun: Source['loadRun'] = async (id) => {
      const r = await shop.loadRun(id);
      if (id !== RUN) return r;
      const n = r.events.length;
      return {
        ...r,
        events: [
          ...r.events,
          ev({ seq: n + 1, type: 'worktree-merged', project: 'shop-web', into: 'main', onto: 'd41f0c3a', commit: 'b40a1c2d3e4f' }),
          ev({ seq: n + 2, type: 'worktree-removed', project: 'shop-web' }),
        ],
      };
    };
    const server: Server = { ...s.server, runs: (id) => (id === SHOP ? { ...shop, loadRun } : s.server.runs(id)) };
    open(server);
    const web = await section('shop-web');
    expect(within(web).getByText('Merged into main as b40a1c2', { exact: false })).toBeTruthy();
    // Merged, its stage can go on in a new round (api.md §42.7); nothing is left to merge or discard there.
    expect(within(web).queryByRole('button', { name: /^Merge|^Discard/ })).toBeNull();
    expect(within(web).getByRole('button', { name: 'Continue chatting · starts round 2' })).toBeTruthy();
    const home = await section('shop');
    expect(await within(home).findByRole('button', { name: 'Merge shop into main' })).toBeTruthy();
    expect(within(home).getByRole('button', { name: "Discard shop's result" })).toBeTruthy();
    // E20 is not asked for a repository already merged.
    expect(s.mergeCheck.mock.calls).toEqual(expect.not.arrayContaining([[RUN, 'shop-web']]));
    await within(await runHeader()).findByRole('button', { name: 'waiting for you · result to merge · shop' });
  });

  it('Ask Claude on a conflict in shop-web starts Just Claude in the shop-web project, not in shop', async () => {
    const s = spied();
    const recorded = s.mergeCheck.getMockImplementation()!;
    s.mergeCheck.mockImplementation(async (id, project) => {
      const c = await recorded(id, project);
      return project === 'shop-web' ? { ...c, can: false, conflicts: ['src/Cart.tsx'] } : c;
    });
    const createRun = vi.fn(s.server.createRun);
    open({ ...s.server, createRun });
    fireEvent.click(await within(await section('shop-web')).findByRole('button', { name: 'Ask Claude to merge it' }));
    await waitFor(() => expect(createRun).toHaveBeenCalledTimes(1));
    const [where, body] = createRun.mock.calls[0];
    expect(where).toBe('-Users-you-dev-shop-web');
    expect(body.template).toBe('solo');
    expect(body.parameters.task).toContain('resolve the conflicts in src/Cart.tsx');
  });

  it('Discard on shop-web refused for hand edits: Discard anyway sends force for shop-web only', async () => {
    const s = spied();
    const recorded = s.discard.getMockImplementation()!;
    s.discard.mockImplementation((id, force, project) => (project === 'shop-web' && !force
      ? Promise.reject(new Refused(409, 'The worktree has hand edits.', null, ['src/Cart.tsx']))
      : recorded(id, force, project)));
    open(s.server);
    const web = await section('shop-web');
    fireEvent.click(await within(web).findByRole('button', { name: "Discard shop-web's result" }));
    fireEvent.click(within(within(web).getByRole('group', { name: "Discard shop-web's result?" })).getByRole('button', { name: 'Discard' }));
    const hand = await within(web).findByRole('group', { name: 'Discard the hand edits?' });
    expect(hand.textContent).toContain('src/Cart.tsx');
    expect(within(await section('shop')).queryByRole('group', { name: 'Discard the hand edits?' })).toBeNull();
    fireEvent.click(within(hand).getByRole('button', { name: 'Discard anyway' }));
    await within(await section('shop-web')).findByText('Discarded');
    expect(s.discard.mock.calls).toEqual([[RUN, undefined, 'shop-web'], [RUN, true, 'shop-web']]);
    expect(within(await section('shop')).getByRole('button', { name: 'Merge shop into main' })).toBeTruthy();
  });
});

describe('a busy main folder named by E20 (api.md §11.4 run_project)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${SHOP}&run=${RUN}`));

  /** shop-web's E20 names `busy` working in its main folder, with `runProject` as the server says it. */
  function busyIn(runProject: string | null) {
    const s = spied();
    const recorded = s.mergeCheck.getMockImplementation()!;
    s.mergeCheck.mockImplementation(async (id, project) => {
      const c = await recorded(id, project);
      return project === 'shop-web' ? { ...c, can: false, run: '2026-11-28-solo-fix-cart-css', runProject } : c;
    });
    return s.server;
  }

  it('its link opens that run in the project E20 names, not in the run\'s own', async () => {
    open(busyIn('-Users-you-dev-shop-web'));
    const web = await section('shop-web');
    const link = await within(web).findByRole('link', { name: '2026-11-28-solo-fix-cart-css' });
    expect(link.getAttribute('href')).toBe('?project=-Users-you-dev-shop-web&run=2026-11-28-solo-fix-cart-css');
    fireEvent.click(link);
    await waitFor(() => expect(window.location.search).toBe('?project=-Users-you-dev-shop-web&run=2026-11-28-solo-fix-cart-css'));
  });

  it('a server without run_project: the run\'s own project, as before', async () => {
    open(busyIn(null));
    const link = await within(await section('shop-web')).findByRole('link', { name: '2026-11-28-solo-fix-cart-css' });
    expect(link.getAttribute('href')).toBe(`?project=${SHOP}&run=2026-11-28-solo-fix-cart-css`);
  });
});

describe('a gate after stages in two repositories (api.md §19.12)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${SHOP}&run=${RUN}`));

  it('each diff heading names its repository when it is not home, with its badge, as the result panel does', async () => {
    const real = fixtureServer();
    const shop = real.runs(SHOP);
    const gate: Block = {
      id: 'approve', kind: 'gate', name: 'approve', line: 8, optional: false, message: 'Ship both?', when: null,
      inputs: [{ ref: 'build', result: 'diff', maybe: false }, { ref: 'ui', result: 'diff', maybe: false }],
    };
    const loadRun: Source['loadRun'] = async (id) => {
      const r = await shop.loadRun(id);
      if (id !== RUN || !r.graph) return r;
      // Both stages done, the gate waits: the run as it is before the results are committed.
      const events = [
        ...r.events.filter((e) => e.seq <= 7),
        ev({ seq: 8, type: 'block-started', block: 'approve', exec: 1 }),
        ev({ seq: 9, type: 'block-waiting', block: 'approve', exec: 1, reason: 'gate', choices: ['approve', 'reject'], message: 'Ship both?' }),
      ];
      return { ...r, state: 'waiting', graph: { ...r.graph, blocks: [...r.graph.blocks, gate] }, events };
    };
    open({ ...real, runs: (id) => (id === SHOP ? { ...shop, loadRun, follow: () => () => {} } : real.runs(id)) });
    const panel = await screen.findByRole('complementary', { name: /approve/ });
    const ui = await within(panel).findByRole('region', { name: 'Diff of ui · shop-web' });
    expect(within(ui).getByRole('heading', { level: 3 }).textContent).toBe('Diff of ui · SW shop-web');
    const build = await within(panel).findByRole('region', { name: 'Diff of build' });
    expect(within(build).getByRole('heading', { level: 3 }).textContent).toBe('Diff of build');
  });
});

describe('a stage in another project on the canvas (api.md §19.9)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${SHOP}&run=${RUN}`));

  it('its card shows the project\'s badge before the agent, and its worktree line names the repository; a home stage has neither', async () => {
    open(fixtureServer());
    await panel();
    fireEvent.keyDown(document, { key: 'Escape' });
    const ui = await waitFor(() => {
      const n = document.querySelector<HTMLElement>('.react-flow__node[data-id="ui"]');
      if (!n) throw new Error('no ui card');
      return n;
    });
    const badge = within(ui).getByRole('img', { name: 'shop-web' });
    expect(badge.textContent).toBe('SW');
    expect(badge.parentElement?.textContent).toBe('SW frontend-engineer');
    expect(within(ui).getByText('worktree · shop-web')).toBeTruthy();
    const build = document.querySelector<HTMLElement>('.react-flow__node[data-id="build"]')!;
    expect(build.querySelector('[data-badge]')).toBeNull();
    expect(build.textContent).toContain('backend-engineer');
    expect(build.textContent).not.toContain('worktree ·');
  });
});

describe('the builder: agents of other projects (api.md §19.9)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  /** The recorded server; `edits`: every E28 call, once the server answered it. */
  function withEdits() {
    const server = fixtureServer();
    const edits: EditBody[] = [];
    const editTemplate = vi.fn(async (project: string, name: string, body: EditBody) => {
      const answer = await server.editTemplate(project, name, body);
      edits.push(body);
      return answer;
    });
    return { server: { ...server, editTemplate } satisfies Server, edits, editTemplate };
  }
  const agents = () => within(screen.getByRole('navigation', { name: 'Agents' }));
  const webGroup = () => agents().getByRole('group', { name: 'Agents of shop-web' });
  const webHead = () => within(webGroup()).getByRole('button', { name: /runs in the shop-web repository/ });
  /** Unfolds shop-web's group in the sidebar. */
  const unfold = () => {
    if (webHead().getAttribute('aria-expanded') !== 'true') fireEvent.click(webHead());
  };
  const card = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
  const QUESTION = 'This step will work in the shop-web repository, in its own worktree, and its result is merged there separately. Continue?';
  const question = () => screen.queryByRole('alertdialog');
  const answer = async (button: 'Continue' | 'Cancel') => {
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(QUESTION);
    fireEvent.click(within(dialog).getByRole('button', { name: button }));
    await waitFor(() => expect(question()).toBeNull());
  };
  async function newPipeline(name: string) {
    await showPipelines();
    fireEvent.click(await (await pipelinesOf()).findByRole('button', { name: 'New pipeline' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: name } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await within(screen.getByRole('main')).findByText(`pipeline ${name}`);
    await agents().findByRole('button', { name: 'claude' });
    await waitFor(() => expect(card(INPUTS_NODE)).not.toBeNull());
  }
  /** Drags an agent button from the sidebar onto the canvas. */
  function drop(button: HTMLElement) {
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (t: string, v: string) => void data.set(t, v), getData: (t: string) => data.get(t) ?? '',
      get types() { return [...data.keys()]; }, dropEffect: 'none', effectAllowed: 'all',
    };
    fireEvent.dragStart(button, { dataTransfer });
    const canvas = screen.getByTestId('builder-canvas');
    fireEvent.dragOver(canvas, { dataTransfer, clientX: 600, clientY: 200 });
    fireEvent.drop(canvas, { dataTransfer, clientX: 600, clientY: 200 });
  }
  const webAgent = (name: string) => within(webGroup()).getByRole('button', { name });

  it('the sidebar lists the home agents first, then each other project folded, its head naming the repository it runs in', async () => {
    open(withEdits().server);
    await newPipeline('fullstack');
    expect(within(webGroup()).getByRole('heading', { level: 4 }).textContent).toBe('SW shop-web · runs in the shop-web repository');
    // Folded: only the head.
    expect(webHead().getAttribute('aria-expanded')).toBe('false');
    expect(within(webGroup()).getAllByRole('button')).toEqual([webHead()]);
    unfold();
    expect(within(webGroup()).getAllByRole('button').slice(1).map((b) => b.textContent)).toEqual(['frontend-engineer', 'e2e-tester']);
    // The home list comes first and does not repeat them.
    const all = agents().getAllByRole('button').map((b) => b.textContent);
    expect(all.indexOf('claude')).toBeLessThan(all.indexOf('frontend-engineer'));
    expect(all.filter((n) => n === 'frontend-engineer')).toHaveLength(1);
  });

  it('the fold is kept per browser: unfolded, it opens unfolded next time; folded again, folded', async () => {
    const { server } = withEdits();
    const first = open(server);
    await newPipeline('fullstack');
    unfold();
    first.unmount();
    const second = open(server);
    await within(screen.getByRole('main')).findByText('pipeline fullstack');
    await agents().findByRole('button', { name: 'claude' });
    expect(webHead().getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(webHead());
    second.unmount();
    open(server);
    await within(screen.getByRole('main')).findByText('pipeline fullstack');
    await agents().findByRole('button', { name: 'claude' });
    expect(webHead().getAttribute('aria-expanded')).toBe('false');
  });

  it('dropping another project\'s agent asks first; Continue adds the stage (handle/name) and its card says where it runs', async () => {
    const spy = withEdits();
    open(spy.server);
    await newPipeline('fullstack');
    unfold();
    drop(webAgent('frontend-engineer'));
    await answer('Continue');
    await waitFor(() => expect(card('frontend-engineer')).not.toBeNull());
    expect(spy.edits.at(-1)?.ops).toEqual([
      { op: 'add-stage', name: 'frontend-engineer', agent: 'shop-web/frontend-engineer', inputs: ['task', 'context'] },
    ]);
    // Named after its agent, the card still names the agent: its line carries the project's badge, the next one the repository.
    const ui = card('frontend-engineer')!;
    expect(within(ui).getByRole('img', { name: 'shop-web' }).parentElement?.textContent).toBe('SW frontend-engineer');
    expect(within(ui).getByText('runs in shop-web')).toBeTruthy();
    // The text says the same: the prefix (api.md §19.9).
    const file = await spy.server.template('-Users-you-dev-Tako', 'fullstack');
    expect(file.text).toContain('stage frontend-engineer: shop-web/frontend-engineer <- task, context');
    expect(file.problems).toEqual([]);
  });

  it('Cancel sends nothing; asked again next time; once continued, the same project is not asked again', async () => {
    const spy = withEdits();
    open(spy.server);
    await newPipeline('fullstack');
    unfold();
    drop(webAgent('frontend-engineer'));
    await answer('Cancel');
    await new Promise((r) => setTimeout(r, 50));
    expect(spy.editTemplate).not.toHaveBeenCalled();
    expect(card('frontend-engineer')).toBeNull();
    drop(webAgent('frontend-engineer'));
    await answer('Continue');
    await waitFor(() => expect(card('frontend-engineer')).not.toBeNull());
    drop(webAgent('e2e-tester'));
    await waitFor(() => expect(card('e2e-tester')).not.toBeNull());
    expect(question()).toBeNull();
    expect(spy.edits.map((e) => e.ops[0])).toEqual([
      expect.objectContaining({ op: 'add-stage', agent: 'shop-web/frontend-engineer' }),
      expect.objectContaining({ op: 'add-stage', agent: 'shop-web/e2e-tester' }),
    ]);
  });

  it('a home agent is never asked about', async () => {
    const spy = withEdits();
    open(spy.server);
    await newPipeline('plain');
    drop(agents().getByRole('button', { name: 'claude' }));
    await waitFor(() => expect(card('claude')).not.toBeNull());
    expect(question()).toBeNull();
    expect(card('claude')!.textContent).not.toContain('runs in');
  });

  it('Change agent to another project\'s agent asks first: Cancel sends nothing, Continue sends set-agent', async () => {
    const spy = withEdits();
    open(spy.server);
    await newPipeline('swap');
    drop(agents().getByRole('button', { name: 'claude' }));
    await waitFor(() => expect(card('claude')).not.toBeNull());
    fireEvent.click(card('claude')!);
    const change = () => within(screen.getByRole('toolbar', { name: 'Actions for claude' })).getByRole('combobox', { name: 'Change agent' });
    await waitFor(() => change());
    fireEvent.change(change(), { target: { value: 'shop-web/frontend-engineer' } });
    await answer('Cancel');
    await new Promise((r) => setTimeout(r, 50));
    expect(spy.edits).toHaveLength(1);
    fireEvent.change(change(), { target: { value: 'shop-web/frontend-engineer' } });
    await answer('Continue');
    await waitFor(() => expect(spy.edits.at(-1)?.ops).toEqual([{ op: 'set-agent', block: 'claude', agent: 'shop-web/frontend-engineer' }]));
    await waitFor(() => expect(within(card('claude')!).getByText('runs in shop-web')).toBeTruthy());
  });

  it('Esc on the question is Cancel', async () => {
    const spy = withEdits();
    open(spy.server);
    await newPipeline('fullstack');
    unfold();
    drop(webAgent('frontend-engineer'));
    await screen.findByRole('alertdialog');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(question()).toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(spy.editTemplate).not.toHaveBeenCalled();
  });

  it('a home agent and another project\'s with the same name stay apart: each its own panel and performer', async () => {
    const spy = withEdits();
    const real = spy.server.agents;
    const agentsOf: Server['agents'] = async (project) => {
      const list = await real(project);
      const twin = list.projects[0].agents.find((a) => a.name === 'frontend-engineer')!;
      return { ...list, agents: [...list.agents, { ...twin, description: 'The home one.' }] };
    };
    open({ ...spy.server, agents: agentsOf });
    await newPipeline('twins');
    unfold();
    const [home, web] = agents().getAllByRole('button', { name: 'frontend-engineer' });
    expect(webAgent('frontend-engineer')).toBe(web);
    fireEvent.click(home);
    expect(home.getAttribute('aria-pressed')).toBe('true');
    expect(web.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Agent frontend-engineer' })).getByRole('button', { name: 'Add to pipeline' }));
    await waitFor(() => expect(card('frontend-engineer')).not.toBeNull());
    expect(question()).toBeNull();
    fireEvent.click(web);
    expect(web.getAttribute('aria-pressed')).toBe('true');
    expect(home.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Agent shop-web/frontend-engineer' })).getByRole('button', { name: 'Add to pipeline' }));
    await answer('Continue');
    await waitFor(() => expect(card('frontend-engineer-2')).not.toBeNull());
    expect(spy.edits.map((e) => e.ops[0])).toEqual([
      expect.objectContaining({ op: 'add-stage', name: 'frontend-engineer', agent: 'frontend-engineer' }),
      expect.objectContaining({ op: 'add-stage', name: 'frontend-engineer-2', agent: 'shop-web/frontend-engineer' }),
    ]);
    expect(card('frontend-engineer')!.querySelector('[data-badge]')).toBeNull();
    expect(within(card('frontend-engineer-2')!).getByRole('img', { name: 'shop-web' })).toBeTruthy();
  });

  it('Add to pipeline from another project\'s agent panel asks first, then sends the prefixed name', async () => {
    const spy = withEdits();
    open(spy.server);
    await newPipeline('tidy');
    unfold();
    fireEvent.click(webAgent('e2e-tester'));
    const side = screen.getByRole('complementary', { name: 'Agent shop-web/e2e-tester' });
    fireEvent.click(within(side).getByRole('button', { name: 'Add to pipeline' }));
    await answer('Continue');
    await waitFor(() => expect(card('e2e-tester')).not.toBeNull());
    expect(spy.edits.at(-1)?.ops).toEqual([{ op: 'add-stage', name: 'e2e-tester', agent: 'shop-web/e2e-tester', inputs: ['task', 'context'] }]);
  });
});
