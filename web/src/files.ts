// The Files tab's logic (api.md §49.8), pure: the words of "changed by", the change marks, the open-in-editor link,
// the tree's visible rows, search groups, and which events and answers make it read again. No React.
import type {
  ChangedBy, ChangedFile, FileChange, FileEntry, FileFolder, FileMatch, FileNow, GitFile, TakoEvent,
} from './contract';

/** The tree as read so far: each read folder's E90 answer by its `dir` ('' the top). */
export type Folders = ReadonlyMap<string, FileFolder>;

/** `dir` + `name`, with `/` between. */
export const joinPath = (dir: string, name: string): string => (dir === '' ? name : `${dir}/${name}`);

/** The folder a path is in; '' for the top. */
export const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** A changed file's mark (api.md §49.8): one letter, readable without colour, and the word as its tooltip. */
export function changeMark(change: FileChange | FileNow): { letter: string; word: string } {
  switch (change) {
    case 'modified': return { letter: 'M', word: 'modified' };
    case 'new': return { letter: 'A', word: 'new' };
    case 'deleted': return { letter: 'D', word: 'deleted' };
    case 'conflict': return { letter: 'C', word: 'conflict' };
  }
}

/** One `by` entry in words (api.md §49.6 step 4-6). */
export function byWords(by: ChangedBy): string {
  const stage = by.stage ?? by.block ?? 'a stage';
  switch (by.kind) {
    case 'stage':
      return `changed by ${stage}${by.agent === null ? '' : ` (${by.agent})`}`;
    case 'subagent':
      return `changed by ${by.agent ?? 'a subagent'} in ${stage}`;
    // No Edit or Write call names the file: a shell command wrote it, or you did (api.md §49.6, ledger 1-2).
    case 'command':
      if (by.stage !== null) return `changed in ${by.stage}, not by a Claude edit (a command or you)`;
      return `changed in the conductor's turn${by.turn === null ? '' : ` ${by.turn}`}, not by a Claude edit (a command or you)`;
    case 'turn':
      return `changed during Claude's turn${by.turn === null ? '' : ` ${by.turn}`}${by.agent === null ? '' : ` (${by.agent} edited it)`}`;
    case 'after':
      return 'changed after the run ended';
    case 'working':
      return `changing now in ${stage}${by.agent === null ? '' : ` (${by.agent} edited it)`}`;
    case 'unknown':
      return "changed in this run; no stage's diff names it";
    case 'uncommitted':
      return 'uncommitted, not from this run';
  }
}

/** Whether a `by` entry names a diff the run keeps (E10, or a chat's turn): its line is then a link to it. `after`,
 *  `unknown`, `working` and `uncommitted` have none behind them: plain text. */
export const byHasDiff = (by: ChangedBy): boolean =>
  (by.kind === 'stage' || by.kind === 'subagent' || by.kind === 'command' || by.kind === 'turn') && by.block !== null && by.exec !== null;

/** The diff a "changed by" line opens in the run (api.md §49.8): that execution's, or its turn's, of the tree `project`
 *  (a handle; null home), scrolled to `path`. `at` tells two clicks apart. */
export interface DiffTarget { block: string; exec: number; turn: number | null; project: string | null; path: string; at: number }

export function diffTarget(by: ChangedBy, project: string | null, path: string, at: number): DiffTarget | null {
  if (!byHasDiff(by) || by.block === null || by.exec === null) return null;
  return { block: by.block, exec: by.exec, turn: by.turn, project, path, at };
}

/** "Open in editor" (api.md §49.13 #4): VS Code's link, at the line when there is one. Each name percent-encoded, so a
 *  space or `#` in a folder cannot cut the link. */
export function editorHref(root: string, path: string, line: number | null = null): string {
  const full = `${root.replace(/\/+$/, '')}/${path}`;
  const encoded = full.split('/').map(encodeURIComponent).join('/');
  return `vscode://file${encoded.startsWith('/') ? '' : '/'}${encoded}${line === null ? '' : `:${line}`}`;
}

