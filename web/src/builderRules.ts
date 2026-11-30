// The pipeline builder (api.md §13): names, edges, drops and what blocks Run. Pure; no React.
import { isContainer, type Block, type EditOp, type Graph, type Input, type Parameter, type Place, type TemplateFile, type TemplateState, type Test } from './contract';
import { findBlock } from './graph';
import { BLOCK_W, GAP, ROW_W } from './layout';

/** syntax.md §2: lower-case letters, digits and single hyphens; starts with a letter, does not end with a hyphen. */
const NAME = /^[a-z](?:-?[a-z0-9])*$/;
const RESERVED = new Set([
  'pipeline', 'start', 'agent', 'skill', 'stage', 'run', 'gate', 'use', 'loop', 'parallel', 'optional',
  'interactive', 'until', 'max', 'when', 'is', 'not', 'skip', 'conductor',
]);

export function isName(text: string): boolean {
  return NAME.test(text) && !RESERVED.has(text);
}

/** A typed pipeline name in the form a name takes: lower case; spaces, underscores and dots become `-`; other
 *  characters are dropped ("Review Fix" is `review-fix`). */
export function slugName(typed: string): string {
  return typed.toLowerCase().replace(/[\s_.]+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
}

/** Why a name cannot be used, in plain words, or null. `typed`: what was typed, for an empty name. */
export function nameProblem(name: string, typed: string): string | null {
  if (name === '') return typed.trim() === '' ? 'Type a name.' : 'Use lowercase letters, digits and -.';
  if (RESERVED.has(name)) return `"${name}" is a word of the language; pick another.`;
  if (!/^[a-z]/.test(name)) return 'Start with a letter.';
  return isName(name) ? null : 'Use lowercase letters, digits and -.';
}

/** Every name C1 counts as taken: the parameters and every block of the pipeline, inside loops and parallels too. */
export function takenNames(graph: Graph): Set<string> {
  const names = new Set(graph.parameters.map((p) => p.name));
  const walk = (blocks: readonly Block[]) => {
    for (const b of blocks) {
      if (b.name !== null) names.add(b.name);
      if (b.kind === 'loop' || b.kind === 'parallel') walk(b.children);
    }
  };
  walk(graph.blocks);
  return names;
}

/** The name a new block gets (api.md §13.3): `base` made free with `-2`, `-3`. A skill's slash is dropped. */
export function freeName(base: string, graph: Graph): string {
  // A skill's `/`, another project's prefix (`shop-web/frontend-engineer`, api.md §19.9): the stage is named after the agent.
  const clean = base.replace(/^\//, '').replace(/^[^/]+\//, '');
  const stem = isName(clean) ? clean : 'stage';
  const taken = takenNames(graph);
  let name = stem;
  for (let n = 2; taken.has(name) || RESERVED.has(name); n++) name = `${stem}-${n}`;
  return name;
}

/** A block the builder may change: a stage, gate, `run` or `use` of the pipeline itself, never one inside a `use`
 *  (`fix/review`) and never a loop or parallel (api.md §13.3). */
export function editableBlock(block: Block): boolean {
  return !block.id.includes('/') && block.kind !== 'loop' && block.kind !== 'parallel';
}

/** A block a gesture may select, move or delete (api.md §21.6): any block of the pipeline itself, loops and parallels
 *  too; never one inside a `use`. */
export function movableBlock(block: Block): boolean {
  return !block.id.includes('/');
}

/** A block that takes inputs, so a connection may end on it. */
export function takesInputs(block: Block): boolean {
  return editableBlock(block) && (block.kind === 'stage' || block.kind === 'gate' || block.kind === 'use');
}

/** A reference as the language writes it, without `?`: `build`, `build.diff`. */
export function refText(input: Input): string {
  return input.result === null ? input.ref : `${input.ref}.${input.result}`;
}

/** The node the pipeline's parameters are drawn in, at the left of the canvas. */
export const INPUTS_NODE = '#inputs';

/** One `<-` reference drawn as an edge: from a block, or from a parameter of the inputs node (`handle`).
 *  `from` is what `disconnect` names. */
export interface InputEdge {
  id: string; source: string; handle: string | null; target: string; from: string; label: string | null; removable: boolean;
}

/** Every `<-` input of the graph as an edge (api.md §13.7), feedback inputs in a loop (`review?`) too.
 *  A reference inside a `use` names a block of the used pipeline (`fix/review`); one to a used pipeline's own
 *  parameter has nothing to point to and is left out. */
export function inputEdges(graph: Graph): InputEdge[] {
  const params = new Set(graph.parameters.map((p) => p.name));
  const edges: InputEdge[] = [];
  const resolve = (from: string, ref: string): string | null => {
    const slash = from.lastIndexOf('/');
    if (slash !== -1) {
      const inner = from.slice(0, slash + 1) + ref;
      return findBlock(graph.blocks, inner) ? inner : null;
    }
    return findBlock(graph.blocks, ref) ? ref : null;
  };
  const walk = (blocks: readonly Block[]) => {
    for (const b of blocks) {
      if (b.kind === 'stage' || b.kind === 'gate' || b.kind === 'use') {
        b.inputs.forEach((input, i) => {
          const label = [input.result, input.maybe ? '?' : null].filter((x) => x !== null).join(' ') || null;
          const common = { id: `in:${b.id}:${i}`, target: b.id, from: input.ref, label, removable: editableBlock(b) };
          if (!b.id.includes('/') && params.has(input.ref)) {
            edges.push({ ...common, source: INPUTS_NODE, handle: input.ref });
            return;
          }
          const source = resolve(b.id, input.ref);
          if (source !== null) edges.push({ ...common, source, handle: null });
        });
      }
      if (isContainer(b)) walk(b.children);
    }
  };
  walk(graph.blocks);
  return edges;
}

/** The input edges the canvas draws: every edge between blocks, but a parameter's edge only while its card, or the edge
 *  itself, is selected. On a long pipeline every stage reads `task` and `context`; drawn at once, those edges drown the
 *  flow between the stages. */
export function shownEdges<E extends Pick<InputEdge, 'id' | 'source' | 'target'>>(
  edges: readonly E[], selectedId: string | null, selectedEdge: string | null,
): E[] {
  return edges.filter((e) => e.source !== INPUTS_NODE || e.target === selectedId || e.id === selectedEdge);
}

/** The characters of "gets: …" that fit on one line of a card (BLOCK_W, 12 px text); a longer list wraps. */
export const GETS_LINE = 38;

/** Where a card's input comes from, as its lines say it, in short forms of the panel's words: "gets: task, context,
 *  build's diff, review (feedback)". A whole result is the block's name; a result kind is "build's diff"; an input from a
 *  later block (a loop's `?`) says "(feedback)". Wrapped between names onto as many lines as it needs (every name is said,
 *  none is cut). The run's parameters first, in the order they are declared, then the blocks in file order (the panel's
 *  order). A block that takes inputs and gets none: "gets: nothing". Null: a block that takes no inputs (`run`). */
export function getsLines(block: Block, graph: Graph): string[] | null {
  if (!('inputs' in block)) return null;
  const params = graph.parameters.map((p) => p.name);
  const { order } = fileOrder(graph.blocks);
  const at = (ref: string) => order.findIndex((x) => x.id === ref);
  const rank = (ref: string): number => {
    const p = params.indexOf(ref);
    if (p !== -1) return p;
    const b = at(ref);
    return params.length + (b === -1 ? order.length : b);
  };
  const own = at(block.id);
  const word = (i: Input): string => {
    if (params.includes(i.ref)) return `${i.ref}${i.maybe ? '?' : ''}`;
    const name = i.result === null ? i.ref : `${i.ref}'s ${i.result}`;
    return i.maybe && own !== -1 && at(i.ref) > own ? `${name} (feedback)` : name;
  };
  const sorted = [...block.inputs].sort((x, y) => rank(x.ref) - rank(y.ref));
  const names = [...new Set(sorted.map(word))];
  if (names.length === 0) return ['gets: nothing'];
  const lines = ['gets:'];
  names.forEach((name, i) => {
    const word = i < names.length - 1 ? `${name},` : name;
    const last = lines.length - 1;
    if (lines[last] === 'gets:' || `${lines[last]} ${word}`.length <= GETS_LINE) lines[last] = `${lines[last]} ${word}`;
    else lines.push(word);
  });
  return lines;
}

/** Every block in file order, inside loops and parallels too (not inside a `use`), and the loop or parallel each is in. */
function fileOrder(blocks: readonly Block[]): { order: Block[]; parent: Map<string, Block | null> } {
  const order: Block[] = [];
  const parent = new Map<string, Block | null>();
  const walk = (list: readonly Block[], up: Block | null) => list.forEach((b) => {
    order.push(b);
    parent.set(b.id, up);
    if (isBox(b)) walk(b.children, b);
  });
  walk(blocks, null);
  return { order, parent };
}

/** The loops and parallels holding `id`, innermost first. */
function boxesAround(parent: ReadonlyMap<string, Block | null>, id: string): Block[] {
  const out: Block[] = [];
  for (let p = parent.get(id) ?? null; p !== null; p = parent.get(p.id) ?? null) out.push(p);
  return out;
}

/** Whether `a` and `b` stand in two branches of one `parallel`: the server refuses an input between them (api.md §13.3). */
function inParallel(parent: ReadonlyMap<string, Block | null>, a: string, b: string): boolean {
  const around = boxesAround(parent, b);
  return boxesAround(parent, a).find((p) => around.includes(p))?.kind === 'parallel';
}

/** One box of "This stage gets": a run parameter ("the task") or another block's result ("result of build", "diff of
 *  fix", "decision of approve", "result of review (feedback)"). `from`: what connect and disconnect name. */
export interface GetsBox { from: string; label: string; checked: boolean }

/** What another block gives, in words: a stage's result, a gate's decision, a named result kind (`diff`). */
const gives = (source: Block | null, inputs: readonly Input[]): string => {
  const plain = source?.kind === 'gate' ? 'decision' : 'result';
  const kinds = [...new Set(inputs.map((i) => i.result ?? plain))];
  return kinds.length === 0 ? plain : kinds.join(' and ');
};

/** The other blocks a block can get its input from, as boxes (after its parameter boxes): every earlier block that has a
 *  result (not a loop or parallel, not one in a parallel branch beside it), ticked when it is read. A later block is not
 *  offered: ticking it would make the server move this block below it (api.md §13.3, "the taker moves down"). An input
 *  the file already has is always a box, ticked, whatever its source: a `?` feedback from a later block in a loop, a
 *  result kind (`fix.diff`), a name that is no block. A block inside a `use` offers nothing new. */
export function sourceBoxes(graph: Graph, block: Block): GetsBox[] {
  if (!('inputs' in block)) return [];
  const params = new Set(graph.parameters.map((p) => p.name));
  const { order, parent } = fileOrder(graph.blocks);
  const at = (id: string) => {
    const i = order.findIndex((b) => b.id === id);
    return i === -1 ? Number.POSITIVE_INFINITY : i;
  };
  const own = at(block.id);
  const read = new Map<string, Input[]>();
  for (const i of block.inputs) if (!params.has(i.ref)) read.set(i.ref, [...(read.get(i.ref) ?? []), i]);
  const offered = editableBlock(block)
    ? order.filter((b) => at(b.id) < own && editableBlock(b) && !isBox(b) && !inParallel(parent, b.id, block.id)).map((b) => b.id)
    : [];
  const ids = [...new Set([...offered, ...read.keys()])].sort((a, b) => at(a) - at(b));
  return ids.map((id) => {
    const inputs = read.get(id) ?? [];
    const known = at(id) !== Number.POSITIVE_INFINITY;
    if (!known && !editableBlock(block) && inputs.length > 0) {
      // Inside a `use`, a name is the used pipeline's: said as written.
      return { from: id, label: inputs.map(refText).join(', '), checked: true };
    }
    const source = known ? order[at(id)] : null;
    const feedback = known && at(id) > own && inputs.some((i) => i.maybe) ? ' (feedback)' : '';
    return { from: id, label: `${gives(source, inputs)} of ${id}${feedback}`, checked: inputs.length > 0 };
  });
}

/** The whole "This stage gets" list, as the panel shows it: what the block gets now (ticked: its parameters, then the
 *  blocks), then, under a line, what it could get (unticked, in the same order). */
export function getsBoxes(graph: Graph, block: Block): { ticked: GetsBox[]; unticked: GetsBox[] } {
  const all: GetsBox[] = [
    ...parameterBoxes(block, graph.parameters).map((b) => ({ from: b.name, label: `the ${b.label}`, checked: b.checked })),
    ...sourceBoxes(graph, block),
  ];
  return { ticked: all.filter((b) => b.checked), unticked: all.filter((b) => !b.checked) };
}

/** What the inputs panel says first. */
export const INPUTS_HINT_PANEL = 'Values are filled in at New run.';

/** Whether a connection drawn on the canvas can become a `connect` (api.md §13.7 `isValidConnection`): never a block to
 *  itself, only into a block that takes inputs, only from a block that has results (not a loop or parallel). Parameters
 *  are given in a card's panel, never drawn from the inputs node. */
export function canConnect(graph: Graph, source: string, target: string): boolean {
  if (source === target || source === INPUTS_NODE) return false;
  const to = findBlock(graph.blocks, target);
  if (!to || !takesInputs(to)) return false;
  const from = findBlock(graph.blocks, source);
  return from !== null && editableBlock(from);
}

/** The `connect` op for a line drawn from one card to another. */
export function connectOp(source: string, target: string): EditOp {
  return { op: 'connect', from: source, to: target };
}

/** One box of a card's "Inputs from the run": `label` as the file writes the input (`task?` for a maybe input). */
export interface ParameterBox { name: string; label: string; checked: boolean }

/** The run's `text` parameters as boxes for one block (a stage, gate or use), ticked when the block reads them. An agent
 *  parameter is a box only while the block already reads it as an input, so it can be unticked; the Agent field says
 *  which agent works. */
export function parameterBoxes(block: Block, parameters: readonly Parameter[]): ParameterBox[] {
  if (!('inputs' in block)) return [];
  return parameters.flatMap((p) => {
    const input = block.inputs.find((i) => i.ref === p.name);
    if (p.kind !== 'text' && input === undefined) return [];
    return [{ name: p.name, label: input?.maybe ? `${p.name}?` : p.name, checked: input !== undefined }];
  });
}

/** Ticking a box connects the parameter to the block; unticking disconnects it (the same ops as lines). */
export function boxOp(parameter: string, block: string, checked: boolean): EditOp {
  return { op: checked ? 'connect' : 'disconnect', from: parameter, to: block };
}

/** What the Delete key asks for (api.md §13.7): cards are removed with every input naming them, so their edges need no
 *  op of their own; edges alone are disconnected. */
export function deleteOps(nodes: readonly { id: string }[], edges: readonly InputEdge[], graph?: Graph): EditOp[] {
  if (nodes.length > 0) return graph ? removeOps(graph, nodes.map((n) => n.id)) : nodes.map((n) => ({ op: 'remove', block: n.id }));
  const seen = new Set<string>();
  return edges.flatMap((e) => {
    const key = `${e.from}->${e.target}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ op: 'disconnect' as const, from: e.from, to: e.target }];
  });
}

/** One `remove` per block, the last in file order first. Each op names ids as the ops before it left them, and a remove
 *  renumbers the loops and parallels after it (api.md §21.1), never the ones before: `loop:2` is still `loop:2` when
 *  its turn comes. */
export function removeOps(graph: Graph, ids: readonly string[]): EditOp[] {
  const { order } = fileOrder(graph.blocks);
  const at = (id: string) => order.findIndex((b) => b.id === id);
  return [...ids].sort((a, b) => at(b) - at(a)).map((id) => ({ op: 'remove', block: id }));
}

/** Where a block is drawn on the canvas, in flow coordinates. */
export interface Rect { x: number; y: number; width: number; height: number }

const isBox = (b: Block): b is Extract<Block, { kind: 'loop' | 'parallel' }> => b.kind === 'loop' || b.kind === 'parallel';
const distance = (r: Rect, p: { x: number; y: number }): number => {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.width));
  const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.height));
  return dx * dx + dy * dy;
};
/** The first or last block inside a loop or parallel that `after`/`before` may name. */
const edgeBlock = (b: Block, end: 'first' | 'last'): string => {
  if (!isBox(b)) return b.id;
  return edgeBlock(end === 'first' ? b.children[0] : b.children[b.children.length - 1], end);
};

/** Where a drop at `point` inserts (api.md §13.4, §21.1: the file order is the layout): next to the nearest block of its
 *  level, after it when the point is right of its middle (below it, in a parallel's column), else before it. Inside a loop
 *  or parallel, among its children; outside one, next to it at its own level, named by its id (`loop:1`). `skip`: the card
 *  being dragged, left out with its insides. No block: at the end ({}); null when the only block of a level is the one
 *  dragged (it stays where it is). */
export function dropPlace(
  blocks: readonly Block[], rects: ReadonlyMap<string, Rect>, point: { x: number; y: number }, skip: string | null = null,
  top = true, column = false,
): Place | null {
  let best: { block: Block; rect: Rect; d: number } | null = null;
  for (const b of blocks) {
    const rect = rects.get(b.id);
    if (!rect || b.id === skip) continue;
    const d = distance(rect, point);
    if (best === null || d < best.d) best = { block: b, rect, d };
  }
  if (best === null) return top && !blocks.some((b) => b.id === skip) ? {} : null;
  const { block: b, rect } = best;
  if (isBox(b) && best.d === 0) {
    const inner = dropPlace(b.children, rects, point, skip, false, b.kind === 'parallel');
    if (inner !== null) return inner;
  }
  const first = column ? point.y < rect.y + rect.height / 2 : point.x < rect.x + rect.width / 2;
  return first ? { before: b.id } : { after: b.id };
}

/** Where the drop line for `place` is drawn, in flow coordinates: a thin bar in the gap before or after the named block
 *  (across, in a parallel's column); at the end of the pipeline for {}. Null when there is nothing to draw it by. */
export function dropLine(graph: Graph, rects: ReadonlyMap<string, Rect>, place: Place, skip: string | null = null): Rect | null {
  const end = graph.blocks.filter((b) => b.id !== skip).at(-1);
  const id = place.before ?? place.after ?? end?.id;
  const r = id === undefined ? undefined : rects.get(id);
  if (id === undefined || !r) return null;
  const before = place.before !== undefined;
  if (siblings(graph, id)?.parent?.kind === 'parallel') {
    return { x: r.x, y: (before ? r.y - GAP / 2 : r.y + r.height + GAP / 2) - 2, width: r.width, height: 4 };
  }
  return { x: (before ? r.x - GAP / 2 : r.x + r.width + GAP / 2) - 2, y: r.y, width: 4, height: r.height };
}

/** The list a block stands in, its index there, and the loop, parallel or `use` holding it (null: the pipeline). */
export function siblings(graph: Graph, id: string): { list: readonly Block[]; index: number; parent: Block | null } | null {
  const walk = (list: readonly Block[], parent: Block | null): ReturnType<typeof siblings> => {
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.id === id) return { list, index: i, parent };
      if (isContainer(b)) {
        const found = walk(b.children, b);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(graph.blocks, null);
}

/** Whether a drop at `place` leaves `id` where it already is: no `move` is sent. */
export function samePlace(graph: Graph, id: string, place: Place): boolean {
  const at = siblings(graph, id);
  if (!at) return true;
  if (place.before !== undefined) return place.before === id || at.list[at.index + 1]?.id === place.before;
  if (place.after !== undefined) return place.after === id || at.list[at.index - 1]?.id === place.after;
  return at.parent === null && at.index === at.list.length - 1;
}

/** Move earlier (-1) or later (1), one step among its siblings (api.md §21.6): before the sibling before it, after the
 *  one after it (a loop or parallel is passed over whole). At a container's edge it steps out, before (or after) the
 *  container. At the pipeline's edge, or inside a `use`: null (the button is off). */
export function stepOp(graph: Graph, id: string, dir: -1 | 1): EditOp | null {
  const at = siblings(graph, id);
  if (!at || id.includes('/')) return null;
  const next = at.list[at.index + dir] as Block | undefined;
  const anchor = next?.id ?? at.parent?.id;
  if (anchor === undefined) return null;
  return dir < 0 ? { op: 'move', block: id, before: anchor } : { op: 'move', block: id, after: anchor };
}

/** How to find a block again once its id may have changed (a loop renumbered by a move or wrap, api.md §21.1): a block
 *  with a name inside it, and how many levels up from there. */
export interface Anchor { leaf: string; up: number }

/** The anchor of a block: itself when it has a name; for a loop or parallel, its first named block inside and the
 *  levels between. */
export function anchorOf(block: Block): Anchor {
  let up = 0;
  let b = block;
  while (isBox(b) && b.children.length > 0) {
    b = b.children[0];
    up++;
  }
  return { leaf: b.id, up };
}

/** The block an anchor names in `graph`, or null when it is gone. */
export function findAnchor(graph: Graph, anchor: Anchor): string | null {
  let id: string | null = findBlock(graph.blocks, anchor.leaf) ? anchor.leaf : null;
  for (let i = 0; i < anchor.up && id !== null; i++) id = siblings(graph, id)?.parent?.id ?? null;
  return id;
}

/** The name a duplicate gets (api.md §21.6): free from the original's without a trailing `-N`; `qa-2` gives `qa-3`. */
export function duplicateName(id: string, graph: Graph): string {
  return freeName(id.replace(/-\d+$/, ''), graph);
}

/** What several picked cards wrap into a loop (api.md §21.6): every block from the first to the last of them in their
 *  common list (the ones between too). Not one list, or inside a `use`: the reason, as the bar says it. */
export function wrapRange(graph: Graph, ids: readonly string[]): { blocks: string[] } | { problem: string } {
  const at = ids.map((id) => siblings(graph, id));
  const first = at[0];
  if (!first || ids.some((id) => id.includes('/')) || at.some((a) => a === null || a.list !== first.list)) {
    return { problem: 'Pick cards at one level' };
  }
  const indices = at.map((a) => a?.index ?? 0);
  return { blocks: first.list.slice(Math.min(...indices), Math.max(...indices) + 1).map((b) => b.id) };
}

/** A block a loop can test, with the values it can end on (api.md §21.6): a gate's decision, a `run`'s result, a stage's
 *  declared verdicts; null: any name (an agent without declared verdicts). */
export interface RepeatChoice { id: string; values: string[] | null }

/** The stages, gates and `run`s in `blocks`, those inside them too, in file order: what "Repeat until" may test.
 *  `verdictsOf`: a stage's declared verdicts (E25 `verdicts`, [] for none). */
export function repeatChoices(graph: Graph, blocks: readonly string[], verdictsOf: (stage: Block) => string[]): RepeatChoice[] {
  const out: RepeatChoice[] = [];
  const walk = (list: readonly Block[]) => list.forEach((b) => {
    if (b.kind === 'gate') out.push({ id: b.id, values: ['approved', 'rejected'] });
    else if (b.kind === 'run') out.push({ id: b.id, values: ['ok', 'failed'] });
    else if (b.kind === 'stage') {
      const v = verdictsOf(b);
      out.push({ id: b.id, values: v.length > 0 ? v : null });
    } else if (isBox(b)) walk(b.children);
  });
  walk(blocks.map((id) => findBlock(graph.blocks, id)).filter((b) => b !== null));
  return out;
}

/** The value "Repeat until" starts with for a tested block (api.md §21.6): a gate `approved`, a `run` `ok`, a stage the
 *  first of its declared verdicts, else `pass`. */
export function firstValue(choice: RepeatChoice): string {
  return choice.values?.[0] ?? 'pass';
}

/** The stage that gets the tested block's result in the next round (api.md §21.6): the loop's first stage, when it
 *  comes before the tested block. Null: no such stage, so no box. */
export function feedbackStage(graph: Graph, blocks: readonly string[], tested: string): string | null {
  const { order } = fileOrder(graph.blocks);
  const inside = new Set<string>();
  const walk = (list: readonly Block[]) => list.forEach((b) => {
    inside.add(b.id);
    if (isBox(b)) walk(b.children);
  });
  walk(blocks.map((id) => findBlock(graph.blocks, id)).filter((b) => b !== null));
  const first = order.find((b) => inside.has(b.id) && b.kind === 'stage');
  if (!first || first.id === tested) return null;
  return order.findIndex((b) => b.id === first.id) < order.findIndex((b) => b.id === tested) ? first.id : null;
}

/** The ops of "Repeat until…": the loop, and the tested block's result handed to the loop's first stage (`feedback`). */
export function repeatOps(blocks: readonly string[], until: Test, max: number, feedbackTo: string | null): EditOp[] {
  return [
    { op: 'wrap-loop', blocks: [...blocks], until, max },
    ...(feedbackTo === null ? [] : [{ op: 'connect' as const, from: until.block, to: feedbackTo, feedback: true }]),
  ];
}

/** A loop's test in words, as its header says it: "until qa is pass". */
export function untilWords(t: Test): string {
  return `until ${t.block} is ${t.not ? 'not ' : ''}${t.value}`;
}

/** Why Run cannot open New run now, in plain words, or null (api.md §13.6). `offered`: whether the project's framework
 *  offers the template (E15 with `?framework=`); null while unknown. */
export function runBlocked(file: TemplateFile, offered: boolean | null, framework: string): string | null {
  if (file.graph === null) return 'The file does not parse; fix the text first.';
  if (file.problems.length > 0) return `Fix ${file.problems.length === 1 ? 'the problem' : `the ${file.problems.length} problems`} to run.`;
  if (file.graph.blocks.length === 0) return 'Add a stage to run.';
  const task = taskParameter(file.graph);
  if (task !== null && !readsTask(file.graph)) return `No block reads ${task}: click a card and tick ${task}.`;
  if (offered === false) return `The framework ${framework} does not offer this pipeline.`;
  return null;
}

/** A template of the project's own as its side bar row says it, short (the same reasons Run is off): "2 problems",
 *  "no stages yet", "nothing reads task", or "ready to run". */
export function pipelineState(file: Pick<TemplateState, 'graph' | 'problems'>): { ready: boolean; words: string } {
  const n = file.problems.length;
  if (n > 0) return { ready: false, words: `${n} ${n === 1 ? 'problem' : 'problems'}` };
  if (file.graph === null) return { ready: false, words: 'does not parse' };
  if (file.graph.blocks.length === 0) return { ready: false, words: 'no stages yet' };
  if (!readsTask(file.graph)) return { ready: false, words: `nothing reads ${taskParameter(file.graph)}` };
  return { ready: true, words: 'ready to run' };
}

/** What the empty canvas says. */
export const EMPTY_HINT = 'Drag an agent from the left onto the canvas.';

/** A problem as its card says it: the card already names the block, so `line 6, stage "qa": ` is left out. */
export function cardProblem(message: string): string {
  return message.replace(/^line \d+\s*,\s*[a-z]+ "[^"]*"\s*:\s*/, '');
}

/** Who works in a block, as its card's second line: none when the stage is named after its agent (`stage qa-engineer`),
 *  unless the agent is another project's: its line carries that project's badge (api.md §19.9). */
export function cardWorker(block: Block): string | null {
  const worker = block.kind === 'stage' ? block.performer.name
    : block.kind === 'run' ? (block.command.kind === 'text' ? block.command.value : block.command.name)
    : null;
  return worker === block.name && cardProject(block) === null ? null : worker;
}

/** The other project a stage's agent comes from (api.md §19.9); null for home and every other block. */
export function cardProject(block: Block): string | null {
  return block.kind === 'stage' ? block.performer.project : null;
}

/** What a builder card says under the agent of a stage in another project: where it works. */
export const runsInLine = (repo: string) => `runs in ${repo}`;

/** The handle of another project an agent name comes from (`shop-web/frontend-engineer`, api.md §19.9); null for a home
 *  agent or a parameter. */
export function agentProject(agent: string): string | null {
  const at = agent.indexOf('/');
  return at > 0 ? agent.slice(0, at) : null;
}

/** The other projects whose agents these ops bring into the pipeline (`add-stage`, `set-agent`), each once. */
export function opsProjects(ops: readonly EditOp[]): string[] {
  const found = ops.flatMap((o) => (o.op === 'add-stage' || o.op === 'set-agent' ? agentProject(o.agent) ?? [] : []));
  return [...new Set(found)];
}

/** What the builder asks the first time a pipeline gets an agent of another project. */
export const otherRepoQuestion = (repo: string) =>
  `This step will work in the ${repo} repository, in its own worktree, and its result is merged there separately. Continue?`;

const contains = (outer: Rect, inner: Rect) =>
  outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;

/** A band of the canvas one top-level row of blocks fills, top to bottom. */
export interface Band { top: number; bottom: number }

/** The rows of the drawing from the top-level blocks' rects: blocks whose heights overlap share a row. */
export function rowBands(tops: readonly Rect[]): Band[] {
  const bands: Band[] = [];
  for (const r of [...tops].sort((a, b) => a.y - b.y)) {
    const last = bands.at(-1);
    if (last && r.y < last.bottom) last.bottom = Math.max(last.bottom, r.y + r.height);
    else bands.push({ top: r.y, bottom: r.y + r.height });
  }
  return bands;
}

/** How an input is drawn when a plain curve would cross a card: a line of right angles through `points` (the first leaves
 *  the source's side at the source's height, the last enters the target's side at the target's height), and where its
 *  label sits: on the last stretch, next to the target. */
export type Route = { points: [number, number][]; label: [number, number] };

/** The x of a vertical run between `y0` and `y1` that starts at `x`: moved past every card it would cross, rightwards
 *  (`dir` 1) or leftwards (-1). The boxes holding `end` are not in the way: the run may pass through their padding. */
function clearX(x: number, y0: number, y1: number, dir: 1 | -1, end: Rect, rects: readonly Rect[]): number {
  const [lo, hi] = y0 < y1 ? [y0, y1] : [y1, y0];
  const inWay = rects.filter((r) => !contains(r, end) && r.y < hi && r.y + r.height > lo);
  for (let hit = inWay.find((r) => r.x < x && x < r.x + r.width); hit; hit = inWay.find((r) => r.x < x && x < r.x + r.width)) {
    x = dir === 1 ? hit.x + hit.width + 16 : hit.x - 16;
  }
  return x;
}

/** Out of a side, before turning. */
const STEP = 16;
/** Between two lines that run side by side. */
const TRACK = 8;
/** Above (or below) the cards an arc jumps. */
const CLEAR = 12;

/** The outermost box (loop, parallel) that holds `inner` but not `other`: what a line from `inner` to `other` leaves. */
function leaving(inner: Rect, other: Rect, rects: readonly Rect[]): Rect | null {
  const boxes = rects.filter((r) => r !== inner && contains(r, inner) && !contains(r, other));
  return boxes.reduce<Rect | null>((a, r) => (a === null || contains(r, a) ? r : a), null);
}

/** The smallest box that holds both ends: where a `?` line between two of its children runs. */
function holding(a: Rect, b: Rect, rects: readonly Rect[]): Rect | null {
  const boxes = rects.filter((r) => r !== a && r !== b && contains(r, a) && contains(r, b));
  return boxes.reduce<Rect | null>((x, r) => (x === null || contains(x, r) ? r : x), null);
}

/** The y of line `i` of `n` in a box's padding under its children: spread evenly, never on the children or the border. */
function underChildren(box: Rect, rects: readonly Rect[], i: number, n: number): number {
  const inner = Math.max(...rects.filter((r) => r !== box && contains(box, r)).map((r) => r.y + r.height));
  return inner + ((box.y + box.height - inner) * (i + 1)) / (n + 1);
}

/** Lines that run in a box's padding under its children, per container id (the count `routes` spreads there): each
 *  backward input between two of its children (a loop's `?`), and each child that feeds a block outside the box past a
 *  later child (it leaves through the box's side). Counted from the graph, so the layout can make room before routing. */
export function linesUnder(graph: Graph): Map<string, number> {
  const parent = new Map<string, Block | null>();
  const walk = (blocks: readonly Block[], up: Block | null) => blocks.forEach((b) => {
    parent.set(b.id, up);
    if (isContainer(b)) walk(b.children, b);
  });
  walk(graph.blocks, null);
  const chain = (id: string): Block[] => {
    const out: Block[] = [];
    for (let p = parent.get(id) ?? null; p !== null; p = parent.get(p.id) ?? null) out.push(p);
    return out; // innermost first
  };
  /** The child of `box` that is or holds `id`. */
  const childOf = (box: Block & { children: Block[] }, id: string) =>
    box.children.findIndex((c) => c.id === id || chain(id).some((p) => p.id === c.id));
  const count = new Map<string, number>();
  const exits = new Set<string>();
  for (const e of inputEdges(graph)) {
    if (e.source === INPUTS_NODE) continue;
    const up = chain(e.source);
    const shared = up.find((p) => chain(e.target).some((q) => q.id === p.id)) ?? null;
    if (shared !== null && shared.kind !== 'parallel' && isContainer(shared)
      && childOf(shared, e.source) > childOf(shared, e.target)) {
      count.set(shared.id, (count.get(shared.id) ?? 0) + 1);
      continue;
    }
    const outer = [...up].reverse().find((p) => !chain(e.target).some((q) => q.id === p.id) && p.id !== e.target);
    if (!outer || !isContainer(outer) || outer.kind === 'parallel') continue;
    if (childOf(outer, e.source) === outer.children.length - 1 || exits.has(`${outer.id} ${e.source}`)) continue;
    exits.add(`${outer.id} ${e.source}`);
    count.set(outer.id, (count.get(outer.id) ?? 0) + 1);
  }
  return count;
}

/** Room under a box's children for `n` lines, TRACK apart and TRACK from the children and the border, beyond the layout's
 *  20 px padding. */
export const roomUnder = (n: number): number => Math.max(0, (n + 1) * TRACK - 20);

/** Every input that a plain curve would draw across a card, with its route; the others are left out (drawn plain).
 *  - Same row, forward over cards: an arc above them, clear of their top edge. Backward (`?` in a loop): below them.
 *  - Another row: down (or up) out of the source's row into the gap beside it, along it; when rows lie between, down a
 *    lane right of every card (left of every card for an earlier row); along the gap next to the target's row into the
 *    target. From the inputs node, the drop runs at its own side, left of every card.
 *  Every line gets its own track: in a gap, beside the file-order arrow; in a lane or over a row, beside the others. */
export function routes(
  edges: readonly { id: string; source: string; target: string }[], rects: ReadonlyMap<string, Rect>, bands: readonly Band[],
): Map<string, Route> {
  const blocks = [...rects.entries()].filter(([id]) => id !== INPUTS_NODE).map(([, r]) => r);
  const out = new Map<string, Route>();
  if (blocks.length === 0 || bands.length === 0) return out;
  const band = (r: Rect) => bands.findIndex((b) => r.y < b.bottom && r.y + r.height > b.top);
  const right = Math.max(...blocks.map((r) => r.x + r.width)) + 24;
  const left = Math.min(...blocks.map((r) => r.x)) - 24;
  const gapUse = new Map<number, number>();
  /** The next free track in the gap under row `i`: its y waits until every line in that gap is counted (`track`). */
  const take = (i: number): [number, number] => {
    const k = gapUse.get(i) ?? 0;
    gapUse.set(i, k + 1);
    return [i, k];
  };
  /** Track `k` of the gap under row `i`: from the gap's middle (the file-order arrow, layout.ts) outwards, one side then the
   *  other, never on the middle; TRACK apart, closer when the gap's lines need it, never nearer a card than TRACK. */
  const track = ([i, k]: [number, number]): number => {
    const half = (bands[i + 1].top - bands[i].bottom) / 2;
    const step = Math.min(TRACK, (half - TRACK) / Math.ceil((gapUse.get(i) ?? 1) / 2));
    return bands[i].bottom + half + (k % 2 === 0 ? 1 : -1) * (Math.floor(k / 2) + 1) * step;
  };
  let rightLanes = 0;
  let leftLanes = 0;
  const mid = (r: Rect) => r.y + r.height / 2;
  const label = (points: [number, number][]): [number, number] => {
    // The last stretch along a gap or over a row; the very last one is the short drop into the target.
    const [[x0], [x1, y]] = [points[points.length - 3], points[points.length - 2]];
    return [Math.abs(x0 - x1) < 56 ? (x0 + x1) / 2 : x1 + Math.sign(x0 - x1) * 28, y];
  };

  /** `start`: where the arc starts when the line first left a box through its side (`prefix`: its way there). */
  const arcs: { id: string; s: Rect; t: Rect; row: number; above: boolean; from: number; to: number; edge: number;
    prefix: [number, number][] | null; start: number | null }[] = [];
  /** Lines in a box's padding under its children, per box: `?` lines, then the lines leaving it (one per source). */
  const under = new Map<Rect, { key: string; ids: string[] }[]>();
  const slot = (box: Rect, key: string, id: string) => {
    const list = under.get(box) ?? [];
    const found = list.find((l) => l.key === key);
    if (found) found.ids.push(id);
    else list.push({ key, ids: [id] });
    under.set(box, list);
  };
  const leaves: { id: string; s: Rect; t: Rect; box: Rect; over: Rect[] }[] = [];
  const backs: { id: string; s: Rect; t: Rect }[] = [];
  const crossing: { id: string; s: Rect; t: Rect; outX: number | null; kIn: [number, number]; kOut: [number, number]; laneX: number | null }[] = [];
  for (const e of edges) {
    const s = rects.get(e.source);
    const t = rects.get(e.target);
    if (!s || !t) continue;
    const from = e.source === INPUTS_NODE ? 0 : band(s);
    const to = band(t);
    if (from === -1 || to === -1) continue;
    if (from === to) {
      const forward = s.x + s.width <= t.x;
      if (!forward && t.x + t.width > s.x) continue; // one above the other, in a parallel: a plain curve
      // A `?` line between two children of a box runs in the box's padding under them, never on its border.
      const box = forward ? null : holding(s, t, blocks);
      if (box !== null) {
        backs.push({ id: e.id, s, t });
        slot(box, `?${e.id}`, e.id);
        continue;
      }
      // A line out of a box leaves through its side (under the children), never through its header.
      // Only when a card in the box stands between the source and the box's side (a loop's later children).
      const box0 = forward && e.source !== INPUTS_NODE ? leaving(s, t, blocks) : null;
      const exit = box0 !== null && blocks.some((r) => r !== s && contains(box0, r) && !contains(r, s) && r.x >= s.x + s.width - 1
        && r.y < mid(s) && mid(s) < r.y + r.height) ? box0 : null;
      const from0 = exit ?? s;
      const [lo, hi] = forward ? [from0.x + from0.width, t.x] : [t.x + t.width, s.x];
      const over = blocks.filter((r) => r !== from0 && r !== t && !contains(r, from0) && !contains(r, t) && !contains(from0, r)
        && band(r) === to && r.x < hi && r.x + r.width > lo);
      if (exit !== null) {
        leaves.push({ id: e.id, s, t, box: exit, over });
        slot(exit, `>${e.source}`, e.id);
        continue;
      }
      if (forward && over.length === 0) continue; // neighbours
      const edge = forward ? Math.min(s.y, t.y, ...over.map((r) => r.y)) - CLEAR : Math.max(s.y + s.height, t.y + t.height, ...over.map((r) => r.y + r.height)) + CLEAR;
      arcs.push({ id: e.id, s, t, row: to, above: forward, from: lo, to: hi, edge, prefix: null, start: null });
      continue;
    }
    const outX = e.source === INPUTS_NODE ? s.x + s.width + STEP : null;
    const later = to > from;
    // The gap the line leaves its row by, and the one it reaches the target's row by.
    const near = later ? to - 1 : to;
    const far = later ? from : from - 1;
    const kIn = take(near);
    const kOut = outX !== null || far === near ? kIn : take(far);
    const laneX = kOut === kIn ? null : later ? right + TRACK * rightLanes++ : left - TRACK * leftLanes++;
    crossing.push({ id: e.id, s, t, outX, kIn, kOut, laneX });
  }

  for (const { id, s, t, outX, kIn, kOut, laneX } of crossing) {
    const yIn = track(kIn);
    const yOut = track(kOut);
    const xOut = outX ?? clearX(s.x + s.width + STEP, mid(s), yOut, 1, s, blocks);
    const xIn = clearX(t.x - STEP, yIn, mid(t), -1, t, blocks);
    const lane: [number, number][] = laneX === null ? [] : [[laneX, yOut], [laneX, yIn]];
    const points: [number, number][] = [[xOut, mid(s)], [xOut, yOut], ...lane, [xIn, yIn], [xIn, mid(t)]];
    out.set(id, { points, label: label(points) });
  }

  // The lines under a box's children: `?` lines nearest the children, then the lines leaving it.
  const yUnder = new Map<string, number>();
  for (const [box, list] of under) {
    const ordered = [...list.filter((l) => l.key.startsWith('?')), ...list.filter((l) => !l.key.startsWith('?'))];
    ordered.forEach((l, i) => l.ids.forEach((id) => yUnder.set(id, underChildren(box, blocks, i, ordered.length))));
  }
  // Two `?` lines into one card run a few pixels apart: their labels stand side by side, not on top of each other.
  const intoCard = new Map<Rect, number>();
  for (const { id, s, t } of backs) {
    const y = yUnder.get(id) ?? 0;
    const xOut = clearX(s.x + s.width + STEP, mid(s), y, 1, s, blocks);
    const xIn = clearX(t.x - STEP, y, mid(t), -1, t, blocks);
    const points: [number, number][] = [[xOut, mid(s)], [xOut, y], [xIn, y], [xIn, mid(t)]];
    const k = intoCard.get(t) ?? 0;
    intoCard.set(t, k + 1);
    const [lx, ly] = label(points);
    out.set(id, { points, label: [lx + k * 24, ly] });
  }
  for (const { id, s, t, box, over } of leaves) {
    const y = yUnder.get(id) ?? 0;
    const xOut = clearX(s.x + s.width + STEP, mid(s), y, 1, s, blocks);
    const side = box.x + box.width + STEP;
    if (over.length === 0) {
      const xIn = clearX(t.x - STEP, y, mid(t), -1, t, blocks);
      const points: [number, number][] = [[xOut, mid(s)], [xOut, y], [xIn, y], [xIn, mid(t)]];
      out.set(id, { points, label: label(points) });
      continue;
    }
    // Out of the box's side, then over the cards between it and the target as an arc of the row.
    arcs.push({ id, s, t, row: band(t), above: true, from: box.x + box.width, to: t.x, edge: Math.min(t.y, ...over.map((r) => r.y)) - CLEAR,
      prefix: [[xOut, mid(s)], [xOut, y], [side, y]], start: side });
  }

  // Arcs over (or under) the same stretch of a row are stacked: the shorter nearer the cards.
  arcs.sort((a, b) => a.to - a.from - (b.to - b.from));
  const placed: { row: number; above: boolean; from: number; to: number; y: number }[] = [];
  for (const a of arcs) {
    const near = placed.filter((p) => p.row === a.row && p.above === a.above && p.from < a.to && a.from < p.to).map((p) => p.y);
    const y = a.above ? Math.min(a.edge, ...near.map((n) => n - TRACK)) : Math.max(a.edge, ...near.map((n) => n + TRACK));
    placed.push({ row: a.row, above: a.above, from: a.from, to: a.to, y });
    const xIn = clearX(a.t.x - STEP, y, mid(a.t), -1, a.t, blocks);
    if (a.prefix !== null && a.start !== null) {
      const points: [number, number][] = [...a.prefix, [a.start, y], [xIn, y], [xIn, mid(a.t)]];
      out.set(a.id, { points, label: label(points) });
      continue;
    }
    const xOut = a.s === rects.get(INPUTS_NODE) ? a.s.x + a.s.width + STEP : clearX(a.s.x + a.s.width + STEP, mid(a.s), y, 1, a.s, blocks);
    const points: [number, number][] = [[xOut, mid(a.s)], [xOut, y], [xIn, y], [xIn, mid(a.t)]];
    out.set(a.id, { points, label: label(points) });
  }
  return out;
}

/** The smallest zoom a fit goes to: below it, card text is too small to read. */
export const READABLE = 0.8;
/** Room around the drawing, in screen pixels. */
const MARGIN = 24;

/** The viewport a drawing opens at (`b`: every card and line, arcs over the first row included): fitted and centred, at
 *  most 1:1; one too big to fit at READABLE shows its start (its top-left corner) at READABLE, the rest a scroll away.
 *  Null while the canvas is not measured. */
export function fitFor(b: Rect, width: number, height: number): { x: number; y: number; zoom: number } | null {
  if (width === 0 || height === 0) return null;
  const fit = Math.min((width - 2 * MARGIN) / b.width, (height - 2 * MARGIN) / b.height);
  if (fit < READABLE) return { x: MARGIN - b.x * READABLE, y: MARGIN - b.y * READABLE, zoom: READABLE };
  const zoom = Math.min(1, fit);
  return { x: (width - b.width * zoom) / 2 - b.x * zoom, y: (height - b.height * zoom) / 2 - b.y * zoom, zoom };
}

/** fitFor, but a drawing too big to fit at READABLE is centred on `target` (the card to look at) rather than showing its
 *  start. On each axis the drawing never leaves more than the margin empty; an axis that fits is centred. */
export function fitOn(b: Rect, target: Rect, width: number, height: number): { x: number; y: number; zoom: number } | null {
  if (width === 0 || height === 0) return null;
  const fit = Math.min((width - 2 * MARGIN) / b.width, (height - 2 * MARGIN) / b.height);
  if (fit >= READABLE) return fitFor(b, width, height);
  const z = READABLE;
  const axis = (start: number, size: number, at: number, along: number, view: number) => {
    if (size * z <= view - 2 * MARGIN) return (view - size * z) / 2 - start * z;
    const centred = view / 2 - (at + along / 2) * z;
    return Math.min(MARGIN - start * z, Math.max(view - MARGIN - (start + size) * z, centred));
  };
  return { x: axis(b.x, b.width, target.x, target.width, width), y: axis(b.y, b.height, target.y, target.height, height), zoom: z };
}

/** The whole drawing: every card and every routed line (an arc over the first row lies above every card), with room
 *  for a line's width. */
export function drawingBounds(cards: readonly Rect[], lines: Iterable<Route>): Rect {
  const points = [...lines].flatMap((r) => r.points);
  const xs = [...cards.flatMap((r) => [r.x, r.x + r.width]), ...points.map(([x]) => x)];
  const ys = [...cards.flatMap((r) => [r.y, r.y + r.height]), ...points.map(([, y]) => y)];
  const x = Math.min(...xs) - 4;
  const y = Math.min(...ys) - 4;
  return { x, y, width: Math.max(...xs) + 4 - x, height: Math.max(...ys) + 4 - y };
}

/** Where the builder's rows wrap (layout.ts `rowWidth`): as many cards as fit the canvas at READABLE, so the drawing only
 *  ever scrolls down. `width`: the canvas without the side panel (the panel opening never reflows the drawing);
 *  `left`: what lies left of the rows (the inputs node). Lanes right of the cards keep their room. Unmeasured: ROW_W. */
export function rowWidthAt(width: number, left: number): number {
  if (width <= 0) return ROW_W;
  return Math.max(BLOCK_W, Math.min(ROW_W, (width - 2 * MARGIN) / READABLE - left - 48));
}

/** The viewport moved just enough that `r` is in view with a margin, or null when it already is. */
export function intoView(r: Rect, v: { x: number; y: number; zoom: number }, width: number, height: number): { x: number; y: number; zoom: number } | null {
  const shift = (start: number, size: number, view: number) => {
    const a = start * v.zoom;
    const z = (start + size) * v.zoom;
    if (z - a > view - 2 * MARGIN || a < MARGIN) return MARGIN - a; // too big, or at the start within the margin: its start in view
    if (z + MARGIN > view) return view - MARGIN - z;
    return null;
  };
  const sx = shift(r.x + v.x / v.zoom, r.width, width);
  const sy = shift(r.y + v.y / v.zoom, r.height, height);
  if (sx === null && sy === null) return null;
  return { x: v.x + (sx ?? 0), y: v.y + (sy ?? 0), zoom: v.zoom };
}

type View = { x: number; y: number; zoom: number };

/** The viewport after the canvas changed size (a side panel opened or closed) or a card was selected, so that no card is
 *  cut at the canvas's left or top edge. `refit`: the drawing is fitted again (fitFor) when it fits at READABLE or more;
 *  else at READABLE. Without `refit` (the user zoomed or panned) the zoom stays. On each axis: a drawing that fits is
 *  centred (refit) or panned just inside; one too long shows its start (refit) or stays where it is. Then the selected card
 *  (`target`) is panned into view (intoView). Last, on each axis, of the offsets that keep the target in view and cut no
 *  card at the start edge (each card's start at the margin, or its end at the edge), the one showing the most of the
 *  drawing's start (refit) or the nearest (else). What lies past the end edge is a scroll away. `cards`: every card and
 *  box. Null when nothing moves or the canvas is not measured. */
export function keepInView(
  b: Rect, cards: readonly Rect[], target: Rect | null, v: View, width: number, height: number, refit: boolean,
): View | null {
  if (width === 0 || height === 0) return null;
  const fit = Math.min((width - 2 * MARGIN) / b.width, (height - 2 * MARGIN) / b.height);
  const z = refit ? (fit >= READABLE ? Math.min(1, fit) : READABLE) : v.zoom;
  const base = (start: number, size: number, at: number, view: number) => {
    if (size * z <= view - 2 * MARGIN) {
      if (refit) return (view - size * z) / 2 - start * z;
      if (start * z + at < MARGIN) return MARGIN - start * z;
      if ((start + size) * z + at > view - MARGIN) return view - MARGIN - (start + size) * z;
      return at;
    }
    return refit ? MARGIN - start * z : at;
  };
  const first: View = { x: base(b.x, b.width, v.x, width), y: base(b.y, b.height, v.y, height), zoom: z };
  const seen = target ? intoView(target, first, width, height) ?? first : first;
  const whole = (o: number, upTo: number, view: number, t: [number, number] | null, spans: [number, number][]) => {
    const ok = (c: number) => (t === null || (t[0] * z + c >= 0 && (t[0] + t[1]) * z + c <= view))
      && !spans.some(([s, l]) => s * z + c < 0 && (s + l) * z + c > 0);
    const options = [o, ...spans.map(([s]) => MARGIN - s * z), ...spans.map(([s, l]) => -(s + l) * z)].filter(ok);
    const most = options.filter((c) => c <= Math.max(o, upTo));
    if (refit && most.length > 0) return Math.max(...most);
    return options.reduce((best, c) => (Math.abs(c - o) < Math.abs(best - o) ? c : best), options[0] ?? o);
  };
  const next = {
    x: whole(seen.x, first.x, width, target && [target.x, target.width], cards.map((r) => [r.x, r.width])),
    y: whole(seen.y, first.y, height, target && [target.y, target.height], cards.map((r) => [r.y, r.height])),
    zoom: z,
  };
  return next.x === v.x && next.y === v.y && next.zoom === v.zoom ? null : next;
}

/** The smallest box around `rects` (at least one). */
export function around(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y };
}

/** Room between a card and what floats by it, and between that and the canvas's edge, in screen pixels. */
const FLOAT_GAP = 8;

/** Where a box that floats by a card goes (the quick actions above it, a refusal below it): `target` and the result in
 *  screen pixels from the canvas's top left, `view` the canvas's size. On the `prefer` side when it fits there, else on the
 *  other side when it fits there, else where there is more room; centred on the target across; always inside the canvas. */
export function floatPlace(
  target: Rect, size: { width: number; height: number }, view: { width: number; height: number }, prefer: 'above' | 'below',
): { x: number; y: number; side: 'above' | 'below' } {
  const at = { above: target.y - FLOAT_GAP - size.height, below: target.y + target.height + FLOAT_GAP };
  const fits = { above: at.above >= FLOAT_GAP, below: at.below + size.height <= view.height - FLOAT_GAP };
  const other = prefer === 'above' ? 'below' : 'above';
  const roomier = target.y >= view.height - (target.y + target.height) ? 'above' : 'below';
  const side = fits[prefer] ? prefer : fits[other] ? other : roomier;
  const clamp = (v: number, hi: number) => Math.max(FLOAT_GAP, Math.min(hi, v));
  return {
    x: clamp(target.x + target.width / 2 - size.width / 2, view.width - size.width - FLOAT_GAP),
    y: clamp(at[side], view.height - size.height - FLOAT_GAP),
    side,
  };
}

/** A refusal as the canvas says it next to the card: the server's "Op 1: " left out (one gesture, one call; the number
 *  says nothing to the user). */
export function refusalText(message: string): string {
  return message.replace(/^Op \d+: /, '');
}

/** How many steps (stages, approval steps, runs, uses) a loop or parallel holds, nested ones included. */
export function stepCount(block: Block): number {
  return isBox(block) ? block.children.reduce((n, c) => n + stepCount(c), 0) : 1;
}

/** How the blocks of a pipeline use one parameter: read it as an input, work as it (`agent of`), run it as their command,
 *  or name it in a test (`when`, `until`). Block names, in file order. */
export interface ParameterUse { reads: string[]; agentOf: string[]; commandOf: string[]; testedBy: string[] }

/** Parameter name -> how the pipeline's own blocks use it (a `use`'s children use their own pipeline's): what the inputs
 *  panel says. */
export function parameterUses(graph: Graph): Map<string, ParameterUse> {
  const out = new Map<string, ParameterUse>(graph.parameters.map((p) => [p.name, { reads: [], agentOf: [], commandOf: [], testedBy: [] }]));
  const add = (param: string, list: keyof ParameterUse, block: string) => {
    const use = out.get(param);
    if (use && !use[list].includes(block)) use[list].push(block);
  };
  const walk = (blocks: readonly Block[]) => blocks.forEach((b) => {
    if (b.id.includes('/')) return;
    if ('inputs' in b) b.inputs.forEach((i) => add(i.ref, 'reads', b.id));
    if (b.kind === 'stage' && b.performer.kind === 'parameter') add(b.performer.name, 'agentOf', b.id);
    if (b.kind === 'run' && b.command.kind === 'parameter') add(b.command.name, 'commandOf', b.id);
    if ('when' in b && b.when !== null) add(b.when.block, 'testedBy', b.id);
    if (b.kind === 'loop') add(b.until.block, 'testedBy', b.id);
    if (b.kind === 'loop' || b.kind === 'parallel') walk(b.children);
  });
  walk(graph.blocks);
  return out;
}

/** One part of how a parameter is used, as the inputs panel says it: `verb` ("read by", "agent of", "command of",
 *  "tested by") and the blocks, each its own name; `every`: every stage reads it (said as "every stage", then `blocks`
 *  are the other readers). */
export interface UsePart { verb: string; every: boolean; blocks: string[] }

/** A parameter's use in parts: "read by every stage" when every stage reads it (else the names), "agent of fix", …;
 *  none when no block uses it. */
export function useParts(graph: Graph, use: ParameterUse): UsePart[] {
  const stages: string[] = [];
  const walk = (blocks: readonly Block[]) => blocks.forEach((b) => {
    if (b.kind === 'stage') stages.push(b.id);
    if (b.kind === 'loop' || b.kind === 'parallel') walk(b.children);
  });
  walk(graph.blocks);
  const every = stages.length >= 2 && stages.every((id) => use.reads.includes(id));
  const parts: UsePart[] = [
    { verb: 'read by', every, blocks: every ? use.reads.filter((id) => !stages.includes(id)) : use.reads },
    { verb: 'agent of', every: false, blocks: use.agentOf },
    { verb: 'command of', every: false, blocks: use.commandOf },
    { verb: 'tested by', every: false, blocks: use.testedBy },
  ];
  return parts.filter((p) => p.every || p.blocks.length > 0);
}

/** A parameter's default as the inputs panel says it: a text quoted (`= ""`), an agent bare (`= qa-engineer`). */
export function defaultText(p: Parameter): string {
  if (p.default === null) return '';
  return p.kind === 'agent' ? ` = ${p.default}` : ` = "${p.default}"`;
}

/** The run's task and context (E15's task parameter, and `context` when the pipeline has one): what every new stage gets. */
function runTexts(graph: Graph): string[] {
  const task = taskParameter(graph);
  const context = graph.parameters.some((p) => p.kind === 'text' && p.name === 'context') && task !== 'context' ? 'context' : null;
  return [task, context].filter((n) => n !== null);
}

/** What a new stage gets (api.md §13.3 `add-stage` `inputs`): always the run's task and context, and the result of the
 *  nearest earlier stage when there is one. */
export function newStageInputs(graph: Graph, place: Place): string[] {
  const stage = earlierStage(graph, place);
  return [...runTexts(graph), ...(stage === null ? [] : [stage])];
}

/** What a new gate gets (api.md §13.3 `add-gate` `inputs`): the results of the blocks it follows since the gate before
 *  them, so there is something to review at it. A stage's and a `use`'s diff, a `run`'s output (it has no diff). Gates
 *  right before it are passed over (they only approve the work before them). A block in another branch of the same
 *  `parallel` is left out (the server would refuse it). [] when no such block comes before it. */
export function newGateInputs(graph: Graph, place: Place = {}): string[] {
  const { order, parent } = fileOrder(graph.blocks);
  const leaves = order.filter((b) => !isBox(b));
  const anchor = place.after ?? place.before ?? null;
  const at = blockBefore(graph, leaves, place);
  let i = at === null ? -1 : leaves.findIndex((b) => b.id === at.id);
  while (i >= 0 && leaves[i].kind === 'gate') i--;
  const out: string[] = [];
  for (; i >= 0 && leaves[i].kind !== 'gate'; i--) {
    const b = leaves[i];
    if (!editableBlock(b)) continue;
    if (anchor !== null && (anchor === b.id ? parent.get(anchor)?.kind === 'parallel' : inParallel(parent, b.id, anchor))) continue;
    out.unshift(b.kind === 'run' ? b.id : `${b.id}.diff`);
  }
  return out;
}

/** The leaf block right before `place`: after the anchor's last block, before the anchor's first, or the last of all. */
function blockBefore(graph: Graph, leaves: readonly Block[], place: Place): Block | null {
  const anchor = place.after ?? place.before ?? null;
  const box = anchor === null ? null : findBlock(graph.blocks, anchor);
  if (place.after !== undefined) return box === null ? null : findBlock(graph.blocks, edgeBlock(box, 'last'));
  if (place.before !== undefined) {
    const first = box === null ? -1 : leaves.findIndex((b) => b.id === edgeBlock(box, 'first'));
    return first > 0 ? leaves[first - 1] : null;
  }
  return leaves.at(-1) ?? null;
}

/** The stage whose result a new stage at `place` gets: the block before it, with gates and `run`s passed over (a gate is
 *  only an approval, so the work before it still reaches the next stage). Null when there is none, when a `use` comes
 *  first, or when that stage stands in another branch of the same `parallel` (the server would refuse it). */
function earlierStage(graph: Graph, place: Place): string | null {
  const { order, parent } = fileOrder(graph.blocks);
  const leaves = order.filter((b) => !isBox(b));
  const anchor = place.after ?? place.before ?? null;
  let before = blockBefore(graph, leaves, place);
  if (before === null) return null;
  for (let i = leaves.findIndex((b) => b.id === before?.id); i > 0 && (before.kind === 'gate' || before.kind === 'run'); i--) before = leaves[i - 1];
  if (before.kind !== 'stage' || !editableBlock(before)) return null;
  if (anchor !== null && (anchor === before.id ? parent.get(anchor)?.kind === 'parallel' : inParallel(parent, before.id, anchor))) return null;
  return before.id;
}

/** The parameter New run's Task box fills, by E15's rule (Server.rakumod, `task`): the first `text` parameter without a
 *  default (`task`, `ticket`, `question`); null when there is none. */
export function taskParameter(graph: Graph): string | null {
  return graph.parameters.find((p) => p.kind === 'text' && p.default === null)?.name ?? null;
}

/** Whether some block of the pipeline reads its task parameter (a `use`'s children read their own pipeline's). */
export function readsTask(graph: Graph): boolean {
  const task = taskParameter(graph);
  if (task === null) return true;
  const walk = (blocks: readonly Block[]): boolean => blocks.some((b) =>
    ('inputs' in b && b.inputs.some((i) => i.ref === task)) || ((b.kind === 'loop' || b.kind === 'parallel') && walk(b.children)));
  return walk(graph.blocks);
}

/** Whether a `#` comment ends one of the block's lines: from its first line up to the next block, a blank line, a
 *  comment line or `}`. A `#` inside a text is not one (quotes are followed across lines). */
function trailingComment(text: string, graph: Graph, block: Block): boolean {
  const starts: number[] = [];
  const walk = (blocks: readonly Block[]) => blocks.forEach((b) => {
    starts.push(b.line);
    if (b.kind === 'loop' || b.kind === 'parallel') walk(b.children);
  });
  walk(graph.blocks);
  const next = Math.min(...starts.filter((l) => l > block.line), Number.POSITIVE_INFINITY);
  const lines = text.split('\n');
  if (block.line < 1) return false;
  let quoted = false;
  for (let n = block.line; n < next && n <= lines.length; n++) {
    const line = lines[n - 1];
    const bare = line.trim();
    if (n > block.line && !quoted && (bare === '' || bare === '}' || bare.startsWith('#'))) return false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quoted && c === '\\') i++;
      else if (c === '"') quoted = !quoted;
      else if (c === '#' && !quoted) return true;
    }
  }
  return false;
}

/** The word for a kind of block, as the UI says it: a gate is an "approval step" (api.md §21.6); the file keeps `gate`. */
export function kindWord(block: Block): string {
  return block.kind === 'gate' ? 'approval step' : block.kind;
}

/** Why removing a block needs a yes: it has a task text or a gate's message, comment lines directly above it, a comment at
 *  the end of its line, or a `when` or `until` names it. A loop or parallel always asks, naming how many steps go with it.
 *  Null: nothing but the block itself is lost, so it goes without asking. */
export function removeWarning(file: TemplateFile, id: string): string | null {
  const graph = file.graph;
  const block = graph ? findBlock(graph.blocks, id) : null;
  if (!graph || !block) return null;
  if (isBox(block)) {
    // Always asked: Delete sits next to Unwrap, which keeps the steps (api.md §21.6).
    const n = stepCount(block);
    const lost = block.children.some((c) => removeWarning(file, c.id) !== null);
    return `Delete the ${block.kind} and its ${n === 1 ? '1 step' : `${n} steps`}?${lost ? ' Their task text and comments are deleted from the file.' : ''}`;
  }
  const hasTask = (block.kind === 'stage' && block.task !== null) || (block.kind === 'gate' && block.message !== null);
  const above = file.text.split('\n')[block.line - 2]?.trim().startsWith('#') ?? false;
  const tested = (blocks: readonly Block[]): boolean => blocks.some((b) =>
    ('when' in b && b.when?.block === id) || (b.kind === 'loop' && b.until.block === id)
    || ((b.kind === 'loop' || b.kind === 'parallel') && tested(b.children)));
  if (!hasTask && !above && !trailingComment(file.text, graph, block) && !tested(graph.blocks)) return null;
  return `Remove ${kindWord(block)} ${block.name ?? block.id}? Its task text and comments are deleted from the file.`;
}
