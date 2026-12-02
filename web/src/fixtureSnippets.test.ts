// The recorded server's E59 to E65 (api.md §39.6) keep the server's rules: names case-free, the 64 KB cap, stale versions.
import { describe, expect, it } from 'vitest';
import { Refused, StaleSnippet } from './data';
import { fixtureServer } from './fixtureSource';
import { FIRST_PROJECT } from './fixtures.test-util';

const TAKO = FIRST_PROJECT;
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return err instanceof Refused ? { status: err.status, message: err.message, stale: err instanceof StaleSnippet } : { status: 0, message: String(err), stale: false };
  }
  throw new Error('not refused');
};

describe('the recorded snippets', () => {
  it("E59 with the project: three project and three personal snippets, leverage-our-agents in both; one skipped", async () => {
    const list = await fixtureServer().snippets.list(TAKO);
    expect(list.snippets.map((s) => `${s.scope}:${s.name}`)).toEqual([
      'mine:feedback-flow', 'project:leverage-our-agents', 'mine:leverage-our-agents', 'mine:plain-words', 'project:run-the-tests', 'project:we-have-3-repos',
    ]);
    expect(list.folders).toEqual({ mine: '~/.tako/snippets', project: '/Users/you/dev/Tako/.tako/snippets' });
    expect(list.skipped).toEqual([{ scope: 'mine', file: 'My notes.md', why: 'File names take letters, digits, . _ - only.' }]);
  });

  it('E59 without a project: personal only; q searches by the same rule', async () => {
    const api = fixtureServer().snippets;
    expect((await api.list(null)).snippets.every((s) => s.scope === 'mine')).toBe(true);
    expect((await api.list(null)).folders.project).toBeNull();
    expect((await api.list(TAKO, 'repos')).snippets.map((s) => s.name)).toEqual(['we-have-3-repos']);
  });

  it('E61 makes the name from the title; the same name in another case is 409; project needs a project', async () => {
    const api = fixtureServer().snippets;
    const made = await api.create('project', { title: 'Ship it', text: 'Merge when green.' }, TAKO);
    expect(made).toMatchObject({ scope: 'project', name: 'ship-it', title: 'Ship it' });
    expect(await refusal(api.create('project', { title: 'SHIP IT', text: 'again' }, TAKO))).toMatchObject({ status: 409 });
    expect(await refusal(api.create('project', { title: 'x', text: 'y' }, null))).toMatchObject({ status: 400 });
    expect(await refusal(api.create('mine', { title: '!!!', text: 'y' }, null))).toMatchObject({ status: 400 });
    expect(await refusal(api.create('mine', { title: 'Big', text: 'x'.repeat(65_536) }, null))).toMatchObject({ status: 413 });
  });

  it('E62 replaces the text on the version it was opened at; a stale version is 409 with the snippet now', async () => {
    const api = fixtureServer().snippets;
    const was = await api.get('mine', 'feedback-flow', null);
    const saved = await api.save('mine', 'feedback-flow', { text: 'New text.', version: was.version }, null);
    expect(saved).toMatchObject({ title: 'Feedback flow', text: 'New text.' });
    expect(saved.version).not.toBe(was.version);
    const stale = await refusal(api.save('mine', 'feedback-flow', { text: 'Other.', version: was.version }, null));
    expect(stale).toEqual({ status: 409, message: 'Feedback flow changed on disk since you opened it.', stale: true });
  });

  it('E63 renames by the title; only case changed keeps the name; E64 deletes; gone is 404', async () => {
    const api = fixtureServer().snippets;
    expect(await api.rename('mine', 'plain-words', 'Plain Words', null)).toMatchObject({ name: 'plain-words', title: 'Plain Words' });
    expect(await api.rename('mine', 'plain-words', 'Say it plainly', null)).toMatchObject({ name: 'say-it-plainly' });
    expect(await refusal(api.rename('mine', 'say-it-plainly', 'Feedback flow', null))).toMatchObject({ status: 409 });
    await api.remove('mine', 'say-it-plainly', null);
    expect(await refusal(api.get('mine', 'say-it-plainly', null))).toMatchObject({ status: 404 });
  });

  it('E65 answers commands.json for a known project; an unknown project is 404', async () => {
    const api = fixtureServer().snippets;
    expect((await api.commands(TAKO, null)).map((c) => c.name)).toEqual(['/release-notes', '/review', '/tako-user:walkthrough', '/write-adr']);
    expect(await refusal(api.commands('-nope', null))).toMatchObject({ status: 404 });
  });
});
