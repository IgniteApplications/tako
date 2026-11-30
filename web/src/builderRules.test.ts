import { describe, expect, it } from 'vitest';
import type { Rect } from './builderRules';
import type { Block, Graph, Input, TemplateFile } from './contract';
import { parseGraph } from './parse';
import { recorded } from './fixtures.test-util';
import { fixtureServer } from './fixtureSource';
import { layout } from './layout';

const TAKO = '-Users-you-dev-Tako';
import {
  INPUTS_NODE, READABLE, boxOp, defaultText, parameterBoxes, useParts, drawingBounds, linesUnder, roomUnder, fitFor, intoView, parameterUses, routes, rowWidthAt, readsTask, removeWarning, cardProblem, cardWorker, canConnect, connectOp, deleteOps, dropPlace, freeName, inputEdges, isName, getsBoxes, getsLines, newGateInputs, newStageInputs, sourceBoxes, rowBands, runBlocked, shownEdges,
  around, floatPlace, keepInView, refusalText, stepCount, agentProject, opsProjects,
} from './builderRules';

const reviewFix: Graph = parseGraph({
  pipeline: 'review-fix', file: '.tako/review-fix.tako', line: 1,
  parameters: [{ name: 'task', kind: 'text', default: null, line: 1 }, { name: 'context', kind: 'text', default: '', line: 1 }],
  blocks: [
    { id: 'build', kind: 'stage', name: 'build', line: 2, optional: false, interactive: false, performer: { kind: 'agent', name: 'backend-engineer', project: null },
      inputs: [{ ref: 'task', result: null, maybe: false }], task: null, when: null },
    { id: 'qa', kind: 'stage', name: 'qa', line: 3, optional: false, interactive: false, performer: { kind: 'agent', name: 'qa-engineer', project: null },
      inputs: [{ ref: 'build', result: 'diff', maybe: false }, { ref: 'task', result: null, maybe: false }], task: null, when: null },
    { id: 'approve', kind: 'gate', name: 'approve', line: 4, optional: false, inputs: [{ ref: 'qa', result: null, maybe: false }], message: null, when: null },
  ],
});

const file = (over: Partial<TemplateFile> = {}): TemplateFile => ({
  name: 'review-fix', file: '.tako/review-fix.tako', source: 'repository', editable: true, version: 'sha256:1', text: '', graph: reviewFix, problems: [], ...over,
});

describe('names', () => {
  it('a new block is named after its agent, made free with -2, -3; a skill loses its slash', () => {
    expect(freeName('code-reviewer', reviewFix)).toBe('code-reviewer');
    expect(freeName('qa', reviewFix)).toBe('qa-2');
    expect(freeName('task', reviewFix)).toBe('task-2'); // a parameter's name is taken too (C1)
    expect(freeName('/walkthrough', reviewFix)).toBe('walkthrough');
  });

  it('names follow syntax.md §2', () => {
    expect(['qa', 'approve-spec', 'stage-one'].every(isName)).toBe(true);
    expect(['Qa', 'a--b', 'b-', '1a', 'stage', ''].some(isName)).toBe(false);
  });
});

describe('edges', () => {
  it('draws one edge per <- reference: parameters from the inputs node, results labelled', () => {
    const edges = inputEdges(reviewFix).map(({ source, handle, target, label }) => ({ source, handle, target, label }));
    expect(edges).toEqual([
      { source: INPUTS_NODE, handle: 'task', target: 'build', label: null },
      { source: 'build', handle: null, target: 'qa', label: 'diff' },
      { source: INPUTS_NODE, handle: 'task', target: 'qa', label: null },
      { source: 'qa', handle: null, target: 'approve', label: null },
    ]);
  });

  it('draws feedback inputs in a loop too, marked with ?', () => {
    const { graph } = recorded('bugfix-tkt-1234');
    const intoFix = inputEdges(graph).filter((e) => e.target === 'fix').map((e) => [e.source, e.label]);
    expect(intoFix).toEqual([[INPUTS_NODE, null], [INPUTS_NODE, null], ['review', '?'], ['qa', '?']]);
  });

  it('a connection is refused into itself, into the inputs node, or out of a loop', () => {
    expect(canConnect(reviewFix, 'build', 'approve')).toBe(true);
    expect(canConnect(reviewFix, INPUTS_NODE, 'approve')).toBe(false); // a parameter is ticked in the card's panel
    expect(canConnect(reviewFix, 'qa', 'qa')).toBe(false);
    expect(canConnect(reviewFix, 'qa', INPUTS_NODE)).toBe(false);
    expect(canConnect(recorded('bugfix-tkt-1234').graph, 'loop:1', 'approve')).toBe(false);
  });

  it('a connection becomes connect; from a parameter it names the parameter', () => {
    expect(connectOp('build', 'approve')).toEqual({ op: 'connect', from: 'build', to: 'approve' });
  });

  it('Delete on cards removes them (their edges go with them); on edges alone, disconnects', () => {
    const [, buildToQa, taskToQa] = inputEdges(reviewFix);
    expect(deleteOps([{ id: 'qa' }], [buildToQa])).toEqual([{ op: 'remove', block: 'qa' }]);
    expect(deleteOps([], [buildToQa, taskToQa])).toEqual([
      { op: 'disconnect', from: 'build', to: 'qa' }, { op: 'disconnect', from: 'task', to: 'qa' },
    ]);
  });
});

describe('a card\'s inputs from the run', () => {
  it('one box per text parameter, ticked when the block reads it', () => {
    const qa = reviewFix.blocks[1];
    expect(parameterBoxes(qa, reviewFix.parameters)).toEqual([
      { name: 'task', label: 'task', checked: true }, { name: 'context', label: 'context', checked: false },
    ]);
  });
  it('a maybe input shows its `?`', () => {
    const qa = reviewFix.blocks[1] as Extract<Block, { kind: 'stage' }>;
    const maybe = { ...qa, inputs: [{ ref: 'task', result: null, maybe: true }] };
    expect(parameterBoxes(maybe, reviewFix.parameters)[0]).toEqual({ name: 'task', label: 'task?', checked: true });
  });
  it('a block that takes no inputs (`run`, loop, parallel) has no boxes: connect would be refused (api.md §13.3)', () => {
    const run: Block = { id: 'lint', kind: 'run', name: 'lint', line: 0, optional: false, command: { kind: 'text', value: 'npm run lint' }, when: null };
    const loop = recorded('bugfix-tkt-1234').graph.blocks.find((b) => b.kind === 'loop') as Block;
    expect(parameterBoxes(run, reviewFix.parameters)).toEqual([]);
    expect(parameterBoxes(loop, reviewFix.parameters)).toEqual([]);
  });
  it('ticking connects the parameter, unticking disconnects it', () => {
    expect(boxOp('context', 'qa', true)).toEqual({ op: 'connect', from: 'context', to: 'qa' });
    expect(boxOp('context', 'qa', false)).toEqual({ op: 'disconnect', from: 'context', to: 'qa' });
  });
  it('bugfix: an agent parameter is no box (fix works as builder; the Agent field says so)', () => {
    const { graph } = recorded('bugfix-tkt-1234');
    const fix = graph.blocks.flatMap((b) => (b.kind === 'loop' ? b.children : [b])).find((b) => b.id === 'fix') as Block;
    expect(parameterBoxes(fix, graph.parameters).map((b) => b.name)).toEqual(['ticket', 'context']);
  });
  it('an agent parameter the file already reads as an input is a ticked box, so it can be unticked', () => {
    const { graph } = recorded('bugfix-tkt-1234');
    const fix = graph.blocks.flatMap((b) => (b.kind === 'loop' ? b.children : [b])).find((b) => b.id === 'fix') as Extract<Block, { kind: 'stage' }>;
    const reads = { ...fix, inputs: [...fix.inputs, { ref: 'builder', result: null, maybe: false }] };
    expect(parameterBoxes(reads, graph.parameters).find((b) => b.name === 'builder')).toEqual({ name: 'builder', label: 'builder', checked: true });
  });
  it('the inputs panel names each block on its own (to open it), says "every stage" as words, and an agent default bare', () => {
    const none = { reads: [], agentOf: [], commandOf: [], testedBy: [] };
    expect(useParts(reviewFix, { ...none, reads: ['build', 'qa', 'approve'], agentOf: ['qa'] })).toEqual([
      { verb: 'read by', every: true, blocks: ['approve'] }, { verb: 'agent of', every: false, blocks: ['qa'] },
    ]);
    expect(useParts(reviewFix, none)).toEqual([]);
    expect(defaultText({ name: 'tester', kind: 'agent', default: 'qa-engineer', line: 1 })).toBe(' = qa-engineer');
    expect(defaultText({ name: 'context', kind: 'text', default: '', line: 1 })).toBe(' = ""');
  });
});

