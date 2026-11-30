// Draw what happened (api.md §34.1): the subagent cards of one execution -> the flow of its agent calls, in columns,
// and where each call is drawn. Pure; no React. It folds the cards `subagentsOf` folds (subagents.ts): the chat view, the
// strip and the flow share that one fold. Nothing is stored.
import type { SubagentCard } from './subagents';

/** One agent call. `id`: its `tool_use_id`, else its `agent_id` (both Claude Code's, so a reload gives the same).
 *  `round`: the nth call of the same agent by the same caller in this execution. `extra`: a call of the conductor to an agent that is not
 *  in the pipeline (api.md §34.6). `columns`: the calls it made itself, drawn inside it by the same rules. */
export interface FlowNode {
  id: string;
  card: SubagentCard;
  round: number;
  extra: boolean;
  columns: FlowColumn[];
}

/** Calls that ran side by side, top to bottom in call order. `label`: "turn N" over the first column of a chat turn. */
export interface FlowColumn {
  turn: number | undefined;
  label: string | null;
  nodes: FlowNode[];
}

/** Where a call sits in the stream: its first line (the main thread's `Agent` line, or its `started` with
 *  `?only=subagents`). Stream line ids, never clock time, and fixed once read: a reload draws the same. */
const at = (c: SubagentCard): number => c.first;

/** The flow of an execution's calls. `inPipeline`: for a conducted run, whether a top-level call's agent is one of the
 *  pipeline's stage agents; absent, no call is marked. */
export function flowOf(cards: readonly SubagentCard[], inPipeline?: (agent: string | null) => boolean): FlowColumn[] {
  const sorted = [...cards].sort((a, b) => at(a) - at(b) || a.order - b.order);
  const index = new Map(sorted.map((c, i) => [c.key, i]));
  // A parent starts before the calls it makes. A call whose parent is not among the cards (its `started` not read), or
  // not before it (a bad line naming itself or a later call), is drawn at the top: no call is lost, none drawn twice.
  const byParent = new Map<string | null, SubagentCard[]>();
  sorted.forEach((c, i) => {
    const p = c.parent === null ? undefined : index.get(c.parent);
    const parent = p !== undefined && p < i ? c.parent : null;
    const siblings = byParent.get(parent);
    if (siblings) siblings.push(c);
    else byParent.set(parent, [c]);
  });
  // Rounds count among one parent's calls: the nth call of the same agent by the same caller.
  const rounds = new Map<string, number>();
  for (const siblings of byParent.values()) {
    const seen = new Map<string, number>();
    for (const c of siblings) {
      if (c.agent === null) continue; // not started yet: no name to count a round of
      const n = (seen.get(c.agent) ?? 0) + 1;
      seen.set(c.agent, n);
      rounds.set(c.key, n);
    }
  }
  const columnsOf = (parent: string | null): FlowColumn[] => {
    const columns: FlowColumn[] = [];
    for (const c of byParent.get(parent) ?? []) {
      const node: FlowNode = {
        id: c.call ?? c.key, card: c, round: rounds.get(c.key) ?? 1,
        extra: parent === null && inPipeline !== undefined && !inPipeline(c.agent), columns: columnsOf(c.key),
      };
      // Joins the current column while a call there has not ended before this one began; never across turns.
      const current = columns.at(-1);
      if (current && current.turn === c.turn && current.nodes.some((n) => n.card.endedAt === null || n.card.endedAt > at(c))) {
        current.nodes.push(node);
        continue;
      }
      const newTurn = parent === null && c.turn !== undefined && current?.turn !== c.turn;
      columns.push({ turn: c.turn, label: newTurn ? `turn ${c.turn}` : null, nodes: [node] });
    }
    return columns;
  };
  return columnsOf(null);
}

/** Every call of a flow, nested ones too, in drawing order. */
export function flowNodes(columns: readonly FlowColumn[]): FlowNode[] {
  return columns.flatMap((col) => col.nodes.flatMap((n) => [n, ...flowNodes(n.columns)]));
}

// ---- Where it is drawn. The sizes match Canvas.module.css (.flowNode and the rest); a card's node grows by them. ----

export const FLOW_NODE_W = 168;
const LINE = 16;
const NODE_PAD = 6;
const NODE_GAP = 8;
const COLUMN_GAP = 28;
const LABEL_H = 18;
const INNER_PAD = 8;

export interface PlacedFlowNode { node: FlowNode; x: number; y: number; width: number; height: number; inner: PlacedFlow | null }
export interface PlacedFlow {
  width: number;
  height: number;
  nodes: PlacedFlowNode[];
  labels: { text: string; x: number; y: number }[];
  /** From each column to the next, as the canvas draws a `parallel`: out of one column's middle, into the next one's. */
  edges: { from: { x: number; y: number }; to: { x: number; y: number } }[];
}

/** How many text lines a call says: its name, its status, and "not in the pipeline". */
export const flowLines = (n: FlowNode): number => 2 + (n.extra ? 1 : 0);
/** The height of a call's own lines, above the calls it made. */
export const flowHead = (n: FlowNode): number => 2 * NODE_PAD + LINE * flowLines(n);

/** Columns left to right, calls top to bottom, each column as wide as its widest call. A new call adds to the last
 *  column, or a column to the right: nothing drawn before it moves left or up. */
export function placeFlow(columns: readonly FlowColumn[]): PlacedFlow {
  const top = columns.some((c) => c.label !== null) ? LABEL_H : 0;
  const nodes: PlacedFlowNode[] = [];
  const labels: PlacedFlow['labels'] = [];
  const boxes: { x: number; y: number; width: number; height: number }[] = [];
  let x = 0;
  for (const col of columns) {
    const sized = col.nodes.map((n) => {
      const inner = n.columns.length > 0 ? placeFlow(n.columns) : null;
      return {
        node: n, inner,
        width: inner ? Math.max(FLOW_NODE_W, inner.width + 2 * INNER_PAD) : FLOW_NODE_W,
        height: flowHead(n) + (inner ? inner.height + INNER_PAD : 0),
      };
    });
    const width = Math.max(...sized.map((s) => s.width));
    let y = top;
    for (const s of sized) {
      nodes.push({ ...s, x, y });
      y += s.height + NODE_GAP;
    }
    const height = y - NODE_GAP - top;
    if (col.label !== null) labels.push({ text: col.label, x, y: 0 });
    boxes.push({ x, y: top, width, height });
    x += width + COLUMN_GAP;
  }
  const edges = boxes.slice(1).map((b, i) => {
    const a = boxes[i];
    return { from: { x: a.x + a.width, y: a.y + a.height / 2 }, to: { x: b.x, y: b.y + b.height / 2 } };
  });
  return {
    width: boxes.length === 0 ? 0 : x - COLUMN_GAP,
    height: boxes.length === 0 ? 0 : top + Math.max(...boxes.map((b) => b.height)),
    nodes, labels, edges,
  };
}

/** Where a nested flow begins inside its call's box. */
export const innerOffset = (n: FlowNode): { x: number; y: number } => ({ x: INNER_PAD, y: flowHead(n) });
