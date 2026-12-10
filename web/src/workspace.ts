// The open tabs, the rail's view and the opened groups (api.md §18.6, §18.7). Pure functions over a plain value, and
// one storage key read and written in try/catch. Addresses and choices only: never a state, cost, wait or event.
import { isPriorityFilter, type PriorityFilter } from './priority';

/** A run, a pipeline in the builder, a project's Changes (its main folder's git, api.md §29.10): one per project, or
 *  Files (api.md §49.8): one per run, and one per project (`run` null) that every pipeline of it opens. */
export type TabAddress =
  | { kind: 'run'; project: string; run: string }
  | { kind: 'pipeline'; project: string; name: string }
  | { kind: 'git'; project: string }
  | { kind: 'files'; project: string; run: string | null };
/** `kept`: pinned, never replaced; otherwise it is the one preview tab. */
export type Tab = TabAddress & { kept: boolean };

export const VIEWS = ['runs', 'pipelines', 'history', 'sessions', 'snippets', 'spend'] as const;
export type View = (typeof VIEWS)[number];

export interface Workspace {
  view: View;
  tabs: Tab[];
  /** Index into `tabs`; null: no tab is open. */
  active: number | null;
  /** Runs groups the user opened or closed, by project id; a group not named here follows its default. */
  open: Record<string, boolean>;
  /** Your own order (api.md §33.1). */
  order: ListOrder;
  /** The Runs filter by your own status (api.md §42.8): a label, or "none" for no status; absent: All. */
  filter?: string;
  /** The Priority filter of Runs and of Pipelines (api.md §48.8); null or absent: All. */
  priority?: PriorityFilters;
  /** "Sort by priority" (api.md §48.8): on for the whole left list; absent: off, your own order as it is. */
  sort?: 'priority';
}

/** One Priority filter per view (api.md §48.8). */
export interface PriorityFilters { runs: PriorityFilter | null; pipelines: PriorityFilter | null }

/** The Priority filter of `view` set (null: All). Both All: the key goes. */
export function setPriorityFilter(ws: Workspace, view: keyof PriorityFilters, filter: PriorityFilter | null): Workspace {
  const now: PriorityFilters = { runs: ws.priority?.runs ?? null, pipelines: ws.priority?.pipelines ?? null, [view]: filter };
  const { priority: _old, ...rest } = ws;
  return now.runs === null && now.pipelines === null ? rest : { ...rest, priority: now };
}

/** "Sort by priority" on or off; off leaves your own order untouched (api.md §48.8). */
export function setSortByPriority(ws: Workspace, on: boolean): Workspace {
  const { sort: _old, ...rest } = ws;
  return on ? { ...rest, sort: 'priority' } : rest;
}

/** Your own order of the left list (api.md §33.1): ids and names only, by E13 project id. A list without an entry keeps
 *  the automatic order (§15.2, §18.4). `groups` serves Runs, Pipelines and History. */
export interface ListOrder {
  groups?: string[];
  runs?: Record<string, string[]>;
  pipelines?: Record<string, string[]>;
}
export type RowKind = 'runs' | 'pipelines';

export const EMPTY_WORKSPACE: Workspace = { view: 'runs', tabs: [], active: null, open: {}, order: {} };

export function sameTab(a: TabAddress, b: TabAddress): boolean {
  if (a.kind !== b.kind || a.project !== b.project) return false;
  if (a.kind === 'git') return true;
  if (a.kind === 'files') return b.kind === 'files' && a.run === b.run;
  return a.kind === 'run' ? b.kind === 'run' && a.run === b.run : b.kind === 'pipeline' && a.name === b.name;
}

/** One string per tab, for keys and in-memory views. */
export function tabKey(t: TabAddress): string {
  return `${t.kind}\u0000${t.project}\u0000${t.kind === 'run' ? t.run : t.kind === 'pipeline' ? t.name : t.kind === 'files' ? t.run ?? '' : ''}`;
}

export function activeTab(ws: Workspace): Tab | null {
  return ws.active === null ? null : ws.tabs[ws.active] ?? null;
}

