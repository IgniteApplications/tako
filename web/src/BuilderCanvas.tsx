import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  BaseEdge, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, ViewportPortal, getBezierPath, getSmoothStepPath, useReactFlow,
  useViewportStore, type Connection, type Edge, type EdgeProps, type Node, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { isContainer, type Block, type EditOp, type Graph, type Parameter, type Place } from './contract';
import { layout } from './layout';
import { blockTitle } from './labels';
import {
  EMPTY_HINT, INPUTS_NODE, canConnect, cardProblem, cardProject, cardWorker, connectOp, deleteOps, dropLine, dropPlace, editableBlock, getsLines,
  inputEdges, movableBlock, READABLE, drawingBounds, linesUnder, roomUnder, fitFor, keepInView, routes, rowBands, rowWidthAt, runsInLine, samePlace, shownEdges,
  takesInputs, around, floatPlace,
  type InputEdge, type Rect, type Route,
} from './builderRules';
import { Badge } from './Badge';
import styles from './Builder.module.css';

/** The drag type an agent from the sidebar carries. */
export const AGENT_DRAG = 'application/x-tako-agent';

/** `gets`: where the block's input comes from ("gets: task, build"), one entry per line, said on the card whether or not
 *  its edges are drawn. */
/** `repo`: the E13 name of the other project the stage's agent comes from (api.md §19.9), for its badge. */
type CardData = { block: Block; problem: string | null; selected: boolean; editable: boolean; gets: string[] | null; repo: string | null };
type InputsData = { parameters: Parameter[]; selected: boolean };
type CardNode = Node<CardData, 'card' | 'box'>;
type InputsNode = Node<InputsData, 'inputs'>;

// Matches Builder.module.css: padding 8, border up to 2 (the problem bar is on the left), lines of 20, 16, 16 and 18.
const PAD = 2 * (8 + 2);
const cardHeight = (b: Block, graph: Graph, problem: boolean) => {
  const gets = getsLines(b, graph);
  return PAD + 20 + (cardWorker(b) !== null ? 2 + 16 : 0) + (cardProject(b) !== null ? 2 + 16 : 0) + (gets === null ? 0 : 2 + gets.length * 16) + (problem ? 2 + 18 : 0);
};
const INPUTS_W = 200;
const INPUT_ROW = 24;
const INPUTS_HEAD = 28;

/** "! problem: …": the first problem the checks found on this block. */
function ProblemLine({ text }: { text: string }) {
  return (
    <div className={styles.problemLine} title={text}>
      <span aria-hidden="true">!</span> problem: {cardProblem(text)}
    </div>
  );
}

/** A stage, gate, `run` or `use`: what it is, who works, and a problem when the checks found one. */
function Card({ data }: NodeProps<CardNode>) {
  const { block, problem, selected, editable, gets, repo } = data;
  const worker = cardWorker(block);
  return (
    <div className={`${styles.card} ${problem ? styles.hasProblem : ''} ${selected ? styles.selected : ''}`} data-problem={problem ? 'yes' : 'no'}>
      {takesInputs(block) && <Handle type="target" position={Position.Left} isConnectable={editable} className={styles.port} />}
      <div className={styles.title}>{blockTitle(block)}</div>
      {worker !== null && (
        <div className={styles.meta}>
          {repo !== null && <><Badge name={repo} small alone />{' '}</>}
          {worker}
        </div>
      )}
      {repo !== null && <div className={styles.meta}>{runsInLine(repo)}</div>}
      {gets && <div className={styles.reads}>{gets.map((line, i) => <div key={i}>{line}</div>)}</div>}
      {problem && <ProblemLine text={problem} />}
      {editableBlock(block) && <Handle type="source" position={Position.Right} isConnectable={editable} className={styles.port} />}
    </div>
  );
}

