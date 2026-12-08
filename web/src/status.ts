// A run's status in words (api.md §15.1): the server sends facts, this turns them into words and "needs you".
// One function for E1 and E33 rows and the open run's live fold. Nothing here is stored.
import type { Graph, RunPause, RunStatus, ScheduleEntry, Wait, WorktreeState } from './contract';
import { isBudgetPause, isDailyPause, pauseWords } from './budget';
import { findBlock } from './graph';
import type { RunView } from './fold';
import { ON_HOLD, RUN_ICON, runWords } from './labels';
import { QUESTION_TOOL } from './questions';

/** One worktree of a run as §15.1 reads it: its state and the files its end commit changed (null: unknown, an older
 *  server). `project`: the handle of the other project it is in (api.md §19.12); null or absent for home. */
export interface ResultFacts { project?: string | null; state: WorktreeState; files: readonly string[] | null }

/** The facts of api.md §15.1 a row is worded from. `worktrees`: one per repository, home first; [] for a run in the main
 *  tree. `home`: the home project's handle, to name its result when another one is settled (api.md §19.12). */
export interface RunFacts {
  state: RunStatus;
  waits: readonly Wait[];
  worktrees: readonly ResultFacts[];
  /** Read only for `ready`; null: not checked (E33, a started run). */
  problems: number | null;
  home?: string;
  /** Why a `paused` run is paused (api.md §23.4); absent or null: not known, read as a pause from E6. */
  pause?: RunPause | null;
  /** Tako is stopped (api.md §37.5): a running run reads "on hold". */
  held?: boolean;
}

/** A result to merge: committed, and its end commit changes a file. Files not known count as changes, so nothing is
 *  silently left out. A commit that changes nothing has nothing to merge (its panel offers Clean up). */
export function toMerge(w: ResultFacts | null): boolean {
  return w?.state === 'committed' && (w.files === null || w.files.length > 0);
}

/** The words that open every row that needs the user; shown bold. */
export const NEEDS_YOU = 'waiting for you';

/** A chat on "your turn": a sign that is not the `!` of a run that needs you (api.md §15.8, 1). */
export const TURN_ICON = '›';

/** api.md §15.1, §19.12, §23.4: not paused and a wait other than a chat's "your turn", paused at its budget, or a result to
 *  merge in any repository. */
export function needsYou(f: Pick<RunFacts, 'state' | 'waits' | 'worktrees' | 'pause'>): boolean {
  return f.worktrees.some(toMerge) || budgetPaused(f) || (f.state !== 'paused' && f.waits.some((w) => w.reason !== 'turn'));
}

/** api.md §46.1, ADR-045: a schedule that is on needs you when it is not installed (it will never fire), its last fire
 *  failed, or the daily budget skipped its last fire while that budget still pauses (`budgetPauses`; warn or off clear
 *  it). Off, never. Facts of E33 or E75; a broken `schedules.json` counts once, beside this. */
export function scheduleNeedsYou(s: { on: boolean; installed: boolean; budgetPauses: boolean; last: ScheduleEntry | null }): boolean {
  if (!s.on) return false;
  if (!s.installed) return true;
  return s.last?.outcome === 'failed' || (s.last?.outcome === 'skipped' && s.last.why === 'daily-budget' && s.budgetPauses);
}

/** A `paused` run that reached its budget or the daily budget (api.md §23.4, §32.5): it needs you, unlike a pause you
 *  made. */
export const budgetPaused = (f: Pick<RunFacts, 'state' | 'pause'>): boolean => f.state === 'paused' && (isBudgetPause(f.pause) || isDailyPause(f.pause));

/** How a result is named in words: the other project's handle, else the home's (`home`). */
const repoName = (w: ResultFacts, home: string) => w.project ?? home;

/** "result to merge", plus the repositories when not all of them have one (api.md §19.12): "result to merge · shop-web".
 *  Null when none has. */
export function mergeWords(worktrees: readonly ResultFacts[], home = 'home'): string | null {
  const open = worktrees.filter(toMerge);
  if (open.length === 0) return null;
  return open.length === worktrees.length ? 'result to merge' : `result to merge · ${open.map((w) => repoName(w, home)).join(', ')}`;
}

/** What became of an ended run's results, none left to merge: "merged", "discarded", "no changes"; per repository when
 *  they differ ("shop merged, shop-web discarded"). Null while one is still open, or without a worktree. */
