import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import {
  BaseEdge, Handle, Position, ReactFlow, getSmoothStepPath, useReactFlow, useViewportStore,
  type Edge, type EdgeProps, type Node, type NodeProps, type Rect,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { isContainer, type Block, type Graph } from './contract';
import type { BlockView, RunView } from './fold';
import { cardHeight, cardText } from './card';
import { layout, rowWidthFor, type PlacedNode } from './layout';
import { READABLE, fitOn, intoView } from './builderRules';
import { blockProject, blockTitle, blockWorker, limitWaiting, loopRounds, statusIcon, statusWords, withoutProject } from './labels';
import { Badge } from './Badge';
import { CHILD_CAP, childLines, subagentSign, type SubagentCard } from './subagents';
import styles from './Canvas.module.css';

/** `repo`: the other project the block works in, its handle and its E13 name (the badge). `subagents`: the stage's
 *  children (api.md §25.7), drawn under its card inside the node; `cardHeight` is the card's own height then. */
type NodeData = {
  block: Block; view: BlockView; worker: string | null; repo: Repo | null; selected: boolean;
  subagents: SubagentCard[]; cardHeight: number; onChild: ((block: string, subagent: string | null) => void) | null;
};
type Repo = { handle: string; name: string };
type BlockNode = Node<NodeData, 'block' | 'container'>;

function Status({ view }: { view: BlockView }) {
  return (
    <span className={styles.status}>
      <span aria-hidden="true" className={styles.icon}>{statusIcon(view)}</span>
      {statusWords(view)}
    </span>
  );
}

/** The clock, ticking every second while `ticking`. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

/** One child line's height, and the gap above the strip: layout.ts sizes the node with them. Matches Canvas.module.css. */
export const CHILD_LINE = 18;
const CHILD_GAP = 4;

/** How much a stage's children add to its node: 0 to 4 lines (api.md §25.7). */
export function childrenHeight(count: number): number {
  if (count === 0) return 0;
  return CHILD_GAP + CHILD_LINE * (Math.min(count, CHILD_CAP) + (count > CHILD_CAP ? 1 : 0));
}

/** The stage's children under its card: at most 3 and "+N more"; a click opens the stage's view at that card. */
function ChildStrip({ block, cards, onChild }: { block: string; cards: SubagentCard[]; onChild: (block: string, subagent: string | null) => void }) {
  const { shown, more } = childLines(cards);
  const lines = shown.length + (more > 0 ? 1 : 0);
  const open = (subagent: string | null) => (ev: { stopPropagation: () => void }) => {
    ev.stopPropagation(); // the line, not the node: the view opens at the card
    onChild(block, subagent);
  };
  return (
    <ul className={styles.children} aria-label={`Subagents of ${block}`}>
      {shown.map((c, i) => {
        const { sign, word } = subagentSign(c);
        return (
          <li key={c.key}>
            <button
              type="button"
              className={`${styles.child} ${c.status === 'asks' ? styles.childAsks : ''}`}
              title={c.job ?? undefined}
              data-status={c.status}
              onClick={open(c.key)}
            >
              <span aria-hidden="true" className={styles.branch}>{i === lines - 1 ? '└' : '├'}</span>
              <span className={styles.childName}>{c.agent ?? 'Agent'}</span>
              <span className={styles.childStatus}><span aria-hidden="true">{sign}</span> {word}</span>
            </button>
          </li>
        );
      })}
      {more > 0 && (
        <li>
          <button type="button" className={styles.child} onClick={open(null)}>
            <span aria-hidden="true" className={styles.branch}>└</span>
            <span className={styles.childName}>+{more} more</span>
          </button>
        </li>
      )}
    </ul>
  );
}

/** A card says; it does not act. Its choices are in the detail panel, next to what they decide on.
 *  A running card keeps its own clock, so a tick redraws that card and not the canvas. */
function BlockCard({ data }: NodeProps<BlockNode>) {
  const { block, view, worker, repo, selected, subagents, cardHeight: height, onChild } = data;
  const limit = limitWaiting(view);
  const text = cardText(view, worker, useNow(view.status === 'running' && !limit), repo?.handle ?? null);
  const card = (
    <div
      className={`${styles.block} ${styles[view.status]} ${limit ? styles.limitWait : ''} ${selected ? styles.selected : ''}`}
      data-status={view.status}
      data-wait={view.status === 'waiting' ? view.wait?.reason : undefined}
      style={subagents.length > 0 ? { height } : undefined}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className={styles.handle} />
      <Status view={view} />
      <div className={styles.title}>{blockTitle(block)}</div>
      {text.worker && (
        <div className={styles.meta}>
          {repo && <><Badge name={repo.name} small alone title={repo.name} />{' '}</>}
          {text.worker}
        </div>
      )}
      {text.repo && <div className={styles.meta}>worktree · {text.repo}</div>}
      {text.time && <div className={styles.meta}>{text.time}</div>}
      {text.model && <div className={styles.meta} data-model>{text.model}</div>}
      {text.question && <div className={styles.question}>{text.question}</div>}
      {text.answered && <div className={styles.meta}>{text.answered}</div>}
      {text.chat && <div className={styles.question}>{text.chat}</div>}
      <Handle type="source" position={Position.Right} isConnectable={false} className={styles.handle} />
    </div>
  );
  if (subagents.length === 0 || onChild === null) return card;
  return (
    <div className={styles.leaf}>
      {card}
      <ChildStrip block={block.id} cards={subagents} onChild={onChild} />
    </div>
  );
}

function ContainerCard({ data }: NodeProps<BlockNode>) {
  const { block, view, selected } = data;
  return (
    <div className={`${styles.container} ${styles[view.status]} ${selected ? styles.selected : ''}`} data-status={view.status}>
      <Handle type="target" position={Position.Left} isConnectable={false} className={styles.handle} />
      <div className={styles.title}>{blockTitle(block)}</div>
      <Status view={view} />
      {block.kind === 'loop' && <div className={styles.meta}>{loopRounds(block, view)}</div>}
      <Handle type="source" position={Position.Right} isConnectable={false} className={styles.handle} />
    </div>
  );
}

const nodeTypes = { block: BlockCard, container: ContainerCard };

type WrapEdgeType = Edge<{ y: number }, 'wrap'>;

/** From the end of one row to the start of the next: out to the right, back left through the gap
 *  between the rows, into the next row from the left. */
function WrapEdge({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, data }: EdgeProps<WrapEdgeType>) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, centerY: data?.y, borderRadius: 8 });
  return <BaseEdge path={path} />;
}