describe('parameter edges only for the selected card', () => {
  const ids = (edges: { id: string }[]) => edges.map((e) => e.id);
  it('nothing selected: only the edges between blocks are drawn', () => {
    expect(ids(shownEdges(inputEdges(reviewFix), null, null))).toEqual(['in:qa:0', 'in:approve:0']);
  });
  it('a selected card draws its own parameter edges, not those of other cards', () => {
    expect(ids(shownEdges(inputEdges(reviewFix), 'qa', null))).toEqual(['in:qa:0', 'in:qa:1', 'in:approve:0']);
    expect(ids(shownEdges(inputEdges(reviewFix), 'approve', null))).toEqual(['in:qa:0', 'in:approve:0']);
  });
  it('a selected parameter edge stays drawn, so it can be disconnected', () => {
    expect(ids(shownEdges(inputEdges(reviewFix), null, 'in:build:0'))).toEqual(['in:build:0', 'in:qa:0', 'in:approve:0']);
  });
});

describe('"This stage gets" and the card that says it', () => {
  const stage = (id: string, inputs: [string, Input['result'], boolean][]): Block => ({
    id, kind: 'stage', name: id, line: 0, optional: false, interactive: false, performer: { kind: 'agent', name: id, project: null }, task: null, when: null,
    inputs: inputs.map(([ref, result, maybe]) => ({ ref, result, maybe })),
  });
  const two: Graph = { ...reviewFix, blocks: [stage('backend-engineer', [['task', null, false], ['context', null, false]]), stage('ai-engineer', [['task', null, false], ['context', null, false]])] };
  const label = (b: { label: string; checked: boolean }) => `${b.checked ? '[x]' : '[ ]'} ${b.label}`;

  it('a later stage is offered "result of" each earlier block, unticked until it reads it; a gate gives a decision', () => {
    expect(sourceBoxes(two, two.blocks[1])).toEqual([{ from: 'backend-engineer', label: 'result of backend-engineer', checked: false }]);
    expect(sourceBoxes(two, two.blocks[0])).toEqual([]);
    // The gate gets qa; build, earlier too, is offered.
    expect(sourceBoxes(reviewFix, reviewFix.blocks[2]).map(label)).toEqual(['[ ] result of build', '[x] result of qa']);
    expect(sourceBoxes(reviewFix, reviewFix.blocks[1]).map(label)).toEqual(['[x] diff of build']);
    const after: Graph = { ...reviewFix, blocks: [...reviewFix.blocks, stage('docs', [])] };
    expect(sourceBoxes(after, after.blocks[3]).map(label)).toEqual(['[ ] result of build', '[ ] result of qa', '[ ] decision of approve']);
  });

  it('a feedback input from a later block in a loop is a ticked box; later blocks are otherwise not offered', () => {
    const { graph } = recorded('bugfix-tkt-1234');
    const fix = graph.blocks.flatMap((b) => ('children' in b ? b.children : [b])).find((b) => b.id === 'fix') as Block;
    expect(sourceBoxes(graph, fix).map(label)).toEqual(['[x] result of review (feedback)', '[x] result of qa (feedback)']);
    const qa = graph.blocks.flatMap((b) => ('children' in b ? b.children : [b])).find((b) => b.id === 'qa') as Block;
    expect(sourceBoxes(graph, qa).map(label)).toEqual(['[x] diff of fix', '[x] result of review']);
  });

  it('a `use` is offered as one block, its children never; a `use` takes boxes; a child of it offers nothing new', () => {
    const child = stage('u/review', [['diff', null, false]]);
    const use: Block = { id: 'u', kind: 'use', name: 'u', line: 0, optional: false, pipeline: 'review', file: '.tako/review.tako',
      inputs: [{ ref: 'a', result: null, maybe: false }], when: null, children: [child] };
    const g: Graph = { ...reviewFix, blocks: [stage('a', []), use, stage('b', [])] };
    expect(sourceBoxes(g, g.blocks[2]).map(label)).toEqual(['[ ] result of a', '[ ] result of u']);
    expect(sourceBoxes(g, use).map(label)).toEqual(['[x] result of a']);
    expect(sourceBoxes(g, child).map(label)).toEqual(['[x] diff']);
  });

  it('two branches of one parallel are never offered to each other; the block after the parallel is offered both', () => {
    const { graph } = recorded('2026-11-25-rate-limiter');
    const branch = (graph.blocks[1] as Extract<Block, { kind: 'parallel' }>).children[1];
    expect(sourceBoxes(graph, branch).map(label)).toEqual(['[x] result of plan-the-limit']);
    expect(sourceBoxes(graph, graph.blocks[2]).map(label))
      .toEqual(['[ ] result of plan-the-limit', '[x] result of review-token-bucket', '[x] result of sketch-limit-message']);
  });

  it('the panel lists what the block gets first (parameters, then blocks), then what it could get; one font, plain words', () => {
    const qa = stage('qa', [['context', null, false], ['build', null, false]]);
    const g: Graph = { ...reviewFix, blocks: [reviewFix.blocks[0], qa] };
    const { ticked, unticked } = getsBoxes(g, qa);
    expect(ticked.map(label)).toEqual(['[x] the context', '[x] result of build']);
    expect(unticked.map(label)).toEqual(['[ ] the task']);
    expect(getsBoxes(g, stage('x', [['task', null, true]])).ticked.map(label)).toEqual(['[x] the task?']);
  });

  it('a new stage always gets task and context: the first one, one after a stage (plus its result), one after only a gate', () => {
    const one: Graph = { ...reviewFix, blocks: [two.blocks[0]] };
    expect(newStageInputs({ ...reviewFix, blocks: [] }, {})).toEqual(['task', 'context']); // the first stage
    expect(newStageInputs(one, { before: 'backend-engineer' })).toEqual(['task', 'context']); // dropped before the first
    expect(newStageInputs(one, { after: 'backend-engineer' })).toEqual(['task', 'context', 'backend-engineer']);
    expect(newStageInputs(one, {})).toEqual(['task', 'context', 'backend-engineer']); // Add to pipeline: at the end
    expect(newStageInputs(reviewFix, { before: 'qa' })).toEqual(['task', 'context', 'build']);
    // Only a gate before it: no stage to reach, still the run's texts.
    expect(newStageInputs({ ...reviewFix, blocks: [reviewFix.blocks[2]] }, {})).toEqual(['task', 'context']);
  });

  it('stage, gate, new stage: the new stage reaches back over the gate (and a run) to the stage\'s result', () => {
    // reviewFix: build, qa, gate approve. At the end, after the gate: qa's result.
    expect(newStageInputs(reviewFix, {})).toEqual(['task', 'context', 'qa']);
    expect(newStageInputs(reviewFix, { after: 'approve' })).toEqual(['task', 'context', 'qa']);
    const run: Block = { id: 'lint', kind: 'run', name: 'lint', line: 0, optional: false, command: { kind: 'text', value: 'npm run lint' }, when: null };
    expect(newStageInputs({ ...reviewFix, blocks: [...reviewFix.blocks, run] }, {})).toEqual(['task', 'context', 'qa']);
  });

  it('a stage added inside a parallel next to a branch gets no result from it (the server would refuse it)', () => {
    const { graph } = recorded('2026-11-25-rate-limiter');
    expect(newStageInputs(graph, { after: 'review-token-bucket' })).toEqual(['task', 'context']);
    expect(newStageInputs(graph, { before: 'sketch-limit-message' })).toEqual(['task', 'context']);
    expect(newStageInputs(graph, { before: 'review-token-bucket' })).toEqual(['task', 'context', 'plan-the-limit']);
    expect(newStageInputs(graph, { after: 'write-limit-tests' })).toEqual(['task', 'context', 'write-limit-tests']);
  });

  it('a new gate gets the diffs of the blocks since the gate before them (a run\'s output), never nothing to review', () => {
    // reviewFix: build, qa, gate approve. A gate right after approve reviews the same work: approve is passed over.
    expect(newGateInputs(reviewFix, {})).toEqual(['build.diff', 'qa.diff']);
    expect(newGateInputs(reviewFix, { before: 'approve' })).toEqual(['build.diff', 'qa.diff']);
    expect(newGateInputs(reviewFix, { before: 'qa' })).toEqual(['build.diff']);
    expect(newGateInputs({ ...reviewFix, blocks: [] }, {})).toEqual([]);
    // After a second stage past the gate: only the work since that gate.
    const fix = { ...reviewFix.blocks[0], id: 'fix', name: 'fix' };
    const run: Block = { id: 'lint', kind: 'run', name: 'lint', line: 0, optional: false, command: { kind: 'text', value: 'npm run lint' }, when: null };
    expect(newGateInputs({ ...reviewFix, blocks: [...reviewFix.blocks, fix, run] }, {})).toEqual(['fix.diff', 'lint']);
  });

  it('a new gate inside a parallel next to a branch gets nothing from that branch; after the parallel it gets every branch', () => {
    const { graph } = recorded('2026-11-25-rate-limiter');
    // plan-the-limit, parallel { review-token-bucket, sketch-limit-message }, write-limit-tests.
    expect(newGateInputs(graph, { after: 'review-token-bucket' })).toEqual(['plan-the-limit.diff']);
    expect(newGateInputs(graph, { before: 'sketch-limit-message' })).toEqual(['plan-the-limit.diff']);
    expect(newGateInputs(graph, { after: 'write-limit-tests' }))
      .toEqual(['plan-the-limit.diff', 'review-token-bucket.diff', 'sketch-limit-message.diff', 'write-limit-tests.diff']);
  });

  it('a card says every name it gets, wrapped between names, never cut; a block that gets none says "gets: nothing"', () => {
    expect(getsLines(stage('ai-engineer', [['task', null, false], ['context', null, false], ['backend-engineer', null, false]]), reviewFix))
      .toEqual(['gets: task, context, backend-engineer']);
    const long = stage('x', [['task', null, false], ['context', null, false], ['backend-engineer', null, false], ['ai-engineer', 'diff', false], ['review', null, true]]);
    const lines = getsLines(long, reviewFix) ?? [];
    expect(lines).toEqual(['gets: task, context, backend-engineer,', "ai-engineer's diff, review"]);
    expect(lines.join(' ')).not.toMatch(/\+\d/);
    expect(getsLines(reviewFix.blocks[1], reviewFix)).toEqual(["gets: task, build's diff"]); // qa writes <- build.diff, task
    expect(getsLines(stage('x', [['review', null, true], ['review', null, true]]), reviewFix)).toEqual(['gets: review']);
    expect(getsLines(stage('x', []), reviewFix)).toEqual(['gets: nothing']);
    const gate: Block = { id: 'approve', kind: 'gate', name: 'approve', line: 0, optional: false, inputs: [], message: null, when: null };
    expect(getsLines(gate, reviewFix)).toEqual(['gets: nothing']); // a gate too
    const run: Block = { id: 'lint', kind: 'run', name: 'lint', line: 0, optional: false, command: { kind: 'text', value: 'npm run lint' }, when: null };
    expect(getsLines(run, reviewFix)).toBeNull(); // a `run` takes no inputs
  });

  it('a card uses short forms of the panel\'s words, never the file\'s syntax: "build\'s diff", "review (feedback)"', () => {
    const { graph } = recorded('bugfix-tkt-1234');
    const inLoop = (id: string) => graph.blocks.flatMap((b) => ('children' in b ? b.children : [b])).find((b) => b.id === id) as Block;
    // fix <- ticket, context, review?, qa? (both later in the loop: feedback); the panel says "result of review (feedback)".
    expect(getsLines(inLoop('fix'), graph)).toEqual(['gets: ticket, context,', 'review (feedback), qa (feedback)']);
    // qa <- fix.diff, ticket, review; the panel says "diff of fix", "result of review".
    expect(getsLines(inLoop('qa'), graph)).toEqual(["gets: ticket, fix's diff, review"]);
    expect((getsLines(inLoop('fix'), graph) ?? []).join(' ')).not.toMatch(/\?|\.diff/);
  });

  it('the run\'s parameters come first in declared order, then the blocks in file order: on the card and in the panel', () => {
    // As written: <- context, backend-engineer, task (the file's order after ticking); said: task, context, backend-engineer.
    const later = stage('ai-engineer', [['context', null, false], ['qa', null, false], ['backend-engineer', null, false], ['task', null, false]]);
    const g: Graph = { ...reviewFix, blocks: [stage('backend-engineer', []), stage('qa', []), later] };
    expect(getsLines(later, g)).toEqual(['gets: task, context, backend-engineer,', 'qa']);
    expect(getsBoxes(g, later).ticked.map((b) => b.label)).toEqual(['the task', 'the context', 'result of backend-engineer', 'result of qa']);
  });
});

