// The git panel's rules (api.md §29.10), as plain functions over E46's answer. No React.
import type { GitDraft, GitFile, GitStatus } from './contract';

/** A file's checkbox: `on` staged as a whole, `partly` staged in part (a dash), `off` nothing staged. */
export type Tick = 'on' | 'partly' | 'off';

export function tickOf(f: GitFile): Tick {
  if (f.index === null) return 'off';
  return f.tree === null ? 'on' : 'partly';
}

/** A click on the checkbox: `on` unstages the file, `off` and `partly` stage the whole file (api.md §29.10). */
export const stagesOnClick = (f: GitFile): boolean => tickOf(f) !== 'on';

/** A file Claude is changing waits for its turn to end before it can be ticked; unticking is always allowed (§29.3). */
export const canClick = (f: GitFile): boolean => !(f.changing && stagesOnClick(f));

/** The file's state in words: modified, new, deleted, renamed from …, conflict (api.md §29.10). */
export function stateWords(f: GitFile): string {
  if (f.conflicted) return 'conflict';
  if (f.index === 'renamed') return f.from === null ? 'renamed' : `renamed from ${f.from}`;
  if (f.index === 'added' || f.tree === 'untracked') return 'new';
  if (f.index === 'deleted' || f.tree === 'deleted') return 'deleted';
  if (f.index === 'typechange' || f.tree === 'typechange') return 'type changed';
  return 'modified';
}

/** Which diffs a file has (E47): the staged one when something is staged, the other when something is not. */
export function diffsOf(f: GitFile): { staged: boolean; label: string }[] {
  const out: { staged: boolean; label: string }[] = [];
  if (f.index !== null) out.push({ staged: true, label: 'Staged' });
  if (f.tree !== null) out.push({ staged: false, label: 'Not staged' });
  return out;
}

export const stagedCount = (s: GitStatus): number => s.files.filter((f) => f.index !== null).length;

/** Commit is off with nothing staged or an empty message (api.md §29.10). */
export const canCommit = (s: GitStatus, message: string): boolean => stagedCount(s) > 0 && message.trim() !== '';

/** "fetched 3 min ago"; never fetched: "never fetched". Unreadable or future times read "just now". */
export function fetchedWords(iso: string | null, nowMs: number): string {
  if (iso === null) return 'never fetched';
  const then = Date.parse(iso);
  const minutes = Number.isNaN(then) ? 0 : Math.floor((nowMs - then) / 60_000);
  if (minutes < 1) return 'fetched just now';
  if (minutes < 60) return `fetched ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `fetched ${hours} h ago` : `fetched ${Math.floor(hours / 24)} d ago`;
}

/** What a draft cost, to a tenth of a cent: "$0.004". */
export const draftCost = (dollars: number): string => `$${dollars.toFixed(dollars < 0.01 ? 3 : 2)}`;

/** The first line with text in it: what one quiet line can hold of git's words. */
export function firstLine(text: string): string {
  return text.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
}

/** "09:12" of a local time. */
export function hourMinute(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The quiet line under the header after a background fetch failed (api.md §29.10). */
export function fetchFailedWords(at: Date, error: string, output: string | null): string {
  return `Fetch failed at ${hourMinute(at)}: ${firstLine(output ?? error) || firstLine(error)}`;
}

/** The git command a panel action ran, as the Ask Claude task names it (api.md §29.1 "What Tako runs"). */
export function gitCommand(action: 'stage' | 'unstage' | 'commit' | 'fetch' | 'pull' | 'push'): string {
  return {
    stage: 'git add', unstage: 'git restore --staged', commit: 'git commit', fetch: 'git fetch', pull: 'git pull --ff-only', push: 'git push',
  }[action];
}

/** Ask Claude under a git failure (api.md §29.10): Just Claude's task in the main folder. */
export function askClaudeTask(command: string, output: string): string {
  return `This git command failed in this folder: ${command}. Output: ${output}. Find out why and tell me how to fix it. Do not commit, push or change history without asking me.`;
}

/** Ask Claude after a diverged pull (api.md §29.10). */
export function divergedTask(branch: string, upstream: string): string {
  return `Bring ${branch} up to date with ${upstream}. Never force-push. Show me the plan before you change history.`;
}

/** The commit box of one project (api.md §29.10): what was typed, a draft waiting for "Replace your message?", and the
 *  last draft's cost. Kept in the page for the session, so a tab switch or a closed Changes tab keeps it. */
export interface CommitBox { text: string; pending: string | null; drafted: GitDraft | null }
export const EMPTY_COMMIT_BOX: CommitBox = { text: '', pending: null, drafted: null };

/** A draft came: it fills an empty box; over typed text it waits for "Replace your message?". */
export function draftArrived(box: CommitBox, d: GitDraft): CommitBox {
  return box.text.trim() === '' ? { text: d.message, pending: null, drafted: d } : { ...box, pending: d.message, drafted: d };
}

/** `sent` was committed: the box empties, unless it was typed on meanwhile; then the new words stay. */
export function committed(box: CommitBox, sent: string): CommitBox {
  return box.text === sent ? EMPTY_COMMIT_BOX : { ...box, pending: null, drafted: null };
}

/** Why Commit is off, in one line; null when it is on (api.md §29.10). */
export function commitOffWhy(s: GitStatus, message: string): string | null {
  if (stagedCount(s) === 0) return 'Tick a file to commit';
  return message.trim() === '' ? 'Write a message' : null;
}

/** The "All" checkbox over the list: ticked when every file is staged, a dash when some are, empty when none. */
export function allTick(files: readonly GitFile[]): Tick {
  if (files.length > 0 && files.every((f) => tickOf(f) === 'on')) return 'on';
  return files.some((f) => f.index !== null) ? 'partly' : 'off';
}

/** A click on "All", as one E48 call: stages every file not yet wholly staged, skipping files Claude is changing
 *  (`skipped` counts them); with nothing left to stage, unstages every staged file. Null: nothing to do. */
export function allClick(files: readonly GitFile[]): { paths: string[]; staged: boolean; skipped: number } | null {
  const open = files.filter((f) => tickOf(f) !== 'on');
  const stage = open.filter((f) => !f.changing);
  if (stage.length > 0) return { paths: stage.map((f) => f.path), staged: true, skipped: open.length - stage.length };
  const unstage = files.filter((f) => f.index !== null);
  return unstage.length > 0 ? { paths: unstage.map((f) => f.path), staged: false, skipped: 0 } : null;
}

export const skippedWords = (n: number): string => `Skipped ${n} file${n === 1 ? '' : 's'} Claude is changing.`;