export function settledWords(worktrees: readonly ResultFacts[], home = 'home'): string | null {
  if (worktrees.length === 0 || worktrees.some((w) => w.state === 'open')) return null;
  const word = (w: ResultFacts) => (w.state === 'committed' ? 'no changes' : w.state);
  const words = worktrees.map(word);
  return words.every((x) => x === words[0]) ? words[0] : worktrees.map((w) => `${repoName(w, home)} ${word(w)}`).join(', ');
}

/** One wait, after "waiting for you · ": "approval · approve", "question · work", "allow Bash · work", "approve plan · work",
 *  "your turn · work", "failed · fix", "permission · fix", "loop limit · fix". `name`: the block's name. */
export function waitWords(w: Wait, name: string): string {
  switch (w.reason) {
    case 'gate':
      return `approval · ${name}`;
    case 'question':
      return `question · ${name}`;
    case 'tool':
      if (w.tool === QUESTION_TOOL) return `question · ${name}`;
      return w.tool === 'ExitPlanMode' ? `approve plan · ${name}` : `allow ${w.tool ?? 'a tool'} · ${name}`;
    case 'turn':
      return `your turn · ${name}`;
    case 'failure':
      return `failed · ${name}`;
    case 'permission':
      return `permission · ${name}`;
    case 'loop-limit':
      return `loop limit · ${name}`;
  }
}

/** A row's sign and words, and whether it needs the user. `problem` for a run file that does not parse. */
export interface RunStatusView { icon: string; words: string; needsYou: boolean; problem: boolean }

/** The block's name: its name in the graph when the UI has it, else its id. */
export function blockNamer(graph: Graph | null | undefined): (id: string) => string {
  return (id) => {
    const b = graph ? findBlock(graph.blocks, id) : null;
    return b?.name ?? id;
  };
}

/** The words of the table in api.md §15.1 and §23.4. Several waits are joined by ", ", the ones that need the user first.
 *  `now`: a budget pause's resume time reads as HH:MM today, else with its weekday. */
export function runStatus(f: RunFacts, name: (block: string) => string = (id) => id, now: Date = new Date()): RunStatusView {
  if (f.state === 'ready') {
    return (f.problems ?? 0) > 0
      ? { icon: '!', words: 'problem', needsYou: false, problem: true }
      : { icon: RUN_ICON.ready, words: runWords('ready'), needsYou: false, problem: false };
  }
  const ended = f.state === 'finished' || f.state === 'stopped';
  // A paused run's waits read "paused" (§15.8, 3); an ended run has none open.
  const open = ended || f.state === 'paused' ? [] : f.waits;
  const yours = [
    ...[f.state === 'paused' ? pauseWords(f.pause, now) : null].filter((x) => x !== null),
    ...open.filter((w) => w.reason !== 'turn').map((w) => waitWords(w, name(w.block))),
    ...[mergeWords(f.worktrees, f.home)].filter((x) => x !== null),
  ];
  const turns = open.filter((w) => w.reason === 'turn').map((w) => waitWords(w, name(w.block)));
  if (yours.length > 0) return { icon: '!', words: `${NEEDS_YOU} · ${[...yours, ...turns].join(', ')}`, needsYou: true, problem: false };
  if (turns.length > 0) return { icon: TURN_ICON, words: turns.join(', '), needsYou: false, problem: false };
  if (ended) {
    const base = f.state === 'finished' ? 'done' : 'stopped';
    const settled = settledWords(f.worktrees, f.home);
    const result = settled === null ? '' : ` · ${settled}`;
    return { icon: RUN_ICON[f.state], words: `${base}${result}`, needsYou: false, problem: false };
  }
  if (f.held && f.state === 'running') return { icon: ON_HOLD.icon, words: ON_HOLD.words, needsYou: false, problem: false };
  return { icon: RUN_ICON[f.state], words: runWords(f.state), needsYou: false, problem: false };
}

/** The open run's waits from its fold, as E1 sends them: every block with an open `block-waiting`, in block id order. */
export function foldedWaits(run: RunView): Wait[] {
  return [...run.blocks.entries()]
    .flatMap(([block, v]) => (v.status === 'waiting' && v.wait !== null
      ? [{ block, reason: v.wait.reason, tool: v.wait.reason === 'tool' ? v.wait.tool ?? null : null }]
      : []))
    .sort((a, b) => (a.block < b.block ? -1 : a.block > b.block ? 1 : 0));
}