const address = (t: TabAddress): TabAddress =>
  (t.kind === 'run' ? { kind: 'run', project: t.project, run: t.run }
    : t.kind === 'pipeline' ? { kind: 'pipeline', project: t.project, name: t.name }
    : t.kind === 'files' ? { kind: 'files', project: t.project, run: t.run } : { kind: 'git', project: t.project });

/** Opens `t` and makes it active. Already open: activated, and kept if asked. A preview takes the place of the current
 *  preview; anything else goes right of the active tab. */
export function openTab(ws: Workspace, t: TabAddress, kept: boolean): Workspace {
  const at = ws.tabs.findIndex((x) => sameTab(x, t));
  if (at !== -1) {
    const tabs = kept && !ws.tabs[at].kept ? ws.tabs.map((x, i) => (i === at ? { ...x, kept: true } : x)) : ws.tabs;
    return { ...ws, tabs, active: at };
  }
  const tab: Tab = { ...address(t), kept };
  const preview = kept ? -1 : ws.tabs.findIndex((x) => !x.kept);
  if (preview !== -1) return { ...ws, tabs: ws.tabs.map((x, i) => (i === preview ? tab : x)), active: preview };
  const where = ws.active === null ? ws.tabs.length : ws.active + 1;
  return { ...ws, tabs: [...ws.tabs.slice(0, where), tab, ...ws.tabs.slice(where)], active: where };
}

/** The tab at `i` is kept (pinned): no longer the preview. */
export function keepTab(ws: Workspace, i: number): Workspace {
  const t = ws.tabs[i];
  if (!t || t.kept) return ws;
  return { ...ws, tabs: ws.tabs.map((x, j) => (j === i ? { ...x, kept: true } : x)) };
}

export function activateTab(ws: Workspace, i: number): Workspace {
  return i >= 0 && i < ws.tabs.length && ws.active !== i ? { ...ws, active: i } : ws;
}

/** Closes the tab at `i`. The active one passes to its left neighbour, else its right one, else nothing. */
export function closeTab(ws: Workspace, i: number): Workspace {
  if (i < 0 || i >= ws.tabs.length) return ws;
  const tabs = ws.tabs.filter((_, j) => j !== i);
  let active = ws.active;
  if (active !== null) {
    if (active === i) active = tabs.length === 0 ? null : Math.max(0, i - 1);
    else if (active > i) active -= 1;
  }
  return { ...ws, tabs, active };
}

/** The tab at `from` now names `to` (a pipeline renamed, E43): same place, same kept, still active if it was. A tab
 *  already on `to` elsewhere is closed, so it is open once. */
export function renameTab(ws: Workspace, from: TabAddress, to: TabAddress): Workspace {
  const at = ws.tabs.findIndex((x) => sameTab(x, from));
  if (at === -1 || sameTab(from, to)) return ws;
  const renamed: Workspace = { ...ws, tabs: ws.tabs.map((x, i) => (i === at ? { ...address(to), kept: x.kept } : x)) };
  const twin = renamed.tabs.findIndex((x, i) => i !== at && sameTab(x, to));
  return twin === -1 ? renamed : closeTab(renamed, twin);
}

/** The tab at `from` moves to index `to` (api.md §33.3): it becomes kept, as a dragged tab does in an editor; `active`
 *  follows the tab it named. */
export function moveTab(ws: Workspace, from: number, to: number): Workspace {
  const n = ws.tabs.length;
  if (from < 0 || from >= n || to < 0 || to >= n || from === to) return ws;
  const named = ws.active === null ? null : ws.tabs[ws.active] ?? null;
  const rest = ws.tabs.filter((_, i) => i !== from);
  const tabs = [...rest.slice(0, to), { ...ws.tabs[from], kept: true }, ...rest.slice(to)];
  return { ...ws, tabs, active: named === null ? null : tabs.findIndex((x) => sameTab(x, named)) };
}

