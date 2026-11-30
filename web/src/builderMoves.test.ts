// Builder v2's pure rules (api.md §21.6): move earlier and later, the drop line, Repeat until's defaults, duplicate names,
// finding a renumbered loop again.
import { describe, expect, it } from 'vitest';
import type { Block, Graph } from './contract';
import { recorded } from './fixtures.test-util';
import {
  anchorOf, dropLine, dropPlace, duplicateName, feedbackStage, findAnchor, firstValue, repeatChoices, repeatOps, samePlace, stepOp, wrapRange,
} from './builderRules';
import { findBlock } from './graph';

// bugfix: loop:1 until qa is clean { fix review qa } approve explain
const bugfix: Graph = recorded('bugfix-tkt-1234').graph;
const rect = (x: number, y = 0, width = 260, height = 80) => ({ x, y, width, height });
const rects = new Map([
  ['loop:1', rect(0, 0, 900, 140)], ['fix', rect(20, 40)], ['review', rect(320, 40)], ['qa', rect(620, 40)],
  ['approve', rect(1000)], ['explain', rect(1300)],
]);
const verdicts = (b: Block) => (b.kind === 'stage' && b.performer.name === 'qa-engineer' ? ['clean', 'blocking'] : []);

describe('move earlier, move later (api.md §21.6)', () => {
  it('one step among its siblings; a loop is passed over whole, named by its id', () => {
    expect(stepOp(bugfix, 'review', -1)).toEqual({ op: 'move', block: 'review', before: 'fix' });
    expect(stepOp(bugfix, 'review', 1)).toEqual({ op: 'move', block: 'review', after: 'qa' });
    expect(stepOp(bugfix, 'approve', -1)).toEqual({ op: 'move', block: 'approve', before: 'loop:1' });
    expect(stepOp(bugfix, 'loop:1', 1)).toEqual({ op: 'move', block: 'loop:1', after: 'approve' });
  });
  it('at a loop\'s edge it steps out of the loop; at the pipeline\'s edge it is off', () => {
    expect(stepOp(bugfix, 'fix', -1)).toEqual({ op: 'move', block: 'fix', before: 'loop:1' });
    expect(stepOp(bugfix, 'qa', 1)).toEqual({ op: 'move', block: 'qa', after: 'loop:1' });
    expect(stepOp(bugfix, 'loop:1', -1)).toBeNull();
    expect(stepOp(bugfix, 'explain', 1)).toBeNull();
  });
});

describe('drag: where it lands and the drop line', () => {
  it('the dragged card and its insides are left out; a drop where it already is sends nothing', () => {
    expect(dropPlace(bugfix.blocks, rects, { x: 560, y: 70 }, 'review')).toEqual({ before: 'qa' });
    expect(samePlace(bugfix, 'review', { before: 'qa' })).toBe(true);
    expect(samePlace(bugfix, 'review', { after: 'fix' })).toBe(true);
    expect(samePlace(bugfix, 'review', { after: 'qa' })).toBe(false);
    // A loop dragged: never into itself, so a drop over its own children lands next to the nearest other block.
    expect(dropPlace(bugfix.blocks, rects, { x: 400, y: 70 }, 'loop:1')).toEqual({ before: 'approve' });
    expect(samePlace(bugfix, 'loop:1', { before: 'approve' })).toBe(true);
    expect(dropPlace(bugfix.blocks, rects, { x: 1500, y: 40 }, 'loop:1')).toEqual({ after: 'explain' });
    expect(samePlace(bugfix, 'explain', {})).toBe(true);
  });
  it('the line stands in the gap before or after the block named; at the end for {}', () => {
    expect(dropLine(bugfix, rects, { before: 'qa' })).toEqual({ x: 620 - 20 - 2, y: 40, width: 4, height: 80 });
    expect(dropLine(bugfix, rects, { after: 'loop:1' })).toEqual({ x: 900 + 20 - 2, y: 0, width: 4, height: 140 });
    expect(dropLine(bugfix, rects, {})).toEqual({ x: 1560 + 20 - 2, y: 0, width: 4, height: 80 });
  });
});

describe('Repeat until… (api.md §21.6)', () => {
  it('several cards at one level wrap everything from the first to the last; not at one level, the bar says so', () => {
    expect(wrapRange(bugfix, ['explain', 'loop:1'])).toEqual({ blocks: ['loop:1', 'approve', 'explain'] });
    expect(wrapRange(bugfix, ['fix', 'qa'])).toEqual({ blocks: ['fix', 'review', 'qa'] });
    expect(wrapRange(bugfix, ['qa', 'approve'])).toEqual({ problem: 'Pick cards at one level' });
  });
  it('tests the last stage, gate or run of the selection: its first declared verdict, a gate approved, else pass', () => {
    const choices = repeatChoices(bugfix, ['fix', 'review', 'qa'], verdicts);
    expect(choices).toEqual([{ id: 'fix', values: null }, { id: 'review', values: null }, { id: 'qa', values: ['clean', 'blocking'] }]);
    expect(firstValue(choices[2])).toBe('clean');
    expect(firstValue(choices[0])).toBe('pass');
    const withGate = repeatChoices(bugfix, ['approve'], verdicts);
    expect(withGate).toEqual([{ id: 'approve', values: ['approved', 'rejected'] }]);
    expect(firstValue(withGate[0])).toBe('approved');
  });
  it('hands the tested result to the loop\'s first stage when it comes before; one op more', () => {
    expect(feedbackStage(bugfix, ['approve', 'explain'], 'explain')).toBeNull(); // the first stage is the tested one
    expect(feedbackStage(bugfix, ['fix', 'review', 'qa'], 'qa')).toBe('fix');
    expect(feedbackStage(bugfix, ['fix', 'review', 'qa'], 'fix')).toBeNull();
    expect(repeatOps(['fix', 'qa'], { block: 'qa', not: false, value: 'clean' }, 3, 'fix')).toEqual([
      { op: 'wrap-loop', blocks: ['fix', 'qa'], until: { block: 'qa', not: false, value: 'clean' }, max: 3 },
      { op: 'connect', from: 'qa', to: 'fix', feedback: true },
    ]);
  });
});

describe('names and finding a loop again', () => {
  it('a duplicate is named free from the original without its -N', () => {
    expect(duplicateName('qa', bugfix)).toBe('qa-2');
    const g: Graph = { ...bugfix, blocks: [...bugfix.blocks, { ...(findBlock(bugfix.blocks, 'explain') as Block), id: 'qa-2', name: 'qa-2' }] };
    expect(duplicateName('qa-2', g)).toBe('qa-3');
  });
  it('a loop is found again by its first named block, whatever its id became', () => {
    const loop = findBlock(bugfix.blocks, 'loop:1') as Block;
    expect(anchorOf(loop)).toEqual({ leaf: 'fix', up: 1 });
    expect(findAnchor(bugfix, { leaf: 'fix', up: 1 })).toBe('loop:1');
    expect(findAnchor(bugfix, { leaf: 'approve', up: 0 })).toBe('approve');
    expect(findAnchor(bugfix, { leaf: 'gone', up: 0 })).toBeNull();
  });
});
