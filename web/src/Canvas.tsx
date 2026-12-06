import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import {
  BaseEdge, Handle, Position, ReactFlow, getSmoothStepPath, useReactFlow, useViewportStore,
  type Edge, type EdgeProps, type Node, type NodeProps, type Rect,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { isContainer, type Block, type Graph } from './contract';
import type { BlockView, RunView } from './fold';
import { cardHeight, cardText } from './card';
import { BLOCK_W, layout, rowWidthFor, type PlacedNode } from './layout';
import { READABLE, fitOn, intoView } from './builderRules';
import { ON_HOLD, blockProject, blockTitle, blockWorker, limitWaiting, loopRounds, statusIcon, statusWords, withoutProject } from './labels';
import { Badge } from './Badge';
import { CHILD_CAP, childLines, subagentSign, type SubagentCard } from './subagents';
import { flowOf, placeFlow, type PlacedFlow } from './flow';
import { FlowDrawing } from './FlowDrawing';
import type { Inferred } from './conduct';
import styles from './Canvas.module.css';

/** `repo`: the other project the block works in, its handle and its E13 name (the badge). `subagents`: the stage's
 *  children (api.md §25.7), drawn under its card inside the node; `cardHeight` is the card's own height then.
 *  `flow`: the stage's flow, drawn instead of the child lines while open (api.md §34.2); `onFlow`: "Show flow" and
 *  "Hide flow" (null: none, the flow is always open). `inferred`: its state in a run Claude conducts (api.md §34.6). */
type NodeData = {
  block: Block; view: BlockView; worker: string | null; repo: Repo | null; selected: boolean;
  subagents: SubagentCard[]; cardHeight: number; onChild: ((block: string, subagent: string | null) => void) | null;
  flow: PlacedFlow | null; onFlow: ((open: boolean) => void) | null; inferred: Inferred | null;
  /** A conducted run's waiting gate: Approve and Reject on its card answer the conductor's question (api.md §34.6). */
  onGate: ((label: GateLabel) => void) | null; gateSent: boolean;
  /** The stage's account when it is not the run's (api.md §45.11); null: the run's. */
  account: string | null;
};
export type GateLabel = 'Approve' | 'Reject';
/** The Approve / Reject row on a conducted run's waiting gate. Matches Canvas.module.css `.gateActions`. */
const GATE_ROW = 28;
type Repo = { handle: string; name: string };
type BlockNode = Node<NodeData, 'block' | 'container'>;

function Status({ view, inferred }: { view: BlockView; inferred: Inferred | null }) {
  return (
    <span className={styles.status}>
      <span aria-hidden="true" className={styles.icon}>{inferred ? inferred.sign : statusIcon(view)}</span>
      {inferred ? inferred.word : statusWords(view)}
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

/** The flow's indent under the card, as the child lines', and the gap above it. Match Canvas.module.css `.flowUnder`. */
const FLOW_LEFT = 14;
const FLOW_GAP = 8;

/** What a stage's subagents add under its card (api.md §25.7, §34.2): the child lines, or the open flow; with "Show
 *  flow" or "Hide flow" one more line. */
export function underHeight(count: number, flow: PlacedFlow | null, toggle: boolean): number {
  if (count === 0) return 0;
  const line = toggle ? CHILD_LINE : 0;
  return flow ? FLOW_GAP + flow.height + line + (toggle ? CHILD_GAP : 0) : childrenHeight(count) + line;
}

/** A stage's node is as wide as its open flow, at least BLOCK_W (api.md §34.2). */
export function flowWidth(flow: PlacedFlow | null): number {
  return flow ? Math.max(BLOCK_W, FLOW_LEFT + flow.width + 4) : BLOCK_W;
}

/** "Show flow" or "Hide flow" under a pipeline stage's child lines (api.md §34.2). */
function FlowToggle({ block, open, onFlow }: { block: string; open: boolean; onFlow: (open: boolean) => void }) {
  return (
    <button
      type="button"
      className={`${styles.child} ${styles.flowToggle}`}
      aria-expanded={open}
      aria-label={`${open ? 'Hide' : 'Show'} flow of ${block}`}
      onClick={(ev) => {
        ev.stopPropagation(); // the toggle, not the node
        onFlow(!open);
      }}
    >
      {open ? 'Hide flow' : 'Show flow'}
    </button>
  );
}

/** The stage's children under its card: at most 3 and "+N more"; a click opens the stage's view at that card. */
function ChildStrip({ block, cards, onChild, held }: {
  block: string; cards: SubagentCard[]; onChild: (block: string, subagent: string | null) => void;
  /** The stage is on hold (Tako is stopped): so are its working subagents. */
  held: boolean;
}) {
  const { shown, more } = childLines(cards);
  const lines = shown.length + (more > 0 ? 1 : 0);
  const open = (subagent: string | null) => (ev: { stopPropagation: () => void }) => {
    ev.stopPropagation(); // the line, not the node: the view opens at the card
    onChild(block, subagent);
  };
  return (
    <ul className={styles.children} aria-label={`Subagents of ${block}`}>
      {shown.map((c, i) => {
        const { sign, word } = held && (c.status === 'running' || c.status === 'starting') ? { sign: ON_HOLD.icon, word: ON_HOLD.words } : subagentSign(c);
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
  const { block, view, worker, repo, selected, subagents, cardHeight: height, onChild, flow, onFlow, inferred, onGate, gateSent, account } = data;
  const limit = limitWaiting(view);
  const text = cardText(view, worker, useNow(view.status === 'running' && !limit && !view.held), repo?.handle ?? null);
  const card = (
    <div
      className={`${styles.block} ${styles[view.status]} ${limit || view.held ? styles.limitWait : ''} ${selected ? styles.selected : ''} ${inferred && !inferred.exact ? styles.inferred : ''} ${inferred?.neutral ? styles.neutral : ''}`}
      data-status={view.status}
      data-wait={view.status === 'waiting' ? view.wait?.reason : undefined}
      data-inferred={inferred && !inferred.exact ? true : undefined}
      style={subagents.length > 0 ? { height } : undefined}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className={styles.handle} />
      <Status view={view} inferred={inferred} />
      <div className={styles.title}>{blockTitle(block)}</div>
      {text.worker && (
        <div className={styles.meta}>
          {repo && <><Badge name={repo.name} small alone title={repo.name} />{' '}</>}
          {text.worker}
        </div>
      )}
      {text.repo && <div className={styles.meta}>worktree · {text.repo}</div>}
      {text.time && <div className={styles.meta}>{text.time}</div>}
      {/* The account after the model, on its line (no extra line): only a stage on another account than the run's. */}
      {text.model && <div className={styles.meta} data-model>{text.model}{account !== null && <span data-card-account> · {account}</span>}</div>}
      {text.question && <div className={styles.question}>{text.question}</div>}
      {text.answered && <div className={styles.meta}>{text.answered}</div>}
      {text.chat && <div className={styles.question}>{text.chat}</div>}
      {inferred?.round != null && <div className={styles.meta}>round {inferred.round}</div>}
      {onGate && inferred?.ask && (
        // A click here never opens the node: not even on a button disabled while its answer is on its way.
        <div className={styles.gateActions} onClick={(ev) => ev.stopPropagation()}>
          {(['Approve', 'Reject'] as const).map((label) => (
            <button
              key={label}
              type="button"
              className={styles.gateAction}
              disabled={gateSent}
              onClick={(ev) => {
                ev.stopPropagation(); // the answer, not the node
                onGate(label);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <Handle type="source" position={Position.Right} isConnectable={false} className={styles.handle} />
    </div>
  );
  if (subagents.length === 0 || onChild === null) return card;
  return (
    <div className={styles.leaf}>
      {card}
      {flow ? (
        <div className={styles.flowUnder}>
          <FlowDrawing placed={flow} onCall={(key) => onChild(block.id, key)} label={`Flow of ${block.id}`} />
        </div>
      ) : (
        <ChildStrip block={block.id} cards={subagents} onChild={onChild} held={view.held === true} />
      )}
      {onFlow && <FlowToggle block={block.id} open={flow !== null} onFlow={onFlow} />}
    </div>
  );
}

function ContainerCard({ data }: NodeProps<BlockNode>) {
  const { block, view, selected, inferred } = data;
  return (
    <div
      className={`${styles.container} ${styles[view.status]} ${selected ? styles.selected : ''} ${inferred && !inferred.exact ? styles.inferred : ''}`}
      data-status={view.status}
      data-inferred={inferred && !inferred.exact ? true : undefined}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className={styles.handle} />
      <div className={styles.title}>{blockTitle(block)}</div>
      <Status view={view} inferred={inferred} />
      {block.kind === 'loop' && (
        <div className={styles.meta}>{inferred ? (inferred.round === null ? `max ${block.max}` : `round ${inferred.round} of ${block.max}`) : loopRounds(block, view)}</div>
      )}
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
  /** A stage's account by name when it differs from the run's (api.md §45.11), else null: shown after its model. */
  accountOf?: (block: string) => string | null;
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
  /** The stages whose flow is drawn open (api.md §34.2). */
  flows?: ReadonlySet<string>;
  /** "Show flow" and "Hide flow" on a stage with subagents; absent: no toggle (Just Claude's flow is always open). */
  onFlow?: (block: string, open: boolean) => void;
  /** A run Claude conducts: each pipeline block's inferred state (api.md §34.6), drawn dashed. */
  inferred?: ReadonlyMap<string, Inferred>;
  /** Approve or Reject on a conducted run's waiting gate: E5 on the conductor's question. */
  onGate?: (block: string, label: GateLabel) => void;
  /** The wait an answer is on its way for: its buttons stay disabled. */
  sentFor?: number | null;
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

/** The whole drawing lies inside the canvas's visible part at view `v`. */
function inView(r: Rect, v: { x: number; y: number; zoom: number }, width: number, height: number): boolean {
  const x0 = r.x * v.zoom + v.x;
  const y0 = r.y * v.zoom + v.y;
  return x0 >= 0 && y0 >= 0 && x0 + r.width * v.zoom <= width && y0 + r.height * v.zoom <= height;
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
function KeepInView({ moved, box, rowWidth, panel, bounds, target, targetId, chosen, onWidth }: {
  moved: RefObject<boolean>; box: RefObject<HTMLDivElement | null>; rowWidth: number; panel: string | null;
  bounds: Rect; target: Rect | null; targetId: string | null; chosen: Rect | null; onWidth: (width: number) => void;
}) {
  const width = useViewportStore((s) => s.width);
  const { getViewport, setViewport } = useReactFlow();
  /** Read when the view is set, so a block that starts waiting does not move the view by itself. */
  const latest = useRef({ bounds, target, chosen });
  useEffect(() => {
    latest.current = { bounds, target, chosen };
  });

  /** Fits the view. `growing`: the drawing changed size only; it keeps its top-left while it still fits in view. */
  const fit = useCallback((growing = false) => {
    const b = box.current;
    const { bounds: drawing, target: on } = latest.current;
    if (!b || b.clientWidth === 0 || moved.current || on === null) return;
    const width = b.clientWidth - coveredBy(b);
    // Growing, the drawing keeps its top-left: it is fitted again only once it no longer fits in view.
    if (growing && inView(drawing, getViewport(), width, b.clientHeight)) return;
    const v = fitOn(drawing, on, width, b.clientHeight);
    if (v) void setViewport(v);
  }, [box, moved, setViewport, getViewport]);
  // The drawing grew or shrank (a flow opened, child lines came): fitted again only if it no longer fits.
  const size = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`;
  const sized = useRef(size);
  useEffect(() => {
    if (sized.current === size) return;
    sized.current = size;
    if (width > 0) fit(true);
  }, [size, width, fit]);
  // The block looked at (a waiting gate) moved as the drawing grew: back into view, even in the user's own view.
  const was = useRef<{ id: string | null; at: string }>({ id: null, at: '' });
  const at = target === null ? '' : `${target.x},${target.y},${target.width},${target.height}`;
  useEffect(() => {
    const before = was.current;
    was.current = { id: targetId, at };
    const b = box.current;
    if (!b || b.clientWidth === 0 || target === null || before.id !== targetId || before.at === at || before.at === '') return;
    const v = intoView(target, getViewport(), b.clientWidth - coveredBy(b), b.clientHeight);
    if (v) void setViewport(v, { duration: 200 });
  }, [targetId, at, target, box, getViewport, setViewport]);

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
const CLOSED: ReadonlySet<string> = new Set();
const EXACT: ReadonlyMap<string, Inferred> = new Map();

export function Canvas({
  graph, run, values, projectName = sameName, selectedId, panel = selectedId, onSelect, subagents = NONE, onChild, flows = CLOSED, onFlow,
  inferred = EXACT, onGate, sentFor = null, accountOf,
}: CanvasProps) {
  const box = useRef<HTMLDivElement>(null);
  // The full canvas width: a side panel lies over the canvas and never makes the rows wrap again.
  const [canvasWidth, setCanvasWidth] = useState(0);
  const rowWidth = rowWidthFor(canvasWidth, READABLE);
  // Sized from what each card says; the ticking time never changes how many lines a card has. A stage's children add
  // 0 to 4 lines under it (api.md §25.7); the canvas reflows when they grow.
  const ownHeight = useCallback(
    (b: Block) => cardHeight(cardText(viewOf(run, b.id), workerOf(b, run, values), 0, repoOf(b, run, values)))
      + (inferred.get(b.id)?.round != null ? 18 : 0) // "round N" (a meta line and its gap)
      + (onGate && inferred.get(b.id)?.ask ? GATE_ROW : 0),
    [run, values, inferred, onGate],
  );
  // Each open flow, placed: the stage's node grows to fit it (api.md §34.2).
  const placedFlows = useMemo(() => new Map([...subagents].flatMap(([id, cards]) =>
    // A pipeline stage's flow opens only where it has a toggle; Just Claude's (no toggle) always.
    onChild && flows.has(id) && cards.length > (onFlow ? 1 : 0) ? [[id, placeFlow(flowOf(cards))] as const] : [])), [subagents, flows, onChild, onFlow]);
  /** "Show flow" only where the flow says more than the lines: two calls or more (one would repeat its line). */
  const toggles = (id: string) => onFlow !== undefined && (subagents.get(id)?.length ?? 0) > 1;
  const extra = (id: string) => underHeight(onChild ? subagents.get(id)?.length ?? 0 : 0, placedFlows.get(id) ?? null, toggles(id));
  const wide = (id: string) => flowWidth(placedFlows.get(id) ?? null);
  // Stands for the children's sizes: a child that adds no line moves nothing.
  const sizes = [...subagents.keys()].map((id) => `${id}:${extra(id)}:${wide(id)}`).join(',');
  const placed = useMemo(
    () => layout(graph, (b) => ownHeight(b) + extra(b.id), rowWidth, undefined, (b) => wide(b.id)),
    [graph, ownHeight, rowWidth, sizes], // `sizes` stands for `extra` and `wide`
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
          flow: placedFlows.get(n.id) ?? null,
          onFlow: onFlow && !isContainer(n.block) && toggles(n.id) ? (open: boolean) => onFlow(n.id, open) : null,
          inferred: inferred.get(n.id) ?? null,
          onGate: onGate && inferred.get(n.id)?.ask ? (label: GateLabel) => onGate(n.id, label) : null,
          gateSent: sentFor !== null && inferred.get(n.id)?.ask?.wait.seq === sentFor,
          account: isContainer(n.block) ? null : accountOf?.(n.id) ?? null,
        },
      })),
    [placed, run, values, projectName, selectedId, subagents, ownHeight, onChild, placedFlows, onFlow, inferred, onGate, sentFor, accountOf],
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
          targetId={targetId}
          chosen={selectedId === null ? null : rects.get(selectedId) ?? null}
          onWidth={setCanvasWidth}
        />
      </ReactFlow>
    </div>
  );
}