describe('drop place', () => {
  const rect = (x: number, y = 0, width = 260, height = 80) => ({ x, y, width, height });
  it('inserts after the nearest card right of its middle, before it left of its middle', () => {
    const rects = new Map([['build', rect(0)], ['qa', rect(300)], ['approve', rect(600)]]);
    expect(dropPlace(reviewFix.blocks, rects, { x: 500, y: 40 })).toEqual({ after: 'qa' });
    expect(dropPlace(reviewFix.blocks, rects, { x: 320, y: 40 })).toEqual({ before: 'qa' });
    expect(dropPlace(reviewFix.blocks, rects, { x: 1900, y: 300 })).toEqual({ after: 'approve' });
    expect(dropPlace(reviewFix.blocks, rects, { x: -200, y: 40 })).toEqual({ before: 'build' });
  });
  it('an empty pipeline takes the stage at the end', () => {
    expect(dropPlace([], new Map(), { x: 0, y: 0 })).toEqual({});
  });

  // bugfix: loop:1 { fix review qa } approve explain
  const bugfix = recorded('bugfix-tkt-1234').graph;
  const rects = new Map([
    ['loop:1', rect(0, 0, 900, 140)], ['fix', rect(20, 40)], ['review', rect(320, 40)], ['qa', rect(620, 40)],
    ['approve', rect(1000)], ['explain', rect(1300)],
  ]);
  it('inside a loop, among its children: the server puts it in that loop', () => {
    expect(dropPlace(bugfix.blocks, rects, { x: 400, y: 130 })).toEqual({ before: 'review' });
    expect(dropPlace(bugfix.blocks, rects, { x: 870, y: 70 })).toEqual({ after: 'qa' });
  });
  it('right of a loop, outside it: after the loop, named by its id (api.md §21.1), not inside it', () => {
    expect(dropPlace(bugfix.blocks, rects, { x: 960, y: 200 })).toEqual({ after: 'loop:1' });
  });
  it('right of a loop that ends the pipeline: after the loop; left of it: before the loop, never inside it', () => {
    const [loop, approve] = bugfix.blocks;
    const looped = [approve, loop];
    const at = new Map([...rects, ['approve', rect(-400)]]);
    expect(dropPlace(looped, at, { x: 1100, y: 70 })).toEqual({ after: 'loop:1' });
    expect(dropPlace(looped, at, { x: -30, y: 70 })).toEqual({ before: 'loop:1' });
  });
  it('left of a loop that starts the pipeline lands outside it: before loop:1, not before its first child', () => {
    expect(dropPlace(bugfix.blocks, rects, { x: -50, y: 70 })).toEqual({ before: 'loop:1' });
  });
});

