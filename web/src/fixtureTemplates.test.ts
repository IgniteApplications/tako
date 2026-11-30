// The recorded server's E25 to E28 (api.md §13): the dev mode builds against it, so it answers as the contract says.
import { describe, expect, it } from 'vitest';
import { Refused, RefusedOp, Stale } from './data';
import { fixtureServer } from './fixtureSource';
import type { Block } from './contract';
import { removeOps } from './builderRules';

const TAKO = '-Users-you-dev-Tako';
const ids = (blocks: readonly Block[] | undefined): string[] =>
  (blocks ?? []).flatMap((b) => (b.kind === 'loop' || b.kind === 'parallel' ? [`${b.id}[${ids(b.children).join(' ')}]`] : [b.id]));
const refused = async (p: Promise<unknown>) => p.then(() => null, (err: unknown) => err);

describe('E25 agents', () => {
  it('lists claude first, every agent with its details, one it cannot read with its problem', async () => {
    const agents = await fixtureServer().agents(TAKO);
    expect(agents.agents[0]).toMatchObject({ name: 'claude', source: 'builtin', tools: null });
    expect(agents.agents.find((a) => a.name === 'code-reviewer')).toMatchObject({ model: 'sonnet', verdicts: ['clean', 'blocking'] });
    expect(agents.agents.find((a) => a.name === 'old-helper')?.problem).toBe('The frontmatter has no closing ---.');
  });
});

describe('E26 new template', () => {
  it('writes the canonical new file with task and context; the name is then taken', async () => {
    const server = fixtureServer();
    const made = await server.createTemplate(TAKO, { name: 'tidy', purpose: 'clean up.' });
    expect(made).toMatchObject({ name: 'tidy', file: '.tako/tidy.tako', source: 'repository', editable: true, problems: [] });
    expect(made.text).toBe('# tidy: clean up.\n\npipeline tidy(task: text, context: text = "") {\n}\n');
    expect((await server.templates(TAKO, 'full')).templates.some((t) => t.name === 'tidy')).toBe(true);
    const again = await refused(server.createTemplate(TAKO, { name: 'tidy' }));
    expect(again).toBeInstanceOf(Refused);
    expect((again as Refused).status).toBe(409);
  });

  it('copies a shipped template under its own name; the copy wins the lookup', async () => {
    const server = fixtureServer();
    const shipped = await server.template(TAKO, 'bugfix');
    expect(shipped).toMatchObject({ source: 'shipped', editable: false });
    expect(shipped.text).toContain('pipeline bugfix(');
    expect((await refused(server.createTemplate(TAKO, { name: 'bugfix' })) as Refused).message)
      .toBe('There is already a template "bugfix" (shipped). Pick another name, or copy it with from: "bugfix".');

    const copy = await server.createTemplate(TAKO, { name: 'bugfix', from: 'bugfix' });
    expect(copy).toMatchObject({ source: 'repository', editable: true, file: '.tako/bugfix.tako' });
    expect(ids(copy.graph?.blocks)).toEqual(ids(shipped.graph?.blocks));
    expect((await server.templates(TAKO, 'full')).templates.find((t) => t.name === 'bugfix')?.source).toBe('repository');
  });
});

