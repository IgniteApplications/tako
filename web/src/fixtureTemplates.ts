// E25 to E28 and E30 (api.md §13, §16) for the recorded server: agents from fixtures/agents.json, template files in
// memory. Development builds only (loaded with fixtureSource.ts). The live server splices the text and keeps every
// comment; this one prints the edited pipeline anew from its graph, which is enough to build against. It has no `.tako`
// parser: a text saved through E30 keeps the last graph (api.md §16.7), so the canvas does not follow a text edit; a text
// it wrote itself (an undo, §21.7) gets that text's graph back.
import type {
  AgentInfo, Agents, ArchivedTemplate, Block, EditOp, GateBlock, Graph, Input, NewTemplateBody, Problem, StageBlock, Template, TemplateFile, TemplateMove,
} from './contract';
import { isContainer } from './contract';
import { Refused, RefusedOp, Stale } from './data';
import { isName, takenNames } from './builderRules';
import { findBlock } from './graph';

/** A stand-in for `sha256:` of the bytes: the UI only compares versions. */
export function fixtureVersion(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `fixture:${h.toString(16).padStart(8, '0')}`;
}

// ---- Text (syntax.md §9, canonical form) ----

const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
const refOf = (i: Input) => `${i.ref}${i.result === null ? '' : `.${i.result}`}${i.maybe ? '?' : ''}`;
const inputsOf = (inputs: readonly Input[]) => (inputs.length > 0 ? ` <- ${inputs.map(refOf).join(', ')}` : '');

/** A performer as written: another project's agent with its prefix (`shop-web/frontend-engineer`, api.md §19.9). */
const performerText = (p: StageBlock['performer']) => (p.project === null ? p.name : `${p.project}/${p.name}`);

function blockLines(b: Block, indent: string): string[] {
  const opt = b.optional ? 'optional ' : '';
  const when = 'when' in b && b.when ? ` when ${b.when.block} is ${b.when.not ? 'not ' : ''}${b.when.value}` : '';
  switch (b.kind) {
    case 'stage':
      return [`${indent}${opt}${b.interactive ? 'interactive ' : ''}stage ${b.id}: ${performerText(b.performer)}${inputsOf(b.inputs)}${b.task === null ? '' : ` ${quote(b.task)}`}${when}`];
    case 'gate':
      return [`${indent}${opt}gate ${b.id}${inputsOf(b.inputs)}${b.message === null ? '' : ` ${quote(b.message)}`}${when}`];
    case 'run':
      return [`${indent}${opt}run ${b.id}: ${b.command.kind === 'text' ? quote(b.command.value) : b.command.name}${when}`];
    case 'use':
      return [`${indent}${opt}use ${b.id}: ${b.pipeline}${inputsOf(b.inputs)}${when}`];
    case 'loop':
      return [
        `${indent}loop until ${b.until.block} is ${b.until.not ? 'not ' : ''}${b.until.value}, max ${b.max} {`,
        ...b.children.flatMap((c) => blockLines(c, `${indent}  `)),
        `${indent}}`,
      ];
    case 'parallel':
      return [`${indent}parallel {`, ...b.children.flatMap((c) => blockLines(c, `${indent}  `)), `${indent}}`];
  }
}

/** The text of the pipeline. Each block's `line` is set to where it now is, as the parser would report it. */
export function printTemplate(graph: Graph, purpose: string): string {
  const params = graph.parameters.map((p) =>
    `${p.name}: ${p.kind}${p.default === null ? '' : ` = ${p.kind === 'text' ? quote(p.default) : p.default}`}`);
  const head = [...(purpose ? [`# ${graph.pipeline}: ${purpose}`, ''] : []), `pipeline ${graph.pipeline}(${params.join(', ')}) {`];
  graph.line = head.length;
  for (const p of graph.parameters) p.line = head.length;
  let line = head.length;
  const number = (blocks: readonly Block[]) => {
    for (const b of blocks) {
      b.line = ++line;
      if (b.kind === 'loop' || b.kind === 'parallel') {
        number(b.children);
        line++; // its closing brace
      }
    }
  };
  number(graph.blocks);
  return [...head, ...graph.blocks.flatMap((b) => blockLines(b, '  ')), '}', ''].join('\n');
}

/** What E30 of the fixture notices of a text that does not parse (api.md §16.7): a `"` or `{ }` that does not pair, or
 *  no `pipeline NAME(`. One problem, at the line where it noticed; null when none of these. */
export function fixtureParse(text: string, name: string, file: string): Problem | null {
  const say = (line: number | null, words: string): Problem =>
    ({ check: 'parse', file, line, block: null, message: line === null ? words : `line ${line}: ${words}` });
  let line = 1;
  let textLine: number | null = null;
  const open: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') line++;
    if (textLine !== null) {
      if (c === '\\') {
        i++;
        if (text[i] === '\n') line++;
      } else if (c === '"') textLine = null;
    } else if (c === '#') {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else if (c === '"') textLine = line;
    else if (c === '{') open.push(line);
    else if (c === '}' && open.pop() === undefined) return say(line, 'this } closes nothing.');
  }
  if (textLine !== null) return say(textLine, 'this text has no closing quote.');
  if (open.length > 0) return say(open[open.length - 1], 'this { is never closed.');
  if (!new RegExp(`(^|\\n)[ \\t]*pipeline[ \\t]+${name}[ \\t]*\\(`).test(text)) return say(null, `there is no "pipeline ${name}(" in this file.`);
  return null;
}

// ---- Checks (a few of C1–C12, enough to show problems on the canvas) ----