/** A loop, parallel or `use`: its children are drawn inside it. */
function Box({ data }: NodeProps<CardNode>) {
  const { block, problem, selected, editable, gets } = data;
  return (
    <div className={`${styles.box} ${problem ? styles.hasProblem : ''} ${selected ? styles.selected : ''}`}>
      {takesInputs(block) && <Handle type="target" position={Position.Left} isConnectable={editable} className={styles.port} />}
      <div className={styles.title}>
        {blockTitle(block)}
        {/* On the title's line: the box's header has no room for one more (layout.ts header). */}
        {gets && <span className={styles.reads} title={gets.join(' ')}> {gets.join(' ')}</span>}
      </div>
      {problem && <ProblemLine text={problem} />}
      {editableBlock(block) && <Handle type="source" position={Position.Right} isConnectable={editable} className={styles.port} />}
    </div>
  );
}

/** What a run is started with: one row per parameter, read only. A click opens the inputs panel (who uses what); a card's
 *  panel gives it a parameter. The handles are only where the selected card's parameter lines start: invisible, never
 *  dragged from. */
function Inputs({ data }: NodeProps<InputsNode>) {
  return (
    <div className={`${styles.inputs} ${data.selected ? styles.selected : ''}`}>
      <div className={styles.inputsHead}>Inputs</div>
      {data.parameters.map((p) => (
        <div key={p.name} className={styles.inputRow}>
          {p.name}
          <Handle id={p.name} type="source" position={Position.Right} isConnectable={false} className={styles.anchor} />
        </div>
      ))}
    </div>
  );
}

const nodeTypes = { card: Card, box: Box, inputs: Inputs };

/** What the file-order arrow means, on hover. */
export const ORDER_TITLE = 'runs after';

type OrderEdgeType = Edge<{ y?: number }, 'order'>;
/** File order: a faint curve to the next card; from the end of one row to the start of the next (`y`), back left through
 *  the gap between the rows. Hovered, it says "runs after". */
function OrderEdge({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, data, markerEnd, style }: EdgeProps<OrderEdgeType>) {
  const [path] = data?.y === undefined
    ? getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition })
    : getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, centerY: data.y, borderRadius: 8 });
  return (
    <>
      <title>{ORDER_TITLE}</title>
      <BaseEdge path={path} markerEnd={markerEnd} style={style} />
    </>
  );
}
type RouteEdgeType = Edge<Route, 'route'>;
/** An input a plain curve would draw across a card (routes in builderRules.ts): right angles through the gaps, over or
 *  under the row. Its ends follow the handles React Flow measured. */
function RouteEdge({ sourceX, sourceY, targetX, targetY, data, markerEnd, style, label, labelStyle, labelShowBg, labelBgStyle, labelBgPadding }: EdgeProps<RouteEdgeType>) {
  if (!data) return null;
  const pts = data.points.map(([x, y], i) => [x, i === 0 ? sourceY : i === data.points.length - 1 ? targetY : y]);
  const path = `M ${sourceX} ${sourceY} ${pts.map(([x, y]) => `L ${x} ${y}`).join(' ')} L ${targetX} ${targetY}`;
  return (
    <BaseEdge path={path} markerEnd={markerEnd} style={style} label={label} labelX={data.label[0]} labelY={data.label[1]}
      labelStyle={labelStyle} labelShowBg={labelShowBg} labelBgStyle={labelBgStyle} labelBgPadding={labelBgPadding} />
  );
}

type PlainEdgeType = Edge<Record<string, never>, 'plain'>;
/** An input between neighbours, its label ("diff", "?") above the line: in the short gap between two cards, a label on the
 *  line's middle would sit on the dots. */
function PlainEdge({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, markerEnd, style, label, labelStyle, labelShowBg, labelBgStyle, labelBgPadding }: EdgeProps<PlainEdgeType>) {
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  return (
    <BaseEdge path={path} markerEnd={markerEnd} style={style} label={label} labelX={labelX} labelY={Math.min(sourceY, targetY, labelY) - 14}
      labelStyle={labelStyle} labelShowBg={labelShowBg} labelBgStyle={labelBgStyle} labelBgPadding={labelBgPadding} />
  );
}

const edgeTypes = { order: OrderEdge, route: RouteEdge, plain: PlainEdge };

/** An edge's label ("diff", "?") on the page's own background, so it reads over the lines under it. */
const LABEL = {
  labelShowBg: true, labelBgPadding: [4, 2] as [number, number], labelBgBorderRadius: 3,
  labelBgStyle: { fill: 'var(--surface)' }, labelStyle: { fill: 'var(--text)', fontSize: 12, fontWeight: 600 },
};

