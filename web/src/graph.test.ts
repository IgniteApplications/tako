import { describe, expect, it } from 'vitest';
import { findBlock, liveReopens, gateInputs, latestFinishedExec, lineFile, loopsAround, rejectRetries, unfinishedExec } from './graph';
import { parseGraph } from './parse';
import { recorded } from './fixtures.test-util';

const bugfix = recorded('bugfix-tkt-1234');
const gate = (id: string, refs: [string, 'diff' | null][]) => ({
  id, kind: 'gate', name: id.split('/').pop(), line: 3, optional: false, message: null, when: null,
  inputs: refs.map(([ref, result]) => ({ ref, result, maybe: false })),
});
const stage = (id: string) => ({
  id, kind: 'stage', name: id, line: 2, optional: false, interactive: false,
  performer: { kind: 'agent', name: 'x', project: null }, inputs: [], task: null, when: null,
});
const withUse = parseGraph({
  pipeline: 'p', file: '.tako/runs/r/run.tako', line: 1, parameters: [],
  blocks: [
    stage('build'),
    { id: 'fix', kind: 'use', name: 'fix', line: 5, optional: false, pipeline: 'review', file: 'pipelines/review.tako',
      inputs: [], when: null, children: [stage('fix/review'), gate('fix/ok', [['review', 'diff'], ['build', 'diff']])] },
  ],
});

describe('graph lookups', () => {
  it('a block inside a use has its line in the use file', () => {
    expect(lineFile(withUse, 'build')).toBe('.tako/runs/r/run.tako');
    expect(lineFile(withUse, 'fix')).toBe('.tako/runs/r/run.tako');
    expect(lineFile(withUse, 'fix/review')).toBe('pipelines/review.tako');
  });

  it('a gate shows every input that names a block: diffs and outputs; inside a use its refs get the use prefix', () => {
    const approve = findBlock(bugfix.graph.blocks, 'approve');
    expect(approve?.kind === 'gate' && gateInputs(bugfix.graph, approve)).toEqual([
      { block: 'fix', kind: 'diff' }, { block: 'qa', kind: 'output' },
    ]);
    const ok = findBlock(withUse.blocks, 'fix/ok');
    expect(ok?.kind === 'gate' && gateInputs(withUse, ok)).toEqual([
      { block: 'fix/review', kind: 'diff' }, { block: 'build', kind: 'diff' },
    ]);
  });

  it('a rejected gate is retried only by a loop around it that tests it (runner.md R1)', () => {
    expect(rejectRetries(bugfix.graph, 'approve')).toBe(false);
    const looped = parseGraph({
      pipeline: 'p', file: 'run.tako', line: 1, parameters: [],
      blocks: [
        { id: 'loop:1', kind: 'loop', name: null, line: 2, optional: false, until: { block: 'ok', not: false, value: 'approved' }, max: 3,
          children: [stage('spec'), gate('ok', [['spec', null]])] },
        { id: 'loop:2', kind: 'loop', name: null, line: 6, optional: false, until: { block: 'spec2', not: false, value: 'clean' }, max: 3,
          children: [stage('spec2'), gate('ok2', [['spec2', null]])] },
      ],
    });
    expect(rejectRetries(looped, 'ok')).toBe(true);
    expect(rejectRetries(looped, 'ok2')).toBe(false);
  });

  it('the latest finished execution', () => {
    expect(latestFinishedExec('fix', bugfix.events)).toBe(2);
    expect(latestFinishedExec('approve', bugfix.events)).toBeNull();
  });

  it('the loops around a block, none outside one', () => {
    expect(loopsAround(bugfix.graph, 'qa')).toEqual(['loop:1']);
    expect(loopsAround(bugfix.graph, 'approve')).toEqual([]);
    expect(loopsAround(withUse, 'fix/review')).toEqual([]);
  });
});

describe('unfinishedExec', () => {
  it('names the execution at work, and none once it finished', () => {
    const { events } = bugfix;
    expect(unfinishedExec('fix', events.filter((e) => e.seq <= 13))).toBe(2);
    expect(unfinishedExec('fix', events.filter((e) => e.seq <= 15))).toBe(2);
    expect(liveReopens('fix', 2, events.filter((e) => e.seq <= 15))).toBe(1); // block-continued; a failure is no turn end
    expect(liveReopens('fix', 2, events.filter((e) => e.seq <= 16))).toBe(2); // and its block-finished
    expect(unfinishedExec('fix', events)).toBeNull();
    expect(unfinishedExec('explain', events)).toBeNull();
  });
});
