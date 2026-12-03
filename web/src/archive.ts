// History (api.md §17): events -> a run's `archived`, and which runs Archive takes. Pure; no React.
// The same rule as the server's fold (State.rakumod); the recorded server and the run list use it.
import type { Archived, RunStatus, TakoEvent } from './contract';
import { foldStatus, foldUpdated, runEnding } from './fold';
import { foldWorktrees } from './worktree';
import { toMerge, type ResultFacts } from './status';

/** The run finished and nothing opened it again since (api.md §30.1: E16, E54). */
const finished = (events: readonly TakoEvent[]): boolean => runEnding(events) === 'finished';

/** api.md §17.1. Rule 1: the last run-archived or run-restored decides. Rule 2, derived and live: nothing is left to do
 *  in any repository (§19.12: each merged or discarded, or finished with an end commit that changes no file; finished in
 *  the main tree), and your own status is none or the last of its list (§42.3); `at` the later of the last activity and
 *  the status. Else null. */
export function foldArchived(events: readonly TakoEvent[]): Archived | null {
  const mark = events.findLast((e) => e.type === 'run-archived' || e.type === 'run-restored');
  if (mark) return mark.type === 'run-archived' ? { at: mark.time, by: 'user' } : null;
  const last = events.at(-1);
  if (last === undefined) return null;
  const trees = foldWorktrees(events);
  const done = finished(events);
  const nothingLeft = trees.length === 0
    ? done
    : trees.every((w) => w.state === 'merged' || w.state === 'discarded' || (done && w.state === 'committed' && w.files.length === 0));
  if (!nothingLeft) return null;
  const status = foldStatus(events);
  if (status !== null && !status.end) return null;
  const updated = foldUpdated(events) ?? last.time;
  // As instants, as the server's later-time: the two times may carry different offsets (a DST change between them).
  return { at: status !== null && Date.parse(status.at) > Date.parse(updated) ? status.at : updated, by: 'auto' };
}

/** The facts E31 decides on (api.md §17.2), as an E1 row or the open run's fold gives them. */
export interface ArchiveFacts { state: RunStatus; worktrees: readonly ResultFacts[]; archived: Archived | null }

/** E31 archive's refusal (api.md §17.2), or null when Archive takes the run. `result`: it has a result to merge. */
export function archiveRefusal(id: string, f: ArchiveFacts): { error: string; result: boolean } | null {
  const no = (error: string, result = false) => ({ error, result });
  if (f.state === 'running' || f.state === 'waiting' || f.state === 'paused') return no(`Run ${id} is still ${f.state}. Stop it first.`);
  if (f.worktrees.some(toMerge)) return no(`Run ${id} has a result to merge. Merge or discard it — either sends it to History.`, true);
  if (f.state !== 'ready' && f.worktrees.some((w) => w.state === 'open')) return no(`Run ${id} is still committing its result. Try again in a moment.`);
  if (f.archived !== null) return no(`Run ${id} is already in History.`);
  return null;
}

/** Archive shows on a run's row only when E31 would take it (api.md §17.7). */
export function archivable(f: ArchiveFacts): boolean {
  return archiveRefusal('', f) === null;
}

/** "2026-11-27": the day a run went to History, as its row shows it. */
export function archivedDay(a: Archived): string {
  return a.at.slice(0, 10);
}