describe('E28 edits', () => {
  const start = async () => {
    const server = fixtureServer();
    const file = await server.createTemplate(TAKO, { name: 'tidy' });
    const edit = async (ops: Parameters<typeof server.editTemplate>[2]['ops'], version?: string) =>
      server.editTemplate(TAKO, 'tidy', { version: version ?? (await server.template(TAKO, 'tidy')).version, ops });
    return { server, file, edit };
  };

  it('adds stages and a gate as the text says, and a new version each time', async () => {
    const { file, edit } = await start();
    const now = await edit([
      { op: 'add-stage', name: 'build', agent: 'backend-engineer', inputs: ['task', 'context'] },
      { op: 'add-stage', name: 'qa', agent: 'qa-engineer', inputs: ['build.diff', 'task'] },
      { op: 'add-gate', name: 'approve', inputs: ['build.diff', 'qa'] },
    ], file.version);
    expect(now.version).not.toBe(file.version);
    expect(now.text).toBe('pipeline tidy(task: text, context: text = "") {\n  stage build: backend-engineer <- task, context\n'
      + '  stage qa: qa-engineer <- build.diff, task\n  gate approve <- build.diff, qa\n}\n');
    expect(now.problems).toEqual([]);
  });

  it('a drop before a card inserts there; connecting to an earlier block moves the taker down after its source', async () => {
    const { edit } = await start();
    await edit([{ op: 'add-stage', name: 'qa', agent: 'qa-engineer' }, { op: 'add-gate', name: 'approve', inputs: ['qa'] }]);
    const inserted = await edit([{ op: 'add-stage', name: 'build', agent: 'backend-engineer', before: 'qa' }]);
    expect(ids(inserted.graph?.blocks)).toEqual(['build', 'qa', 'approve']);
    // qa <- approve? No: approve depends on qa, so that is a cycle (400). build <- qa moves build (and nothing else) down.
    const moved = await edit([{ op: 'connect', from: 'qa', to: 'build' }]);
    expect(ids(moved.graph?.blocks)).toEqual(['qa', 'build', 'approve']);
    const cycle = await refused(edit([{ op: 'connect', from: 'approve', to: 'qa' }]));
    expect(cycle).toBeInstanceOf(RefusedOp);
    expect((cycle as RefusedOp).op).toBe(1);
  });

  it('remove takes every input naming the block; rename follows; disconnect and set-agent change one block', async () => {
    const { edit } = await start();
    await edit([
      { op: 'add-stage', name: 'build', agent: 'backend-engineer', inputs: ['task'] },
      { op: 'add-stage', name: 'qa', agent: 'qa-engineer', inputs: ['build.diff', 'task'] },
      { op: 'add-gate', name: 'approve', inputs: ['build', 'qa'] },
    ]);
    const renamed = await edit([{ op: 'rename', block: 'build', name: 'fix' }]);
    expect(renamed.text).toContain('stage qa: qa-engineer <- fix.diff, task');
    expect(renamed.text).toContain('gate approve <- fix, qa');
    const cut = await edit([{ op: 'disconnect', from: 'task', to: 'qa' }, { op: 'set-agent', block: 'qa', agent: 'code-reviewer' }]);
    expect(cut.text).toContain('stage qa: code-reviewer <- fix.diff\n');
    const gone = await edit([{ op: 'remove', block: 'fix' }]);
    expect(gone.text).toBe('pipeline tidy(task: text, context: text = "") {\n  stage qa: code-reviewer\n  gate approve <- qa\n}\n');
  });

  it('refuses a bad op with its index and writes nothing', async () => {
    const { server, edit } = await start();
    const before = await server.template(TAKO, 'tidy');
    const err = await refused(edit([{ op: 'add-gate', name: 'ok' }, { op: 'connect', from: 'bild', to: 'ok' }]));
    expect(err).toBeInstanceOf(RefusedOp);
    expect((err as RefusedOp).message).toBe('Op 2: there is no block or parameter "bild".');
    expect((await server.template(TAKO, 'tidy')).version).toBe(before.version);
  });

  it('a file changed on disk is 409 with the file as it is now', async () => {
    const server = fixtureServer();
    const file = await server.template(TAKO, 'review-fix');
    expect(file.problems.map((p) => p.check)).toEqual(['C10']);
    // Another tab (or an editor) wrote the file meanwhile: the old version no longer matches.
    await server.editTemplate(TAKO, 'review-fix', { version: file.version, ops: [{ op: 'set-agent', block: 'qa', agent: 'qa-engineer' }] });
    const stale = await refused(server.editTemplate(TAKO, 'review-fix', { version: file.version, ops: [{ op: 'remove', block: 'qa' }] }));
    expect(stale).toBeInstanceOf(Stale);
    expect((stale as Stale).now.problems).toEqual([]);
    expect((stale as Stale).now.text).toContain('stage qa: qa-engineer');
  });

  it('a shipped template is not editable until copied', async () => {
    const server = fixtureServer();
    const file = await server.template(TAKO, 'quick');
    const err = await refused(server.editTemplate(TAKO, 'quick', { version: file.version, ops: [{ op: 'remove', block: 'verify' }] }));
    expect((err as Refused).status).toBe(409);
    expect(err).not.toBeInstanceOf(Stale);
  });
});