describe('Run', () => {
  it('is blocked by problems, by no blocks, by a framework that does not offer it, and by a file that does not parse', () => {
    expect(runBlocked(file(), true, 'full')).toBeNull();
    expect(runBlocked(file(), null, 'full')).toBeNull();
    const problem = { check: 'C10', file: '.tako/review-fix.tako', line: 3, block: 'qa', message: 'no agent' };
    expect(runBlocked(file({ problems: [problem] }), true, 'full')).toBe('Fix the problem to run.');
    expect(runBlocked(file({ graph: { ...reviewFix, blocks: [] } }), true, 'full')).toBe('Add a stage to run.');
    expect(runBlocked(file(), false, 'default')).toBe('The framework default does not offer this pipeline.');
    const noTask = { ...reviewFix, blocks: [{ ...reviewFix.blocks[2], inputs: [] }] };
    expect(runBlocked(file({ graph: noTask }), true, 'full')).toBe('No block reads task: click a card and tick task.');
    expect(runBlocked(file({ graph: null }), true, 'full')).toBe('The file does not parse; fix the text first.');
  });
});

describe('cards', () => {
  it('a card names its problem without the line and block it already shows', () => {
    expect(cardProblem('line 6, stage "qa": there is no agent "qa-tester"')).toBe('there is no agent "qa-tester"');
    expect(cardProblem('the reference "b" points to a block that comes later')).toBe('the reference "b" points to a block that comes later');
  });

  it('a stage named after its agent shows the agent once', () => {
    const [build, qa] = reviewFix.blocks;
    expect(cardWorker(build)).toBe('backend-engineer');
    expect(cardWorker({ ...qa, name: 'qa-engineer', id: 'qa-engineer' })).toBeNull();
    expect(cardWorker(reviewFix.blocks[2])).toBeNull();
  });
});

