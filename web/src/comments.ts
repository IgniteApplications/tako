// Comments on diff lines (research idea #1): drafts typed on a diff, sent to the agent as one message. Pure, except
// loadDrafts / saveDrafts, which keep the drafts in the browser. Drafts are UI only, never in the run's log.
import type { Block, BlockFileKind, RunStatus, TakoEvent } from './contract';
import type { DiffLine } from './diff';

export interface LineComment {
  id: string;
  /** The diff it was written on: it shows there, under its line. */
  where: string;
  /** In a diff that spans several repositories (ADR-020): the file's project, as in `project/agent`; absent in one. */
  repo?: string;
  path: string;
  /** The new line's number; on a deleted line, the old one. */
  line: number;
  deleted: boolean;
  /** The line's code, without its + or - sign. */
  code: string;
  text: string;
}

/** `targets`: in the whole-run diff, a file's comments go to this stage instead of the one that changed it last. */
export interface Drafts { comments: LineComment[]; targets: Record<string, string> }

export const NO_DRAFTS: Drafts = { comments: [], targets: {} };

/** `src/a.ts:42`, or `src/a.ts:~7 (deleted)` for a line that is gone; `shop-web/src/a.ts:42` across repositories. */
export function commentPlace(c: Pick<LineComment, 'repo' | 'path' | 'line' | 'deleted'>): string {
  const file = c.repo === undefined ? c.path : `${c.repo}/${c.path}`;
  return c.deleted ? `${file}:~${c.line} (deleted)` : `${file}:${c.line}`;
}

/** By file, then line; at the same number the deleted line first, as the diff shows it. */
const fileOf = (c: LineComment) => (c.repo === undefined ? c.path : `${c.repo}/${c.path}`);
const inDiffOrder = (a: LineComment, b: LineComment) =>
  fileOf(a) !== fileOf(b) ? (fileOf(a) < fileOf(b) ? -1 : 1) : a.line !== b.line ? a.line - b.line : Number(b.deleted) - Number(a.deleted);

/** One message: each comment as `path:line: text` with its line quoted below, by file and line. `outdated`: comments
 *  whose line is no longer in the diff, sent anyway, marked `path:line (outdated): text`. */
export function formatComments(comments: readonly LineComment[], outdated = false): string {
  return [...comments]
    .sort(inDiffOrder)
    .map((c) => `${commentPlace(c)}${outdated ? ' (outdated)' : ''}: ${c.text.trim()}\n>${c.code === '' ? '' : ` ${c.code}`}`)
    .join('\n\n');
}

/** A draft whose line is still in the diff: same file, same number on the same side, same code. A diff read again (a
 *  new end) can move or drop the line; such a draft no longer shows under any line, so it must not go unseen. */
export function stillShown(c: LineComment, lines: readonly DiffLine[]): boolean {
  return lines.some((l) => l.path === c.path && l.text.slice(1) === c.code
    && (c.deleted ? l.kind === 'del' && l.oldLine === c.line : (l.kind === 'add' || l.kind === 'same') && l.newLine === c.line));
}

/** "1 comment", "3 comments". */
export const commentCount = (n: number) => `${n} comment${n === 1 ? '' : 's'}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function readComment(v: unknown): LineComment | null {
  if (!isObj(v)) return null;
  const { id, where, repo, path, line, deleted, code, text } = v;
  if (typeof id !== 'string' || typeof where !== 'string' || typeof path !== 'string' || typeof line !== 'number'
    || typeof deleted !== 'boolean' || typeof code !== 'string' || typeof text !== 'string') return null;
  if (repo !== undefined && typeof repo !== 'string') return null;
  return { id, where, ...(repo === undefined ? {} : { repo }), path, line, deleted, code, text };
}

/** Drafts as the browser kept them; anything unreadable is left out. */
export function readDrafts(v: unknown): Drafts {
  if (!isObj(v)) return NO_DRAFTS;
  const comments = Array.isArray(v.comments) ? v.comments.flatMap((c) => readComment(c) ?? []) : [];
  const targets: Record<string, string> = {};
  if (isObj(v.targets)) for (const [k, t] of Object.entries(v.targets)) if (typeof t === 'string') targets[k] = t;
  return { comments, targets };
}

const STORE = 'tako.diff-comments:';

export function loadDrafts(key: string | null): Drafts {
  if (key === null) return NO_DRAFTS;
  try {
    const raw = window.localStorage.getItem(STORE + key);
    return raw === null ? NO_DRAFTS : readDrafts(JSON.parse(raw));
  } catch {
    return NO_DRAFTS; // storage off, or not JSON: no drafts
  }
}

export function saveDrafts(key: string | null, drafts: Drafts): void {
  if (key === null) return;
  try {
    if (drafts.comments.length === 0 && Object.keys(drafts.targets).length === 0) window.localStorage.removeItem(STORE + key);
    else window.localStorage.setItem(STORE + key, JSON.stringify(drafts));
  } catch {
    // Storage off or full: the drafts live as long as the page.
  }
}

/** Every stage of the pipeline, in order, inside loops, groups and `use` blocks too. */
export function stageIds(blocks: readonly Block[]): string[] {
  return blocks.flatMap((b) => (b.kind === 'stage' ? [b.id] : 'children' in b ? stageIds(b.children) : []));
}

/** Which of `stages` gets the comments on `path` in the whole-run diff of `project` (null: home): the last whose
 *  `block-finished` names the file; none does, the last of them that finished. Null when none finished. */
export function changedBy(events: readonly TakoEvent[], path: string, project: string | null, stages: readonly string[]): string | null {
  const projectOf = new Map<string, string | null>();
  let named: string | null = null;
  let last: string | null = null;
  for (const e of events) {
    if (e.type === 'block-started') projectOf.set(e.block, e.project ?? null);
    if (e.type !== 'block-finished' || !stages.includes(e.block)) continue;
    last = e.block;
    const own = (projectOf.get(e.block) ?? null) === project ? e.files ?? [] : [];
    const other = project === null ? [] : e.project_files?.[project] ?? [];
    if (own.includes(path) || other.includes(path)) named = e.block;
  }
  return named ?? last;
}

/** A gate's diffs from more than one repository (ADR-020): each names its project's handle, home included, so a comment's
 *  path says which repository it is in. From one repository: no handle, paths stay as they are. */
export function withHandles<T extends { kind: BlockFileKind; project: string | null }>(inputs: T[], home: string): (Omit<T, 'project'> & { handle?: string })[] {
  const spans = new Set(inputs.filter((i) => i.kind === 'diff').map((i) => i.project)).size > 1;
  return inputs.map(({ project, ...i }) => (spans && i.kind === 'diff' ? { ...i, handle: project ?? home } : i));
}

/** Why the whole-run diff's comments can't go now, or null: E16 continues a stage only while the run waits or has
 *  ended, not stopped, not archived by hand, with no chat working (api.md §10.4, §17.2). */
export function resultSendBlocked(status: RunStatus | null, byHand: boolean, chatWorking: boolean): string | null {
  if (status === 'stopped') return 'The run was stopped, so no stage can be continued: the comments reach no agent.';
  if (status !== 'waiting' && status !== 'finished') return 'The run is still running; comment when it waits or ends';
  if (byHand) return 'This run is archived. Restore it to send comments.';
  if (chatWorking) return 'A stage is working as a chat. Send when it has finished.';
  return null;
}
