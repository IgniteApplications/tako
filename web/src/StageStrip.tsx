import { isContainer, type Block, type Graph } from './contract';
import type { RunView } from './fold';
import { statusIcon, statusWords } from './labels';
import type { Inferred } from './conduct';
import styles from './App.module.css';

/** Every block that does work, in source order: stages, runs and gates, out of loops, parallels and uses. */
export function leafBlocks(blocks: readonly Block[]): Block[] {
  return blocks.flatMap((b) => (isContainer(b) ? leafBlocks(b.children) : [b]));
}

/** The pipeline as a slim strip above the focused stage: one chip per block, its state as sign and word. */
export function StageStrip({ graph, run, selectedId, onSelect, inferred = null, place = 'line' }: {
  graph: Graph; run: RunView; selectedId: string | null; onSelect: (id: string) => void;
  /** `head`: inside the run header's row 2, at its right end (a one-stage run's single chip); `line`: a line of its own. */
  place?: 'line' | 'head';
  /** A run Claude conducts: each pipeline block's inferred state (api.md §34.6). */
  inferred?: ReadonlyMap<string, Inferred> | null;
}) {
  return (
    <nav className={place === 'head' ? styles.headStrip : styles.strip} aria-label="Pipeline">
      {leafBlocks(graph.blocks).map((b) => {
        const view = run.blocks.get(b.id);
        if (!view) return null;
        const guess = inferred?.get(b.id) ?? null;
        return (
          <button
            key={b.id}
            type="button"
            className={`${styles.chip} ${styles[`chip-${view.status}`] ?? ''}`}
            aria-pressed={b.id === selectedId}
            data-status={view.status}
            data-wait={view.status === 'waiting' ? view.wait?.reason : undefined}
            data-inferred={guess && !guess.exact ? true : undefined}
            onClick={() => onSelect(b.id)}
          >
            <span aria-hidden="true">{guess ? guess.sign : statusIcon(view)}</span> {b.name ?? b.id} · {guess ? guess.word : statusWords(view)}
          </button>
        );
      })}
    </nav>
  );
}