function check(graph: Graph, agents: Agents): Problem[] {
  const problems: Problem[] = [];
  const known = new Set([...agents.agents.map((a) => a.name), ...agents.projects.flatMap((p) => p.agents.map((a) => `${p.handle}/${a.name}`))]);
  const params = new Set(graph.parameters.map((p) => p.name));
  const seen = new Set<string>(params);
  const say = (b: Block, check: string, message: string) =>
    problems.push({ check, file: graph.file, line: b.line, block: b.id, message: `line ${b.line}, ${b.kind} "${b.id}": ${message}` });
  const walk = (blocks: readonly Block[]) => {
    for (const b of blocks) {
      if (b.kind === 'stage' && b.performer.kind === 'agent' && !known.has(performerText(b.performer))) {
        say(b, 'C10', `there is no agent "${performerText(b.performer)}"`);
      }
      if (b.kind === 'stage' || b.kind === 'gate' || b.kind === 'use') {
        for (const i of b.inputs) {
          if (!seen.has(i.ref) && !i.maybe) say(b, 'C2', `the reference "${i.ref}" names no parameter or earlier block`);
        }
      }
      if ('when' in b && b.when && !seen.has(b.when.block)) say(b, 'C2', `the test names "${b.when.block}", which is no earlier block`);
      if (isContainer(b) && b.kind !== 'use') walk(b.children);
      if (b.name !== null) seen.add(b.name);
    }
  };
  walk(graph.blocks);
  return problems;
}

// ---- Graph edits (api.md §13.3) ----