/** Closes every tab `gone` names (a run or template that answers 404, a project E13 no longer lists). */
export function closeTabs(ws: Workspace, gone: (t: Tab) => boolean): Workspace {
  let next = ws;
  for (let i = next.tabs.length - 1; i >= 0; i--) if (gone(next.tabs[i])) next = closeTab(next, i);
  return next;
}

// ---- Your own order (api.md §33.1, §33.2) ----

/** The own project order; null: back to the default (api.md §33.7 #4). */
export function setGroupOrder(ws: Workspace, groups: string[] | null): Workspace {
  const { groups: _old, ...rest } = ws.order;
  return { ...ws, order: groups === null ? rest : { ...rest, groups } };
}

/** A project's own order of its runs or pipelines; null: back to the automatic order ("Sort by activity"). */
export function setRowOrder(ws: Workspace, kind: RowKind, project: string, list: string[] | null): Workspace {
  const { [project]: _old, ...others } = ws.order[kind] ?? {};
  const lists = list === null ? others : { ...others, [project]: list };
  const rest: ListOrder = kind === 'runs' ? (({ runs: _r, ...o }) => o)(ws.order) : (({ pipelines: _p, ...o }) => o)(ws.order);
  return { ...ws, order: Object.keys(lists).length === 0 ? rest : { ...rest, [kind]: lists } };
}

/** Gone ids leave the order (api.md §33.2): `now` maps each project in the answer to its ids now; a project not in it
 *  (unreadable, or not listed this time) keeps its entry. Nothing gone: the same value. */
export function pruneRows(ws: Workspace, kind: RowKind, now: ReadonlyMap<string, readonly string[]>): Workspace {
  let next = ws;
  for (const [project, list] of Object.entries(ws.order[kind] ?? {})) {
    const ids = now.get(project);
    if (ids === undefined) continue;
    const here = new Set(ids);
    const kept = list.filter((id) => here.has(id));
    if (kept.length !== list.length) next = setRowOrder(next, kind, project, kept.length === 0 ? null : kept);
  }
  return next;
}

/** A project E13 no longer lists: its entries go, as its tabs close (api.md §18.6). Nothing gone: the same value. */
export function pruneProjects(ws: Workspace, known: ReadonlySet<string>): Workspace {
  let next = ws;
  const groups = ws.order.groups;
  if (groups && groups.some((id) => !known.has(id))) {
    const kept = groups.filter((id) => known.has(id));
    next = setGroupOrder(next, kept.length === 0 ? null : kept);
  }
  for (const kind of ['runs', 'pipelines'] as const) {
    for (const project of Object.keys(ws.order[kind] ?? {})) if (!known.has(project)) next = setRowOrder(next, kind, project, null);
  }
  return next;
}

/** A pipeline renamed (E43): the new name takes the old one's place, as `renameTab` does. */
export function renameInOrder(ws: Workspace, project: string, from: string, to: string): Workspace {
  const list = ws.order.pipelines?.[project];
  if (!list || !list.includes(from) || from === to) return ws;
  return setRowOrder(ws, 'pipelines', project, list.filter((x) => x !== to).map((x) => (x === from ? to : x)));
}

// ---- Storage (api.md §18.7) ----

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v !== '';

function readTab(v: unknown): Tab | null {
  if (!isObj(v) || !isStr(v.project) || typeof v.kept !== 'boolean') return null;
  if (v.kind === 'run' && isStr(v.run)) return { kind: 'run', project: v.project, run: v.run, kept: v.kept };
  if (v.kind === 'pipeline' && isStr(v.name)) return { kind: 'pipeline', project: v.project, name: v.name, kept: v.kept };
  if (v.kind === 'git') return { kind: 'git', project: v.project, kept: v.kept };
  if (v.kind === 'files' && (v.run === null || isStr(v.run))) return { kind: 'files', project: v.project, run: v.run, kept: v.kept };
  return null;
}

/** The stored value, checked field by field. Another `v` or anything unreadable: an empty workspace. A tab that cannot be
 *  read is left out; a second preview is kept, so there is never more than one. */