describe('E11 on a built template', () => {
  it('refuses a template with no blocks, and one with problems', async () => {
    const server = fixtureServer();
    await server.createTemplate(TAKO, { name: 'tidy' });
    expect((await refused(server.createRun(TAKO, { template: 'tidy', parameters: { task: 'x' }, skipped: [], framework: 'full' })) as Refused).message)
      .toBe('The template "tidy" has no blocks yet.');
    expect((await refused(server.createRun(TAKO, { template: 'review-fix', parameters: { task: 'x' }, skipped: [], framework: 'full' })) as Refused).message)
      .toContain('there is no agent "qa-tester"');
  });
});

describe('E30 text and E28 set-text (api.md §16)', () => {
  it('set-text sets a stage\'s task, a gate\'s message; blank removes it; a use and a parameter run are refused', async () => {
    const server = fixtureServer();
    const f = await server.template(TAKO, 'review-fix');
    const a = await server.editTemplate(TAKO, 'review-fix', { version: f.version, ops: [
      { op: 'set-text', block: 'build', text: 'Fix it.\nKeep the "Run" button.' },
      { op: 'set-text', block: 'approve', text: 'Look at it.' },
    ] });
    expect(a.text).toContain('stage build: backend-engineer <- task, context "Fix it.\\nKeep the \\"Run\\" button."');
    expect(a.text).toContain('gate approve <- build.diff, qa "Look at it."');
    const b = await server.editTemplate(TAKO, 'review-fix', { version: a.version, ops: [{ op: 'set-text', block: 'build', text: '  ' }] });
    expect(b.text).toContain('stage build: backend-engineer <- task, context\n');
    expect((await refused(server.editTemplate(TAKO, 'review-fix', { version: b.version, ops: [{ op: 'set-text', block: 'loop:1', text: 'x' }] })))).toBeInstanceOf(RefusedOp);
  });

  it('saves a text as sent, also one that does not parse; that one has graph null, its problem, and is listed with it', async () => {
    const server = fixtureServer();
    const f = await server.template(TAKO, 'review-fix');
    const kept = await server.saveText(TAKO, 'review-fix', { version: f.version, text: f.text.replace('# QA reads', '# Then QA reads') });
    expect(kept).toMatchObject({ editable: true, problems: f.problems });
    expect(kept.graph?.blocks.map((b) => b.id)).toEqual(['build', 'qa', 'approve']);
    expect(kept.text).toContain('# Then QA reads');

    const broken = await server.saveText(TAKO, 'review-fix', { version: kept.version, text: kept.text.replace('<- build.diff, qa', '<- build.diff, qa "Look') });
    expect(broken.graph).toBeNull();
    expect(broken.editable).toBe(true);
    expect(broken.problems).toEqual([{ check: 'parse', file: '.tako/review-fix.tako', line: 7, block: null, message: 'line 7: this text has no closing quote.' }]);
    const listed = (await server.templates(TAKO, 'full')).templates.find((t) => t.name === 'review-fix');
    expect(listed).toMatchObject({ problem: 'line 7: this text has no closing quote.', parameters: [], task: null, context: null });
    // Ops need a parse; E11 refuses it.
    expect((await refused(server.editTemplate(TAKO, 'review-fix', { version: broken.version, ops: [{ op: 'add-gate', name: 'g' }] })) as Refused).message)
      .toBe('The file .tako/review-fix.tako does not parse — fix it in Text first.');
    expect((await refused(server.createRun(TAKO, { template: 'review-fix', parameters: { task: 'x' }, skipped: [] })) as Refused).message)
      .toBe('The template "review-fix" does not parse (line 7) — fix it in the builder\'s Text.');
  });

  it('a stale version is 409 with the file as it is now; a shipped template is copied first', async () => {
    const server = fixtureServer();
    const f = await server.template(TAKO, 'review-fix');
    await server.saveText(TAKO, 'review-fix', { version: f.version, text: `${f.text}# by hand\n` });
    const stale = await refused(server.saveText(TAKO, 'review-fix', { version: f.version, text: 'mine' }));
    expect(stale).toBeInstanceOf(Stale);
    expect((stale as Stale).now.text).toBe(`${f.text}# by hand\n`);
    expect((await refused(server.saveText(TAKO, 'bugfix', { version: 'x', text: 'y' })) as Refused).status).toBe(409);
  });
});

