import { describe, expect, it } from 'vitest';
import type { Account } from './contract';
import {
  accountRow, launchAccount, manyAccounts, pickerLabel, presetAccount, presetWords, runAccount, stageAccountWords,
  startedChip, switchNote, usageOrder, workSeatLine,
} from './accounts';
import { parseAccountReading, parseAccounts, parseAllRuns, parseEventLines, parseRules, parseTemplates } from './parse';
import { liveAccounts, liveServer } from './data';
import { stagesField, chooseStageAccount } from './models';
import { startBody } from './start';
import { recorded } from './fixtures.test-util';

const files = import.meta.glob('../fixtures/{accounts/*.json,templates-with-accounts.json,all-runs-two-accounts.json,account-switch*/events.jsonl}', {
  query: '?raw', import: 'default', eager: true,
});
const read = (path: string): string => {
  const text = files[`../fixtures/${path}`];
  if (typeof text !== 'string') throw new Error(`no fixture ${path}`);
  return text;
};
const ACCOUNTS: Account[] = parseAccounts(JSON.parse(read('accounts/list.json')));

describe('the recorded fixtures of api.md §45.12, read at the edge', () => {
  it('E80: default (Team, managed, logged in), private (Max, logged in), spare (never checked, not logged in)', () => {
    expect(ACCOUNTS.map((a) => [a.id, a.plan, a.managed, a.loggedIn, a.checked === null])).toEqual([
      ['default', 'team', true, true, false], ['private', 'max', false, true, false], ['spare', null, false, false, true],
    ]);
    expect(ACCOUNTS[0].dir).toBeNull();
    expect(ACCOUNTS[2].login).toBe("CLAUDE_CONFIG_DIR='/Users/you/.tako/accounts/spare' claude auth login");
  });

  it('E15 as recorded: two saved on default, solo on private, the rest null', () => {
    const t = parseTemplates(JSON.parse(read('templates-with-accounts.json'))).templates;
    expect(Object.fromEntries(t.map((x) => [x.name, x.account]))).toMatchObject({ two: 'default', solo: 'private', bugfix: null, quick: null });
  });

  it('E33: one entry per account with its reading and daily setting; rows name their account', () => {
    const all = parseAllRuns(JSON.parse(read('all-runs-two-accounts.json')));
    expect(all.accounts?.map((a) => [a.id, a.name, a.usage?.fiveHour?.used, a.dailyBudget?.mode])).toEqual([
      ['default', 'Work', 0.42, 'warn'], ['private', 'Private', 0.31, 'warn'],
    ]);
    expect(all.accounts?.[0].usage?.pace?.allowed).toBe(0.12);
    expect(all.accounts?.[1].usage?.pace).toBeNull();
    // §45.5's example writes `pace` beside `usage`: read into the reading when only there.
    const beside = { ...JSON.parse(read('all-runs-two-accounts.json')), projects: [] };
    beside.accounts[0].usage.pace = undefined;
    expect(parseAllRuns(beside).accounts?.[0].usage?.pace?.allowed).toBe(0.12);
    expect(all.projects.flatMap((p) => p.runs.map((r) => r.account))).toContain('private');
    // A server before §45: no accounts, rows null.
    expect(parseAllRuns({ projects: [] }).accounts).toBeNull();
  });

  it('a chat that switches: turn 3 names private, the old account and the copy; turn 4 stays on private', () => {
    const events = parseEventLines(read('account-switch/events.jsonl'));
    const switched = events.find((e) => e.type === 'block-continued' && e.accountFrom !== undefined);
    expect(switched).toMatchObject({ account: 'private', accountFrom: 'default', transcript: 'copy', turn: 3 });
    expect(events.find((e) => e.type === 'human-answered' && e.account !== undefined)).toMatchObject({ account: 'private', waiting: 6 });
    expect(launchAccount(events, 'work')).toBe('private');
    expect(launchAccount(events.slice(0, 6), 'work')).toBe('default');
  });

  it('the copy failed: a session-lost turn with its detail', () => {
    const events = parseEventLines(read('account-switch-lost/events.jsonl'));
    const lost = events.find((e) => e.type === 'block-continued' && e.reason === 'session-lost');
    expect(lost?.type === 'block-continued' && lost.detail).toMatch(/^copying the conversation to private failed: .*; started fresh with a recap$/);
  });

  it('E35 names the account it read; a server before it means default', () => {
    expect(parseAccountReading({ account: 'private', usage: null, refreshed: true })).toEqual({ account: 'private', usage: null });
    expect(parseAccountReading({ usage: null }).account).toBe('default');
  });

  it("E66's account and the managed row read as any other row", () => {
    const rules = parseRules({
      account: { id: 'default', name: 'Work', plan: 'team', org: 'Corp', managed: true },
      switches: {
        no_coauthor: { on: true, from: 'default' }, commit_guard: { on: true, from: 'default' },
        sandbox: { on: false, from: 'default', caveat_on: 'x' },
      },
      frozen: false, stage_count: null, problem: null,
      rules: [{ force: 'enforced', kind: 'managed', text: "Corp's managed settings may apply to runs on Work (Team). Tako cannot list them.", where: null, source: 'account default' }],
    });
    expect(rules.account).toEqual({ id: 'default', name: 'Work', plan: 'team', org: 'Corp', managed: true });
    expect(rules.rules[0]).toMatchObject({ kind: 'managed', force: 'enforced', source: 'account default' });
  });
});