/** The tooltip of "Open in editor" while Claude works in that tree (api.md §49.8). */
export const WORKING_TIP = 'Claude is working here; what you change now lands in its diff.';

/** One row of the tree as shown: folders open in `open` show their children below them, once they are read. */
export interface TreeRow { path: string; depth: number; entry: FileEntry }

export function visibleRows(folders: Folders, open: ReadonlySet<string>, dir = '', depth = 0): TreeRow[] {
  const folder = folders.get(dir);
  if (!folder) return [];
  return folder.entries.flatMap((entry) => {
    const path = joinPath(dir, entry.name);
    const row: TreeRow = { path, depth, entry };
    const inside = entry.kind === 'folder' && !entry.ignored && open.has(path) ? visibleRows(folders, open, path, depth + 1) : [];
    return [row, ...inside];
  });
}

/** Whether a folder row can open: never an ignored one (api.md §49.3). */
export const opens = (entry: FileEntry): boolean => entry.kind === 'folder' && !entry.ignored;

/** Whether a row is read with E91: a file or a link, never an ignored file (git ignores it: E91 is 404). */
export const reads = (entry: FileEntry): boolean => entry.kind === 'link' || (entry.kind === 'file' && !entry.ignored);

/** Where a tree key moves the focus or what it does (WAI-ARIA tree): Up and Down to the row before and after, Home and
 *  End to the ends, Right opens a closed folder or goes into an open one, Left closes an open folder or goes to the
 *  parent, Enter opens a file or opens and closes a folder. */
export type TreeMove = { focus: string } | { toggle: string } | { open: string } | null;

export function treeKey(rows: readonly TreeRow[], open: ReadonlySet<string>, at: string | null, key: string): TreeMove {
  if (rows.length === 0) return null;
  const i = at === null ? -1 : rows.findIndex((r) => r.path === at);
  if (i === -1) return key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End' ? { focus: rows[0].path } : null;
  const row = rows[i];
  switch (key) {
    case 'ArrowDown': return i + 1 < rows.length ? { focus: rows[i + 1].path } : null;
    case 'ArrowUp': return i > 0 ? { focus: rows[i - 1].path } : null;
    case 'Home': return { focus: rows[0].path };
    case 'End': return { focus: rows[rows.length - 1].path };
    case 'ArrowRight':
      if (!opens(row.entry)) return null;
      if (!open.has(row.path)) return { toggle: row.path };
      return rows[i + 1]?.depth === row.depth + 1 ? { focus: rows[i + 1].path } : null;
    case 'ArrowLeft':
      if (opens(row.entry) && open.has(row.path)) return { toggle: row.path };
      return row.depth > 0 ? { focus: parentOf(row.path) } : null;
    case 'Enter':
      return opens(row.entry) ? { toggle: row.path } : reads(row.entry) ? { open: row.path } : null;
    default:
      return null;
  }
}

/** E93's matches by file, in the order git gave them (api.md §49.8). */
export function matchGroups(matches: readonly FileMatch[]): { path: string; matches: FileMatch[] }[] {
  const groups = new Map<string, FileMatch[]>();
  for (const m of matches) groups.set(m.path, [...(groups.get(m.path) ?? []), m]);
  return [...groups].map(([path, ms]) => ({ path, matches: ms }));
}

/** What E93 takes (api.md §49.5): 1 to 200 characters, one line. */
export const searchable = (q: string): boolean => q.length >= 1 && q.length <= 200 && !/[\r\n]/.test(q);

/** The E2 events after which the open folders and "changed by" are read again (api.md §49.7). */
export function refreshesFiles(e: TakoEvent): boolean {
  if (e.type === 'block-finished') return true;
  if (e.type === 'block-waiting') return e.reason === 'turn';
  return e.type.startsWith('worktree-');
}

/** The open file is read again only when its E90 entry's size or modified time changed (api.md §49.7). */
export function fileMoved(was: { size: number | null; mtime: string | null }, entry: FileEntry | undefined): boolean {
  if (!entry || entry.kind !== 'file') return false;
  return entry.size !== was.size || entry.mtime !== was.mtime;
}