describe('routes: an input a plain curve would draw across a card', () => {
  // Three rows, 80 apart: z a at y 0; b, d (taller) at y 160; c at y 340. The inputs node left of them.
  const rects = new Map<string, Rect>([
    [INPUTS_NODE, { x: -240, y: 0, width: 160, height: 80 }],
    ['z', { x: 0, y: 0, width: 260, height: 80 }],
    ['a', { x: 300, y: 0, width: 260, height: 80 }],
    ['b', { x: 0, y: 170, width: 260, height: 80 }],
    ['d', { x: 300, y: 160, width: 260, height: 100 }],
    ['c', { x: 0, y: 340, width: 260, height: 80 }],
  ]);
  const bands = rowBands(['z', 'a', 'b', 'd', 'c'].map((id) => rects.get(id) as Rect));
  const one = (source: string, target: string) => routes([{ id: 'x', source, target }], rects, bands).get('x');

  it('blocks whose heights overlap share a row', () => {
    expect(bands).toEqual([{ top: 0, bottom: 80 }, { top: 160, bottom: 260 }, { top: 340, bottom: 420 }]);
  });
  it('neighbours in a row: no route, a plain curve', () => {
    expect(one('z', 'a')).toBeUndefined();
  });
  it('next row: out of the source, down into the gap between the rows on its own track (beside the file-order arrow at 120), into the target', () => {
    expect(one('a', 'b')).toEqual({ points: [[576, 40], [576, 128], [-16, 128], [-16, 210]], label: [12, 128] });
  });
  it('two rows down: along the gap under the source row, down a lane right of every card, along the gap above the target row', () => {
    // Never through the top of the canvas, never across b or d.
    expect(one('a', 'c')?.points).toEqual([[576, 40], [576, 128], [584, 128], [584, 308], [-16, 308], [-16, 380]]);
  });
  it('an earlier row (`?`): up into the gap above the source row, a lane left of every card, the gap under the target row', () => {
    expect(one('c', 'a')?.points).toEqual([[276, 380], [276, 308], [-24, 308], [-24, 128], [284, 128], [284, 40]]);
    expect(one('b', 'z')?.points).toEqual([[276, 210], [276, 128], [-16, 128], [-16, 40]]);
  });
  it('a parameter to a later row drops at the inputs node\'s side, left of every card', () => {
    expect(one(INPUTS_NODE, 'c')?.points).toEqual([[-64, 40], [-64, 308], [-16, 308], [-16, 380]]);
  });
  it('lines in the same gap or lane each get their own track', () => {
    const r = routes([{ id: 'p', source: 'a', target: 'b' }, { id: 'q', source: 'z', target: 'b' }, { id: 'l1', source: 'a', target: 'c' },
      { id: 'l2', source: 'z', target: 'c' }], rects, bands);
    const ys = ['p', 'q', 'l1'].map((id) => r.get(id)?.points[1][1]);
    expect(new Set(ys).size).toBe(3);
    expect(ys).not.toContain(120); // the file-order arrow's track
    expect(r.get('l1')?.points[2][0]).not.toBe(r.get('l2')?.points[2][0]);
  });
  it('more lines than six in one gap still each get their own track, all inside the gap and clear of the cards', () => {
    const ends = [['a', 'b'], ['z', 'b'], ['a', 'd'], ['z', 'd']];
    const many = Array.from({ length: 10 }, (_, i) => ({ id: `e${i}`, source: ends[i % 4][0], target: ends[i % 4][1] }));
    const ys = [...routes(many, rects, bands).values()].map((r) => r.points[1][1]);
    expect(ys).toHaveLength(10);
    expect(new Set(ys).size).toBe(10);
    expect(ys).not.toContain(120); // the file-order arrow's track
    for (const y of ys) expect(y > 80 + 4 && y < 160 - 4).toBe(true);
  });
  it('an empty pipeline, or an end no longer drawn (a deleted card): no route', () => {
    expect(routes([{ id: 'x', source: INPUTS_NODE, target: 'gone' }], new Map([[INPUTS_NODE, rects.get(INPUTS_NODE) as Rect]]), []).size).toBe(0);
    expect(one('a', 'gone')).toBeUndefined();
  });
  it('the label sits on the last stretch, next to the target, not in the middle of the line', () => {
    expect(one('a', 'c')?.label).toEqual([12, 308]);
  });

  const row = new Map<string, Rect>([
    [INPUTS_NODE, { x: -240, y: 0, width: 160, height: 80 }],
    ['build', { x: 0, y: 0, width: 260, height: 80 }],
    ['qa', { x: 300, y: 10, width: 260, height: 60 }],
    ['approve', { x: 600, y: 0, width: 260, height: 80 }],
  ]);
  const rowBand = rowBands([...row.entries()].filter(([id]) => id !== INPUTS_NODE).map(([, r]) => r));
  it('same row over a card: up in the gap after the source, above every card\'s top edge, down in the gap before the target', () => {
    const r = routes([{ id: 'far', source: 'build', target: 'approve' }], row, rowBand).get('far');
    expect(r?.points).toEqual([[276, 40], [276, -12], [584, -12], [584, 40]]);
  });
  it('arcs over the same stretch of one row are stacked, the longer one higher; arcs of another row do not lift them', () => {
    const r = routes([{ id: 'long', source: INPUTS_NODE, target: 'approve' }, { id: 'short', source: 'build', target: 'approve' }], row, rowBand);
    expect(r.get('short')?.points[1][1]).toBe(-12);
    expect(r.get('long')?.points[1][1]).toBe(-20);
    const rows = new Map(rects).set('far', { x: 600, y: 0, width: 260, height: 80 });
    const two = routes([{ id: 'top', source: 'z', target: 'far' }, { id: 'low', source: 'b', target: 'd' }], rows, bands);
    expect(two.get('top')?.points[1][1]).toBe(-12);
  });
  it('backwards in a row (a loop\'s `?`): under the cards, so it is never behind them', () => {
    const r = routes([{ id: 'back', source: 'approve', target: 'build' }], row, rowBand).get('back');
    expect(r?.points).toEqual([[876, 40], [876, 92], [-16, 92], [-16, 40]]);
  });
});

describe('a routed input whose end is inside a box', () => {
  // Row 1: parallel p, a narrow stage s over a wide loop w (centred column). Row 2: parallel q, a wide loop v over a
  // narrow stage t. layout.ts sizes: PAD 20, GAP 40, headers 60 and 80.
  const rects = new Map<string, Rect>([
    ['p', { x: 0, y: 0, width: 640, height: 380 }],
    ['s', { x: 190, y: 60, width: 260, height: 80 }],
    ['w', { x: 20, y: 180, width: 600, height: 180 }],
    ['w1', { x: 40, y: 260, width: 260, height: 80 }],
    ['q', { x: 0, y: 460, width: 640, height: 380 }],
    ['v', { x: 20, y: 520, width: 600, height: 180 }],
    ['t', { x: 190, y: 740, width: 260, height: 80 }],
  ]);
  const bands = rowBands([rects.get('p') as Rect, rects.get('q') as Rect]);
  const route = routes([{ id: 'x', source: 's', target: 't' }], rects, bands).get('x');

  it('the drop from a narrow branch runs right of the wider branch under it, inside the box padding', () => {
    expect(route?.points[0][0]).toBe(636); // not 466, through the loop w
  });
  it('the rise into a narrow branch runs left of the wider branch over it, inside the box padding', () => {
    expect(route?.points.at(-1)?.[0]).toBe(4); // not 174, through the loop v
  });
  it('a loop child drops into the gap beside its next sibling, not past it', () => {
    expect(routes([{ id: 'x', source: 'w1', target: 't' }], rects, bands).get('x')?.points[0][0]).toBe(316);
  });
});

describe('a parallel inside a loop', () => {
  // A parallel inside a loop: L { a, P { p1, L2 { q1 q2 } }, b }; P's border at 420, L's at 440.
  const nested = new Map<string, Rect>([
    ['L', { x: 0, y: 0, width: 1280, height: 440 }], ['a', { x: 20, y: 220, width: 260, height: 60 }],
    ['P', { x: 320, y: 80, width: 640, height: 340 }], ['p1', { x: 510, y: 140, width: 260, height: 60 }],
    ['L2', { x: 340, y: 240, width: 600, height: 160 }], ['q1', { x: 360, y: 320, width: 260, height: 60 }],
    ['q2', { x: 660, y: 320, width: 260, height: 60 }], ['b', { x: 1000, y: 220, width: 260, height: 60 }],
  ]);
  it('a `?` from a branch of a parallel inside the loop drops past the wider branch and runs under the parallel, in the loop\'s padding', () => {
    const p = routes([{ id: 'x', source: 'p1', target: 'a' }], nested, rowBands([nested.get('L') as Rect])).get('x')?.points;
    expect(p?.[1][0]).toBe(956); // right of L2, inside P
    expect((p?.[1][1] ?? 0) > 420 && (p?.[1][1] ?? 0) < 440).toBe(true);
  });
});

describe('a readable zoom', () => {
  const big = { x: -280, y: 0, width: 2000, height: 1200 };
  it('a drawing that fits at 0.8 or more is centred, at most 1:1', () => {
    expect(fitFor({ x: 0, y: 0, width: 800, height: 400 }, 1000, 600)).toEqual({ x: 100, y: 100, zoom: 1 });
    expect(fitFor({ x: 0, y: 0, width: 1000, height: 400 }, 1000, 600)?.zoom).toBeCloseTo(0.952, 3);
  });
  it('a bigger one shows its start at 0.8; the rest is a scroll away', () => {
    expect(fitFor(big, 1000, 600)).toEqual({ x: 24 + 280 * READABLE, y: 24, zoom: READABLE });
  });
  it('not measured yet: a plain fit', () => {
    expect(fitFor(big, 0, 0)).toBeNull();
  });
  it('a selected card out of view is panned just into it; one in view is left', () => {
    const v = { x: 0, y: 0, zoom: 1 };
    expect(intoView({ x: 100, y: 100, width: 260, height: 80 }, v, 800, 600)).toBeNull();
    expect(intoView({ x: 900, y: 100, width: 260, height: 80 }, v, 800, 600)).toEqual({ x: 800 - 24 - 1160, y: 0, zoom: 1 });
    expect(intoView({ x: -300, y: 100, width: 260, height: 80 }, v, 800, 600)).toEqual({ x: 324, y: 0, zoom: 1 });
    // Cut off at the start by less than the margin: still panned, as at the end.
    expect(intoView({ x: -10, y: 100, width: 260, height: 80 }, v, 800, 600)).toEqual({ x: 34, y: 0, zoom: 1 });
    expect(intoView({ x: 100, y: -10, width: 260, height: 80 }, v, 800, 600)).toEqual({ x: 0, y: 34, zoom: 1 });
  });
});