describe('words and presets (api.md §45.11)', () => {
  it('one account: nothing shows', () => {
    expect(manyAccounts([ACCOUNTS[0]])).toBe(false);
    expect(manyAccounts(null)).toBe(false);
    expect(manyAccounts(ACCOUNTS)).toBe(true);
  });

  it('the picker and the panel name an account by name, email and plan', () => {
    expect(pickerLabel(ACCOUNTS[1])).toBe('Private · Max');
    expect(pickerLabel(ACCOUNTS[2])).toBe('Spare');
    expect(accountRow(ACCOUNTS[0])).toBe('Work · you@corp.example · Team');
  });

  it('the preset follows §45.2: pipeline, then project, then default, with where it comes from', () => {
    expect(presetAccount('default', 'private')).toEqual({ id: 'default', from: 'pipeline' });
    expect(presetAccount(null, 'private')).toEqual({ id: 'private', from: 'project' });
    expect(presetAccount(null, null)).toEqual({ id: 'default', from: 'default' });
    expect(presetWords(ACCOUNTS, presetAccount('default', null))).toBe('Work (pipeline)');
    expect(presetWords(ACCOUNTS, presetAccount(null, 'private'))).toBe('Private (project)');
  });

  it('the work-seat line only for a managed account that comes from default, and not once another is chosen', () => {
    expect(workSeatLine(ACCOUNTS, presetAccount(null, null), undefined))
      .toBe("Runs on Work (Corp, Team): neither this pipeline nor this project has an account of its own. Corp's settings apply.");
    expect(workSeatLine(ACCOUNTS, presetAccount('default', null), undefined)).toBeNull();
    expect(workSeatLine(ACCOUNTS, presetAccount(null, null), 'private')).toBeNull();
    const unmanaged = ACCOUNTS.map((a) => ({ ...a, managed: false }));
    expect(workSeatLine(unmanaged, presetAccount(null, null), undefined)).toBeNull();
  });

  it('the switch note names the account the chat goes to', () => {
    expect(switchNote('Private')).toBe('Tako copies this conversation to Private. The first turn there costs more (no shared cache).');
  });

  it('the usage line puts the account in use first', () => {
    const list = parseAllRuns(JSON.parse(read('all-runs-two-accounts.json'))).accounts ?? [];
    expect(usageOrder(list, 'private').map((a) => a.id)).toEqual(['private', 'default']);
    expect(usageOrder(list, null).map((a) => a.id)).toEqual(['default', 'private']);
  });
});

describe('from the log (api.md §45.4)', () => {
  const mixed = recorded('mixed-accounts');

  it("the header says mixed when stages use two accounts, each stage's in the tooltip", () => {
    expect(runAccount(mixed.events)).toEqual({ id: 'private', from: 'project' });
    expect(startedChip(ACCOUNTS, mixed.graph, mixed.events)).toMatchObject({
      label: 'mixed', title: 'fix: Private\nreview: Work\nqa: Private\nexplain: Private', checked: null,
    });
  });

  it('an account since removed (E85) is named "(missing)", never as if it were there', () => {
    const left = ACCOUNTS.filter((a) => a.id !== 'private');
    expect(startedChip(left, mixed.graph, mixed.events).title).toBe('fix: private (missing)\nreview: Work\nqa: private (missing)\nexplain: private (missing)');
    const one = mixed.events.map((e) => (e.type === 'run-started' ? { ...e, stages: {} } : e)).filter((e) => e.type !== 'block-started' || e.block !== 'review');
    expect(startedChip(left.filter((a) => a.id === 'default'), mixed.graph, one)).toMatchObject({ label: 'private (missing)', checked: 'private' });
  });

  it('one account for every stage: its name; a run from before: the default', () => {
    const one = mixed.events.map((e) => (e.type === 'run-started' ? { ...e, stages: {} } : e)).filter((e) => e.type !== 'block-started' || e.block !== 'review');
    expect(startedChip(ACCOUNTS, mixed.graph, one)).toMatchObject({ label: 'Private', title: null, checked: 'private' });
    expect(startedChip(ACCOUNTS, mixed.graph, recorded('bugfix-stage-models').events)).toMatchObject({ label: 'Work', checked: 'default' });
  });

  it("stage details name §45.2's from: the project's, this run's own, a chat's switch", () => {
    expect(stageAccountWords(ACCOUNTS, mixed.events, 'fix')).toBe('Account: Private (project)');
    expect(stageAccountWords(ACCOUNTS, mixed.events, 'review')).toBe('Account: Work (this run)');
    const chat = parseEventLines(read('account-switch/events.jsonl'));
    expect(stageAccountWords(ACCOUNTS, chat, 'work')).toBe('Account: Private (chat)');
    expect(stageAccountWords(ACCOUNTS, chat.slice(0, 6), 'work')).toBe('Account: Work (default)');
  });
});

