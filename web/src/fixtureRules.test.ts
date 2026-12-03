// E66 and E67 as the recorded server answers them (api.md §40.5, §40.6, §40.8), and the live calls' URLs and bodies.
import { describe, expect, it } from 'vitest';
import { Refused, liveRules } from './data';
import { fixtureServer } from './fixtureSource';
import { FIRST_PROJECT } from './fixtures.test-util';
import { COAUTHOR_CAVEAT, fixturePerl } from './fixtureRules';

const rules = () => fixtureServer().rules;

describe('E66 on the recorded server', () => {
  it('a run: its frozen rules, Enforced first, with the co-author caveat', async () => {
    const a = await rules().read(FIRST_PROJECT, 'solo-chat');
    expect(a.frozen).toBe(true);
    expect(a.rules[0]).toMatchObject({ kind: 'switch', name: 'commit_guard', text: 'Commits ask first: yes', caveat: 'It sees the command, not what a script runs' });
    expect(a.rules.find((r) => r.name === 'no_coauthor')).toMatchObject({ force: 'advice', caveat: COAUTHOR_CAVEAT });
  });

  it('the guard-off run and the run from before rules', async () => {
    const off = await rules().read(FIRST_PROJECT, 'bugfix-tkt-1234');
    expect(off.switches.commit_guard).toEqual({ on: false, from: 'mine' });
    expect(off.rules.find((r) => r.name === 'commit_guard')?.caveat).toBe('.claude/settings.local.json allows Bash(git:*): commits go through');
    expect((await rules().read(FIRST_PROJECT, '2026-11-24-rate-limiter-imported')).frozen).toBe(false);
  });

  it('404 for an unknown run or project', async () => {
    await expect(rules().read(FIRST_PROJECT, 'no-such-run')).rejects.toMatchObject({ status: 404 });
    await expect(rules().read('-nope', null)).rejects.toBeInstanceOf(Refused);
  });

  it('no run: not frozen, the switch rows from the files; no project: the personal switches only', async () => {
    const r = rules();
    const fresh = await r.read(FIRST_PROJECT, null);
    expect(fresh.frozen).toBe(false);
    expect(fresh.switches.no_coauthor).toEqual({ on: true, from: 'project' });
    expect(fresh.rules.find((x) => x.name === 'no_coauthor')?.source).toBe('.tako/rules.json');
    const mine = await r.read(null, null);
    expect(mine.switches.no_coauthor).toEqual({ on: true, from: 'default' });
    expect(mine.rules.every((x) => x.kind === 'switch')).toBe(true);
  });
});

describe('E67 on the recorded server', () => {
  it('a project key beats a personal one; null removes it and the next level applies', async () => {
    const r = rules();
    expect(await r.set({ scope: 'mine', commit_guard: false })).toMatchObject({ commit_guard: { on: false, from: 'mine' } });
    expect((await r.read(FIRST_PROJECT, null)).switches.commit_guard).toEqual({ on: false, from: 'mine' });
    expect((await r.set({ scope: 'project', project: FIRST_PROJECT, commit_guard: true })).commit_guard).toEqual({ on: true, from: 'project' });
    expect((await r.set({ scope: 'project', project: FIRST_PROJECT, commit_guard: null })).commit_guard).toEqual({ on: false, from: 'mine' });
  });

  it('off, the new-run rows say commits go through where a rule allows git, and the allow row loses its caveat', async () => {
    const r = rules();
    await r.set({ scope: 'mine', commit_guard: false, no_coauthor: false });
    const a = await r.read(FIRST_PROJECT, null);
    const guard = a.rules.find((x) => x.name === 'commit_guard');
    expect(guard).toMatchObject({ text: 'Commits ask first: no', source: '~/.tako/rules.json' });
    expect(guard?.caveat).toBe('.claude/settings.local.json allows Bash(git:*): commits go through');
    expect(a.rules.find((x) => x.kind === 'permission' && x.effect === 'allow')?.caveat).toBeNull();
    // The project's own file still says on for the co-author switch.
    expect(a.rules.find((x) => x.name === 'no_coauthor')?.text).toBe('Co-author line: removed');
  });

  it('without perl the guard row is advice, "no", and says why; the allow row loses its caveat', async () => {
    fixturePerl.found = false;
    try {
      const a = await rules().read(FIRST_PROJECT, null);
      expect(a.rules.find((x) => x.name === 'commit_guard')).toMatchObject({ force: 'advice', text: 'Commits ask first: no', caveat: 'perl not found: the guard cannot run' });
      expect(a.rules.find((x) => x.kind === 'permission' && x.effect === 'allow')?.caveat).toBeNull();
      expect((await rules().read(FIRST_PROJECT, 'bugfix-rerun')).rules.find((x) => x.name === 'commit_guard')?.force).toBe('advice');
    } finally {
      fixturePerl.found = true;
    }
  });

  it('a started run keeps its switches', async () => {
    const r = rules();
    await r.set({ scope: 'project', project: FIRST_PROJECT, no_coauthor: false });
    expect((await r.read(FIRST_PROJECT, 'solo-chat')).switches.no_coauthor).toEqual({ on: true, from: 'project' });
  });

  it('refuses other keys, other values, and scope project without a project', async () => {
    const r = rules();
    const words = 'Rules take no_coauthor and commit_guard: true, false, or null to remove.';
    await expect(r.set({ scope: 'mine' })).rejects.toMatchObject({ status: 400, message: words });
    const other = JSON.parse('{"scope": "mine", "push_guard": true}');
    await expect(r.set(other)).rejects.toMatchObject({ status: 400, message: words });
    const bad = JSON.parse('{"scope": "mine", "no_coauthor": "yes"}');
    await expect(r.set(bad)).rejects.toMatchObject({ status: 400 });
    const noProject = JSON.parse('{"scope": "project", "no_coauthor": true}');
    await expect(r.set(noProject)).rejects.toMatchObject({ status: 400 });
  });
});

describe('E66 and E67 on the live server', () => {
  it('GET with project and run in the query; POST the body as given', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const answer = { switches: { no_coauthor: { on: true, from: 'default' }, commit_guard: { on: true, from: 'default' } }, frozen: false, rules: [] };
    const fetchImpl = async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const api = liveRules(fetchImpl);
    await api.read('-Users-you-dev-shop', '2026-12-02-solo-fix the login');
    await api.read(null, null);
    await api.set({ scope: 'project', project: '-Users-you-dev-shop', no_coauthor: null });
    expect(calls[0].url).toBe('/api/rules?project=-Users-you-dev-shop&run=2026-12-02-solo-fix%20the%20login');
    expect(calls[1].url).toBe('/api/rules');
    expect(calls[2].url).toBe('/api/rules');
    expect(calls[2].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[2].init?.body))).toEqual({ scope: 'project', project: '-Users-you-dev-shop', no_coauthor: null });
  });

  it('a refusal carries the server words', async () => {
    const fetchImpl = async () =>
      new Response(JSON.stringify({ error: 'Rules take no_coauthor and commit_guard: true, false, or null to remove.' }), { status: 400 });
    await expect(liveRules(fetchImpl).set({ scope: 'mine' })).rejects.toMatchObject({ status: 400, message: 'Rules take no_coauthor and commit_guard: true, false, or null to remove.' });
  });
});