describe('E28 Builder v2 ops (api.md §21)', () => {
  /** The review-fix file of api.md §21.4, built in a new template. */
  const start = async () => {
    const server = fixtureServer();
    await server.createTemplate(TAKO, { name: 'tidy' });
    const edit = async (ops: Parameters<typeof server.editTemplate>[2]['ops']) =>
      server.editTemplate(TAKO, 'tidy', { version: (await server.template(TAKO, 'tidy')).version, ops });
    const base = await edit([
      { op: 'add-stage', name: 'build', agent: 'backend-engineer', inputs: ['task', 'context'] },
      { op: 'add-stage', name: 'qa', agent: 'qa-engineer', inputs: ['build.diff', 'task'] },
      { op: 'add-stage', name: 'review', agent: 'code-reviewer', inputs: ['build.diff'] },
      { op: 'add-gate', name: 'approve', inputs: ['build.diff', 'qa'] },
    ]);
    /** The op is refused with `message`, and the file is as it was. */
    const refuses = async (ops: Parameters<typeof edit>[0], message: string) => {
      const before = await server.template(TAKO, 'tidy');
      const err = await refused(edit(ops));
      expect(err).toBeInstanceOf(RefusedOp);
      expect((err as RefusedOp).message).toBe(message);
      expect((await server.template(TAKO, 'tidy')).version).toBe(before.version);
    };
    return { server, edit, base, refuses };
  };
  const HEAD = 'pipeline tidy(task: text, context: text = "") {\n';

  it('a loop named where only a stage, gate, run or use may be: refused in the user\'s words, as the server says it', async () => {
    const { edit, refuses } = await start();
    await edit([{ op: 'wrap-loop', blocks: ['build', 'qa'], until: { block: 'qa', not: false, value: 'pass' }, max: 3 }]);
    const loop = 'the loop "until qa is pass" (line 2) — only a stage, gate, run or use can be named here.';
    await refuses([{ op: 'set-text', block: 'loop:1', text: 'x' }], `Op 1: ${loop}`);
    await refuses([{ op: 'rename', block: 'loop:1', name: 'again' }], `Op 1: ${loop}`);
    await refuses([{ op: 'rename', block: 'fix/review', name: 'again' }], 'Op 1: "fix/review" is inside a use — edit the pipeline it uses.');
  });

  it('two loops removed in one call: removeOps names the later first, so a renumbered id never misses (api.md §21.1)', async () => {
    const { edit, server, refuses } = await start();
    const two = await edit([
      { op: 'wrap-loop', blocks: ['build'], until: { block: 'build', not: false, value: 'pass' }, max: 3 },
      { op: 'wrap-loop', blocks: ['review'], until: { block: 'review', not: false, value: 'pass' }, max: 3 },
    ]);
    // In the order picked, the second id no longer exists once the first loop is gone.
    await refuses([{ op: 'remove', block: 'loop:1' }, { op: 'remove', block: 'loop:2' }], 'Op 2: there is no block "loop:2".');
    const done = await edit(removeOps(two.graph!, ['loop:1', 'loop:2']));
    expect(ids(done.graph?.blocks)).toEqual(['qa', 'approve']);
    expect((await server.template(TAKO, 'tidy')).version).toBe(done.version);
  });

  it('move: a block to the place named; moved there and back, the same text', async () => {
    const { edit, base } = await start();
    const moved = await edit([{ op: 'move', block: 'review', before: 'qa' }]);
    expect(ids(moved.graph?.blocks)).toEqual(['build', 'review', 'qa', 'approve']);
    const back = await edit([{ op: 'move', block: 'review', after: 'qa' }]);
    expect(back.text).toBe(base.text);
  });

  it('wrap-loop with its test, and connect feedback: the text of api.md §21.4; wrapped and unwrapped, the same text', async () => {
    const { edit, base } = await start();
    const looped = await edit([
      { op: 'wrap-loop', blocks: ['build', 'qa'], until: { block: 'qa', not: false, value: 'pass' }, max: 3 },
      { op: 'connect', from: 'qa', to: 'build', feedback: true },
    ]);
    expect(looped.text).toBe(`${HEAD}  loop until qa is pass, max 3 {\n    stage build: backend-engineer <- task, context, qa?\n`
      + '    stage qa: qa-engineer <- build.diff, task\n  }\n  stage review: code-reviewer <- build.diff\n  gate approve <- build.diff, qa\n}\n');
    const limit = await edit([{ op: 'set-loop', block: 'loop:1', max: 5 }]);
    expect(limit.text).toContain('  loop until qa is pass, max 5 {\n');
    const test = await edit([{ op: 'set-loop', block: 'loop:1', until: { block: 'build', not: true, value: 'blocked' } }]);
    expect(test.text).toContain('  loop until build is not blocked, max 5 {\n');
    // Unwrapped, the feedback goes: without a next round it means nothing.
    const flat = await edit([{ op: 'unwrap', block: 'loop:1' }]);
    expect(flat.text).toBe(base.text);
  });

  it('after and before a loop act outside it; remove takes a loop with what is in it; the last block takes its loop along', async () => {
    const { edit } = await start();
    await edit([{ op: 'wrap-loop', blocks: ['qa'], until: { block: 'qa', not: false, value: 'pass' }, max: 2 }]);
    const planned = await edit([{ op: 'add-stage', name: 'plan', agent: 'claude', inputs: ['task'], before: 'loop:1' }]);
    expect(ids(planned.graph?.blocks)).toEqual(['build', 'plan', 'loop:1[qa]', 'review', 'approve']);
    const after = await edit([{ op: 'move', block: 'plan', after: 'loop:1' }]);
    expect(ids(after.graph?.blocks)).toEqual(['build', 'loop:1[qa]', 'plan', 'review', 'approve']);
    const gone = await edit([{ op: 'remove', block: 'qa' }]);
    expect(ids(gone.graph?.blocks)).toEqual(['build', 'plan', 'review', 'approve']);
    expect(gone.text).toContain('gate approve <- build.diff\n');
    await edit([{ op: 'wrap-loop', blocks: ['plan', 'review'], until: { block: 'review', not: false, value: 'clean' }, max: 3 }]);
    const all = await edit([{ op: 'remove', block: 'loop:1' }]);
    expect(ids(all.graph?.blocks)).toEqual(['build', 'approve']);
  });

  it('a batch names loop ids as the ops before it left them', async () => {
    const { edit } = await start();
    const two = await edit([
      { op: 'wrap-loop', blocks: ['review'], until: { block: 'review', not: false, value: 'clean' }, max: 2 },
      { op: 'wrap-loop', blocks: ['build', 'qa'], until: { block: 'qa', not: false, value: 'pass' }, max: 3 },
      { op: 'set-loop', block: 'loop:2', max: 4 },
    ]);
    expect(ids(two.graph?.blocks)).toEqual(['loop:1[build qa]', 'loop:2[review]', 'approve']);
    expect(two.text).toContain('loop until review is clean, max 4 {');
  });

  it('duplicate: a copy right after it, named free; a loop is refused', async () => {
    const { edit, refuses } = await start();
    const copy = await edit([{ op: 'duplicate', block: 'qa', name: 'qa-2' }]);
    expect(copy.text).toContain('  stage qa: qa-engineer <- build.diff, task\n  stage qa-2: qa-engineer <- build.diff, task\n');
    await edit([{ op: 'wrap-loop', blocks: ['qa'], until: { block: 'qa', not: false, value: 'pass' }, max: 3 }]);
    await refuses([{ op: 'duplicate', block: 'loop:1', name: 'x' }], 'Op 1: the loop "until qa is pass" (line 3) — duplicate the blocks inside it.');
  });

  it('a move that breaks an input is refused with the pair named, and nothing is written (C2, C4, C7)', async () => {
    const { edit, refuses } = await start();
    await refuses([{ op: 'move', block: 'qa', before: 'build' }], 'Op 1: "qa" gets "build", so it must stay after "build".');
    await refuses([{ op: 'move', block: 'build', after: 'approve' }], 'Op 1: "qa" gets "build", so "build" must stay before "qa".');
    await edit([
      { op: 'wrap-loop', blocks: ['build', 'qa'], until: { block: 'qa', not: false, value: 'pass' }, max: 3 },
      { op: 'connect', from: 'qa', to: 'build', feedback: true },
    ]);
    await refuses([{ op: 'move', block: 'qa', after: 'loop:1' }], 'Op 1: the loop "until qa is pass" (line 2) tests "qa" — it must stay inside the loop.');
    await refuses([{ op: 'move', block: 'build', before: 'loop:1' }], 'Op 1: "build" gets "qa?" as feedback in the loop — it must stay in the loop with "qa".');
    await refuses([{ op: 'move', block: 'loop:1', after: 'qa' }], 'Op 1: the loop "until qa is pass" (line 2) cannot move into itself.');
  });

  it('wrap-loop refuses blocks not at one level, a test outside the loop, a bad limit, a block standing between', async () => {
    const { edit, refuses } = await start();
    const until = { block: 'qa', not: false, value: 'pass' };
    await edit([{ op: 'wrap-loop', blocks: ['qa'], until, max: 3 }]);
    await refuses([{ op: 'wrap-loop', blocks: ['qa', 'review'], until, max: 3 }],
      'Op 1: "qa" and "review" are not at one level — pick blocks of the same loop, parallel or the pipeline itself.');
    await refuses([{ op: 'wrap-loop', blocks: ['review'], until: { block: 'approve', not: false, value: 'approved' }, max: 3 }],
      'Op 1: the loop must test a block inside it — "approve" is not.');
    await refuses([{ op: 'wrap-loop', blocks: ['review'], until: { block: 'review', not: false, value: 'clean' }, max: 0 }],
      'Op 1: "max" must be a whole number from 1.');
    await refuses([{ op: 'unwrap', block: 'review' }], 'Op 1: "review" is a stage — only a loop or parallel can be unwrapped.');
    await refuses([{ op: 'connect', from: 'approve', to: 'review', feedback: true }],
      'Op 1: feedback needs "approve" and "review" in one loop, "approve" after "review".');
    // build, docs, review: review gets docs, which a wrap of build and review would leave behind it.
    await edit([{ op: 'unwrap', block: 'loop:1' }, { op: 'add-stage', name: 'docs', agent: 'claude', after: 'build' },
      { op: 'connect', from: 'docs', to: 'review' }, { op: 'move', block: 'qa', after: 'review' }]);
    await refuses([{ op: 'wrap-loop', blocks: ['build', 'review'], until: { block: 'review', not: false, value: 'clean' }, max: 3 }],
      'Op 1: "review" gets "docs", which stands between — move "docs" first.');
  });

  it('a parallel written in Text moves, unwraps and refuses a block that reads another branch (C8)', async () => {
    const server = fixtureServer();
    const f = await server.template(TAKO, 'rate-limiter');
    const err = await refused(server.editTemplate(TAKO, 'rate-limiter', { version: f.version,
      ops: [{ op: 'move', block: 'write-limit-tests', after: 'sketch-limit-message' }] }));
    expect((err as RefusedOp).message).toBe('Op 1: "write-limit-tests" gets "review-token-bucket" — they cannot run side by side in a parallel.');
    const flat = await server.editTemplate(TAKO, 'rate-limiter', { version: f.version, ops: [{ op: 'unwrap', block: 'parallel:1' }] });
    expect(ids(flat.graph?.blocks)).toEqual(['plan-the-limit', 'review-token-bucket', 'sketch-limit-message', 'write-limit-tests']);
  });

  it('E30 of a text it wrote before (an undo) gets that text\'s graph back', async () => {
    const { server, edit, base } = await start();
    const moved = await edit([{ op: 'move', block: 'review', before: 'qa' }]);
    const undone = await server.saveText(TAKO, 'tidy', { version: moved.version, text: base.text });
    expect(ids(undone.graph?.blocks)).toEqual(['build', 'qa', 'review', 'approve']);
  });
});