describe('a loop\'s lines (bugfix, as layout.ts draws it)', () => {
  const { graph } = recorded('bugfix-tkt-1234');
  const under = linesUnder(graph);
  const placed = layout(graph, () => 80, undefined, (b) => roomUnder(under.get(b.id) ?? 0));
  const at = new Map(placed.nodes.map((n) => [n.id, n]));
  const abs = (id: string): { x: number; y: number } => {
    const n = at.get(id);
    if (!n) return { x: 0, y: 0 };
    const p = n.parentId === undefined ? { x: 0, y: 0 } : abs(n.parentId);
    return { x: p.x + n.x, y: p.y + n.y };
  };
  const rects = new Map(placed.nodes.map((n): [string, Rect] => [n.id, { ...abs(n.id), width: n.width, height: n.height }]));
  const bands = rowBands(placed.nodes.filter((n) => n.parentId === undefined).map((n) => rects.get(n.id) as Rect));
  const loop = [...rects.entries()].find(([id]) => at.get(id)?.block.kind === 'loop')?.[1] as Rect;
  const r = routes(inputEdges(graph).filter((e) => e.source !== INPUTS_NODE), rects, bands);
  const line = (from: string, to: string) => {
    const e = inputEdges(graph).find((x) => x.source === from && x.target === to);
    return e ? r.get(e.id) : undefined;
  };
  const header = { top: loop.y, bottom: loop.y + 80 };

  it('a line out of the loop leaves through its side, under the children: never through its header', () => {
    for (const to of ['approve', 'explain']) {
      const pts = line('fix', to)?.points ?? [];
      expect(pts.length).toBeGreaterThan(3);
      // While inside the loop's x range, no point is in the header band.
      expect(pts.filter(([x]) => x > loop.x && x < loop.x + loop.width).every(([, y]) => y > header.bottom)).toBe(true);
    }
  });
  it('the loop counts three lines under its children (two `?`, one leaving from fix) and grows to keep them 8 px apart', () => {
    expect([...under.values()]).toEqual([3]);
    const inner = Math.max(...['fix', 'review', 'qa'].map((id) => (rects.get(id) as Rect).y + 80));
    const ys = [line('review', 'fix'), line('qa', 'fix'), line('fix', 'approve')].map((x) => x?.points[1][1] ?? 0).sort((a, b) => a - b);
    expect(ys).toEqual([inner + 8, inner + 16, inner + 24]);
    expect(loop.y + loop.height - ys[2]).toBe(8);
  });
  it('the `?` lines run in the loop\'s padding under its children: each its own, never on the border', () => {
    const ys = [line('review', 'fix'), line('qa', 'fix')].map((x) => x?.points[1][1] ?? 0);
    const inner = Math.max(...['fix', 'review', 'qa'].map((id) => (rects.get(id) as Rect).y + 80));
    expect(new Set(ys).size).toBe(2);
    expect(line('review', 'fix')?.label[0]).not.toBe(line('qa', 'fix')?.label[0]); // the two `?` side by side
    for (const y of ys) {
      expect(y).toBeGreaterThan(inner + 2);
      expect(y).toBeLessThan(loop.y + loop.height - 2);
    }
  });
});

describe('rows fit the window', () => {
  it('as many cards as fit the canvas at 0.8, the inputs node and the lanes left room for; unmeasured, the usual width', () => {
    // 1600 x 1000: the canvas is 1160 wide (side bar 240, agents 200).
    const w = rowWidthAt(1160, 280);
    expect(w).toBeGreaterThanOrEqual(3 * 260 + 2 * 40);
    expect(w).toBeLessThan(4 * 260 + 3 * 40);
    expect(rowWidthAt(2120, 280)).toBe(6 * 260);
    expect(rowWidthAt(300, 280)).toBe(260);
    expect(rowWidthAt(0, 280)).toBe(6 * 260);
  });
  it('the drawing\'s bounds take in an arc above the first row', () => {
    const b = drawingBounds([{ x: 0, y: 0, width: 260, height: 80 }], [{ points: [[276, 40], [276, -12], [584, -12], [584, 40]], label: [0, 0] }]);
    expect(b.y).toBeLessThan(-12);
    expect(b.x + b.width).toBeGreaterThan(584);
  });
});

describe('the inputs panel', () => {
  /** useParts as one line, as the panel reads it: "read by every stage, approve; agent of fix". */
  const usesText = (graph: Graph, use: Parameters<typeof useParts>[1]) => {
    const parts = useParts(graph, use).map((p) => `${p.verb} ${[...(p.every ? ['every stage'] : []), ...p.blocks].join(', ')}`);
    return parts.length === 0 ? 'used by no block' : parts.join('; ');
  };
  const say = (g: Graph) => new Map([...parameterUses(g)].map(([name, use]) => [name, usesText(g, use)]));
  it('says "every stage" when every stage reads it, else the names', () => {
    expect(say(reviewFix)).toEqual(new Map([['task', 'read by every stage'], ['context', 'used by no block']]));
    const none = { reads: [], agentOf: [], commandOf: [], testedBy: [] };
    expect(usesText(reviewFix, { ...none, reads: ['build', 'qa', 'approve'] })).toBe('read by every stage, approve');
    expect(usesText(reviewFix, { ...none, reads: ['build'] })).toBe('read by build');
  });
  it('bugfix: an agent parameter is the agent of the stage it works in, not "used by no block"', async () => {
    // The recorded copy predates `tester`; the shipped bugfix.tako has `tester: agent = qa-engineer`, the agent of qa.
    const copy = (await fixtureServer().createTemplate(TAKO, { name: 'bugfix', from: 'bugfix' })).graph as Graph;
    const asAgent = (b: Block): Block => b.kind === 'stage' && b.id === 'qa' ? { ...b, performer: { kind: 'parameter', name: 'tester', project: null } }
      : b.kind === 'loop' ? { ...b, children: b.children.map(asAgent) } : b;
    const graph: Graph = { ...copy, parameters: [...copy.parameters, { name: 'tester', kind: 'agent', default: 'qa-engineer', line: 4 }],
      blocks: copy.blocks.map(asAgent) };
    const said = say(graph);
    expect(said.get('builder')).toBe('agent of fix');
    expect(said.get('tester')).toBe('agent of qa');
    expect(said.get('ticket')).toMatch(/^read by /);
  });
  it('a test naming a parameter, and a run of one, count as using it', () => {
    const none = { reads: [], agentOf: [], commandOf: [], testedBy: [] };
    expect(usesText(reviewFix, { ...none, testedBy: ['qa'], commandOf: ['lint'] })).toBe('command of lint; tested by qa');
  });
});

