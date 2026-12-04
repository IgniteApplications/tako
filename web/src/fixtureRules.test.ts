// E66 to E70 as the recorded server answers them (api.md §40.5, §40.6, §40.8, §41.4 to §41.9), and the live calls'
// URLs and bodies.
import { describe, expect, it } from 'vitest';
import { Refused, liveRules } from './data';
import { fixtureServer } from './fixtureSource';
import { FIRST_PROJECT } from './fixtures.test-util';
import { COAUTHOR_CAVEAT, MUSTS_PER_FILE, TOO_MANY_MUSTS, fixtureBroken, fixturePerl } from './fixtureRules';
import { ParseError, parseMustPreview, parseRules } from './parse';
import newText from '../fixtures/rules/new.json?raw';
import mustsText from '../fixtures/rules/musts.json?raw';
import previewText from '../fixtures/rules/must-preview.json?raw';

const rules = () => fixtureServer().rules;

describe('E66 on the recorded server', () => {
  it('a run: its frozen rules, Enforced first, with the co-author caveat', async () => {
    const a = await rules().read(FIRST_PROJECT, 'solo-chat');
    expect(a.frozen).toBe(true);
    // Recorded as the server words it: the guard opens Enforced, the co-author switch is advice with its limit.
    expect(a.rules[0]).toMatchObject({ force: 'enforced', kind: 'switch', name: 'commit_guard' });
    expect(a.rules.find((r) => r.name === 'no_coauthor')?.force).toBe('advice');
    expect(a.rules.find((r) => r.name === 'no_coauthor')?.caveat).toBe(COAUTHOR_CAVEAT);
  });

  it('the guard-off run and the run from before rules', async () => {
    const off = await rules().read(FIRST_PROJECT, 'bugfix-tkt-1234');
    expect(off.switches.commit_guard).toEqual({ on: false, from: 'mine' });
    expect(off.rules.find((r) => r.name === 'commit_guard')).toMatchObject({
      force: 'off', text: 'Claude commits without asking', caveat: '`.claude/settings.local.json` allows git',
    });
    expect(off.stageCount).toBe(4);
    expect((await rules().read(FIRST_PROJECT, '2026-11-24-rate-limiter-imported')).frozen).toBe(false);
  });

  it("a new run's rows are new.json's, word for word, with the project's musts after the guard", async () => {
    const recorded = parseRules(JSON.parse(newText), 'new.json');
    const a = await rules().read(FIRST_PROJECT, null);
    expect(a.rules.filter((r) => r.kind !== 'must')).toEqual(recorded.rules);
    expect(a.rules.filter((r) => r.kind === 'must').map((r) => r.must?.id)).toEqual(['m-830b', 'm-6c0d']);
    // Its musts as musts.json recorded them (sandbox off).
    const musts = parseRules(JSON.parse(mustsText), 'musts.json').rules.filter((r) => r.kind === 'must');
    expect(a.rules.filter((r) => r.kind === 'must')).toEqual(musts);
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
    // The server's plain words (api.md §40.5): who lets commits through, and the exact setting.
    expect(guard).toMatchObject({
      force: 'off', text: 'Claude commits without asking', source: '~/.tako/rules.json',
      caveat: '`.claude/settings.local.json` allows git', detail: 'commit_guard off; allow Bash(git:*)',
    });
    expect(a.rules.find((x) => x.kind === 'permission' && x.effect === 'allow')?.caveat).toBeNull();
    // The project's own file still says on for the co-author switch.
    expect(a.rules.find((x) => x.name === 'no_coauthor')).toMatchObject({
      text: 'Claude is no longer told to add itself as co-author', caveat: COAUTHOR_CAVEAT, detail: 'attribution: {"commit": "", "pr": ""}',
    });
  });

  it("without perl the guard row is off and says why; the allow row loses its caveat", async () => {
    fixturePerl.found = false;
    try {
      const a = await rules().read(FIRST_PROJECT, null);
      expect(a.rules.find((x) => x.name === 'commit_guard')).toMatchObject({
        force: 'off', text: 'Claude commits without asking',
        caveat: "perl was not found, so Tako's check cannot run. `.claude/settings.local.json` allows git",
        detail: 'commit_guard on; perl missing; allow Bash(git:*)',
      });
      expect(a.rules.find((x) => x.kind === 'permission' && x.effect === 'allow')?.caveat).toBeNull();
      expect((await rules().read(FIRST_PROJECT, 'bugfix-rerun')).rules.find((x) => x.name === 'commit_guard')?.force).toBe('off');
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
    const words = 'Rules take no_coauthor, commit_guard and sandbox: true, false, or null to remove.';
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
    const answer = {
      switches: { no_coauthor: { on: true, from: 'default' }, commit_guard: { on: true, from: 'default' }, sandbox: { on: false, from: 'default', caveat_on: 'x' } },
      frozen: false, rules: [],
    };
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

describe('E66 with musts (api.md §41.7)', () => {
  it('a run with two musts: right after the guard, each with its template, file and line; the boundary lines made into them say so', async () => {
    const a = await rules().read(FIRST_PROJECT, 'bugfix-tkt-1288');
    expect(a.switches.sandbox).toEqual({ on: false, from: 'default' });
    expect(a.rules.slice(0, 3).map((r) => r.kind)).toEqual(['switch', 'must', 'must']);
    expect(a.rules[2]).toMatchObject({
      force: 'enforced', text: 'Claude cannot change files in `prod/**`',
      must: { id: 'm-6c0d', template: 'no-write', scope: 'project', from: 'Do not touch prod/.' }, canMust: false,
    });
    expect(a.rules[2].caveat).not.toBeNull();
    expect(a.rules.find((r) => r.text === 'Do not touch prod/.')).toMatchObject({ madeMust: 'm-6c0d', canMust: false });
    expect(a.rules.find((r) => r.name === 'sandbox')?.force).toBe('off');
    expect(a.rules.find((r) => r.text === 'Write simply.')?.canMust).toBe(true);
  });

  it("a new run gets the project's musts after the guard; the sandbox row is off, under Not in force", async () => {
    const a = await rules().read(FIRST_PROJECT, null);
    expect(a.rules.slice(0, 3).map((r) => r.must?.id ?? r.name)).toEqual(['commit_guard', 'm-830b', 'm-6c0d']);
    expect(a.rules.find((r) => r.name === 'sandbox')).toMatchObject({
      force: 'off', text: 'Commands Claude runs can write anywhere and reach any site', caveat: null, detail: 'Sandbox off',
    });
    // A must row: its words' first part, the limit, and E69's rules as the detail.
    expect(a.rules.find((r) => r.must?.id === 'm-6c0d')).toMatchObject({
      text: 'Claude cannot change files in `prod/**`',
      caveat: "Blocks Claude's edits and shell writes. A program Claude starts (python3, a script) can still write there",
      detail: 'permissions.deny: Edit(prod/**)',
    });
    expect(a.rules.find((r) => r.must?.id === 'm-830b')).toMatchObject({
      caveat: 'A script that runs it is not caught', detail: 'permissions.deny: Bash(git push:*); tako-hook must: deny git push',
    });
  });

  it("the sandbox on: its row is enforced with E66's caveat_on, the one the UI shows first, and a path must loses its limit", async () => {
    const r = rules();
    const off = await r.read(FIRST_PROJECT, null);
    expect(off.sandboxCaveatOn).not.toBe('');
    expect((await r.set({ scope: 'project', project: FIRST_PROJECT, sandbox: true })).sandbox).toEqual({ on: true, from: 'project' });
    const a = await r.read(FIRST_PROJECT, null);
    expect(a.rules.find((x) => x.name === 'sandbox')).toMatchObject({
      force: 'enforced', text: 'Commands need your OK to write outside the project or reach unlisted sites', caveat: off.sandboxCaveatOn,
      detail: 'Sandbox on; always allowed: ~/.npm, ~/.raku, ~/.cache, registry.npmjs.org',
    });
    expect(a.rules.find((x) => x.must?.id === 'm-6c0d')).toMatchObject({ caveat: null, detail: 'permissions.deny: Edit(prod/**)' });
    expect(a.rules.find((x) => x.must?.id === 'm-830b')?.caveat).toBe('A script that runs it is not caught');
  });

  it('without perl a command must is advice and says why; a path must stays enforced', async () => {
    fixturePerl.found = false;
    try {
      const a = await rules().read(FIRST_PROJECT, null);
      expect(a.rules.find((x) => x.must?.id === 'm-830b')).toMatchObject({ force: 'advice', caveat: "perl was not found, so Tako's check cannot run" });
      expect(a.rules.find((x) => x.must?.id === 'm-6c0d')?.force).toBe('enforced');
    } finally {
      fixturePerl.found = true;
    }
  });
});

describe('E68 on the recorded server: the three answers of §41.4, by the first word', () => {
  it.each([
    ['Never push to main.', { suggestion: { template: 'no-command', value: 'git push' }, why: null, cost: 0.0011 }],
    ['Write simply.', { suggestion: { template: 'none' }, why: 'Cannot be enforced: not a tool call.', cost: 0.0009 }],
    ['Do not commit.', { suggestion: { template: 'commit-guard' }, why: 'The commit guard already does this.', cost: 0.001 }],
    ['No Claude co-author line in commits.', { suggestion: { template: 'co-author' }, why: "Remove co-author line takes it out of Claude's instructions; Ask before commits lets you read the message and refuse.", cost: 0.0012 }],
  ])('%s', async (text, answer) => {
    expect(await rules().suggest(FIRST_PROJECT, text)).toEqual(answer);
  });

  it('a line of 0 or 501 characters is 400', async () => {
    await expect(rules().suggest(FIRST_PROJECT, '')).rejects.toMatchObject({ status: 400 });
    await expect(rules().suggest(FIRST_PROJECT, 'x'.repeat(501))).rejects.toMatchObject({ status: 400 });
  });
});

describe('E69 and E70 on the recorded server', () => {
  const body = { scope: 'project' as const, project: FIRST_PROJECT, template: 'no-write' as const, value: 'prod/**', from: 'Do not touch prod/.' };

  it("a preview is §41.5's must-preview.json for this project, and saves nothing", async () => {
    const r = rules();
    await r.removeMust('m-6c0d', 'project', FIRST_PROJECT);
    const recorded = parseMustPreview(JSON.parse(previewText.replace('sandbox for shop', 'sandbox for Tako')), 'must-preview.json');
    expect(await r.must({ ...body, dryRun: true })).toEqual(recorded);
    expect((await r.read(FIRST_PROJECT, null)).rules.some((x) => x.must?.template === 'no-write')).toBe(false);
  });

  it('a save gets an id and reaches a new run; the same template and value again is a duplicate, not written', async () => {
    const r = rules();
    const saved = await r.must({ ...body, template: 'no-host', value: 'api.stripe.com', from: 'Never call Stripe.', dryRun: false });
    expect(saved.must.id).toMatch(/^m-[0-9a-f]{4}$/);
    expect(saved.limit).toBe('Without the sandbox, a program (python3, a script) can still connect to api.stripe.com. Turn on the sandbox for Tako to close that.');
    const row = (await r.read(FIRST_PROJECT, null)).rules.find((x) => x.must?.id === saved.must.id);
    expect(row).toMatchObject({ force: 'enforced', kind: 'must', text: 'Claude cannot reach `api.stripe.com`', source: '.tako/rules.json' });
    // The same must again, as the server stores it: a duplicate, its id, nothing written; a preview names no id.
    const again = await r.must({ ...body, template: 'no-host', value: '  API.Stripe.com ', from: null, dryRun: false });
    expect([again.duplicate, again.must.id, again.must.value]).toEqual([true, saved.must.id, 'api.stripe.com']);
    expect((await r.must({ ...body, template: 'no-host', value: 'api.stripe.com', from: null, dryRun: true })).must.id).toBeNull();
    const pushes = await r.must({ ...body, template: 'no-command', value: ' git   push ', from: null, dryRun: false });
    expect([pushes.duplicate, pushes.must.id, pushes.must.value]).toEqual([true, 'm-830b', 'git push']);
    // A personal must reaches the new run too, from its own file.
    const mine = await r.must({ scope: 'mine', template: 'ask-command', value: 'npm publish', from: null, dryRun: false });
    expect((await r.read(FIRST_PROJECT, null)).rules.find((x) => x.must?.id === mine.must.id)?.source).toBe('~/.tako/rules.json');
  });

  it("with the sandbox on a path must's limit is null and its rules have no sandbox path list (V31)", async () => {
    const r = rules();
    await r.set({ scope: 'mine', sandbox: true });
    const p = await r.must({ ...body, value: 'dist/**', dryRun: true });
    expect([p.limit, p.rules]).toEqual([null, ['permissions.deny: Edit(dist/**)']]);
    expect((await r.must({ ...body, template: 'no-read', value: 'keys/**', dryRun: true })).rules).toEqual(['permissions.deny: Read(keys/**)']);
  });

  it('for All my projects the limit names no project', async () => {
    const p = await rules().must({ scope: 'mine', template: 'no-write', value: 'prod/**', from: null, dryRun: true });
    expect(p.limit).toBe('Without the sandbox, a program (python3, a script) can still write here. Turn on the sandbox to close that.');
  });

  it.each([
    ['no-write', '../x'], ['no-write', '/etc'], ['no-read', '~/secrets'], ['no-write', 'a//b'],
    ['no-command', 'git push:*'], ['no-command', 'a\nb'], ['no-host', 'http://x.com'],
  ] as const)('%s %s is 400', async (template, value) => {
    await expect(rules().must({ ...body, template, value, dryRun: true })).rejects.toMatchObject({ status: 400 });
  });

  it.each(['"', "'", ';', '|', '&', '(', ')', '$', '`', '\\'])('command words with %s are 400: plain words only', async (c) => {
    await expect(rules().must({ ...body, template: 'no-command', value: `git push ${c}x`, dryRun: true }))
      .rejects.toMatchObject({ status: 400, message: 'Use plain command words: quotes and shell characters cannot be matched.' });
  });

  it('a 51st must in one file is 400; a duplicate of one there is still answered', async () => {
    const r = rules();
    for (let i = 0; i < MUSTS_PER_FILE; i++) await r.must({ scope: 'mine', template: 'no-write', value: `d${i}/**`, from: null, dryRun: false });
    await expect(r.must({ scope: 'mine', template: 'no-write', value: 'd50/**', from: null, dryRun: false })).rejects.toMatchObject({ status: 400, message: TOO_MANY_MUSTS });
    expect((await r.must({ scope: 'mine', template: 'no-write', value: 'd0/**', from: null, dryRun: false })).duplicate).toBe(true);
  });

  it('a rules file that does not parse: E67, a save and E70 answer 409 and write nothing; a preview still answers', async () => {
    const r = rules();
    fixtureBroken.scope = 'project';
    try {
      const words = '/Users/you/dev/Tako/.tako/rules.json is not valid JSON; fix or delete it first';
      await expect(r.set({ scope: 'project', project: FIRST_PROJECT, sandbox: true })).rejects.toMatchObject({ status: 409, message: words });
      await expect(r.must({ ...body, value: 'dist/**', dryRun: false })).rejects.toMatchObject({ status: 409, message: words });
      await expect(r.removeMust('m-830b', 'project', FIRST_PROJECT)).rejects.toMatchObject({ status: 409, message: words });
      expect((await r.must({ ...body, value: 'dist/**', dryRun: true })).duplicate).toBe(false);
      // The personal file is fine.
      expect((await r.set({ scope: 'mine', sandbox: true })).sandbox).toEqual({ on: true, from: 'mine' });
    } finally {
      fixtureBroken.scope = null;
    }
    expect((await r.read(FIRST_PROJECT, null)).rules.some((x) => x.must?.id === 'm-830b')).toBe(true);
  });

  it("a must made during a run marks nothing in it: a run's boundary lines match its frozen musts only", async () => {
    const r = rules();
    await r.must({ ...body, template: 'no-command', value: 'curl', from: 'Never touch the real Tako on port 8256.', dryRun: false });
    const a = await r.read(FIRST_PROJECT, 'solo-chat');
    expect(a.rules.find((x) => x.text === 'Never touch the real Tako on port 8256.')).toMatchObject({ caveat: null, madeMust: null, canMust: true });
    expect(a.rules.some((x) => x.kind === 'must')).toBe(false);
  });

  it('E70 removes from the file of its scope; an unknown id is 404', async () => {
    const r = rules();
    await r.removeMust('m-830b', 'project', FIRST_PROJECT);
    expect((await r.read(FIRST_PROJECT, null)).rules.some((x) => x.must?.id === 'm-830b')).toBe(false);
    await expect(r.removeMust('m-830b', 'project', FIRST_PROJECT)).rejects.toMatchObject({ status: 404 });
    await expect(r.removeMust('m-6c0d', 'mine', FIRST_PROJECT)).rejects.toMatchObject({ status: 404 });
  });
});

describe('E68 to E70 on the live server', () => {
  it('the paths, and the bodies with dry_run and the scope as E67', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const answers: Record<string, unknown> = {
      '/api/rules/suggest': { suggestion: null, why: 'Cannot be enforced: not a tool call.', cost: 0.0009 },
      '/api/rules/musts': JSON.parse(previewText),
      '/api/rules/musts/m-6c0d/delete': { deleted: 'm-6c0d' },
    };
    const fetchImpl = async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify(answers[String(url)]), { status: 200 });
    };
    const api = liveRules(fetchImpl);
    expect((await api.suggest('-Users-you-dev-shop', 'Write simply.')).why).toBe('Cannot be enforced: not a tool call.');
    expect((await api.must({ scope: 'project', project: '-Users-you-dev-shop', template: 'no-write', value: 'prod/**', from: 'Do not touch prod/.', dryRun: true })).rules)
      .toEqual(['permissions.deny: Edit(prod/**)']);
    await api.removeMust('m-6c0d', 'mine', '-Users-you-dev-shop');
    expect(calls).toEqual([
      { url: '/api/rules/suggest', body: { project: '-Users-you-dev-shop', text: 'Write simply.' } },
      { url: '/api/rules/musts', body: { scope: 'project', project: '-Users-you-dev-shop', template: 'no-write', value: 'prod/**', from: 'Do not touch prod/.', dry_run: true } },
      { url: '/api/rules/musts/m-6c0d/delete', body: { scope: 'mine' } },
    ]);
  });

  it.each([
    ['E68 without suggestion', '/api/rules/suggest', { why: null, cost: 0.001 }],
    ['E68 a template without its value', '/api/rules/suggest', { suggestion: { template: 'no-command' }, why: null, cost: 0.001 }],
    ['E69 without words', '/api/rules/musts', { ...JSON.parse(previewText), words: undefined }],
    ['E66 without caveat_on', '/api/rules', { switches: { no_coauthor: { on: true, from: 'default' }, commit_guard: { on: true, from: 'default' }, sandbox: { on: false, from: 'default' } }, frozen: false, rules: [] }],
  ])('%s fails loudly, never reaches the dialog as undefined', async (_name, url, answer) => {
    const fetchImpl = async () => new Response(JSON.stringify(answer), { status: 200 });
    const api = liveRules(fetchImpl);
    const call = url === '/api/rules/suggest' ? api.suggest('-p', 'Never push.')
      : url === '/api/rules/musts' ? api.must({ scope: 'mine', template: 'no-write', value: 'prod/**', from: null, dryRun: true })
        : api.read('-p', null);
    await expect(call).rejects.toBeInstanceOf(ParseError);
  });

  it("E69's 400 carries the server's words", async () => {
    const words = 'A path is a glob in the project, like prod/** — not /etc or ../x.';
    const fetchImpl = async () => new Response(JSON.stringify({ error: words }), { status: 400 });
    await expect(liveRules(fetchImpl).must({ scope: 'mine', template: 'no-write', value: '/etc', from: null, dryRun: true }))
      .rejects.toMatchObject({ status: 400, message: words });
  });
});
