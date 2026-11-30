// Imported runs (api.md §8): a past Claude Code session as a finished run. Pure; no React.
import type { Imported, RunSummary, TakoEvent } from './contract';

/** The run's `imported`, from its run-started; null for a run Tako conducted. */
export function importedOf(events: readonly TakoEvent[]): Imported | null {
  const first = events.find((e) => e.type === 'run-started');
  return first?.type === 'run-started' ? first.imported ?? null : null;
}

/** "Imported from session 5d0c2e91". */
export function importedWords(i: Imported): string {
  return `Imported from session ${i.session.slice(0, 8)}`;
}

/** The prompt the session sent: `message` of the block's latest block-started. */
export function promptOf(block: string, events: readonly TakoEvent[]): string | null {
  const started = events.findLast((e) => e.type === 'block-started' && e.block === block);
  return started?.type === 'block-started' ? started.message ?? null : null;
}

/** The ready run `tako import` wrote to start the template again: same pipeline, not imported, not started. */
export function readyAgain(runs: readonly RunSummary[], pipeline: string | null): RunSummary | null {
  if (pipeline === null) return null;
  return runs.find((r) => r.state === 'ready' && r.imported === null && r.pipeline === pipeline) ?? null;
}
