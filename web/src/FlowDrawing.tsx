// Draw what happened (api.md §34.1): a placed flow (flow.ts) as boxes and lines. A picture of a stream, as a status is:
// no graph nodes, no edit handles. A click on a call opens its card in the chat.
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { innerOffset, type PlacedFlow, type PlacedFlowNode } from './flow';
import { formatDuration, formatTokens } from './labels';
import { subagentSign } from './subagents';
import styles from './Canvas.module.css';

function Call({ placed, onCall }: { placed: PlacedFlowNode; onCall: (key: string) => void }) {
  const { node, x, y, width, height, inner } = placed;
  const { card } = node;
  const { sign, word } = subagentSign(card);
  const ended = card.endedAt !== null;
  const numbers = ended
    ? [card.tokens === null ? null : formatTokens(card.tokens), card.ms === null ? null : formatDuration(card.ms / 1000)].filter((t) => t !== null)
    : [];
  const name = `${card.agent ?? 'Agent'}${node.round >= 2 ? ` · round ${node.round}` : ''}`;
  const at = innerOffset(node);
  return (
    <div
      className={`${styles.flowNode} ${card.status === 'asks' ? styles.flowAsks : ''} ${node.extra ? styles.flowExtra : ''}`}
      style={{ left: x, top: y, width, height }}
      data-status={card.status}
      data-call={node.id}
    >
      <button
        type="button"
        className={styles.flowCall}
        title={card.job ?? undefined}
        aria-label={`${name} · ${word}${node.extra ? ' · not in the pipeline' : ''}`}
        onClick={(ev) => {
          ev.stopPropagation(); // the call, not the stage: the chat opens at its card
          onCall(card.key);
        }}
      >
        <span className={styles.flowName}>{name}</span>
        <span className={styles.flowStatus}>
          <span aria-hidden="true">{sign}</span> {word}{numbers.length > 0 && ` · ${numbers.join(' · ')}`}
        </span>
        {node.extra && <span className={styles.flowStatus}>not in the pipeline</span>}
      </button>
      {inner && (
        <div className={styles.flowInner} style={{ left: at.x, top: at.y }}>
          <FlowDrawing placed={inner} onCall={onCall} />
        </div>
      )}
    </div>
  );
}

/** The flow at its own size: `placed.width` by `placed.height`. */
export function FlowDrawing({ placed, onCall, label }: { placed: PlacedFlow; onCall: (key: string) => void; label?: string }) {
  return (
    <div className={styles.flowArea} style={{ width: placed.width, height: placed.height }} role={label ? 'group' : undefined} aria-label={label}>
      <svg className={styles.flowLines} width={placed.width} height={placed.height} aria-hidden="true">
        {placed.edges.map((e, i) => {
          const mid = (e.from.x + e.to.x) / 2;
          return <path key={i} d={`M ${e.from.x} ${e.from.y} H ${mid} V ${e.to.y} H ${e.to.x}`} />;
        })}
      </svg>
      {placed.labels.map((l) => (
        <span key={`${l.text}@${l.x}`} className={styles.flowLabel} style={{ left: l.x, top: l.y }}>{l.text}</span>
      ))}
      {placed.nodes.map((n) => <Call key={n.node.id} placed={n} onCall={onCall} />)}
    </div>
  );
}

/** A scrolled box for a flow: it opens at the latest call (the right end) and follows new calls while the reader stays
 *  there; scrolled back, it stays where they put it. */
export function FlowScroller({ width, className, children }: { width: number; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    const b = box.current;
    if (b && atEnd.current) b.scrollLeft = b.scrollWidth;
  }, [width]);
  return (
    <div
      ref={box}
      className={className ?? styles.flowScroll}
      onScroll={(ev) => {
        const b = ev.currentTarget;
        atEnd.current = b.scrollLeft + b.clientWidth >= b.scrollWidth - 40;
      }}
    >
      {children}
    </div>
  );
}

/** The flow as a band above the full-width chat (api.md §34.2): live, closed with one click, the choice kept per tab. */
export function FlowBand({ placed, calls, open, onOpen, onCall }: {
  placed: PlacedFlow; calls: number; open: boolean; onOpen: (open: boolean) => void; onCall: (key: string) => void;
}) {
  return (
    <section className={styles.band} aria-label="Agent calls">
      <button type="button" className={styles.bandToggle} aria-expanded={open} onClick={() => onOpen(!open)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> Agent calls · {calls}
      </button>
      {open && (
        <FlowScroller width={placed.width}>
          <FlowDrawing placed={placed} onCall={onCall} label="Flow" />
        </FlowScroller>
      )}
    </section>
  );
}