describe('bodies (api.md §45.7)', () => {
  it("a stage's own account goes into stages; cleared, the stage leaves", () => {
    const one = chooseStageAccount({ fix: { model: 'opus' } }, 'review', 'default');
    expect(stagesField(one)).toEqual({ stages: { fix: { model: 'opus' }, review: { account: 'default' } } });
    expect(chooseStageAccount(one, 'review', undefined)).toEqual({ fix: { model: 'opus' } });
  });

  it("E4 sends a change at Start as `account`; none, no field", () => {
    const { graph } = recorded('bugfix-stage-models');
    const draft = { values: { ticket: 't', builder: 'b' }, skipped: [] };
    expect(startBody(graph, draft).account).toBeUndefined();
    expect(startBody(graph, { ...draft, account: 'private' }).account).toBe('private');
  });

  it('the live server calls E80 to E84 and E35 with the account', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const answers: Record<string, unknown> = {
      '/api/accounts': { accounts: [] },
      '/api/accounts/check': { accounts: [] },
      '/api/projects/p/account': { project: { id: 'p', name: 'blog', path: '/b', source: 'added', used: null, account: 'private' } },
      '/api/projects/p/pipelines/release/account': { pipeline: 'release', account: null },
      '/api/usage/refresh': { account: 'private', usage: null, refreshed: true },
    };
    const fetchImpl = async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
      const added = { account: { id: 'private', name: 'Private', dir: '/d', logged_in: false, checked: null, login: 'x' } };
      return new Response(JSON.stringify(url === '/api/accounts' && init?.method === 'POST' ? added : answers[url]), {
        headers: { 'content-type': 'application/json' },
      });
    };
    const api = liveAccounts(fetchImpl);
    await api.list();
    expect((await api.save({ name: 'Private' })).loggedIn).toBe(false);
    await api.check('private');
    expect((await api.setProject('p', 'private')).account).toBe('private');
    expect(await api.setPipeline('p', 'release', null)).toEqual({ pipeline: 'release', account: null });
    expect((await liveServer(fetchImpl).refreshAccountUsage('private', 300)).account).toBe('private');
    expect(calls.map((c) => [c.url, c.body])).toEqual([
      ['/api/accounts', undefined],
      ['/api/accounts', { name: 'Private' }],
      ['/api/accounts/check', { id: 'private' }],
      ['/api/projects/p/account', { account: 'private' }],
      ['/api/projects/p/pipelines/release/account', { account: null }],
      ['/api/usage/refresh', { max_age: 300, account: 'private' }],
    ]);
  });
});

describe('a chat that switched account (api.md §45.8)', () => {
  it("turns after the switch carry their account; a failed copy is one line on the new account, the fresh words once", async () => {
    const { chatOf } = await import('./chat');
    const ok = chatOf(parseEventLines(read('account-switch/events.jsonl')), 'work', 1, [], null);
    expect(ok.items.flatMap((i) => (i.kind === 'turn-end' ? [i.account] : []))).toEqual([null, null, 'private', 'private']);
    expect(ok.items.some((i) => i.kind === 'not-moved')).toBe(false);
    const lost = chatOf(parseEventLines(read('account-switch-lost/events.jsonl')), 'work', 1, [], null);
    expect(lost.items.filter((i) => i.kind === 'not-moved')).toEqual([{ kind: 'not-moved', key: 'moved9', account: 'private' }]);
    expect(lost.items.flatMap((i) => (i.kind === 'turn-end' ? [i.text] : []))).toEqual([null, null, null, null]);
  });

  it('the history says the lost conversation started fresh, never naming an account id', async () => {
    const { blockHistory } = await import('./history');
    const { graph } = recorded('account-switch');
    const events = parseEventLines(read('account-switch-lost/events.jsonl'));
    const lines = blockHistory(graph.blocks[0], events, []).flatMap((g) => g.lines.map((l) => JSON.stringify(l)));
    expect(lines.some((l) => l.includes('started fresh with a recap'))).toBe(true);
    expect(lines.some((l) => l.includes('to private'))).toBe(false);
  });
});
