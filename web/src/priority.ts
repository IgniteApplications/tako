// Priority and to-dos (api.md §48): the fold of `run-priority` and `run-todo`, and the words, filter and sort the page
// shows. Pure; no React. The server decides what is written; this only folds and words it.
import { PRIORITIES, type Priority, type RunPriority, type TakoEvent, type Templates, type Todo, type TodoCounts } from './contract';

/** The word of each level (api.md §48.1): always shown, in its colour. */
export const PRIORITY_WORDS: Readonly<Record<Priority, string>> = { high: 'High', medium: 'Medium', low: 'Low' };
/** Its colour token (index.css): these three hues mean priority only. */
export const PRIORITY_TOKENS: Readonly<Record<Priority, string>> = { high: '--prio-high', medium: '--prio-medium', low: '--prio-low' };

/** The run's priority (api.md §48.2): the last `run-priority`; null when none, or when the last one cleared it. */
export function foldPriority(events: readonly TakoEvent[]): RunPriority | null {
  const last = events.findLast((e) => e.type === 'run-priority');
  if (last?.type !== 'run-priority' || last.priority === null) return null;
  return { level: last.priority, from: last.from ?? null, at: last.time };
}

/** The run's to-dos in list order (api.md §48.2). `add` appends; an op on an id the list does not hold, an `add` of an id
 *  used before, or a move after an id that is gone is skipped: a hand-edited log never breaks the run. */
export function foldTodos(events: readonly TakoEvent[]): Todo[] {
  let list: Todo[] = [];
  const used = new Set<string>();
  for (const e of events) {
    if (e.type !== 'run-todo') continue;
    if (e.op === 'add') {
      if (used.has(e.todo) || e.text === undefined) continue;
      used.add(e.todo);
      list = [...list, { id: e.todo, text: e.text, done: false }];
      continue;
    }
    const at = list.findIndex((t) => t.id === e.todo);
    if (at === -1) continue;
    switch (e.op) {
      case 'edit':
        if (e.text !== undefined) list = list.map((t, i) => (i === at ? { ...t, text: e.text! } : t));
        break;
      case 'check': case 'uncheck':
        list = list.map((t, i) => (i === at ? { ...t, done: e.op === 'check' } : t));
        break;
      case 'delete':
        list = list.filter((_, i) => i !== at);
        break;
      case 'move': {
        const after = e.after ?? null;
        if (after === e.todo) break;
        const rest = list.filter((_, i) => i !== at);
        const to = after === null ? 0 : rest.findIndex((t) => t.id === after) + 1;
        if (to === 0 && after !== null) break; // after a gone id
        list = [...rest.slice(0, to), list[at], ...rest.slice(to)];
        break;
      }
    }
  }
  return list;
}

/** A row's `todos` (api.md §48.7): null for an empty list. */
export function todoCounts(todos: readonly Todo[]): TodoCounts | null {
  if (todos.length === 0) return null;
  const done = todos.filter((t) => t.done).length;
  return { open: todos.length - done, done };
}

/** The header's and the pipeline row's chip (api.md §48.8): "To-dos 3", the open ones; none open, "To-dos". */
export function todosChip(counts: TodoCounts | null): string {
  return counts === null || counts.open === 0 ? 'To-dos' : `To-dos ${counts.open}`;
}

/** The run row's muted end (api.md §48.8): "2 to-dos", open ones only; none at 0. */
export function todosRowWords(counts: TodoCounts | null): string | null {
  if (counts === null || counts.open === 0) return null;
  return counts.open === 1 ? '1 to-do' : `${counts.open} to-dos`;
}

/** The panel's foot (api.md §48.8): "2 open · 3 done". */
export function todosFoot(todos: readonly Todo[]): string {
  const done = todos.filter((t) => t.done).length;
  return `${todos.length - done} open · ${done} done`;
}

/** E87's `after` for `id` moved to index `to` of `ids` (where it ends up): the id before it then, null for the top. */
export function moveAfter(ids: readonly string[], id: string, to: number): string | null {
  const rest = ids.filter((x) => x !== id);
  return to <= 0 ? null : rest[Math.min(to, rest.length) - 1] ?? null;
}

/** The header chip's tooltip for a copied priority (api.md §48.8). */
export const copiedWords = (pipeline: string): string => `Copied from the pipeline ${pipeline} at start`;

/** "Runs of release start with their own empty list." (api.md §48.8), in a pipeline's panel. */
export const ownListWords = (pipeline: string): string => `Runs of ${pipeline} start with their own empty list.`;

/** A project's pipelines as the page knows them (api.md §48.6): per name its priority and to-dos, and E15's
 *  `pipelines_problem`. The last E15 read, then each E88 and E89 answer. */
export interface PipelineMarks { entries: Record<string, { priority: Priority | null; todos: Todo[] }>; problem: string | null }

/** E15's marks (api.md §48.6): each of the project's own pipelines' entry, and `pipelines_problem`. */
export function marksOf(list: Templates): PipelineMarks {
  const mine = list.templates.filter((t) => t.source === 'repository');
  return { entries: Object.fromEntries(mine.map((t) => [t.name, { priority: t.priority, todos: t.todos }])), problem: list.pipelinesProblem };
}

// ---- The filter (api.md §48.8) ----

/** The filter's choices: a level, or `none` (No priority). All is no filter. */
export const PRIORITY_FILTERS = [...PRIORITIES, 'none'] as const;
export type PriorityFilter = (typeof PRIORITY_FILTERS)[number];
export const PRIORITY_FILTER_WORDS: Readonly<Record<PriorityFilter, string>> = { ...PRIORITY_WORDS, none: 'No priority' };

export const isPriorityFilter = (v: unknown): v is PriorityFilter => PRIORITY_FILTERS.some((f) => f === v);

/** A row's level matches the filter: All (null), `none` for no priority, else the level. */
export function matchesPriority(filter: PriorityFilter | null, level: Priority | null): boolean {
  if (filter === null) return true;
  return filter === 'none' ? level === null : level === filter;
}

// ---- The sort (api.md §48.8, 48.13 #2) ----

/** A row's part while sorted by priority: needs you first, then High, Medium, Low, none. A drop lands only in its own part. */
export type PriorityPart = 'needs' | Priority | 'none';
export const priorityPart = (needs: boolean, level: Priority | null): PriorityPart => (needs ? 'needs' : level ?? 'none');
const RANK: Readonly<Record<PriorityPart, number>> = { needs: 0, high: 1, medium: 2, low: 3, none: 4 };

/** `items` sorted by part, stable: within a part, the order given (your own order, or the automatic one). */
export function byPriority<T>(items: readonly T[], part: (t: T) => PriorityPart): T[] {
  return items.map((t, i) => ({ t, i, r: RANK[part(t)] })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.t);
}