describe('the first stage and removing', () => {
  it('a stage with no block before it reads task and context', () => {
    const empty = { ...reviewFix, blocks: [] };
    expect(newStageInputs(empty, {})).toEqual(['task', 'context']);
    expect(newStageInputs(reviewFix, { before: 'build' })).toEqual(['task', 'context']);
    expect(readsTask(reviewFix)).toBe(true);
    expect(readsTask({ ...reviewFix, blocks: [reviewFix.blocks[2]] })).toBe(false);
  });

  it('removing asks when the block has a task text, comments above it, or a test names it', () => {
    const text = 'pipeline review-fix(task: text) {\n  stage build: backend-engineer <- task\n  # QA reads the diff.\n  stage qa: qa-engineer <- build.diff, task\n  gate approve <- qa\n}\n';
    const [b0, q0, a0] = reviewFix.blocks;
    const f = file({ text, graph: { ...reviewFix, blocks: [b0, { ...q0, line: 4 }, { ...a0, line: 5 }] } });
    expect(removeWarning(f, 'build')).toBeNull();
    expect(removeWarning(f, 'qa')).toBe('Remove stage qa? Its task text and comments are deleted from the file.');
    const [build, qa, approve] = reviewFix.blocks;
    const withTask = { ...reviewFix, blocks: [{ ...build, task: 'Keep it small.' }, qa, approve] };
    expect(removeWarning(file({ text, graph: withTask }), 'build')).toBe('Remove stage build? Its task text and comments are deleted from the file.');
    const tested = { ...reviewFix, blocks: [build, qa, { ...approve, when: { block: 'build', not: false, value: 'ok' } }] };
    expect(removeWarning(file({ text, graph: tested }), 'build')).not.toBeNull();
  });
});

describe('the task parameter is E15\'s (the first text parameter without a default)', () => {
  const analysis: Graph = parseGraph({
    pipeline: 'analysis', file: '.tako/analysis.tako', line: 1,
    parameters: [
      { name: 'question', kind: 'text', default: null, line: 1 }, { name: 'context', kind: 'text', default: '', line: 1 },
      { name: 'architect', kind: 'agent', default: 'software-architect', line: 1 },
    ],
    blocks: [],
  });

  it('analysis: a first stage reads question and context; a pipeline that never reads question cannot run', async () => {
    expect(newStageInputs(analysis, {})).toEqual(['question', 'context']);
    const unread = { ...analysis, blocks: [{ ...reviewFix.blocks[2], inputs: [{ ref: 'context', result: null, maybe: false }] }] };
    expect(runBlocked(file({ graph: unread }), true, 'full')).toBe('No block reads question: click a card and tick question.');
  });

  it('a bugfix copy: a stage dropped before fix (inside the loop) reads ticket and context; with no block reading ticket, Run says so', async () => {
    const server = fixtureServer();
    const copy = await server.createTemplate(TAKO, { name: 'bugfix', from: 'bugfix' });
    const graph = copy.graph as Graph;
    expect(newStageInputs(graph, { before: 'fix' })).toEqual(['ticket', 'context']);
    expect(runBlocked(copy, true, 'full')).toBeNull();
    const cut = await server.editTemplate(TAKO, 'bugfix', {
      version: copy.version, ops: [{ op: 'disconnect', from: 'ticket', to: 'fix' }, { op: 'disconnect', from: 'ticket', to: 'qa' }],
    });
    expect(runBlocked({ ...copy, ...cut }, true, 'full')).toBe('No block reads ticket: click a card and tick ticket.');
  });
});

describe('removing also asks for', () => {
  const [b0, q0, a0] = reviewFix.blocks;
  const graph = { ...reviewFix, blocks: [b0, q0, { ...a0, line: 4 }] };
  const base = 'pipeline review-fix(task: text) {\n  stage build: backend-engineer <- task\n  stage qa: qa-engineer <- build.diff, task\n';

  it('a gate\'s message', () => {
    const g = { ...graph, blocks: [b0, q0, { ...a0, line: 4, message: 'Look at the diff.' }] };
    expect(removeWarning(file({ graph: g, text: `${base}  gate approve <- qa "Look at the diff."\n}\n` }), 'approve'))
      .toBe('Remove approval step approve? Its task text and comments are deleted from the file.');
  });

  it('a comment at the end of its line, but not a # inside a text', () => {
    expect(removeWarning(file({ graph, text: `${base}  gate approve <- qa  # you decide\n}\n` }), 'approve')).not.toBeNull();
    expect(removeWarning(file({ graph, text: `${base}  gate approve <- qa\n}\n` }), 'approve')).toBeNull();
    expect(removeWarning(file({ graph, text: 'pipeline review-fix(task: text) {\n  stage build: backend-engineer <- task\n  stage qa: x <- build "a # b"\n  gate approve <- qa\n}\n' }), 'qa'))
      .toBeNull();
  });
});

describe('pipeline names as typed', () => {
  it('become the name form, or say why not', async () => {
    const { slugName, nameProblem } = await import('./builderRules');
    expect(slugName('Review Fix')).toBe('review-fix');
    expect(slugName(' my_pipe.line ')).toBe('my-pipe-line');
    expect(slugName('Ärger & Co')).toBe('rger-co');
    expect(nameProblem('review-fix', 'Review Fix')).toBeNull();
    expect(nameProblem('', '')).toBe('Type a name.');
    expect(nameProblem('', '%%')).toBe('Use lowercase letters, digits and -.');
    expect(nameProblem('loop', 'Loop')).toBe('"loop" is a word of the language; pick another.');
    expect(nameProblem('9a', '9a')).toBe('Start with a letter.');
  });
});

