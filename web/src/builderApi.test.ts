// E25 to E28 on the live API (api.md §13.2): paths, bodies, and the answers parsed at the edge.
import { describe, expect, it } from 'vitest';
import { KEEPALIVE_MAX_BYTES, Refused, RefusedOp, Stale, liveServer } from './data';

const P = '-Users-me-shop';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const graph = { pipeline: 'review-fix', file: '.tako/review-fix.tako', line: 3, parameters: [{ name: 'task', kind: 'text', default: null, line: 3 }], blocks: [] };
const file = {
  name: 'review-fix', file: '.tako/review-fix.tako', source: 'repository', editable: true, version: 'sha256:4b1e',
  text: 'pipeline review-fix(task: text) {\n}\n', graph, problems: [],
};

function recording(answer: Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const server = liveServer((url, init) => {
    calls.push({ url, init });
    return Promise.resolve(answer.clone());
  });
  return { server, calls };
}

describe('the builder endpoints', () => {
  it('E25 reads the agents; tools null means all tools, and verdicts may be missing', async () => {
    const { server, calls } = recording(json({ agents: [
      { name: 'claude', source: 'builtin', file: null, description: 'Plain Claude Code, no agent file.', tools: null, model: null, color: null,
        task: 'Work on the task.', verdicts: [], prompt: null, problem: null },
      { name: 'qa', source: 'home', file: '/Users/me/.claude/agents/qa.md', description: null, tools: ['Read'], model: 'opus', color: 'green',
        task: null, prompt: '## Identity', problem: null },
    ] }));
    const agents = await server.agents(P);
    expect(calls[0].url).toBe(`/api/projects/${P}/agents`);
    expect(agents.agents.map((a) => [a.name, a.tools, a.verdicts])).toEqual([['claude', null, []], ['qa', ['Read'], []]]);
  });

  it('E26 posts the name (and from); E27 reads one template', async () => {
    const { server, calls } = recording(json(file));
    expect((await server.createTemplate(P, { name: 'bugfix', from: 'bugfix' })).editable).toBe(true);
    expect(calls[0]).toMatchObject({ url: `/api/projects/${P}/templates`, init: { method: 'POST', body: '{"name":"bugfix","from":"bugfix"}' } });
    await server.template(P, 'review-fix');
    expect(calls[1].url).toBe(`/api/projects/${P}/templates/review-fix`);
  });

  it('E28 sends the version and the ops; 200 is the new text, version and graph', async () => {
    const { server, calls } = recording(json({ name: 'review-fix', version: 'sha256:c90a', editable: true, text: 'x', graph, problems: [] }));
    const now = await server.editTemplate(P, 'review-fix', { version: 'sha256:4b1e', ops: [{ op: 'add-gate', name: 'approve' }] });
    expect(calls[0]).toMatchObject({
      url: `/api/projects/${P}/templates/review-fix/edit`,
      init: { method: 'POST', body: '{"version":"sha256:4b1e","ops":[{"op":"add-gate","name":"approve"}]}' },
    });
    expect(now.version).toBe('sha256:c90a');
  });

  it('E28 409 with the file is Stale, carrying the file as it is now', async () => {
    const { server } = recording(json({ error: 'The file changed on disk; your edit was not applied. The canvas now shows the file.',
      version: 'sha256:91ff', text: 'by hand', graph: null, problems: [] }, 409));
    const err = await server.editTemplate(P, 'review-fix', { version: 'sha256:4b1e', ops: [] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Stale);
    expect((err as Stale).now).toEqual({ version: 'sha256:91ff', text: 'by hand', graph: null, problems: [] });
  });

  it('E28 409 without the file is "not editable"; 400 names the refused op', async () => {
    const notEditable = await recording(json({ error: 'The template "bugfix" is shipped; copy it first.' }, 409)).server
      .editTemplate(P, 'bugfix', { version: 'v', ops: [] }).catch((e: unknown) => e);
    expect(notEditable).toBeInstanceOf(Refused);
    expect(notEditable).not.toBeInstanceOf(Stale);
    const bad = await recording(json({ error: 'Op 2: there is no block or parameter "bild".', op: 2 }, 400)).server
      .editTemplate(P, 'review-fix', { version: 'v', ops: [] }).catch((e: unknown) => e);
    expect(bad).toBeInstanceOf(RefusedOp);
    expect([(bad as RefusedOp).op, (bad as RefusedOp).message]).toEqual([2, 'Op 2: there is no block or parameter "bild".']);
  });
});

describe('a save while the page is hidden or closed (api.md §16.4)', () => {
  it('E28 and E30 go with keepalive, so they outlive the page; never for a body over the 64 KiB keepalive allows', async () => {
    const { server, calls } = recording(json(file));
    await server.saveText(P, 'review-fix', { version: 'v', text: 'x' }, { leaving: true });
    await server.editTemplate(P, 'review-fix', { version: 'v', ops: [{ op: 'set-text', block: 'b', text: 'y' }] }, { leaving: true });
    await server.saveText(P, 'review-fix', { version: 'v', text: 'x' }, { leaving: false });
    await server.saveText(P, 'review-fix', { version: 'v', text: 'x' });
    await server.saveText(P, 'review-fix', { version: 'v', text: 'é'.repeat(KEEPALIVE_MAX_BYTES / 2) }, { leaving: true });
    expect(calls.map((c) => c.init?.keepalive)).toEqual([true, true, undefined, undefined, undefined]);
  });
});