export interface BuilderCanvasProps {
  graph: Graph;
  /** Block id -> the first problem found on it. */
  problems: ReadonlyMap<string, string>;
  /** Gestures allowed: the file is in `.tako/` and parses. */
  editable: boolean;
  selectedId: string | null;
  /** Cards picked with Shift-click (api.md §21.6), two or more; [] otherwise. */
  picked?: readonly string[];
  selectedEdge: string | null;
  /** `shift`: a Shift-click, which adds the card to the picked ones. */
  onSelect: (id: string | null, byKey?: boolean, shift?: boolean) => void;
  onSelectEdge: (id: string | null) => void;
  /** Every gesture is one E28 call; resolves true once applied. */
  onEdit: (ops: EditOp[]) => Promise<boolean>;
  /** An agent dropped: the stage to add, at the place the drop means (api.md §13.4). */
  onDropAgent: (agent: string, place: { after?: string; before?: string }) => void;
  /** Another project's E13 name by its handle, for the badge of a stage whose agent comes from there (api.md §19.9). */
  projectName?: (handle: string) => string;
  /** A card dragged and dropped where `place` says (api.md §21.6): one `move`. Not called for a drop where it already is. */
  onMove?: (id: string, place: Place) => void;
  /** The quick actions over the selected card or cards (api.md §21.6). */
  toolbar?: { ids: readonly string[]; content: ReactNode } | null;
  /** A refusal said next to the card it was about, in the server's words. */
  nearNotice?: { ids: readonly string[]; text: string } | null;
  /** Undo and Redo next to the zoom buttons (api.md §21.7): whether each has a step, and what it does. */
  history?: { undo: boolean; redo: boolean; onUndo: () => void; onRedo: () => void } | null;
}

/** The keys of Undo and Redo as this computer writes them, for their tooltips. */
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);
export const UNDO_TITLE = MAC ? 'Undo (⌘Z)' : 'Undo (Ctrl+Z)';
export const REDO_TITLE = MAC ? 'Redo (⇧⌘Z)' : 'Redo (Ctrl+Shift+Z)';

/** A box's size as drawn (give `ref` to the box), measured again whenever it changes: its content grows, as the Repeat
 *  until… form does. */
function useSize(): [(el: HTMLDivElement | null) => void, { width: number; height: number }] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!node) return;
    const measure = () => setSize((s) => (s.width === node.offsetWidth && s.height === node.offsetHeight ? s : { width: node.offsetWidth, height: node.offsetHeight }));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, [node]);
  return [setNode, size];
}

/** The quick actions over their cards and a refusal next to its cards, in screen pixels, always inside the canvas: the bar
 *  above its cards, below them when there is no room above (a card in the top row); the refusal below the cards (and
 *  below the bar when that went below), else above them. Never under the side panel: the canvas ends where it starts. */
function Floats({ rects, bar, note }: {
  rects: ReadonlyMap<string, Rect>;
  bar: { ids: readonly string[]; content: ReactNode } | null;
  note: { ids: readonly string[]; text: string } | null;
}) {
  const [tx, ty, zoom] = useViewportStore((st) => st.transform);
  const view = { width: useViewportStore((st) => st.width), height: useViewportStore((st) => st.height) };
  const [barEl, barSize] = useSize();
  const [noteEl, noteSize] = useSize();
  const onScreen = (ids: readonly string[]): Rect | null => {
    const found = ids.flatMap((id) => rects.get(id) ?? []);
    if (found.length === 0) return null;
    const r = around(found);
    return { x: r.x * zoom + tx, y: r.y * zoom + ty, width: r.width * zoom, height: r.height * zoom };
  };
  const barAt = bar ? onScreen(bar.ids) : null;
  const barPlace = barAt ? floatPlace(barAt, barSize, view, 'above') : null;
  const noteAt = note ? onScreen(note.ids) : null;
  // A bar that went below its cards: the refusal goes below the bar.
  const noteBy = noteAt && barAt && barPlace?.side === 'below' ? around([noteAt, { ...barPlace, ...barSize }]) : noteAt;
  const notePlace = noteBy ? floatPlace(noteBy, noteSize, view, 'below') : null;
  return (
    <>
      {bar && barPlace && (
        <div ref={barEl} className={`${styles.float} ${styles.toolbar}`} data-side={barPlace.side}
          style={{ transform: `translate(${barPlace.x}px, ${barPlace.y}px)` }}>
          {bar.content}
        </div>
      )}
      {note && notePlace && (
        <div ref={noteEl} className={`${styles.float} ${styles.nearNotice}`} style={{ transform: `translate(${notePlace.x}px, ${notePlace.y}px)` }}>
          <p role="alert">{note.text}</p>
        </div>
      )}
    </>
  );
}

