// Text snippets (api.md §39): the `#` trigger, inserting a snippet or a command, the picker's keys, and E59's search
// and name rules (the recorded server answers by them). Pure.
import type { ClaudeCommand, Snippet } from './contract';

/** The drag's own type (api.md §39.4): `{scope, name}` beside `text/plain`. */
export const SNIPPET_DRAG = 'application/x-tako-snippet';
/** At most this many rows of each kind in the picker (api.md §39.5). */
export const PICKER_SNIPPETS = 8;
export const PICKER_COMMANDS = 5;
/** E59's `q` is sent this long after the last key (api.md §39.4). */
export const SEARCH_MS = 150;

/** An open `#query` or a `/query` starting the message: where its sign stands and what follows it up to the cursor. */
export interface Trigger { start: number; query: string; kind: '#' | '/' }

/** The `#query` the cursor ends (api.md §39.5): a `#` that starts the box or follows white space, then a letter, then
 *  anything but white space up to the cursor. `# `, `#1`, `C#` and `x#a` stay plain text. */
export function snippetTrigger(text: string, cursor: number): Trigger | null {
  const m = /(?:^|\s)#(\p{L}\S*)$/u.exec(text.slice(0, cursor));
  return m ? { start: cursor - m[1].length - 1, query: m[1], kind: '#' } : null;
}

/** `/` starting the message, the cursor still in that first word: Claude Code's commands, as its own prompt offers
 *  them. `/` alone opens too. */
export function slashTrigger(text: string, cursor: number): Trigger | null {
  const m = /^\/(\S*)$/.exec(text.slice(0, cursor));
  return m ? { start: 0, query: m[1], kind: '/' } : null;
}

/** The trigger at the cursor: with `commands` (the chat box), a leading `/query` first; else a `#query`. */
export function boxTrigger(text: string, cursor: number, commands: boolean): Trigger | null {
  return (commands ? slashTrigger(text, cursor) : null) ?? snippetTrigger(text, cursor);
}

/** The trigger the picker follows: none once Escape closed it at that `#` (the `#query` stays in the box as typed). */
export function openTrigger(text: string, cursor: number, closedAt: number | null, commands = false): Trigger | null {
  const t = boxTrigger(text, cursor, commands);
  return t === null || t.start === closedAt ? null : t;
}

/** A text and where the cursor goes in it. */
export interface Inserted { text: string; cursor: number }

/** `insert` in place of `from`..`to` (the selection, or the `#query`); the cursor after it. */
export function insertAt(text: string, from: number, to: number, insert: string): Inserted {
  return { text: text.slice(0, from) + insert + text.slice(to), cursor: from + insert.length };
}

/** A command (api.md §39.5): `#query` (or the leading `/query`) taken out, `/name ` at the start of the message in place
 *  of a `/word` there; the cursor after it. */
export function insertCommand(text: string, trigger: Trigger, cursor: number, name: string): Inserted {
  const rest = (text.slice(0, trigger.start) + text.slice(cursor)).replace(/^\/\S*[ \t]?|^[ \t]/, '');
  return { text: `${name} ${rest}`, cursor: name.length + 1 };
}

/** What a key does while the picker is open, with `count` rows and `active` the marked one. `none`: the box has it. */
export type PickerMove = { kind: 'move'; active: number } | { kind: 'insert'; active: number } | { kind: 'close' } | { kind: 'none' };

/** ↑ ↓ move (round), Enter or Tab insert the marked row, Escape closes (the `#query` stays). Enter never sends. */
export function pickerKey(key: string, active: number, count: number, mods: { shift?: boolean; composing?: boolean } = {}): PickerMove {
  if (count === 0 || mods.composing) return { kind: 'none' };
  if (key === 'ArrowDown') return { kind: 'move', active: (active + 1) % count };
  if (key === 'ArrowUp') return { kind: 'move', active: (active - 1 + count) % count };
  if ((key === 'Enter' && !mods.shift) || (key === 'Tab' && !mods.shift)) return { kind: 'insert', active: Math.min(Math.max(active, 0), count - 1) };
  if (key === 'Escape') return { kind: 'close' };
  return { kind: 'none' };
}

/** Where the picker opens: on the side of its box with more room in `area` (its panel, within the window), at most as
 *  tall as that room (and `PICKER_MAX`). */
export const PICKER_MAX = 320;
export function pickerPlace(box: { top: number; bottom: number }, area: { top: number; bottom: number }): { below: boolean; maxHeight: number } {
  const gap = 8;
  const above = box.top - area.top - gap;
  const below = area.bottom - box.bottom - gap;
  const room = Math.max(below, above);
  return { below: below > above, maxHeight: Math.max(60, Math.min(PICKER_MAX, Math.floor(room))) };
}

/** A folder as the empty state names it: the project's as `<project>/.tako/snippets/`, a home folder as `~/…`; always
 *  with its trailing `/`. */
export function shortFolder(path: string, project: string | null = null): string {
  const p = path.replace(/\/+$/, '');
  if (project !== null && p.endsWith('/.tako/snippets') && !p.startsWith('~')) return `${project}/.tako/snippets/`;
  return `${p.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~')}/`;
}

/** The text's first line, for a row (api.md §39.4). */
export function firstLine(text: string): string {
  return text.split('\n', 1)[0] ?? '';
}

/** Save as snippet's title: the selection's first non-empty line, cut to 60 (api.md §39.4). */
export function titleFrom(selection: string): string {
  const line = selection.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
  return [...line].slice(0, 60).join('');
}

/** E65's rows whose name has the query, case-free; at most 5 (api.md §39.5). */
export function matchingCommands(commands: readonly ClaudeCommand[], query: string): ClaudeCommand[] {
  const q = query.toLowerCase();
  return commands.filter((c) => c.name.toLowerCase().includes(q)).slice(0, PICKER_COMMANDS);
}

// ---- E59's rules, as the server applies them (api.md §39.1, §39.2) ----

const byTitle = (a: Snippet, b: Snippet): number => {
  const x = a.title.toLowerCase();
  const y = b.title.toLowerCase();
  if (x !== y) return x < y ? -1 : 1;
  return a.scope === b.scope ? 0 : a.scope === 'project' ? -1 : 1;
};

/** E59: no `q`, all by title (case-free), `project` first on a tie. With `q`, every word in the title or the text,
 *  case-free; the title starting with `q` first, then the title holding it, then the text only. */
export function searchSnippets(all: readonly Snippet[], q: string): Snippet[] {
  const query = q.trim().toLowerCase();
  if (query === '') return [...all].sort(byTitle);
  const words = query.split(/\s+/);
  const rank = (s: Snippet) => {
    const title = s.title.toLowerCase();
    return title.startsWith(query) ? 0 : title.includes(query) ? 1 : 2;
  };
  return all
    .filter((s) => words.every((w) => s.title.toLowerCase().includes(w) || s.text.toLowerCase().includes(w)))
    .sort((a, b) => rank(a) - rank(b) || byTitle(a, b));
}

/** The name made from a title (api.md §39.1): NFKD, marks dropped, lower case, each run of other characters `-`, `-` and
 *  `.` trimmed at the ends, cut to 60. Nothing left: null (the server's `400`). */
export function snippetName(title: string): string | null {
  const name = title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '').slice(0, 60);
  return name === '' ? null : name;
}

/** A snippet file as Tako writes it (api.md §39.1): `# <title>`, a blank line, the text, a newline. */
export function snippetFile(title: string, text: string): string {
  return `# ${title}\n\n${text}\n`;
}