/** The list a block sits in, and its index there. */
function placeOf(blocks: Block[], id: string): { list: Block[]; index: number; parent: Block | null } | null {
  const walk = (list: Block[], parent: Block | null): ReturnType<typeof placeOf> => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return { list, index: i, parent };
      const b = list[i];
      if (b.kind === 'loop' || b.kind === 'parallel') {
        const found = walk(b.children, b);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(blocks, null);
}

/** Every name a block and the blocks inside it refer to: inputs and tests. `?` feedback is left out (api.md §13.3 rule 3, simplified). */
function refsOf(b: Block): string[] {
  const own = 'inputs' in b ? b.inputs.filter((i) => !i.maybe).map((i) => i.ref) : [];
  const when = 'when' in b && b.when ? [b.when.block] : [];
  const until = b.kind === 'loop' ? [b.until.block] : [];
  const inner = b.kind === 'loop' || b.kind === 'parallel' ? b.children.flatMap(refsOf) : [];
  return [...own, ...when, ...until, ...inner];
}
function idsIn(b: Block): string[] {
  return [b.id, ...(b.kind === 'loop' || b.kind === 'parallel' ? b.children.flatMap(idsIn) : [])];
}
const dependsOn = (a: Block, b: Block) => {
  const ids = new Set(idsIn(b));
  return refsOf(a).some((r) => ids.has(r));
};

/** The ancestors of a block, outermost first, and the block. */
function chainOf(blocks: Block[], id: string): Block[] {
  for (const b of blocks) {
    if (b.id === id) return [b];
    if (b.kind === 'loop' || b.kind === 'parallel') {
      const inner = chainOf(b.children, id);
      if (inner.length > 0) return [b, ...inner];
    }
  }
  return [];
}

/** "The taker moves down" (api.md §13.3 rule 2), in the innermost container holding both ends. */
function fixOrder(graph: Graph, source: string, taker: string, op: number): void {
  const a = chainOf(graph.blocks, source);
  const b = chainOf(graph.blocks, taker);
  if (a.length === 0 || b.length === 0) return;
  let depth = 0;
  while (depth < a.length - 1 && depth < b.length - 1 && a[depth] === b[depth]) depth++;
  const container = depth === 0 ? null : a[depth - 1];
  const list = container === null ? graph.blocks : container.kind === 'loop' || container.kind === 'parallel' ? container.children : null;
  if (list === null) return;
  const s = list.indexOf(a[depth]);
  const t = list.indexOf(b[depth]);
  if (s === -1 || t === -1 || t > s) return;
  const c2 = `the reference "${source}" points to a block that comes later — move "${source}" before "${taker}"`;
  if (container?.kind === 'parallel') throw new RefusedOp(`Op ${op}: ${c2}.`, op);
  // Units between that depend on the taker, directly or not, move with it.
  const moving = [list[t]];
  for (let i = t + 1; i < s; i++) if (moving.some((m) => dependsOn(list[i], m))) moving.push(list[i]);
  if (moving.some((m) => dependsOn(list[s], m)) || s === t) throw new RefusedOp(`Op ${op}: ${c2}.`, op);
  const rest = list.filter((x) => !moving.includes(x));
  rest.splice(rest.indexOf(list[s]) + 1, 0, ...moving);
  list.splice(0, list.length, ...rest);
}

function parseRef(text: string, op: number, graph: Graph): Input {
  const [ref, result] = text.split('.');
  if (!graph.parameters.some((p) => p.name === ref) && !findBlock(graph.blocks, ref)) {
    throw new RefusedOp(`Op ${op}: there is no block or parameter "${ref}".`, op);
  }
  const results = ['diff', 'output', 'verdict', 'question'] as const;
  const r = results.find((x) => x === result) ?? null;
  return { ref, result: r, maybe: false };
}

function freshName(name: string, graph: Graph, op: number) {
  if (!isName(name)) throw new RefusedOp(`Op ${op}: "${name}" is not a name: lower-case letters, digits and single hyphens, starting with a letter.`, op);
  if (takenNames(graph).has(name)) throw new RefusedOp(`Op ${op}: the name "${name}" is taken.`, op);
}

/** A stage, gate, `run` or `use` the op may name, refused as the server refuses it (Builder.rakumod `block-of`): a block
 *  inside a `use`, and a loop or parallel in a field that takes neither (api.md §21.1). */
function editableId(id: string, graph: Graph, op: number): Block {
  if (id.includes('/')) throw new RefusedOp(`Op ${op}: "${id}" is inside a use — edit the pipeline it uses.`, op);
  const b = findBlock(graph.blocks, id);
  if (!b) throw new RefusedOp(`Op ${op}: there is no block or parameter "${id}".`, op);
  if (isBox(b)) throw new RefusedOp(`Op ${op}: ${words(b)} — only a stage, gate, run or use can be named here.`, op);
  return b;
}

function insert(graph: Graph, block: Block, place: { after?: string; before?: string }, op: number) {
  const near = place.after ?? place.before;
  if (near === undefined) {
    graph.blocks.push(block);
    return;
  }
  const at = placeOf(graph.blocks, near);
  if (!at) throw new RefusedOp(`Op ${op}: there is no block "${near}".`, op);
  at.list.splice(place.after !== undefined ? at.index + 1 : at.index, 0, block);
}

// ---- Builder v2 (api.md §21): loops and parallels by id, the order checks, the five ops ----

const isBox = (b: Block): b is Extract<Block, { kind: 'loop' | 'parallel' }> => b.kind === 'loop' || b.kind === 'parallel';

/** Loops and parallels numbered per kind from 1 in source order (api.md §4); a `use`'s children keep theirs. */
function renumber(graph: Graph): void {
  const n = { loop: 0, parallel: 0 };
  const walk = (blocks: readonly Block[]) => blocks.forEach((b) => {
    if (isBox(b)) {
      b.id = `${b.kind}:${++n[b.kind]}`;
      walk(b.children);
    }
  });
  walk(graph.blocks);
}

/** Any block of the pipeline itself, a loop or parallel by its id (`loop:1`, api.md §21.1); never one inside a `use`. */
function blockId(id: unknown, graph: Graph, op: number): Block {
  if (typeof id !== 'string') throw new RefusedOp(`Op ${op}: name a block.`, op);
  if (id.includes('/')) throw new RefusedOp(`Op ${op}: "${id}" is inside a use — edit the pipeline it uses.`, op);
  const b = findBlock(graph.blocks, id);
  if (!b) throw new RefusedOp(`Op ${op}: there is no block "${id}".`, op);
  return b;
}

/** A block in the user's words, never by id (api.md §21.1): `"qa"`, `the loop "until qa is pass" (line 4)`. */
function words(b: Block): string {
  if (b.kind === 'loop') return `the loop "until ${b.until.block} is ${b.until.not ? 'not ' : ''}${b.until.value}" (line ${b.line})`;
  if (b.kind === 'parallel') return `the parallel on line ${b.line}`;
  return `"${b.name ?? b.id}"`;
}

/** Every block of the pipeline in file order (a container before its children; not inside a `use`), and its parent. */
function order(graph: Graph): { list: Block[]; parent: Map<string, Block | null> } {
  const list: Block[] = [];
  const parent = new Map<string, Block | null>();
  const walk = (blocks: readonly Block[], up: Block | null) => blocks.forEach((b) => {
    list.push(b);
    parent.set(b.id, up);
    if (isBox(b)) walk(b.children, b);
  });
  walk(graph.blocks, null);
  return { list, parent };
}

/** One order problem (C2, C4, C7, C8, C9): `key` says which, the same before and after an op. */
interface OrderProblem { key: string; check: 'C2' | 'C4' | 'C7' | 'C8' | 'C9'; taker: string; source: string }

/** The order checks the Builder runs (api.md §21.3), on the pipeline's own blocks. */
function orderProblems(graph: Graph): OrderProblem[] {
  const { list, parent } = order(graph);
  const at = new Map(list.map((b, i) => [b.id, i]));
  const up = (id: string): Block[] => {
    const out: Block[] = [];
    for (let p = parent.get(id) ?? null; p !== null; p = parent.get(p.id) ?? null) out.push(p);
    return out; // innermost first
  };
  /** The innermost container holding both, and the child of it each stands in. */
  const shared = (a: string, b: string): { box: Block; ca: string; cb: string } | null => {
    const ua = up(a);
    const ub = up(b);
    const box = ua.find((p) => ub.includes(p));
    if (!box) return null;
    const child = (id: string, ups: Block[]) => (ups.indexOf(box) === 0 ? id : ups[ups.indexOf(box) - 1].id);
    return { box, ca: child(a, ua), cb: child(b, ub) };
  };
  const out: OrderProblem[] = [];
  const say = (check: OrderProblem['check'], taker: string, source: string) => out.push({ key: `${check} ${taker} ${source}`, check, taker, source });
  for (const b of list) {
    if (b.kind === 'stage' && b.interactive && up(b.id).some((p) => p.kind === 'parallel')) say('C9', b.id, b.id);
    if (b.kind === 'loop' && !order({ ...graph, blocks: b.children }).list.some((x) => x.id === b.until.block)) say('C7', b.until.block, b.until.block);
    const refs = [...('inputs' in b ? b.inputs : []), ...('when' in b && b.when ? [{ ref: b.when.block, maybe: false }] : [])];
    for (const i of refs) {
      const s = at.get(i.ref);
      const t = at.get(b.id);
      if (s === undefined || t === undefined) continue;
      const both = shared(i.ref, b.id);
      if (both?.box.kind === 'parallel' && both.ca !== both.cb) say('C8', b.id, i.ref);
      else if (s > t && !i.maybe) say('C2', b.id, i.ref);
      else if (s > t && !up(b.id).some((p) => p.kind === 'loop' && up(i.ref).includes(p))) say('C4', b.id, i.ref);
    }
  }
  return out;
}

/** Refuses the op when it left an order problem the text before did not have (api.md §21.3), naming the pair. `moved`:
 *  the blocks the user moved; `gathered`: wrap-loop's. */
function checkOrder(before: Graph, after: Graph, op: number, how: 'move' | 'wrap' | 'unwrap', moved: ReadonlySet<string>): void {
  const old = new Set(orderProblems(before).map((p) => p.key));
  const fresh = orderProblems(after).find((p) => !old.has(p.key));
  if (!fresh) return;
  const { taker: t, source: s } = fresh;
  const loop = [before, after].map((g) => order(g).list.find((b) => b.kind === 'loop' && b.until.block === t)).find((b) => b !== undefined);
  const message = {
    C2: how === 'wrap' ? `"${t}" gets "${s}", which stands between — move "${s}" first.`
      : moved.has(t) ? `"${t}" gets "${s}", so it must stay after "${s}".` : `"${t}" gets "${s}", so "${s}" must stay before "${t}".`,
    C4: `"${t}" gets "${s}?" as feedback in the loop — it must stay in the loop with "${s}".`,
    C7: `${loop ? words(loop) : 'the loop'} tests "${t}" — it must stay inside the loop.`,
    C8: `"${t}" gets "${s}" — they cannot run side by side in a parallel.`,
    C9: `"${t}" is a chat — a chat cannot run in a parallel.`,
  }[fresh.check];
  throw new RefusedOp(`Op ${op}: ${message}`, op);
}

/** A loop's test and limit as sent, checked as the server checks them; `inside`: the blocks the loop holds. */
function loopTest(until: unknown, inside: readonly Block[], op: number): Extract<Block, { kind: 'loop' }>['until'] {
  const u = until !== null && typeof until === 'object' ? until as Record<string, unknown> : {};
  if (typeof u.value !== 'string' || !/^[a-z](?:-?[a-z0-9])*$/.test(u.value)) throw new RefusedOp(`Op ${op}: "value" must be a verdict, like "pass".`, op);
  const block = typeof u.block === 'string' ? u.block : '';
  if (!order({ pipeline: '', file: '', line: 0, parameters: [], blocks: [...inside] }).list.some((b) => b.id === block)) {
    throw new RefusedOp(`Op ${op}: the loop must test a block inside it — "${block}" is not.`, op);
  }
  return { block, not: u.not === true, value: u.value };
}
function loopMax(max: unknown, op: number): number {
  if (typeof max !== 'number' || !Number.isInteger(max) || max < 1) throw new RefusedOp(`Op ${op}: "max" must be a whole number from 1.`, op);
  return max;
}

/** Takes a block out of its list; a parallel left empty goes too (an empty container does not parse). */
function takeOut(graph: Graph, id: string): void {
  const at = placeOf(graph.blocks, id);
  if (!at) return;
  at.list.splice(at.index, 1);
  if (at.parent && at.list.length === 0 && at.parent.kind === 'parallel') takeOut(graph, at.parent.id);
}

/** A copy of a block under a new name; a `use`'s children take the new name in front of theirs. */
function copyAs(b: Block, name: string): Block {
  const copy = structuredClone(b);
  const old = `${b.id}/`;
  const prefix = (x: Block) => {
    if (x.id.startsWith(old)) x.id = `${name}/${x.id.slice(old.length)}`;
    if (isContainer(x)) x.children.forEach(prefix);
  };
  copy.id = name;
  copy.name = name;
  if (isContainer(copy)) copy.children.forEach(prefix);
  return copy;
}

/** `shop-web/frontend-engineer`: an agent of another project (api.md §19.9). */
const performerOf = (agent: string, graph: Graph): StageBlock['performer'] => {
  if (agent.startsWith('/')) return { kind: 'skill', name: agent, project: null };
  if (graph.parameters.some((p) => p.name === agent && p.kind === 'agent')) return { kind: 'parameter', name: agent, project: null };
  const slash = agent.indexOf('/');
  return slash > 0 ? { kind: 'agent', name: agent.slice(slash + 1), project: agent.slice(0, slash) } : { kind: 'agent', name: agent, project: null };
};

function apply(graph: Graph, o: EditOp, op: number): void {
  const takesInputs = (b: Block) => {
    if (b.kind !== 'stage' && b.kind !== 'gate' && b.kind !== 'use') throw new RefusedOp(`Op ${op}: a ${b.kind} takes no inputs.`, op);
    return b;
  };
  switch (o.op) {
    case 'add-stage':
    case 'add-gate': {
      freshName(o.name, graph, op);
      const inputs = (o.inputs ?? []).map((r) => parseRef(r, op, graph));
      const base = { id: o.name, name: o.name, line: 0, optional: false, inputs, when: null };
      const block: StageBlock | GateBlock = o.op === 'add-stage'
        ? { ...base, kind: 'stage', interactive: false, performer: performerOf(o.agent, graph), task: null }
        : { ...base, kind: 'gate', message: o.message ?? null };
      insert(graph, block, o, op);
      for (const i of inputs) if (!graph.parameters.some((p) => p.name === i.ref)) fixOrder(graph, i.ref, o.name, op);
      return;
    }
    case 'remove': {
      // A container goes with every block in it; the last block of a container takes the container along (api.md §21.2).
      let at = placeOf(graph.blocks, blockId(o.block, graph, op).id);
      while (at?.parent && at.list.length === 1) at = placeOf(graph.blocks, at.parent.id);
      if (!at) return;
      const [gone] = at.list.splice(at.index, 1);
      const ids = new Set(idsIn(gone));
      const strip = (blocks: readonly Block[]) => {
        for (const b of blocks) {
          if ('inputs' in b) b.inputs = b.inputs.filter((i) => !ids.has(i.ref));
          if (b.kind === 'loop' || b.kind === 'parallel') strip(b.children);
        }
      };
      strip(graph.blocks);
      return;
    }
    case 'connect': {
      if (o.from === o.to) throw new RefusedOp(`Op ${op}: a block cannot take its own result.`, op);
      if (o.feedback === true) {
        // `from?` into a block earlier in the same loop; nothing moves (api.md §21.2).
        const to = takesInputs(editableId(o.to, graph, op));
        editableId(o.from, graph, op);
        const { list, parent } = order(graph);
        const loops = (id: string) => {
          const out: Block[] = [];
          for (let p = parent.get(id) ?? null; p !== null; p = parent.get(p.id) ?? null) if (p.kind === 'loop') out.push(p);
          return out;
        };
        const index = (id: string) => list.findIndex((b) => b.id === id);
        if (!loops(o.from).some((l) => loops(o.to).includes(l)) || index(o.from) < index(o.to)) {
          throw new RefusedOp(`Op ${op}: feedback needs "${o.from}" and "${o.to}" in one loop, "${o.from}" after "${o.to}".`, op);
        }
        if (!to.inputs.some((i) => i.ref === o.from && i.result === null)) to.inputs.push({ ref: o.from, result: null, maybe: true });
        return;
      }
      const to = takesInputs(editableId(o.to, graph, op));
      const input = parseRef(o.from, op, graph);
      if (!to.inputs.some((i) => i.ref === input.ref && i.result === input.result)) to.inputs.push(input);
      if (!graph.parameters.some((p) => p.name === input.ref)) fixOrder(graph, input.ref, o.to, op);
      return;
    }
    case 'disconnect': {
      const to = takesInputs(editableId(o.to, graph, op));
      to.inputs = to.inputs.filter((i) => i.ref !== o.from);
      return;
    }
    case 'set-agent': {
      const b = editableId(o.block, graph, op);
      if (b.kind !== 'stage') throw new RefusedOp(`Op ${op}: "${o.block}" is a ${b.kind}; only a stage has an agent.`, op);
      b.performer = performerOf(o.agent, graph);
      return;
    }
    case 'set-text': {
      // From JSON: checked as the server checks it (api.md §16.5).
      const text: unknown = o.text;
      if (text !== null && typeof text !== 'string') throw new RefusedOp(`Op ${op}: "text" must be a text, or null to remove it.`, op);
      const b = editableId(o.block, graph, op);
      const value = text === null || text.trim() === '' ? null : text;
      if (b.kind === 'stage') b.task = value;
      else if (b.kind === 'gate') b.message = value;
      else if (b.kind === 'use') throw new RefusedOp(`Op ${op}: "${b.id}" is a use — it has no text of its own.`, op);
      else if (b.kind === 'run') {
        if (b.command.kind !== 'text') throw new RefusedOp(`Op ${op}: "${b.id}" runs the parameter "${b.command.name}" — change it in Text.`, op);
        if (value === null) throw new RefusedOp(`Op ${op}: a run needs a command — remove "${b.id}" instead.`, op);
        b.command = { kind: 'text', value };
      } else throw new RefusedOp(`Op ${op}: ${words(b)} — only a stage, gate, run or use can be named here.`, op);
      return;
    }
    case 'rename': {
      const b = editableId(o.block, graph, op);
      if (o.name === b.id) return;
      freshName(o.name, graph, op);
      const old = b.id;
      b.id = o.name;
      b.name = o.name;
      const follow = (blocks: readonly Block[]) => {
        for (const x of blocks) {
          if ('inputs' in x) x.inputs = x.inputs.map((i) => (i.ref === old ? { ...i, ref: o.name } : i));
          if ('when' in x && x.when?.block === old) x.when = { ...x.when, block: o.name };
          if (x.kind === 'loop' && x.until.block === old) x.until = { ...x.until, block: o.name };
          if (x.kind === 'loop' || x.kind === 'parallel') follow(x.children);
        }
      };
      follow(graph.blocks);
      return;
    }
    case 'move': {
      const b = blockId(o.block, graph, op);
      const near = o.after ?? o.before;
      if (near === b.id) return;
      if (near !== undefined) {
        blockId(near, graph, op);
        if (idsIn(b).includes(near)) throw new RefusedOp(`Op ${op}: ${words(b)} cannot move into itself.`, op);
      }
      const before = structuredClone(graph);
      takeOut(graph, b.id);
      insert(graph, b, o, op);
      renumber(graph);
      checkOrder(before, graph, op, 'move', new Set(idsIn(b)));
      return;
    }
    case 'duplicate': {
      const b = blockId(o.block, graph, op);
      if (isBox(b)) throw new RefusedOp(`Op ${op}: ${words(b)} — duplicate the blocks inside it.`, op);
      freshName(o.name, graph, op);
      insert(graph, copyAs(b, o.name), { after: b.id }, op);
      return;
    }
    case 'wrap-loop': {
      const blocks: unknown = o.blocks;
      if (!Array.isArray(blocks) || blocks.length === 0) throw new RefusedOp(`Op ${op}: "blocks" must name one block or more.`, op);
      const picked = blocks.map((id) => blockId(id, graph, op));
      const places = picked.map((b) => placeOf(graph.blocks, b.id));
      const list = places[0]?.list;
      const other = picked.find((_, i) => places[i]?.list !== list);
      if (!list || other) {
        throw new RefusedOp(`Op ${op}: ${words(picked[0])} and ${words(other ?? picked[0])} are not at one level — pick blocks of the same loop, parallel or the pipeline itself.`, op);
      }
      const gathered = [...new Set(picked)].sort((a, b) => list.indexOf(a) - list.indexOf(b));
      const until = loopTest(o.until, gathered, op);
      const max = loopMax(o.max, op);
      const before = structuredClone(graph);
      const first = list.indexOf(gathered[0]);
      const rest = list.filter((x) => !gathered.includes(x));
      rest.splice(first, 0, { id: 'loop:0', kind: 'loop', name: null, line: 0, optional: false, until, max, children: gathered });
      list.splice(0, list.length, ...rest);
      renumber(graph);
      checkOrder(before, graph, op, 'wrap', new Set(gathered.flatMap(idsIn)));
      return;
    }
    case 'set-loop': {
      const b = blockId(o.block, graph, op);
      if (b.kind !== 'loop') throw new RefusedOp(`Op ${op}: ${words(b)} is ${b.kind === 'parallel' ? 'a parallel' : `a ${b.kind}`} — only a loop has a test and a limit.`, op);
      if (o.until === undefined && o.max === undefined) throw new RefusedOp(`Op ${op}: give "until", "max" or both.`, op);
      if (o.max !== undefined) b.max = loopMax(o.max, op);
      if (o.until !== undefined) b.until = loopTest(o.until, b.children, op);
      return;
    }
    case 'unwrap': {
      const b = blockId(o.block, graph, op);
      if (!isBox(b)) throw new RefusedOp(`Op ${op}: "${b.id}" is ${b.kind === 'gate' ? 'a gate' : `a ${b.kind}`} — only a loop or parallel can be unwrapped.`, op);
      const at = placeOf(graph.blocks, b.id);
      if (!at) return;
      if (b.kind === 'loop') {
        // A `?` to a later block of this loop means nothing without a next round (api.md §21.2).
        const inside = order({ ...graph, blocks: b.children }).list;
        const index = (id: string) => inside.findIndex((x) => x.id === id);
        for (const x of inside) {
          if ('inputs' in x) x.inputs = x.inputs.filter((i) => !(i.maybe && index(i.ref) > index(x.id)));
        }
      }
      const before = structuredClone(graph);
      at.list.splice(at.index, 1, ...b.children);
      renumber(graph);
      checkOrder(before, graph, op, 'unwrap', new Set());
      return;
    }
  }
}

// ---- The endpoints ----

/** A template's file as a parsed `run.tako` of a recorded run holds it: everything after the `start` declaration. */
export function pipelineText(runTako: string): string {
  const end = runTako.indexOf('\n}\n');
  return end === -1 ? runTako : runTako.slice(end + 3).replace(/^\n+/, '');
}

export interface FixtureTemplates {
  agents(): Promise<Agents>;
  create(body: NewTemplateBody): Promise<TemplateFile>;
  read(name: string): Promise<TemplateFile>;
  edit(name: string, version: string, ops: readonly EditOp[]): Promise<TemplateFile>;
  /** E30: the whole file as sent, on `version`. */
  saveText(name: string, version: string, text: string): Promise<TemplateFile>;
  /** The project's own templates, as E15 lists them. */
  listed(): Template[];
  /** The graph of one of its own templates, for E11. */
  graph(name: string): Graph | null;
  /** E32 (api.md §17.5): one rename to `.tako/archive/`, and back. */
  archive(name: string): Promise<TemplateMove>;
  restore(file: string): Promise<TemplateMove>;
  /** E15's `archived`: by name, then file (api.md §17.6). */
  archived(): ArchivedTemplate[];
  /** A recorded project template (E15's list) whose file is in `.tako/archive/` now, or renamed: the lookup no longer has it. */
  hides(name: string): boolean;
  /** E43 (api.md §27.4): the `pipeline` line and the file under `to`; `templates`: the other `.tako/` files that still
   *  `use` the old name. */
  rename(name: string, version: string, to: string): Promise<{ file: TemplateFile; templates: string[] }>;
}

/** A file already in `.tako/archive/` when the recorded server starts. */
export interface ArchivedSeed { file: string; graph: Graph; purpose: string; text: string }

/** One project's templates. `shipped`: E15's list; `graphOf` and `recordedText` find a shipped template's drawing and file. */
export function fixtureTemplates(
  agents: Agents, shipped: () => readonly Template[], graphOf: (name: string) => Promise<Graph | null>,
  recordedText: (name: string) => string | null, seed: readonly { graph: Graph; purpose: string; text: string | null }[] = [],
  archivedSeed: readonly ArchivedSeed[] = [],
): FixtureTemplates {
  /** `kept`: the last graph, kept while the text does not parse. */
  type Stored = TemplateFile & { purpose: string; kept: Graph };
  const files = new Map<string, Stored>();
  /** `.tako/archive/`: file path -> the file as it was moved. */
  const moved = new Map<string, Stored>();
  const stored = (graph: Graph, purpose: string, text: string, file = `.tako/${graph.pipeline}.tako`): Stored => ({
    name: graph.pipeline, file, source: 'repository' as const, editable: true,
    version: fixtureVersion(text), text, graph, problems: check(graph, agents), purpose, kept: graph,
  });
  /** Each text this server wrote, by its text: an E30 of one of them (an undo, api.md §21.7) gets its graph back. */
  const printed = new Map<string, Graph>();
  const write = (graph: Graph, purpose: string, text = printTemplate(graph, purpose)) => {
    const file = stored(graph, purpose, text);
    files.set(graph.pipeline, file);
    printed.set(text, structuredClone(graph));
    return file;
  };
  for (const s of seed) write(s.graph, s.purpose, s.text ?? undefined);
  for (const a of archivedSeed) moved.set(a.file, stored(structuredClone(a.graph), a.purpose, a.text, a.file));
  /** Recorded project templates renamed here (E43): E15 lists them no longer under their old name. */
  const renamedAway = new Set<string>();
  const hides = (name: string) => !files.has(name) && (renamedAway.has(name) || [...moved.values()].some((f) => f.name === name));
  const strip = ({ purpose: _p, kept: _k, ...f }: Stored): TemplateFile => structuredClone(f);
  // A file that does not parse is listed with its problem, no parameters, task and context null (api.md §16.1, E15).
  const listedTemplate = (f: Stored): Template => ({
    name: f.name, source: 'repository', purpose: f.purpose,
    parameters: (f.graph?.parameters ?? []).map((p) => ({ name: p.name, kind: p.kind, default: p.default })),
    optional: [], tree: 'worktree',
    task: f.graph?.parameters.some((p) => p.name === 'task') ? 'task' : null,
    context: f.graph?.parameters.some((p) => p.name === 'context') ? 'context' : null,
    problem: f.graph === null ? f.problems[0]?.message ?? 'does not parse' : null,
    account: null, priority: null, todos: [],
  });
  /** Not this project's own: a shipped or home one is copied first (E26 `from`), unknown is 404. */
  const own = (name: string): Stored => {
    const f = files.get(name);
    if (f) return f;
    if (shipped().some((t) => t.name === name)) throw new Refused(409, `The template "${name}" is not in this project's .tako/; copy it first (from: "${name}").`);
    throw new Refused(404, `There is no template "${name}".`);
  };

  const self: FixtureTemplates = {
    agents: () => Promise.resolve().then(() => structuredClone(agents)),
    create: (body) =>
      Promise.resolve().then(async () => {
        if (!isName(body.name) || body.name === 'agents') throw new Refused(400, `"${body.name}" is not a name: lower-case letters, digits and single hyphens, starting with a letter.`);
        const other = shipped().find((t) => t.name === body.name);
        const copyOfItself = body.from === body.name && other !== undefined && other.source !== 'repository';
        if ((other && !copyOfItself) || files.has(body.name)) {
          const source = files.has(body.name) ? 'repository' : other?.source;
          throw new Refused(409, `There is already a template "${body.name}" (${source}). Pick another name, or copy it with from: "${body.name}".`);
        }
        if (body.from === undefined) {
          const graph: Graph = {
            pipeline: body.name, file: `.tako/${body.name}.tako`, line: body.purpose ? 3 : 1,
            parameters: [
              { name: 'task', kind: 'text', default: null, line: body.purpose ? 3 : 1 },
              { name: 'context', kind: 'text', default: '', line: body.purpose ? 3 : 1 },
            ],
            blocks: [],
          };
          return strip(write(graph, body.purpose ?? ''));
        }
        const from = shipped().find((t) => t.name === body.from) ?? (files.has(body.from) ? listedTemplate(files.get(body.from)!) : undefined);
        const g = files.get(body.from)?.graph ?? (await graphOf(body.from));
        if (!from || !g) throw new Refused(404, `There is no template "${body.from}".`);
        return strip(write({ ...structuredClone(g), pipeline: body.name, file: `.tako/${body.name}.tako` }, body.purpose ?? from.purpose));
      }),
    read: (name) =>
      Promise.resolve().then(async () => {
        const own = files.get(name);
        if (own) return strip(own);
        const t = hides(name) ? undefined : shipped().find((x) => x.name === name);
        const graph = t ? await graphOf(name) : null;
        if (!t || !graph) throw new Refused(404, `There is no template "${name}".`);
        const text = recordedText(name) ?? printTemplate(structuredClone(graph), t.purpose);
        // A recorded project template (rate-limiter, imported) is a file in `.tako/`: editable from now on.
        if (t.source === 'repository') return strip(write({ ...structuredClone(graph), file: `.tako/${name}.tako` }, t.purpose, text));
        return {
          name, file: `/…/resources/templates/${name}.tako`, source: t.source, editable: false,
          version: fixtureVersion(text), text, graph: { ...graph, file: `${name}.tako` }, problems: [],
        };
      }),
    edit: (name, version, ops) =>
      Promise.resolve().then(() => {
        const f = own(name);
        if (f.version !== version) {
          throw new Stale('The file changed on disk; your edit was not applied. The canvas now shows the file.', strip(f));
        }
        if (f.graph === null) throw new Refused(409, `The file ${f.file} does not parse — fix it in Text first.`);
        const graph = structuredClone(f.graph);
        // Each op names ids and lines as the ops before it left the text (api.md §21.1).
        ops.forEach((o, i) => {
          apply(graph, o, i + 1);
          renumber(graph);
          printTemplate(graph, f.purpose);
        });
        return strip(write(graph, f.purpose));
      }),
    saveText: (name, version, sent) =>
      Promise.resolve().then(() => {
        const f = own(name);
        if (f.version !== version) throw new Stale('The file changed on disk; your text was not saved. It is still in the box.', strip(f));
        const text = sent.replace(/\r\n/g, '\n');
        if (text === f.text) return strip(f);
        const problem = fixtureParse(text, name, f.file);
        const known = printed.get(text);
        const kept = known ? structuredClone(known) : f.kept;
        const file: Stored = {
          ...f, text, version: fixtureVersion(text), kept,
          graph: problem ? null : kept, problems: problem ? [problem] : check(kept, agents),
        };
        files.set(name, file);
        return strip(file);
      }),
    listed: () => [...files.values()].map(listedTemplate),
    graph: (name) => files.get(name)?.graph ?? null,
    archive: (name) =>
      Promise.resolve().then(async () => {
        // A recorded project template (rate-limiter) becomes a stored file on its first read.
        if (!files.has(name) && !hides(name) && shipped().some((t) => t.name === name && t.source === 'repository')) await self.read(name);
        const f = files.get(name);
        if (!f) {
          const t = shipped().find((x) => x.name === name);
          if (t && !hides(name)) {
            throw new Refused(409, `The template "${name}" is ${t.source === 'home' ? 'in ~/.tako' : 'shipped with Tako'} and is not a file of this project; only .tako/ files go to History.`);
          }
          throw new Refused(404, `There is no template "${name}".`);
        }
        let n = 1;
        const target = () => `.tako/archive/${name}${n === 1 ? '' : `.${n}`}.tako`;
        while (moved.has(target())) n++;
        files.delete(name);
        moved.set(target(), { ...f, file: target() });
        return { file: target(), names: [name] };
      }),
    restore: (file) =>
      Promise.resolve().then(() => {
        const f = /^[^/]+\.tako$/.test(file) ? moved.get(`.tako/archive/${file}`) : undefined;
        if (!f) throw new Refused(404, `There is no .tako/archive/${file}.`);
        const stem = file.replace(/(\.\d+)?\.tako$/, '');
        const taken = files.has(stem) || (!hides(stem) && shipped().some((t) => t.name === stem && t.source === 'repository'));
        if (taken) throw new Refused(409, `There is a .tako/${stem}.tako already. Archive it first, or rename its pipeline in Text.`);
        moved.delete(f.file);
        files.set(stem, { ...f, file: `.tako/${stem}.tako` });
        return { file: `.tako/${stem}.tako`, names: [stem] };
      }),
    rename: (name, version, to) =>
      Promise.resolve().then(async () => {
        // E43 (api.md §27.4), in its order. A recorded project template (rate-limiter) becomes a stored file on its first read.
        const recorded = shipped().find((t) => t.name === name && !hides(name));
        if (!files.has(name) && recorded?.source === 'repository') await self.read(name);
        const f = files.get(name);
        if (!f) {
          if (recorded?.source === 'shipped') throw new Refused(409, `The template "${name}" is shipped with Tako. Copy it under the new name: New pipeline from it.`);
          if (recorded?.source === 'home') throw new Refused(409, `The template "${name}" is in ~/.tako. Copy it under the new name: New pipeline from it.`);
          throw new Refused(404, `There is no template "${name}".`);
        }
        if (f.graph === null) throw new Refused(409, `The file ${f.file} does not parse — fix the text first.`);
        if (!isName(to) || to === 'agents') throw new Refused(400, `"${to}" is not a name: lower-case letters, digits and single hyphens, starting with a letter.`);
        if (to === name) return { file: strip(f), templates: [] };
        const other = files.get(to) ?? shipped().find((t) => t.name === to && !hides(to));
        if (other) throw new Refused(409, `There is already a template "${to}" (${other.source}). Pick another name.`);
        if (f.version !== version) throw new Stale('The file changed on disk; nothing was renamed.', strip(f));
        const text = f.text
          .replace(new RegExp(`^# ${name}:`, 'm'), `# ${to}:`)
          .replace(new RegExp(`^pipeline ${name}\\b`, 'm'), `pipeline ${to}`);
        const graph: Graph = { ...structuredClone(f.kept), pipeline: to, file: `.tako/${to}.tako` };
        files.delete(name);
        if (recorded?.source === 'repository') renamedAway.add(name);
        const file = write(graph, f.purpose, text);
        const uses = (blocks: readonly Block[]): boolean =>
          blocks.some((b) => (b.kind === 'use' && b.pipeline === name) || (isContainer(b) && b.kind !== 'use' && uses(b.children)));
        const templates = [...files.values()].filter((x) => x.graph !== null && uses(x.graph.blocks)).map((x) => x.name).sort();
        return { file: strip(file), templates };
      }),
    archived: () => [...moved.values()]
      .map((f) => ({ name: f.name, file: f.file, purpose: f.purpose }))
      .sort((a, b) => (a.name === b.name ? a.file.localeCompare(b.file) : a.name.localeCompare(b.name))),
    hides,
  };
  return self;
}

// ---- E38 (api.md §23.3) for the recorded server: bugfix from history with the window known, quick with `per_dollar`
// null, every other template a guess. A stage's performer is its agent parameter's value, else the template's default. ----

interface EstimatedStage {
  block: string; low: number; high: number; from: 'project' | 'all' | 'guess';
  /** The agent parameter that names its performer; else `performer`. */
  agent?: string; performer?: string; chat?: boolean; inLoop?: boolean;
}
const RECORDED_ESTIMATES: Record<string, { perDollar: number | null; stages: EstimatedStage[]; loops: { block: string; low: number; high: number; max: number; runs: number }[] }> = {
  bugfix: {
    perDollar: 0.031,
    stages: [
      { block: 'fix', agent: 'builder', low: 0.62, high: 1.1, from: 'project', inLoop: true },
      { block: 'review', performer: '/code-review', low: 0.21, high: 0.35, from: 'all', inLoop: true },
      { block: 'qa', agent: 'tester', low: 0.45, high: 1.2, from: 'guess', inLoop: true },
      { block: 'explain', performer: 'claude', low: 0.1, high: 0.4, from: 'all', chat: true },
    ],
    loops: [{ block: 'loop:1', low: 1, high: 2, max: 3, runs: 5 }],
  },
  quick: { perDollar: null, stages: [{ block: 'build', agent: 'builder', low: 0.4, high: 0.9, from: 'project' }], loops: [] },
};

/** E38's answer as the server writes it, from E11's body and the template E15 lists. `agents`: E25's, for each stage's
 *  agent-file model and effort (api.md §24.2); a performer without a file gets the fallback, `sonnet` and no effort. */
export function fixtureEstimate(
  t: Template, body: { parameters: Record<string, string>; skipped: string[]; stages?: Record<string, { account?: string }> }, agents: readonly AgentInfo[] = [],
  /** api.md §45.6: the run's account, as resolved, and each account's factor; absent, every stage on `default`. */
  accounts: { run: string; perDollar: (id: string) => number | null } = { run: 'default', perDollar: () => null },
): unknown {
  const recorded = RECORDED_ESTIMATES[t.name] ?? {
    perDollar: 0.031, loops: [],
    stages: [{ block: t.name === 'solo' ? 'work' : t.name, performer: 'claude', low: 0.5, high: 2, from: 'guess' as const, chat: t.name === 'solo' }],
  };
  const loop = recorded.loops[0] ?? { low: 1, high: 1 };
  const valueOf = (name: string) => body.parameters[name] ?? t.parameters.find((p) => p.name === name)?.default ?? null;
  const stages = recorded.stages.filter((s) => !body.skipped.includes(s.block)).map((s) => {
    const performer = s.agent === undefined ? s.performer ?? null : valueOf(s.agent);
    return {
      block: s.block, performer, low: s.low, high: s.high, from: performer === null ? 'guess' : s.from, chat: s.chat ?? false, inLoop: s.inLoop ?? false,
      account: body.stages?.[s.block]?.account ?? accounts.run,
    };
  });
  const sum = (end: 'low' | 'high', list = stages) => list.reduce((n, s) => n + s[end] * (s.inLoop ? loop[end] : 1), 0);
  const cents = (n: number) => Math.round(n * 100) / 100;
  const cost = { low: cents(sum('low')), high: cents(sum('high')) };
  const guessed = stages.filter((s) => s.from === 'guess').length;
  const five = (low: number, high: number, pd: number | null) =>
    pd === null ? null : { low: Math.floor(low * pd * 100) / 100, high: Math.ceil(high * pd * 100) / 100 };
  // The run's account's stages give `five_hour`; the others have their own entry (api.md §45.6).
  const mine = stages.filter((s) => s.account === accounts.run);
  const others = [...new Set(stages.map((s) => s.account))].filter((a) => a !== accounts.run);
  const pd = accounts.run === 'default' ? recorded.perDollar : accounts.perDollar(accounts.run);
  const own = others.length === 0 ? cost : { low: cents(sum('low', mine)), high: cents(sum('high', mine)) };
  return {
    cost,
    five_hour: five(own.low, own.high, pd),
    per_dollar: pd,
    basis: guessed === 0 ? 'history' : guessed === stages.length ? 'guess' : 'partly-guess',
    stages: stages.map((s) => {
      const file = agents.find((a) => a.name === s.performer);
      return {
        block: s.block, performer: s.performer, low: s.low, high: s.high, from: s.from, chat: s.chat,
        model: file?.model ?? 'sonnet', effort: file?.effort ?? null, account: s.account,
      };
    }),
    loops: recorded.loops,
    account: accounts.run,
    other_accounts: others.map((a) => {
      const list = stages.filter((s) => s.account === a);
      const low = cents(sum('low', list));
      const high = cents(sum('high', list));
      const factor = a === 'default' ? recorded.perDollar : accounts.perDollar(a);
      return { account: a, cost: { low, high }, five_hour: five(low, high, factor), per_dollar: factor };
    }),
  };
}