const FIT = { maxZoom: 1, minZoom: READABLE };

/** Enter or Space on a focused card opens its details, as on the run canvas. */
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

function Flow(props: BuilderCanvasProps) {
  const { graph, problems, editable, selectedId, picked = [], selectedEdge, onSelect, onSelectEdge, onEdit, onDropAgent, projectName, onMove, toolbar, nearNotice, history } = props;
  const { screenToFlowPosition, fitView, getViewport, setViewport, zoomIn, zoomOut } = useReactFlow();
  /** The card being dragged: where it is drawn (`at`, relative to its parent as React Flow places it) and where it would
   *  land (`place`). It snaps back on the drop; the answer redraws the canvas (api.md §13.7). */
  const [drag, setDrag] = useState<{ id: string; start: { x: number; y: number }; from: { x: number; y: number }; at: { x: number; y: number }; place: Place | null } | null>(null);
  const inputs = useMemo(() => inputEdges(graph), [graph]);
  // Rows wrap at the canvas width without the side panel: the drawing only scrolls down, and opening the panel never
  // reflows it (the selected card is panned into view instead).
  const box = useRef<HTMLDivElement>(null);
  const pane = useViewportStore((st) => st.width);
  const [fullWidth, setFullWidth] = useState(0);
  useEffect(() => {
    const panel = box.current?.closest(`.${styles.builder}`)?.querySelector('[data-panel]');
    // The box's own width (React Flow's `pane` only says when it changed); 0 while not laid out.
    const width = box.current?.clientWidth ?? 0;
    setFullWidth(width === 0 ? 0 : width + (panel?.getBoundingClientRect().width ?? 0));
  }, [pane]);
  const rowWidth = rowWidthAt(fullWidth, INPUTS_W + 80);
  // Loops and parallels grow under their children by the lines routed there (their `?` lines, lines leaving them).
  const under = useMemo(() => linesUnder(graph), [graph]);
  const placed = useMemo(
    () => layout(graph, (b) => cardHeight(b, graph, problems.has(b.id)), rowWidth, (b) => roomUnder(under.get(b.id) ?? 0)),
    [graph, problems, rowWidth, under]);
  // Parameter edges are drawn for the selected card only; the others say on the card what they read.
  const shown = useMemo(() => shownEdges(inputs, selectedId, selectedEdge), [inputs, selectedId, selectedEdge]);
  const height = INPUTS_HEAD + graph.parameters.length * INPUT_ROW + 8;

  const nodes = useMemo((): (CardNode | InputsNode)[] => [
    {
      id: INPUTS_NODE, type: 'inputs', position: { x: -(INPUTS_W + 80), y: 0 }, width: INPUTS_W, height,
      style: { width: INPUTS_W, height }, draggable: false, selectable: false, deletable: false, focusable: true,
      data: { parameters: graph.parameters, selected: selectedId === INPUTS_NODE },
    },
    ...placed.nodes.map((n): CardNode => ({
      id: n.id,
      type: isContainer(n.block) ? 'box' : 'card',
      parentId: n.parentId,
      position: drag?.id === n.id ? drag.at : { x: n.x, y: n.y },
      width: n.width,
      height: n.height,
      style: { width: n.width, height: n.height },
      draggable: editable && movableBlock(n.block),
      ...(drag?.id === n.id ? { zIndex: 2000 } : {}),
      selected: n.id === selectedId || picked.includes(n.id),
      deletable: editable && movableBlock(n.block),
      data: {
        block: n.block, problem: problems.get(n.id) ?? null, selected: n.id === selectedId || picked.includes(n.id), editable, gets: getsLines(n.block, graph),
        repo: (() => {
          const handle = cardProject(n.block);
          return handle === null ? null : projectName?.(handle) ?? handle;
        })(),
      },
    })),
  ], [placed, graph.parameters, height, problems, selectedId, picked, editable, projectName, drag]);

  /** Where each block is drawn in flow coordinates, children of a loop or parallel included: what a drop is placed next to,
   *  and what an input's arc goes over. */
  const rects = useMemo((): Map<string, Rect> => {
    const at = new Map(placed.nodes.map((n) => [n.id, n]));
    const abs = (id: string): { x: number; y: number } => {
      const n = at.get(id);
      if (!n) return { x: 0, y: 0 };
      const p = n.parentId === undefined ? { x: 0, y: 0 } : abs(n.parentId);
      return { x: p.x + n.x, y: p.y + n.y };
    };
    return new Map(placed.nodes.map((n) => [n.id, { ...abs(n.id), width: n.width, height: n.height }]));
  }, [placed]);
  const inputsRect = useMemo((): Rect => ({ x: -(INPUTS_W + 80), y: 0, width: INPUTS_W, height }), [height]);
  const routed = useMemo(
    () => routes(shown, new Map([...rects, [INPUTS_NODE, inputsRect]]),
      rowBands(placed.nodes.filter((n) => n.parentId === undefined).map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height })))),
    [shown, rects, inputsRect, placed],
  );
  /** Two cards an input already joins need no file-order arrow too. */
  const joined = useMemo(() => new Set(inputs.map((e) => `${e.source}->${e.target}`)), [inputs]);

  const edges = useMemo((): Edge[] => [
    // File order: position and a faint arrow (api.md §13.7), never confused with an input.
    ...placed.edges.filter((e) => !joined.has(`${e.source}->${e.target}`)).map(({ wrapY, ...e }): Edge => ({
      ...e, id: `order:${e.id}`, className: styles.order, selectable: false, deletable: false, focusable: false,
      markerEnd: { type: MarkerType.Arrow }, type: 'order', data: wrapY === undefined ? {} : { y: wrapY }, ariaLabel: ORDER_TITLE,
    })),
    // One solid edge per `<-` reference.
    ...shown.map((e): Edge => {
      const route = routed.get(e.id);
      // The selected card's lines stand out; while a card is selected, the others step back.
      const mine = selectedId !== null && (e.source === selectedId || e.target === selectedId);
      const tone = mine ? styles.mine : selectedId !== null && selectedId !== INPUTS_NODE ? styles.other : '';
      return {
        id: e.id, source: e.source, sourceHandle: e.handle, target: e.target, label: e.label ?? undefined, ...LABEL,
        className: `${styles.input} ${tone}`, selected: e.id === selectedEdge, deletable: editable && e.removable, focusable: editable && e.removable,
        markerEnd: { type: MarkerType.ArrowClosed }, ariaLabel: `input ${e.from} of ${e.target}`,
        // Over the boxes, so a line inside a loop (its `?` repeat) is never hidden behind the box.
        zIndex: 1000,
        ...(route !== undefined ? { type: 'route', data: route } : e.label !== null ? { type: 'plain' } : {}),
      };
    }),
  ], [placed, shown, joined, routed, selectedId, selectedEdge, editable]);

  /** The whole drawing in flow coordinates: the inputs node, the cards, and the lines routed around them (an arc over the
   *  first row lies above every card). */
  const bounds = useMemo(() => drawingBounds([inputsRect, ...rects.values()], routed.values()), [inputsRect, rects, routed]);

  // A new drawing (a card more or less) is fitted again, unless the user moved the view. Never below READABLE: a drawing
  // too big for that shows its start, and the rest is a scroll away.
  const moved = useRef(false);
  const shape = nodes.map((n) => n.id).join(' ');
  useEffect(() => {
    if (moved.current) return;
    const v = fitFor(bounds, box.current?.clientWidth ?? 0, box.current?.clientHeight ?? 0);
    if (v === null) void fitView(FIT);
    else void setViewport(v);
    // Only a new shape or new rows refit; bounds follow them.
  }, [shape, rowWidth, fitView, setViewport]);

  // A side panel opening or closing resizes the canvas: the drawing is fitted again (or, after the user zoomed or panned,
  // only panned back inside), so no card is cut at an edge. A new selection is panned into view. Both at once (a click
  // that opens the panel) are one move.
  const seen = useRef<{ width: number; height: number; selected: string | null } | null>(null);
  const paneHeight = useViewportStore((st) => st.height);
  useEffect(() => {
    const el = box.current;
    if (!el || el.clientWidth === 0 || el.clientHeight === 0) return;
    const now = { width: el.clientWidth, height: el.clientHeight, selected: selectedId };
    const before = seen.current;
    seen.current = now;
    if (before === null) return;
    const resized = now.width !== before.width || now.height !== before.height;
    if (!resized && now.selected === before.selected) return;
    const r = selectedId === null ? undefined : selectedId === INPUTS_NODE ? inputsRect : rects.get(selectedId);
    const v = keepInView(bounds, [inputsRect, ...rects.values()], r ?? null, getViewport(), now.width, now.height, resized && !moved.current);
    if (v !== null) void setViewport(v, { duration: 200 });
    // On a new selection or a new canvas size only, not on every redraw.
  }, [selectedId, pane, paneHeight]);

  const onDragOver = (ev: DragEvent<HTMLDivElement>) => {
    if (!editable || !ev.dataTransfer.types.includes(AGENT_DRAG)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (ev: DragEvent<HTMLDivElement>) => {
    const agent = ev.dataTransfer.getData(AGENT_DRAG);
    if (!editable || !agent) return;
    ev.preventDefault();
    onDropAgent(agent, dropPlace(graph.blocks, rects, screenToFlowPosition({ x: ev.clientX, y: ev.clientY })) ?? {});
  };

  /** Where the pointer is in flow coordinates, for a mouse or a touch. */
  const pointer = (ev: MouseEvent | TouchEvent) => {
    const p = 'touches' in ev ? ev.touches[0] ?? ev.changedTouches[0] : ev;
    return screenToFlowPosition({ x: p.clientX, y: p.clientY });
  };
  const line = drag?.place ? dropLine(graph, rects, drag.place, drag.id) : null;
  /** The whole drawing fitted again (Fit, api.md §21.6): never below READABLE. */
  const fit = () => {
    moved.current = false;
    const v = fitFor(bounds, box.current?.clientWidth ?? 0, box.current?.clientHeight ?? 0);
    if (v === null) void fitView(FIT);
    else void setViewport(v, { duration: 200 });
  };

  const edgeOf = (id: string): InputEdge | undefined => inputs.find((e) => e.id === id);

  return (
    <div className={styles.area}>
      <div ref={box} className={styles.flow} onDragOver={onDragOver} onDrop={onDrop} data-testid="builder-canvas">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          nodesDraggable={false}
          nodesConnectable={editable}
          elementsSelectable={editable}
          edgesFocusable={editable}
          deleteKeyCode={editable ? ['Delete', 'Backspace'] : null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          isValidConnection={(c) => canConnect(graph, c.source, c.target)}
          onConnect={(c: Connection) => void onEdit([connectOp(c.source, c.target)])}
          onBeforeDelete={async ({ nodes: gone, edges: cut }) => {
            // A loop or parallel goes with what is in it: its children are not removed one by one (api.md §21.2).
            const ids = new Set(gone.map((n) => n.id));
            const ops = deleteOps(gone.filter((n) => n.deletable !== false && n.id !== INPUTS_NODE && (n.parentId === undefined || !ids.has(n.parentId))),
              cut.flatMap((e) => edgeOf(e.id) ?? []).filter((e) => e.removable), graph);
            if (ops.length > 0) await onEdit(ops);
            // The canvas redraws only from the server's answer, never from its own guess (api.md §13.7).
            return false;
          }}
          onNodeClick={(ev, node) => {
            onSelectEdge(null);
            onSelect(node.id, false, ev.shiftKey);
          }}
          onNodeDragStart={(ev, node) => {
            if (node.id === INPUTS_NODE) return;
            setDrag({ id: node.id, start: pointer(ev), from: node.position, at: node.position, place: null });
          }}
          onNodeDrag={(ev, node) => {
            if (!drag || drag.id !== node.id) return;
            const p = pointer(ev);
            const place = dropPlace(graph.blocks, rects, p, node.id);
            setDrag({ ...drag, at: { x: drag.from.x + p.x - drag.start.x, y: drag.from.y + p.y - drag.start.y }, place });
          }}
          onNodeDragStop={(ev, node) => {
            if (!drag || drag.id !== node.id) return;
            const place = dropPlace(graph.blocks, rects, pointer(ev), node.id);
            setDrag(null);
            if (place !== null && !samePlace(graph, node.id, place)) onMove?.(node.id, place);
          }}
          onEdgeClick={(_, edge) => {
            if (edgeOf(edge.id)) onSelectEdge(edge.id);
          }}
          onPaneClick={() => {
            onSelect(null);
            onSelectEdge(null);
          }}
          onKeyDown={openOnKey(onSelect)}
          onMoveStart={(ev) => {
            if (ev) moved.current = true;
          }}
          panOnScroll
          minZoom={0.2}
          // A click that moves a pixel or two is still a click, not a drag (api.md §21.6).
          nodeDragThreshold={4}
          // Alt+arrows move a card through the file (the builder's keys), never React Flow's free placement.
          disableKeyboardA11y
        >
          {line && (
            <ViewportPortal>
              <div className={styles.dropLine} data-testid="drop-line"
                style={{ transform: `translate(${line.x}px, ${line.y}px)`, width: line.width, height: line.height }} />
            </ViewportPortal>
          )}
          <Floats rects={rects} bar={toolbar && !drag && toolbar.ids.length > 0 ? toolbar : null} note={nearNotice ?? null} />
        </ReactFlow>
        {editable && graph.blocks.length === 0 && <p className={styles.hint}>{EMPTY_HINT}</p>}
        <div className={styles.zoom}>
          <div role="group" aria-label="Zoom">
            <button type="button" aria-label="Zoom in" onClick={() => { moved.current = true; void zoomIn({ duration: 150 }); }}>+</button>
            <button type="button" aria-label="Zoom out" onClick={() => { moved.current = true; void zoomOut({ duration: 150 }); }}>−</button>
            <button type="button" onClick={fit}>Fit</button>
          </div>
          {history && (
            <div role="group" aria-label="Undo">
              <button type="button" title={UNDO_TITLE} disabled={!history.undo} onClick={history.onUndo}>Undo</button>
              <button type="button" title={REDO_TITLE} disabled={!history.redo} onClick={history.onRedo}>Redo</button>
            </div>
          )}
        </div>
      </div>
      <Legend />
    </div>
  );
}

/** The two kinds of line, drawn as the canvas draws them: the dashed file-order arrow and the solid input line (from a
 *  block, its result; from Inputs, the task or context: so it says "gets"). */
function Legend() {
  return (
    <p className={styles.legend}>
      <svg className={styles.legendOrder} width="24" height="10" aria-hidden="true">
        <path className={styles.legendDash} d="M 1 5 H 21" />
        <path d="M 17 1.5 L 22 5 L 17 8.5" />
      </svg>
      {ORDER_TITLE} ·{' '}
      <svg className={styles.legendInput} width="24" height="10" aria-hidden="true">
        <path d="M 1 5 H 17" />
        <path className={styles.legendHead} d="M 16 1 L 23 5 L 16 9 Z" />
      </svg>
      gets
    </p>
  );
}

/** The canvas in edit mode (api.md §13.7): `<-` inputs as edges, the file order as a faint arrow, and every gesture
 *  (drop, connect, delete) one E28 call. */
export function BuilderCanvas(props: BuilderCanvasProps) {
  return (
    <ReactFlowProvider>
      <Flow {...props} />
    </ReactFlowProvider>
  );
}