export function parseWorkspace(v: unknown): Workspace {
  if (!isObj(v) || v.v !== 1) return EMPTY_WORKSPACE;
  const view = VIEWS.find((x) => x === v.view) ?? 'runs';
  const read = Array.isArray(v.tabs) ? v.tabs.map(readTab) : [];
  const activeAt = typeof v.active === 'number' && Number.isInteger(v.active) ? v.active : null;
  let tabs: Tab[] = [];
  let active: number | null = null;
  let preview = false;
  read.forEach((t, i) => {
    if (t === null || tabs.some((x) => sameTab(x, t))) return;
    const tab = !t.kept && preview ? { ...t, kept: true } : t;
    preview ||= !tab.kept;
    if (i === activeAt) active = tabs.length;
    tabs = [...tabs, tab];
  });
  const open: Record<string, boolean> = {};
  if (isObj(v.open)) for (const [k, b] of Object.entries(v.open)) if (typeof b === 'boolean') open[k] = b;
  const filter = typeof v.filter === 'string' && v.filter !== '' ? { filter: v.filter } : {};
  const priority = readPriority(v.priority);
  const sort = v.sort === 'priority' ? { sort: 'priority' as const } : {};
  return { view, tabs, active: active ?? (tabs.length > 0 ? 0 : null), open, order: readOrder(v.order), ...filter, ...(priority ? { priority } : {}), ...sort };
}

/** `priority` (api.md §48.8): a filter per view, each a choice or null; anything else is All. */
function readPriority(v: unknown): PriorityFilters | null {
  if (!isObj(v)) return null;
  const runs = isPriorityFilter(v.runs) ? v.runs : null;
  const pipelines = isPriorityFilter(v.pipelines) ? v.pipelines : null;
  return runs === null && pipelines === null ? null : { runs, pipelines };
}

/** A list of ids, each once; anything else: none. */
function readIds(v: unknown): string[] | null {
  return Array.isArray(v) ? [...new Set(v.filter(isStr))] : null;
}

function readLists(v: unknown): Record<string, string[]> | null {
  if (!isObj(v)) return null;
  const lists: Record<string, string[]> = {};
  for (const [k, x] of Object.entries(v)) {
    const ids = readIds(x);
    if (ids !== null && ids.length > 0) lists[k] = ids;
  }
  return Object.keys(lists).length > 0 ? lists : null;
}

/** `order` (api.md §33.1): missing or unreadable is `{}`; an unreadable part is left out. */
function readOrder(v: unknown): ListOrder {
  if (!isObj(v)) return {};
  const order: ListOrder = {};
  const groups = readIds(v.groups);
  if (groups !== null && groups.length > 0) order.groups = groups;
  const runs = readLists(v.runs);
  if (runs !== null) order.runs = runs;
  const pipelines = readLists(v.pipelines);
  if (pipelines !== null) order.pipelines = pipelines;
  return order;
}

export function serializeWorkspace(ws: Workspace): string {
  const order = Object.keys(ws.order).length > 0 ? { order: ws.order } : {};
  const filter = ws.filter === undefined ? {} : { filter: ws.filter };
  const priority = ws.priority === undefined ? {} : { priority: ws.priority };
  const sort = ws.sort === undefined ? {} : { sort: ws.sort };
  return JSON.stringify({
    v: 1, view: ws.view, active: ws.active, tabs: ws.tabs.map((t) => ({ ...address(t), kept: t.kept })), open: ws.open, ...order, ...filter, ...priority, ...sort,
  });
}

/** The recorded runs keep their own key, so recorded tabs never mix with real ones. */
export const workspaceKey = (recorded: boolean) => (recorded ? 'tako.fixtures.workspace' : 'tako.workspace');

export function loadWorkspace(key: string): Workspace {
  try {
    const text = window.localStorage.getItem(key);
    return text === null ? EMPTY_WORKSPACE : parseWorkspace(JSON.parse(text));
  } catch {
    return EMPTY_WORKSPACE;
  }
}

export function saveWorkspace(key: string, ws: Workspace): void {
  try {
    window.localStorage.setItem(key, serializeWorkspace(ws));
  } catch {
    // Not kept; the tabs still work until the page reloads.
  }
}