const edgeTypes = { wrap: WrapEdge };

function viewOf(run: RunView, id: string): BlockView {
  const view = run.blocks.get(id);
  if (!view) throw new Error(`no state for block ${id}`);
  return view;
}

function repoOf(block: Block, run: RunView, values: ReadonlyMap<string, string>): string | null {
  return blockProject(block, viewOf(run, block.id), values);
}

/** The worker without its project's prefix: the badge before it names the project. */
function workerOf(block: Block, run: RunView, values: ReadonlyMap<string, string>): string | null {
  return withoutProject(blockWorker(block, viewOf(run, block.id).performer, values), repoOf(block, run, values));
}

export interface CanvasProps {
  graph: Graph;
  run: RunView;
  /** Parameter values of this run, to name the agent a parameter stands for. */
  values: ReadonlyMap<string, string>;
  /** Another project's E13 name, by its handle, for its badge (api.md §19.9); the handle itself when not given. */
  projectName?: (handle: string) => string;
  selectedId: string | null;
  /** The side panel open over the canvas (a block's, or the result's): opening one keeps every card in view. */
  panel?: string | null;
  /** `byKey`: opened with Enter or Space, so the focus moves into the panel. */
  onSelect: (id: string | null, byKey?: boolean) => void;
  /** Each stage's subagents (api.md §25.7), drawn under its card; absent: none. */
  subagents?: ReadonlyMap<string, SubagentCard[]>;
  /** A child line clicked: open the stage's view at that card (null: "+N more", the first card). */
  onChild?: (block: string, subagent: string | null) => void;
}

/** Enter or Space on a focused node opens its details. React Flow makes nodes focusable, but only
 *  selects on these keys when elements are selectable, which they are not here. */
function openOnKey(onSelect: (id: string, byKey: boolean) => void) {
  return (ev: KeyboardEvent<HTMLDivElement>) => {
    const t = ev.target;
    if ((ev.key !== 'Enter' && ev.key !== ' ') || !(t instanceof HTMLElement) || !t.classList.contains('react-flow__node')) return;
    const id = t.dataset.id;
    if (id === undefined) return;
    ev.preventDefault();
    onSelect(id, true);
  };
}

