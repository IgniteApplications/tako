// graph -> positions. Pure; no React. Blocks run left to right; loops and uses put their children
// in a row, parallels stack theirs in a column. The top-level row wraps at a width, like lines of text,
// so a long pipeline reads row by row. Positions of children are relative to their container.
import { isContainer, type Block, type Graph } from './contract';

export const BLOCK_W = 260;
export const BLOCK_H = 150;
/** Between two blocks of a row (or a column). */
export const GAP = 40;
const PAD = 20;
/** Between wrapped rows: room for the edge that runs back to the next row's start. */
const ROW_GAP = 80;
/** The widest a top-level row grows before the next block starts a new row: five cards and their
 *  gaps, or the bugfix loop with its gate and last stage. A narrow canvas asks for less (Canvas.tsx). */
export const ROW_W = 6 * BLOCK_W;
/** How wide a row may be so it fits a canvas `canvasWidth` wide at `zoom`, less the fit's margin
 *  (React Flow's fitView pads 10% a side). Unmeasured (0): ROW_W. */
export function rowWidthFor(canvasWidth: number, zoom: number): number {
  if (canvasWidth <= 0) return ROW_W;
  return Math.min(ROW_W, Math.max(BLOCK_W, (0.8 * canvasWidth) / zoom));
}
/** A container's title and state line; a loop adds its rounds on a line of their own. Matches Canvas.module.css. */
const header = (block: Block) => (block.kind === 'loop' ? 80 : 60);

export interface PlacedNode {
  id: string;
  block: Block;
  parentId?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `wrapY`: set on the edge from the end of one top-level row to the start of the next; the
 *  absolute y of the gap between the two rows, where the edge runs back to the left. */
export interface PlacedEdge { id: string; source: string; target: string; wrapY?: number }

export interface Layout { nodes: PlacedNode[]; edges: PlacedEdge[] }

interface Size { width: number; height: number }

/** The height of a leaf card, from what it says (card.ts). */
export type LeafHeight = (block: Block) => number;
/** The width of a leaf card: BLOCK_W, or wider for a stage that draws its flow (api.md §34.2). */
export type LeafWidth = (block: Block) => number;
/** Room a container adds under its children, beyond PAD: the builder's lines that run there (builderRules.ts `linesUnder`). */
export type Below = (block: Block) => number;

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const gaps = (n: number) => GAP * Math.max(0, n - 1);

function size(block: Block, leaf: LeafHeight, below: Below, wide: LeafWidth): Size {
  if (!isContainer(block)) return { width: wide(block), height: leaf(block) };
  const kids = block.children.map((c) => size(c, leaf, below, wide));
  if (block.kind === 'parallel') {
    return {
      width: Math.max(BLOCK_W, ...kids.map((k) => k.width)) + 2 * PAD,
      height: header(block) + sum(kids.map((k) => k.height)) + gaps(kids.length) + PAD + below(block),
    };
  }
  return {
    width: Math.max(BLOCK_W, sum(kids.map((k) => k.width)) + gaps(kids.length)) + 2 * PAD,
    height: header(block) + Math.max(0, ...kids.map((k) => k.height)) + PAD + below(block),
  };
}

/** Splits the top-level blocks into rows no wider than `max`; a block wider on its own gets a row. */
function rows(blocks: Block[], leaf: LeafHeight, max: number, below: Below, wide: LeafWidth): Block[][] {
  const out: Block[][] = [];
  let width = 0;
  for (const b of blocks) {
    const w = size(b, leaf, below, wide).width;
    const row = out.at(-1);
    if (row && width + GAP + w <= max) {
      row.push(b);
      width += GAP + w;
    } else {
      out.push([b]);
      width = w;
    }
  }
  return out;
}

/** `leaf` sizes each card to its content; without it every card is BLOCK_H tall.
 *  `rowWidth`: where the top-level row wraps. `below`: extra room under a container's children (none on the run canvas).
 *  `wide`: each leaf's width; without it every card is BLOCK_W wide. */
export function layout(
  graph: Graph, leaf: LeafHeight = () => BLOCK_H, rowWidth = ROW_W, below: Below = () => 0, wide: LeafWidth = () => BLOCK_W,
): Layout {
  const nodes: PlacedNode[] = [];
  const edges: PlacedEdge[] = [];

  const chain = (blocks: Block[]) => {
    for (let i = 1; i < blocks.length; i++) {
      const source = blocks[i - 1].id;
      const target = blocks[i].id;
      edges.push({ id: `${source}->${target}`, source, target });
    }
  };

  // Places `blocks` in a row (or a column) inside an area starting at (left, top). A row centres its
  // blocks on the area's height, so the edges between them run straight; a column centres on its width.
  const place = (blocks: Block[], parentId: string | undefined, left: number, top: number, area: number, column: boolean) => {
    let x = left;
    let y = top;
    for (const b of blocks) {
      const s = size(b, leaf, below, wide);
      const px = column ? left + (area - s.width) / 2 : x;
      const py = column ? y : top + (area - s.height) / 2;
      nodes.push({ id: b.id, block: b, parentId, x: px, y: py, width: s.width, height: s.height });
      if (isContainer(b)) {
        const isColumn = b.kind === 'parallel';
        const inner = isColumn ? s.width - 2 * PAD : s.height - header(b) - PAD - below(b);
        place(b.children, b.id, PAD, header(b), inner, isColumn);
        if (!isColumn) chain(b.children);
      }
      if (column) y += s.height + GAP;
      else x += s.width + GAP;
    }
  };

  let top = 0;
  let previous: { last: string; gapY: number } | null = null;
  for (const row of rows(graph.blocks, leaf, rowWidth, below, wide)) {
    const height = Math.max(...row.map((b) => size(b, leaf, below, wide).height));
    place(row, undefined, 0, top, height, false);
    chain(row);
    if (previous) {
      const source = previous.last;
      const target = row[0].id;
      edges.push({ id: `${source}->${target}`, source, target, wrapY: previous.gapY });
    }
    previous = { last: row[row.length - 1].id, gapY: top + height + ROW_GAP / 2 };
    top += height + ROW_GAP;
  }
  return { nodes, edges };
}