describe('Builder v2 polish: a drop beside one card, the view after a panel, floating boxes, refusals, deleting a loop', () => {
  const rect = (x: number, y = 0, width = 260, height = 58) => ({ x, y, width, height });

  it('a drop right of a single card lands after it, also on its right half; before it only left of its middle', () => {
    const one = [reviewFix.blocks[0]];
    const rects = new Map([['build', rect(0)]]);
    expect(dropPlace(one, rects, { x: 320, y: 29 })).toEqual({ after: 'build' });
    expect(dropPlace(one, rects, { x: 200, y: 29 })).toEqual({ after: 'build' });
    expect(dropPlace(one, rects, { x: 600, y: -100 })).toEqual({ after: 'build' });
    expect(dropPlace(one, rects, { x: 100, y: 29 })).toEqual({ before: 'build' });
  });

  // The live repro (Chromium, 1600×1000): Inputs and one card fitted in a 1096 px canvas; an agent's panel narrows it
  // to 736 px and the card, at 558–818, was cut at 736: a drop on its visible part (left of its middle) landed before it.
  const drawing = { x: -284, y: -4, width: 548, height: 74 };
  const card = rect(0);
  const v = fitFor(drawing, 1096, 900) as { x: number; y: number; zoom: number };

  it('a panel opening refits the drawing: every card fully inside the narrower canvas', () => {
    expect(card.x * v.zoom + v.x + card.width * v.zoom).toBeGreaterThan(736); // cut before
    const next = keepInView(drawing, [card], null, v, 736, 900, true) as { x: number; y: number; zoom: number };
    expect(drawing.x * next.zoom + next.x).toBeGreaterThanOrEqual(24);
    expect((drawing.x + drawing.width) * next.zoom + next.x).toBeLessThanOrEqual(736 - 24);
    expect(next.zoom).toBeGreaterThanOrEqual(READABLE);
  });

  it('after the user zoomed or panned, the zoom stays and the view only pans the drawing back inside', () => {
    const zoomed = { x: v.x, y: v.y, zoom: 1 };
    const next = keepInView(drawing, [card], null, zoomed, 736, 900, false) as { x: number; y: number; zoom: number };
    expect(next.zoom).toBe(1);
    expect((drawing.x + drawing.width) + next.x).toBe(736 - 24);
    // Already inside: nothing moves.
    expect(keepInView(drawing, [card], null, next, 736, 900, false)).toBeNull();
  });

  // Three cards a row (rows wrap at the canvas without the panel), the panel open: too wide even at READABLE.
  const inputs = rect(-280, 0, 200, 80);
  const row = [rect(0), rect(300), rect(600), rect(0, 120)];
  const wide = around([inputs, ...row]);

  it('too wide even at READABLE: the zoom floor holds, the drawing shows its start, nothing cut at the left edge', () => {
    const next = keepInView(wide, [inputs, ...row], row[3], { x: 0, y: 0, zoom: 1 }, 736, 900, true) as { x: number; y: number; zoom: number };
    expect(next.zoom).toBe(READABLE);
    expect(inputs.x * next.zoom + next.x).toBe(24);
    expect(keepInView(wide, [], null, v, 0, 0, true)).toBeNull();
  });

  it('a selected card past the right edge is panned in; a card that pan cuts at the left edge is shown whole or not at all', () => {
    const next = keepInView(wide, [inputs, ...row], row[2], { x: 0, y: 0, zoom: 1 }, 736, 900, true) as { x: number; y: number; zoom: number };
    const left = (r: Rect) => r.x * next.zoom + next.x;
    const right = (r: Rect) => (r.x + r.width) * next.zoom + next.x;
    expect(right(row[2])).toBeLessThanOrEqual(736);
    expect(left(row[2])).toBeGreaterThanOrEqual(0);
    for (const r of [inputs, ...row]) expect(left(r) >= 0 || right(r) <= 0).toBe(true);
  });

  it('a selected loop past the right edge: the card before it is shown whole beside it, Inputs scroll away (the live lp case)', () => {
    const plan = rect(0);
    const loop = rect(300, 0, 500, 140);
    const cards = [inputs, plan, loop];
    const next = keepInView(around(cards), cards, loop, { x: 0, y: 0, zoom: 1 }, 736, 900, true) as { x: number; y: number; zoom: number };
    expect(plan.x * next.zoom + next.x).toBeGreaterThanOrEqual(24);
    expect((loop.x + loop.width) * next.zoom + next.x).toBeLessThanOrEqual(736);
    expect((inputs.x + inputs.width) * next.zoom + next.x).toBeLessThanOrEqual(0);
  });

  it('after selections, a card cut at the left edge is shown whole while the selected card stays in view', () => {
    // The user's view cuts build (x 0) at the left edge; qa is selected.
    const cut = { x: -100, y: 24, zoom: 1 };
    const next = keepInView(wide, [inputs, ...row], row[1], cut, 1096, 900, false) as { x: number; y: number; zoom: number };
    expect(row[0].x + next.x).toBe(24);
    expect(next.zoom).toBe(1);
  });

  const view = { width: 736, height: 900 };
  const size = { width: 300, height: 30 };

  it('the quick actions float above the card; a card in the top row gets them below, fully inside the canvas', () => {
    expect(floatPlace({ x: 200, y: 300, width: 260, height: 58 }, size, view, 'above')).toEqual({ x: 180, y: 262, side: 'above' });
    const top = floatPlace({ x: 200, y: 20, width: 260, height: 58 }, size, view, 'above');
    expect(top).toEqual({ x: 180, y: 86, side: 'below' });
  });

  it('never past an edge: a card at the right edge or half out of view keeps its bar inside the canvas', () => {
    expect(floatPlace({ x: 600, y: 300, width: 260, height: 58 }, size, view, 'above').x).toBe(736 - 300 - 8);
    expect(floatPlace({ x: -200, y: 300, width: 260, height: 58 }, size, view, 'above').x).toBe(8);
    expect(floatPlace({ x: 200, y: -100, width: 260, height: 58 }, size, view, 'above').y).toBe(8);
    // Wider than the canvas: from its left edge.
    expect(floatPlace({ x: 200, y: 300, width: 260, height: 58 }, { width: 900, height: 30 }, view, 'above').x).toBe(8);
  });

  it('a refusal floats below the card, above it when the card is at the bottom', () => {
    expect(floatPlace({ x: 200, y: 300, width: 260, height: 58 }, size, view, 'below')).toEqual({ x: 180, y: 366, side: 'below' });
    expect(floatPlace({ x: 200, y: 850, width: 260, height: 40 }, size, view, 'below').side).toBe('above');
  });

  it('the boxes around several cards', () => {
    expect(around([rect(0, 10), rect(300, 0)])).toEqual({ x: 0, y: 0, width: 560, height: 68 });
  });

  it('a refusal on the canvas drops the server\'s "Op N: "', () => {
    expect(refusalText('Op 1: "qa" gets "build", so it must stay after "build".')).toBe('"qa" gets "build", so it must stay after "build".');
    expect(refusalText('Op 12: there is no block "a".')).toBe('there is no block "a".');
    expect(refusalText('The file changed on disk.')).toBe('The file changed on disk.');
  });

  it('deleting a loop always asks, naming how many steps go (nested ones counted)', async () => {
    const bugfix = recorded('bugfix-tkt-1234').graph;
    const loop = bugfix.blocks[0];
    expect(stepCount(loop)).toBe(3);
    const f = file({ graph: bugfix, text: '' });
    expect(removeWarning(f, 'loop:1')).toMatch(/^Delete the loop and its 3 steps\?/);
    const one = { ...bugfix, blocks: [{ ...loop, children: [reviewFix.blocks[0]] } as Block] };
    expect(removeWarning(file({ graph: one, text: '' }), 'loop:1')).toBe('Delete the loop and its 1 step?');
  });
});

describe('agents of other projects (api.md §19.9)', () => {
  it('agentProject names the handle before the slash; a home agent or a parameter has none', () => {
    expect(agentProject('shop-web/frontend-engineer')).toBe('shop-web');
    expect(agentProject('claude')).toBeNull();
  });

  it('opsProjects lists each other project add-stage and set-agent bring in, once', () => {
    expect(opsProjects([
      { op: 'add-stage', name: 'a', agent: 'shop-web/x' },
      { op: 'set-agent', block: 'b', agent: 'shop-web/y' },
      { op: 'set-agent', block: 'c', agent: 'claude' },
      { op: 'remove', block: 'd' },
    ])).toEqual(['shop-web']);
  });
});
