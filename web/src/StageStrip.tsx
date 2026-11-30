import { isContainer, type Block, type Graph } from './contract';
import type { RunView } from './fold';
import { statusIcon, statusWords } from './labels';
import styles from './App.module.css';

/** Every block that does work, in source order: stages, runs and gates, out of loops, parallels and uses. */
export function leafBlocks(blocks: readonly Block[]): Block[] {
  return blocks.flatMap((b) => (isContainer(b) ? leafBlocks(b.children) : [b]));
}

/** The pipeline as a slim strip above the focused stage: one chip per block, its state as sign and word. */
export function StageStrip({ graph, run, selectedId, onSelect }: {
  graph: Graph; run: RunView; selectedId: string | null; onSelect: (id: string) => void;
}) {
  return (
    <nav className={styles.strip} aria-label="Pipeline">
      {leafBlocks(graph.blocks).map((b) => {
        const view = run.blocks.get(b.id);
        if (!view) return null;
        return (
          <button
            key={b.id}
            type="button"
            className={`${styles.chip} ${styles[`chip-${view.status}`] ?? ''}`}
            aria-pressed={b.id === selectedId}
            data-status={view.status}
            data-wait={view.status === 'waiting' ? view.wait?.reason : undefined}
            onClick={() => onSelect(b.id)}
          >
            <span aria-hidden="true">{statusIcon(view)}</span> {b.name ?? b.id} · {statusWords(view)}
          </button>
        );
      })}
    </nav>
  );
}
