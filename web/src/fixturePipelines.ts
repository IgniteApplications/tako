// E88 and E89 on the recorded server (api.md §48.6, §48.9): `~/.tako/pipelines.json` in memory, checked as the server
// checks it. The to-do checks (§48.4) serve E87 too (fixtureSource.ts): one op on the list as it is now.
import { PRIORITIES, TODO_OPS, type PipelineEntry, type Priority, type Todo, type TodoBody } from './contract';
import { Refused, type PipelinesApi } from './data';

/** At most this many to-dos in one list, open and done together (api.md §48.4). */
export const MAX_TODOS = 100;
const MAX_TEXT = 200;
const CONTROL = /[\u0000-\u001f\u007f]/;
const graphemes = (text: string) => [...new Intl.Segmenter().segment(text)].length;

/** The 409 of a to-do that is not in the list (api.md §48.4). */
export const GONE_WORDS = 'That to-do is gone: it was deleted, perhaps in another tab.';
/** The 409 of a file that does not parse (api.md §48.5), for `path`. */
export const brokenWords = (path: string) => `${path} is not valid JSON; fix or delete it first.`;

/** E86's and E88's check (api.md §48.4): a level or null; anything else is the server's 400. */
export function checkedPriority(v: unknown): Priority | null {
  if (v === null) return null;
  const level = PRIORITIES.find((p) => p === v);
  if (level === undefined) throw new Refused(400, 'priority is high, medium, low, or null.');
  return level;
}

/** One op applied to `todos` as E87 and E89 check it (api.md §48.4). `used`: every id the list ever had, so a new one is
 *  never one of them. Answers the list after it, the op's id, and whether anything changed (unchanged writes nothing). */
export function applyTodo(
  todos: readonly Todo[], body: TodoBody, used: ReadonlySet<string>,
): { todos: Todo[]; todo: string; changed: boolean } {
  const op: unknown = body.op;
  if (!TODO_OPS.some((o) => o === op)) throw new Refused(400, 'op is add, edit, check, uncheck, move or delete.');
  const text = (): string => {
    const t = 'text' in body && typeof body.text === 'string' ? body.text.trim() : '';
    const n = graphemes(t);
    if (n < 1 || n > MAX_TEXT || CONTROL.test(t)) throw new Refused(400, 'A to-do is one line of 1 to 200 characters.');
    return t;
  };
  if (body.op === 'add') {
    const t = text();
    if (todos.length >= MAX_TODOS) throw new Refused(400, `A list holds at most ${MAX_TODOS} to-dos. Delete some done ones first.`);
    const id = newTodoId(used);
    return { todos: [...todos, { id, text: t, done: false }], todo: id, changed: true };
  }
  const at = todos.findIndex((t) => t.id === body.todo);
  if (at === -1) throw new Refused(409, GONE_WORDS);
  const same = { todos: [...todos], todo: body.todo, changed: false };
  switch (body.op) {
    case 'edit': {
      const t = text();
      return t === todos[at].text ? same : { todos: todos.map((x, i) => (i === at ? { ...x, text: t } : x)), todo: body.todo, changed: true };
    }
    case 'check': case 'uncheck': {
      const done = body.op === 'check';
      return todos[at].done === done ? same : { todos: todos.map((x, i) => (i === at ? { ...x, done } : x)), todo: body.todo, changed: true };
    }
    case 'delete':
      return { todos: todos.filter((_, i) => i !== at), todo: body.todo, changed: true };
    case 'move': {
      if (body.after === body.todo) throw new Refused(400, "after: another to-do's id, or null for the top.");
      const rest = todos.filter((_, i) => i !== at);
      const to = body.after === null ? 0 : rest.findIndex((x) => x.id === body.after) + 1;
      if (body.after !== null && to === 0) throw new Refused(409, GONE_WORDS);
      if (to === at) return same;
      return { todos: [...rest.slice(0, to), todos[at], ...rest.slice(to)], todo: body.todo, changed: true };
    }
  }
}

