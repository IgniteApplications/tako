// The live E59 to E65 calls (api.md §39.2, §39.3): paths, bodies and refusals as the contract writes them.
import { describe, expect, it } from 'vitest';
import { Refused, StaleSnippet, liveSnippets } from './data';
import listText from '../fixtures/snippets/list.json?raw';
import commandsText from '../fixtures/snippets/commands.json?raw';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const P = '-Users-you-dev-Tako';
const snippet = { scope: 'mine', name: 'feedback-flow', title: 'Feedback flow', text: '…', version: 'sha256:7a01' };

function recording(answer: (url: string, init?: RequestInit) => Response) {
  const calls: { url: string; body: unknown }[] = [];
  const api = liveSnippets(async (url, init) => {
    calls.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    return answer(url, init);
  });
  return { api, calls };
}

describe('liveSnippets', () => {
  it('E59 sends project and q (a space as %20) and reads list.json', async () => {
    const { api, calls } = recording(() => json(JSON.parse(listText)));
    const list = await api.list(P, 'our agents');
    expect(calls[0].url).toBe(`/api/snippets?project=${P}&q=our%20agents`);
    expect(list.snippets).toHaveLength(6);
    expect(list.skipped[0].file).toBe('My notes.md');
    await api.list(null);
    expect(calls[1].url).toBe('/api/snippets');
  });

  it('E60 to E64: project only with scope project; names percent-encoded', async () => {
    const inits: (RequestInit | undefined)[] = [];
    const { api, calls } = recording((url, init) => (inits.push(init), json(url.endsWith('/delete') ? { deleted: 'x' } : snippet, url.includes('/snippets/project') && !url.includes('/project/') ? 201 : 200)));
    await api.get('project', 'we-have-3-repos', P);
    await api.get('mine', 'feedback-flow', P);
    await api.create('project', { title: 'We have 3 repos', text: 'Check them.' }, P);
    await api.create('mine', { title: 'T', text: 'x' }, P);
    await api.save('mine', 'feedback-flow', { text: 'new', version: 'sha256:7a01' }, P);
    await api.rename('project', 'a.b', 'How it works', P);
    await api.remove('mine', 'how-feedback-works', null);
    // Every POST is JSON (api.md §37.4: the server reads it by `json-body`); the GETs send no body.
    expect(inits.map((i) => [i?.method ?? 'GET', new Headers(i?.headers).get('Content-Type')])).toEqual([
      ['GET', null], ['GET', null], ...Array(5).fill(['POST', 'application/json']),
    ]);
    expect(calls).toEqual([
      { url: `/api/snippets/project/we-have-3-repos?project=${P}`, body: null },
      { url: '/api/snippets/mine/feedback-flow', body: null },
      { url: '/api/snippets/project', body: { project: P, title: 'We have 3 repos', text: 'Check them.' } },
      { url: '/api/snippets/mine', body: { title: 'T', text: 'x' } },
      { url: '/api/snippets/mine/feedback-flow', body: { text: 'new', version: 'sha256:7a01' } },
      { url: '/api/snippets/project/a.b/rename', body: { project: P, title: 'How it works' } },
      { url: '/api/snippets/mine/how-feedback-works/delete', body: {} },
    ]);
  });

  it("E62's 409 with the snippet is a StaleSnippet; a 409 without, a 413 and a 404 are Refused in the server's words", async () => {
    const stale = liveSnippets(async () => json({ error: 'Feedback flow changed on disk since you opened it.', snippet: { ...snippet, version: 'sha256:e4f2' } }, 409));
    const err = await stale.save('mine', 'feedback-flow', { text: 'x', version: 'sha256:7a01' }, null).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StaleSnippet);
    expect(err instanceof StaleSnippet && err.now.version).toBe('sha256:e4f2');
    for (const status of [409, 413, 404]) {
      const api = liveSnippets(async () => json({ error: `words ${status}` }, status));
      const e = await api.create('mine', { title: 'x', text: 'y' }, null).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(Refused);
      expect(e instanceof Refused && [e.status, e.message]).toEqual([status, `words ${status}`]);
    }
  });

  it('E65 sends project and run, and reads commands.json', async () => {
    const { api, calls } = recording(() => json(JSON.parse(commandsText)));
    const list = await api.commands(P, '2026-11-27-solo-add-the-discount-field');
    expect(calls[0].url).toBe(`/api/commands?project=${P}&run=2026-11-27-solo-add-the-discount-field`);
    expect(list.find((c) => c.name === '/review')?.hint).toBe('[path]');
  });
});