/** How much of the canvas's right side the open side panel covers, in pixels. The panel lies over
 *  the canvas (App.module.css), so opening it never changes the canvas's width or its rows. */
function coveredBy(box: HTMLElement): number {
  const panel = document.querySelector('[data-panel]');
  return panel ? Math.max(0, box.getBoundingClientRect().right - panel.getBoundingClientRect().left) : 0;
}

/** Each placed block's rectangle in flow coordinates: a loop's or parallel's children are placed inside their box. */
function absoluteRects(nodes: readonly PlacedNode[]): Map<string, Rect> {
  const at = new Map(nodes.map((n) => [n.id, n]));
  const origin = (id: string | undefined): { x: number; y: number } => {
    const n = id === undefined ? undefined : at.get(id);
    if (!n) return { x: 0, y: 0 };
    const p = origin(n.parentId);
    return { x: p.x + n.x, y: p.y + n.y };
  };
  return new Map(nodes.map((n) => [n.id, { ...origin(n.id), width: n.width, height: n.height }]));
}

/** The block the view centres on when the drawing does not fit at READABLE: the one whose panel is open, else the first
 *  that waits, else the first that runs, else the start. Null only for a drawing with no block. */
export function lookAt(nodes: readonly PlacedNode[], run: RunView, selectedId: string | null): string | null {
  const leaves = nodes.filter((n) => !isContainer(n.block));
  const first = (status: BlockView['status']) => leaves.find((n) => run.blocks.get(n.id)?.status === status)?.id;
  const chosen = selectedId !== null && nodes.some((n) => n.id === selectedId) ? selectedId : undefined;
  return chosen ?? first('waiting') ?? first('running') ?? nodes.find((n) => n.parentId === undefined)?.id ?? null;
}

/** The view, by the builder's rule (builderRules `fitFor`): fitted and centred, never below READABLE, the rest a scroll
 *  away; a drawing too big for that is centred on `lookAt`'s block in the part of the canvas the panel leaves in view.
 *  Set when the canvas is first measured, when its width or rows change, and when a panel opens, closes or widens. Not
 *  once the user has panned or zoomed: their view is theirs until they switch runs (Canvas is keyed by run); a panel
 *  opening then only pans its card into view. */
function KeepInView({ moved, box, rowWidth, panel, bounds, target, chosen, onWidth }: {
  moved: RefObject<boolean>; box: RefObject<HTMLDivElement | null>; rowWidth: number; panel: string | null;
  bounds: Rect; target: Rect | null; chosen: Rect | null; onWidth: (width: number) => void;
}) {
  const width = useViewportStore((s) => s.width);
  const { getViewport, setViewport } = useReactFlow();
  /** Read when the view is set, so a block that starts waiting does not move the view by itself. */
  const latest = useRef({ bounds, target, chosen });
  useEffect(() => {
    latest.current = { bounds, target, chosen };
  });

  const fit = useCallback(() => {
    const b = box.current;
    const { bounds: drawing, target: on } = latest.current;
    if (!b || b.clientWidth === 0 || moved.current || on === null) return;
    const v = fitOn(drawing, on, b.clientWidth - coveredBy(b), b.clientHeight);
    if (v) void setViewport(v);
  }, [box, moved, setViewport]);

  useEffect(() => onWidth(width), [width, onWidth]);
  useEffect(() => {
    if (width > 0) fit();
  }, [width, rowWidth, fit]);

  useEffect(() => {
    const b = box.current;
    const card = latest.current.chosen;
    if (moved.current && b && card && b.clientWidth > 0) {
      const v = intoView(card, getViewport(), b.clientWidth - coveredBy(b), b.clientHeight);
      if (v) void setViewport(v, { duration: 200 });
    } else fit();
    if (panel === null) return;
    const shown = document.querySelector('[data-panel]');
    if (!shown) return;
    const watch = new ResizeObserver(() => fit());
    watch.observe(shown);
    return () => watch.disconnect();
  }, [panel, fit, box, moved, getViewport, setViewport]);
  return null;
}

const sameName = (handle: string) => handle;

const NONE: ReadonlyMap<string, SubagentCard[]> = new Map();

