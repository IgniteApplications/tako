import { describe, expect, it } from 'vitest';
import { BLOCK_H, BLOCK_W, ROW_W, layout, rowWidthFor } from './layout';
import { parseGraph } from './parse';
import { recorded } from './fixtures.test-util';

describe('layout', () => {
  it('draws the bugfix loop as a container holding fix, review and qa in a row, then approve and explain to its right', () => {
    const { nodes, edges } = layout(recorded('bugfix-tkt-1234').graph);
    expect(nodes.map((n) => [n.id, n.parentId])).toEqual([
      ['loop:1', undefined], ['fix', 'loop:1'], ['review', 'loop:1'], ['qa', 'loop:1'],
      ['approve', undefined], ['explain', undefined],
    ]);
    const [loop, fix, review, , approve, explain] = nodes;
    expect(review.x).toBeGreaterThanOrEqual(fix.x + BLOCK_W);
    expect(review.y).toBe(fix.y);
    expect(loop.width).toBeGreaterThan(3 * BLOCK_W);
    expect(loop.height).toBeLessThan(2 * BLOCK_H);
    // The gate sits inline: in the same row, centred on it, so the edges run straight.
    expect(approve.x).toBeGreaterThanOrEqual(loop.x + loop.width);
    expect(explain.x).toBeGreaterThanOrEqual(approve.x + approve.width);
    expect(approve.y + approve.height / 2).toBe(loop.y + loop.height / 2);
    expect(edges.map((e) => e.id)).toEqual(['fix->review', 'review->qa', 'loop:1->approve', 'approve->explain']);
  });

  it('stacks the children of a parallel in one column, without edges between them', () => {
    const stage = (id: string, line: number) => ({
      id, kind: 'stage', name: id, line, optional: false, interactive: false,
      performer: { kind: 'agent', name: 'qa-engineer', project: null }, inputs: [], task: null, when: null,
    });
    const graph = parseGraph({
      pipeline: 'p', file: 'run.tako', line: 1, parameters: [],
      blocks: [{ id: 'parallel:1', kind: 'parallel', name: null, line: 2, optional: false, children: [stage('a', 3), stage('b', 4)] }],
    });
    const { nodes, edges } = layout(graph);
    const [group, a, b] = nodes;
    expect(a.x).toBe(b.x);
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
    expect(group.height).toBeGreaterThan(b.y + b.height - 1);
    expect(edges).toEqual([]);
  });

  it('nests a parallel and a loop inside a loop, and a use with prefixed ids, each inside its parent', () => {
    const stage = (id: string) => ({
      id, kind: 'stage', name: id, line: 1, optional: false, interactive: false,
      performer: { kind: 'agent', name: 'x', project: null }, inputs: [], task: null, when: null,
    });
    const until = { block: 'a', not: false, value: 'clean' };
    const graph = parseGraph({
      pipeline: 'p', file: 'run.tako', line: 1, parameters: [],
      blocks: [
        { id: 'loop:1', kind: 'loop', name: null, line: 2, optional: false, until, max: 3, children: [
          stage('a'),
          { id: 'parallel:1', kind: 'parallel', name: null, line: 4, optional: false, children: [stage('b'), stage('c')] },
          { id: 'loop:2', kind: 'loop', name: null, line: 7, optional: false, until, max: 2, children: [stage('d'), stage('e')] },
        ] },
        { id: 'fix', kind: 'use', name: 'fix', line: 10, optional: false, pipeline: 'review', file: 'review.tako', inputs: [], when: null,
          children: [stage('fix/review'), stage('fix/qa')] },
      ],
    });
    const { nodes, edges } = layout(graph);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    expect(nodes.map((n) => [n.id, n.parentId])).toEqual([
      ['loop:1', undefined], ['a', 'loop:1'], ['parallel:1', 'loop:1'], ['b', 'parallel:1'], ['c', 'parallel:1'],
      ['loop:2', 'loop:1'], ['d', 'loop:2'], ['e', 'loop:2'], ['fix', undefined], ['fix/review', 'fix'], ['fix/qa', 'fix'],
    ]);
    // Every child lies inside its parent (child positions are relative to the parent).
    for (const n of nodes) {
      if (!n.parentId) continue;
      const p = byId.get(n.parentId)!;
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.y).toBeGreaterThanOrEqual(0);
      expect(n.x + n.width).toBeLessThanOrEqual(p.width);
      expect(n.y + n.height).toBeLessThanOrEqual(p.height);
    }
    // Siblings in a row do not overlap.
    expect(byId.get('loop:2')!.x).toBeGreaterThanOrEqual(byId.get('parallel:1')!.x + byId.get('parallel:1')!.width);
    // loop:1 and fix together are wider than a row: fix starts the next one.
    expect(byId.get('fix')!).toMatchObject({ x: 0 });
    expect(byId.get('fix')!.y).toBeGreaterThan(byId.get('loop:1')!.height);
    expect(edges.find((e) => e.id === 'loop:1->fix')!.wrapY).toBeDefined();
    expect(edges.map((e) => e.id)).toEqual(['d->e', 'a->parallel:1', 'parallel:1->loop:2', 'fix/review->fix/qa', 'loop:1->fix']);
  });

  it('wraps a long pipeline into rows of at most five cards, each row read left to right', () => {
    const stage = (i: number) => ({
      id: `s${i}`, kind: 'stage', name: `s${i}`, line: i, optional: false, interactive: false,
      performer: { kind: 'agent', name: 'x', project: null }, inputs: [], task: null, when: null,
    });
    const graph = parseGraph({
      pipeline: 'imported', file: 'run.tako', line: 1, parameters: [],
      blocks: Array.from({ length: 41 }, (_, i) => stage(i + 1)),
    });
    const { nodes, edges } = layout(graph);
    const rows = [...new Set(nodes.map((n) => n.y))];
    expect(rows).toHaveLength(9);
    for (const y of rows) {
      const row = nodes.filter((n) => n.y === y);
      expect(row.length).toBeLessThanOrEqual(5);
      expect(Math.max(...row.map((n) => n.x + n.width))).toBeLessThanOrEqual(ROW_W);
    }
    expect(nodes[5]).toMatchObject({ id: 's6', x: 0 });
    expect(nodes[5].y).toBeGreaterThan(nodes[4].y + BLOCK_H);
    // One edge per step, in order; the one into a new row runs back through the gap above it.
    expect(edges).toHaveLength(40);
    const wrap = edges.find((e) => e.id === 's5->s6')!;
    expect(wrap.wrapY).toBeGreaterThan(nodes[4].y + nodes[4].height);
    expect(wrap.wrapY).toBeLessThan(nodes[5].y);
    expect(edges.filter((e) => e.wrapY !== undefined)).toHaveLength(8);
  });

  it('wraps sooner on a narrow canvas: beside an open panel, the bugfix gate moves under its loop', () => {
    const graph = recorded('bugfix-tkt-1234').graph;
    expect(rowWidthFor(0, 0.5)).toBe(ROW_W);
    expect(rowWidthFor(2000, 0.5)).toBe(ROW_W);
    expect(rowWidthFor(100, 0.5)).toBe(BLOCK_W);
    const wide = layout(graph, undefined, rowWidthFor(1200, 0.5));
    const narrow = layout(graph, undefined, rowWidthFor(550, 0.5));
    const at = (l: typeof wide, id: string) => l.nodes.find((n) => n.id === id)!;
    expect(at(wide, 'approve').x).toBeGreaterThan(0);
    expect(at(narrow, 'approve')).toMatchObject({ x: 0 });
    expect(at(narrow, 'approve').y).toBeGreaterThan(at(narrow, 'loop:1').height);
    expect(narrow.edges.find((e) => e.id === 'loop:1->approve')!.wrapY).toBeDefined();
  });
});