/** The entry of `path` in the folders read so far. */
export function entryOf(folders: Folders, path: string): FileEntry | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return folders.get(parentOf(path))?.entries.find((e) => e.name === name);
}

/** A pipeline's Changed list (api.md §49.8): E46's files as `now`, no "changed by". */
export function gitChanged(files: readonly GitFile[]): ChangedFile[] {
  return files
    .map((f): ChangedFile => ({
      path: f.path,
      now: f.index === 'deleted' || f.tree === 'deleted' ? 'deleted' : f.index === 'added' || f.tree === 'untracked' ? 'new' : 'modified',
      by: [],
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The other projects of a multi-repo run, by the handles run-started froze (api.md §19.2); [] for one repository. */
export function runHandles(events: readonly TakoEvent[]): string[] {
  const started = events.find((e) => e.type === 'run-started');
  return started?.type === 'run-started' && started.projects ? Object.keys(started.projects) : [];
}

/** The language a file is shown in (api.md §49.8), by its extension; null: plain text. */
export const LANGUAGES = ['tako', 'javascript', 'jsx', 'typescript', 'tsx', 'json', 'markdown', 'css', 'html', 'python', 'yaml'] as const;
export type Language = (typeof LANGUAGES)[number];

const BY_EXTENSION: Record<string, Language> = {
  tako: 'tako', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx', ts: 'typescript', mts: 'typescript', cts: 'typescript',
  tsx: 'tsx', json: 'json', jsonl: 'json', md: 'markdown', markdown: 'markdown', css: 'css', html: 'html', htm: 'html', svg: 'html',
  py: 'python', yaml: 'yaml', yml: 'yaml',
};

export function languageOf(path: string): Language | null {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? null : BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? null;
}

/** A search result's line cut to start a few characters before the match (api.md §49.8), so a narrow column never
 *  hides it: `cut` when text before was left out. */
export function matchSnippet(line: string, q: string, caseSensitive: boolean, before = 12): { cut: boolean; pre: string; hit: string; post: string } {
  const col = matchColumn(line, q, caseSensitive);
  if (col < 0 || q === '') return { cut: false, pre: line.trimStart(), hit: '', post: '' };
  const from = col <= before ? 0 : col - before;
  const pre = line.slice(from, col);
  return { cut: from > 0, pre: from > 0 ? pre : pre.trimStart(), hit: line.slice(col, col + q.length), post: line.slice(col + q.length) };
}

/** The folders Tako linked into a run's worktree (runner.md §12, `worktree-created.setup` with `how: link`), of the
 *  tree `project` (a handle; null home), from its last `worktree-created`. */
export function setupLinks(events: readonly TakoEvent[], project: string | null): ReadonlySet<string> {
  const made = events.filter((e) => e.type === 'worktree-created' && (e.project ?? null) === project).at(-1);
  return new Set(made?.type === 'worktree-created' ? made.setup.filter((s) => s.how === 'link').map((s) => s.path) : []);
}

/** A link's target as the tree shows it: relative as stored; an absolute one inside the tree relative to the link's
 *  folder; one outside cut to its last two names. */
export function shortTarget(target: string, root: string | null, dir: string): string {
  if (!target.startsWith('/')) return target;
  const base = root?.replace(/\/+$/, '') ?? null;
  if (base !== null && target.startsWith(`${base}/`)) {
    const to = target.slice(base.length + 1).split('/').filter((p) => p !== '');
    const from = dir === '' ? [] : dir.split('/');
    let same = 0;
    while (same < from.length && same < to.length && from[same] === to[same]) same += 1;
    const up = from.slice(same).map(() => '..');
    return [...up, ...to.slice(same)].join('/') || '.';
  }
  const parts = target.split('/').filter((p) => p !== '');
  return parts.length <= 2 ? target : `…/${parts.slice(-2).join('/')}`;
}

/** The column of the first match of `q` in a line of text (from 0), as git grep matched it; -1 when not found. */
export function matchColumn(line: string, q: string, caseSensitive: boolean): number {
  return caseSensitive ? line.indexOf(q) : line.toLowerCase().indexOf(q.toLowerCase());
}