let made = 0;
/** `t-` and 6 hex characters, never one in `used` (api.md §48.4). Counted, so a recorded test reads the same ids. */
export function newTodoId(used: ReadonlySet<string>): string {
  let id: string;
  do {
    made += 1;
    id = `t-${(0xa00000 + made).toString(16)}`;
  } while (used.has(id));
  return id;
}

/** One pipeline's entry as the file keeps it, with the ids its list ever had. */
interface Stored { priority: Priority | null; todos: Todo[]; used: Set<string> }

/** `~/.tako/pipelines.json` of the recorded server (api.md §48.5): entries by E13 project id, then pipeline name. */
export interface PipelinesFile { projects: Map<string, Map<string, Stored>> }

/** A file seeded with entries (E15 rows' `priority` and `todos`, as `priority/templates.shop.json` holds them). */
export function pipelinesFile(seed: Record<string, readonly { name: string; priority: Priority | null; todos: readonly Todo[] }[]> = {}): PipelinesFile {
  return {
    projects: new Map(Object.entries(seed).map(([project, rows]) => [project, new Map(rows
      .filter((r) => r.priority !== null || r.todos.length > 0)
      .map((r) => [r.name, { priority: r.priority, todos: r.todos.map((t) => ({ ...t })), used: new Set(r.todos.map((t) => t.id)) }]))])),
  };
}

/** E88, E89, what E15 lists per row, and E43's move, over `file`. `exists`: E15 lists the pipeline in the project (else the
 *  server's 404); `projectName` for its words. `broken`: the file does not parse (the 409's words), so E88 and E89 refuse
 *  and E15 says `pipelines_problem`; null while it reads. */
export function fixturePipelines(
  file: PipelinesFile, exists: (project: string, name: string) => boolean, projectName: (project: string) => string, broken: () => string | null,
): {
  api: PipelinesApi;
  /** E15's row fields; a broken file gives none. */
  entry(project: string, name: string): { priority: Priority | null; todos: Todo[] };
  /** The priority a new run of `name` copies at start (api.md §48.3); a broken file never stops a start: none. */
  startPriority(project: string, name: string): Priority | null;
  /** E43 moves the entry (api.md §48.5); a broken file refuses the rename first. */
  renamed(project: string, from: string, to: string): void;
  /** Throws E43's 409 while the file does not parse. */
  readable(): void;
  /** E15's `pipelines_problem`. */
  problem(): string | null;
} {
  const readable = () => {
    const b = broken();
    if (b !== null) throw new Refused(409, b);
  };
  const stored = (project: string, name: string): Stored | undefined => file.projects.get(project)?.get(name);
  const answer = (name: string, s: Stored | undefined, todo: string | null): PipelineEntry => ({
    pipeline: name, priority: s?.priority ?? null, todos: (s?.todos ?? []).map((t) => ({ ...t })), todo,
  });
  const change = (project: string, name: string): Stored => {
    readable();
    if (!exists(project, name)) throw new Refused(404, `There is no pipeline "${name}" in ${projectName(project)}.`);
    let p = file.projects.get(project);
    if (!p) file.projects.set(project, (p = new Map()));
    let s = p.get(name);
    if (!s) p.set(name, (s = { priority: null, todos: [], used: new Set() }));
    return s;
  };
  return {
    api: {
      setPriority: (project, name, priority) => Promise.resolve().then(() => {
        const s = change(project, name);
        s.priority = checkedPriority(priority);
        return answer(name, s, null);
      }),
      todo: (project, name, body) => Promise.resolve().then(() => {
        const s = change(project, name);
        const next = applyTodo(s.todos, body, s.used);
        s.todos = next.todos;
        s.used.add(next.todo);
        return answer(name, s, next.todo);
      }),
    },
    entry: (project, name) => {
      const s = broken() === null ? stored(project, name) : undefined;
      return { priority: s?.priority ?? null, todos: (s?.todos ?? []).map((t) => ({ ...t })) };
    },
    startPriority: (project, name) => (broken() === null ? stored(project, name)?.priority ?? null : null),
    renamed: (project, from, to) => {
      const p = file.projects.get(project);
      const s = p?.get(from);
      if (!p || !s || from === to) return;
      p.delete(from);
      p.set(to, s);
    },
    readable,
    problem: broken,
  };
}