export function Canvas({ graph, run, values, projectName = sameName, selectedId, panel = selectedId, onSelect, subagents = NONE, onChild }: CanvasProps) {
  const box = useRef<HTMLDivElement>(null);
  // The full canvas width: a side panel lies over the canvas and never makes the rows wrap again.
  const [canvasWidth, setCanvasWidth] = useState(0);
  const rowWidth = rowWidthFor(canvasWidth, READABLE);
  // Sized from what each card says; the ticking time never changes how many lines a card has. A stage's children add
  // 0 to 4 lines under it (api.md §25.7); the canvas reflows when they grow.
  const ownHeight = useCallback(
    (b: Block) => cardHeight(cardText(viewOf(run, b.id), workerOf(b, run, values), 0, repoOf(b, run, values))),
    [run, values],
  );
  const extra = (id: string) => childrenHeight(onChild ? subagents.get(id)?.length ?? 0 : 0);
  // Stands for the children's heights: a child that adds no line moves nothing.
  const sizes = [...subagents.keys()].map((id) => `${id}:${extra(id)}`).join(',');
  const placed = useMemo(
    () => layout(graph, (b) => ownHeight(b) + extra(b.id), rowWidth),
    [graph, ownHeight, rowWidth, sizes], // `sizes` stands for `extra`
  );

  const nodes = useMemo(
    (): BlockNode[] =>
      placed.nodes.map((n) => ({
        id: n.id,
        type: isContainer(n.block) ? 'container' : 'block',
        parentId: n.parentId,
        position: { x: n.x, y: n.y },
        width: n.width,
        height: n.height,
        style: { width: n.width, height: n.height },
        draggable: false,
        data: {
          block: n.block,
          view: viewOf(run, n.id),
          worker: isContainer(n.block) ? null : workerOf(n.block, run, values),
          repo: (() => {
            const handle = repoOf(n.block, run, values);
            return handle === null ? null : { handle, name: projectName(handle) };
          })(),
          selected: n.id === selectedId,
          subagents: isContainer(n.block) ? [] : subagents.get(n.id) ?? [],
          cardHeight: isContainer(n.block) ? n.height : ownHeight(n.block),
          onChild: onChild ?? null,
        },
      })),
    [placed, run, values, projectName, selectedId, subagents, ownHeight, onChild],
  );

  const edges = useMemo(
    (): Edge[] =>
      placed.edges.map(({ wrapY, ...e }) =>
        wrapY === undefined ? { ...e, selectable: false } : { ...e, type: 'wrap', data: { y: wrapY }, selectable: false },
      ),
    [placed],
  );

  /** The top-level boxes: the whole drawing. */
  const rects = useMemo(() => absoluteRects(placed.nodes), [placed]);
  const bounds = useMemo((): Rect => {
    const top = placed.nodes.filter((n) => n.parentId === undefined);
    if (top.length === 0) return { x: 0, y: 0, width: 1, height: 1 };
    const x = Math.min(...top.map((n) => n.x));
    const y = Math.min(...top.map((n) => n.y));
    return { x, y, width: Math.max(...top.map((n) => n.x + n.width)) - x, height: Math.max(...top.map((n) => n.y + n.height)) - y };
  }, [placed]);
  const targetId = lookAt(placed.nodes, run, selectedId);

  // The attribution link stays visible but out of the Tab order: Tab goes from the cards to the panel.
  useEffect(() => {
    box.current?.querySelectorAll('.react-flow__attribution a').forEach((a) => a.setAttribute('tabindex', '-1'));
  }, []);

  /** Set by the user's own pan or zoom; a fit moves the view with no event. */
  const moved = useRef(false);

  return (
    <div ref={box} className={styles.flow}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        edgesFocusable={false}
        onNodeClick={(_, node) => onSelect(node.id)}
        onPaneClick={() => onSelect(null)}
        onKeyDown={openOnKey(onSelect)}
        onMoveStart={(ev) => {
          if (ev) moved.current = true;
        }}
        panOnScroll
        minZoom={0.2}
      >
        <KeepInView
          moved={moved}
          box={box}
          rowWidth={rowWidth}
          panel={panel}
          bounds={bounds}
          target={targetId === null ? null : rects.get(targetId) ?? null}
          chosen={selectedId === null ? null : rects.get(selectedId) ?? null}
          onWidth={setCanvasWidth}
        />
      </ReactFlow>
    </div>
  );
}
