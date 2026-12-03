import { describe, expect, it } from 'vitest';
import type { RuleRow } from './contract';
import { parseRules } from './parse';
import { guardWords, mustStatus, switchDoesWords, switchOfChoice, pickOf, suggestWords, whenWords, ruleGroups, ruleLabel, rowsHeading, shortSource, switchRowLine, switchSource, whereWords } from './rules';
import mustsText from '../fixtures/rules/musts.json?raw';
import runText from '../fixtures/rules/run.json?raw';
import guardOffText from '../fixtures/rules/guard-off.json?raw';
import newText from '../fixtures/rules/new.json?raw';
import noneText from '../fixtures/rules/none.json?raw';
import perlText from '../fixtures/rules/perl-missing.json?raw';

const row = (over: Partial<RuleRow>): RuleRow => ({
  force: 'enforced', kind: 'hook', name: null, effect: null, text: 'x', caveat: null, where: null, source: 'Tako', changed: null, must: null, madeMust: null, canMust: false, ...over,
});

describe('a row is labelled in plain words', () => {
  it.each([
    [row({ kind: 'mode', text: 'Permission mode: manual' }), null],
    [row({ kind: 'permission', effect: 'deny' }), 'Permission deny'],
    [row({ kind: 'permission', effect: 'ask' }), 'Permission ask'],
    [row({ kind: 'permission', effect: 'allow' }), 'Permission allow'],
    [row({ kind: 'hook' }), 'Hook'],
    [row({ kind: 'setting' }), 'Setting'],
    [row({ kind: 'tools' }), 'Tools'],
    [row({ force: 'advice', kind: 'instructions' }), 'Instructions file'],
    [row({ force: 'advice', kind: 'agent', text: 'Agent backend-engineer' }), null],
    [row({ force: 'advice', kind: 'agent' }), 'Agent'],
    [row({ force: 'advice', kind: 'framework', text: 'Framework full: appended prompt' }), null],
    [row({ kind: 'sandbox' }), 'sandbox'],
  ])('%#: %s', (r, label) => {
    expect(ruleLabel(r)).toBe(label);
  });
});

const answer = (rules: RuleRow[], notInForce: string[] = []) => ({ rules, notInForce });
const guardOn = row({ kind: 'switch', name: 'commit_guard', text: 'Commits ask first: yes', caveat: 'It sees the command, not what a script runs' });
const coauthorRow = row({ force: 'advice', kind: 'switch', name: 'no_coauthor', text: 'Co-author line: removed', caveat: 'Removed from Claude\'s instructions; Claude could still write one', source: '.tako/rules.json' });

describe('the groups: Enforced, Advice only, Not in force', () => {
  it('in that order whatever order the rows come in, each in the server order', () => {
    const groups = ruleGroups(answer([
      row({ force: 'advice', kind: 'instructions', text: 'CLAUDE.md' }),
      row({ kind: 'hook', text: 'b' }),
      coauthorRow,
      row({ force: 'advice', kind: 'framework', text: 'f' }),
      guardOn,
    ], ['~/.claude/settings.json: not read']));
    expect(groups.map((g) => g.title)).toEqual(['Enforced', 'Advice only', 'Not in force']);
    expect(groups[0].rows.map((r) => r.text)).toEqual(['b', 'Commits ask first: yes']);
    expect(groups[1].rows.map((r) => r.text)).toEqual(['CLAUDE.md', 'Co-author line: removed', 'f']);
    expect(groups[2].rows.map((r) => r.text)).toEqual(['~/.claude/settings.json: not read']);
  });

  // PO rule: the server decides a row's group, text and caveat; the UI never re-decides them from `switches`.
  it.each([
    ['guard on', guardOn, 'Enforced', 'It sees the command, not what a script runs'],
    ['guard without perl', row({ force: 'advice', kind: 'switch', name: 'commit_guard', text: 'Commits ask first: no', caveat: 'perl not found: the guard cannot run' }), 'Advice only', 'perl not found: the guard cannot run'],
    ['guard off', row({ kind: 'switch', name: 'commit_guard', text: 'Commits ask first: no', caveat: 'Commits still ask unless a rule allows git', source: '~/.tako/rules.json' }), 'Enforced', 'Commits still ask unless a rule allows git'],
    ['co-author off', row({ force: 'advice', kind: 'switch', name: 'no_coauthor', text: 'Co-author line: Claude adds it' }), 'Advice only', null],
  ] as const)('%s: the server group, text and caveat', (_, r, group, caveat) => {
    const [g] = ruleGroups(answer([r]));
    expect([g.title, g.rows[0].text, g.rows[0].caveat]).toEqual([group, r.text, caveat]);
  });

  it('a switch has no label and says who set it; paths short; words not monospace', () => {
    const [enforced, advice] = ruleGroups(answer([guardOn, row({ kind: 'permission', effect: 'allow', text: 'Bash(git:*)', source: '/Users/you/dev/Tako/.claude/settings.json' }), coauthorRow]), { projectPath: '/Users/you/dev/Tako', projectName: 'Tako' });
    expect(advice.rows[0]).toMatchObject({ label: null, source: 'set for Tako', sourceIsPath: false, code: false });
    expect(enforced.rows[0]).toMatchObject({ label: null, source: 'default', sourceIsPath: false, code: false });
    expect(enforced.rows[1]).toMatchObject({ label: 'Permission allow', code: true, source: '.claude/settings.json', sourceIsPath: true });
  });

  it('boundary rows go under Advice only, in their own part after instruction files and agents, unlabelled', () => {
    const boundary = (text: string) => row({ force: 'advice', kind: 'boundary', text, source: 'Task text' });
    const [, advice] = ruleGroups(answer([
      guardOn, boundary('Do not commit.'), row({ force: 'advice', kind: 'instructions', text: 'CLAUDE.md' }),
      row({ force: 'advice', kind: 'agent', text: 'Agent backend-engineer' }), boundary('No new screens.'),
    ]));
    expect(advice.rows.map((r) => [r.label, r.text])).toEqual([['Instructions file', 'CLAUDE.md'], ['Agent', 'backend-engineer']]);
    expect(advice.sub?.title).toBe('Boundaries in your prompt');
    expect(advice.sub?.rows.map((r) => [r.label, r.text, r.source, r.sourceIsPath, r.code])).toEqual([
      [null, 'Do not commit.', 'Task text', false, false],
      [null, 'No new screens.', 'Task text', false, false],
    ]);
    // Only boundaries: the group still shows, with its part.
    expect(ruleGroups(answer([boundary('x')])).map((g) => g.title)).toEqual(['Advice only']);
  });

  it('leaves out an empty group', () => {
    expect(ruleGroups(answer([row({})])).map((g) => g.title)).toEqual(['Enforced']);
    expect(ruleGroups(answer([]))).toEqual([]);
  });
});

describe('where, sources and switches in words', () => {
  it('names the blocks, or nothing for all', () => {
    expect(whereWords(null)).toBeNull();
    expect(whereWords(['fix', 'work'], (id) => id.toUpperCase())).toBe('in FIX, WORK');
  });

  it('a path in the project as the project sees it', () => {
    expect(shortSource('/Users/you/dev/Tako/CLAUDE.md', '/Users/you/dev/Tako')).toBe('CLAUDE.md');
    expect(shortSource('/Users/you/dev/Takoshop/CLAUDE.md', '/Users/you/dev/Tako')).toBe('/Users/you/dev/Takoshop/CLAUDE.md');
    expect(shortSource('~/.claude/CLAUDE.md', null)).toBe('~/.claude/CLAUDE.md');
  });

  it.each([
    ['.tako/rules.json', 'set for Tako'],
    ['/Users/you/dev/Tako/.tako/rules.json', 'set for Tako'],
    ['~/.tako/rules.json', 'set by you'],
    ['Tako', 'default'],
  ])('switch source %s', (source, words) => {
    expect(switchSource(source, 'Tako')).toBe(words);
  });

  it("New run's line is E66's own switch row: its text, who set it, its caveat", () => {
    const perl = row({ force: 'advice', kind: 'switch', name: 'commit_guard', text: 'Commits ask first: no', caveat: 'perl not found: the guard cannot run' });
    expect(switchRowLine([coauthorRow, perl], 'commit_guard', 'Tako')).toEqual({ text: 'Commits ask first: no, default', caveat: 'perl not found: the guard cannot run' });
    expect(switchRowLine([coauthorRow], 'no_coauthor', 'Tako')?.text).toBe('Co-author line: removed, set for Tako');
    expect(switchRowLine([], 'no_coauthor', 'Tako')).toBeNull();
  });

  it.each([
    ['solo-chat', true, true, 'This chat keeps the rules it started with'],
    ['r1', true, false, 'This run keeps the rules it started with'],
    ['r1', false, false, 'Not recorded: this run started before rules were recorded'],
    [null, false, false, 'A new run in Tako gets these rules'],
  ] as const)('heading of %s', (run, frozen, chat, words) => {
    expect(rowsHeading(run, frozen, chat, 'Tako')).toBe(words);
  });
});

describe('the recorded answers parse', () => {
  it.each([['run', runText], ['guard-off', guardOffText], ['new', newText], ['none', noneText], ['perl-missing', perlText], ['musts', mustsText]])('%s.json', (_, text) => {
    const a = parseRules(JSON.parse(text));
    expect(a.rules.length).toBeGreaterThan(0);
    // The server's order: no enforced row after an advice row.
    const firstAdvice = a.rules.findIndex((r) => r.force === 'advice');
    expect(firstAdvice === -1 || a.rules.slice(firstAdvice).every((r) => r.force === 'advice')).toBe(true);
  });

  it('refuses a row whose force is neither enforced nor advice', () => {
    const bad = JSON.parse(runText);
    bad.rules[0].force = 'strong';
    expect(() => parseRules(bad)).toThrow(/force/);
  });
});

describe('a must row (api.md §41.8)', () => {
  const must = (over: Partial<RuleRow>) => row({
    kind: 'must', text: 'Claude may not change files in prod/**', caveat: 'Enforced for file edits and shell writes; a program can still write',
    source: '.tako/rules.json', must: { id: 'm-91be', template: 'no-write', scope: 'project', from: 'Do not touch prod/.' }, ...over,
  });

  // House rule: never a bare "Enforced"; the server's caveat on the same line, restyled, never re-decided.
  it.each([
    ['no-write', 'Enforced for file edits and shell writes; a program can still write', 'Enforced · for file edits and shell writes; a program can still write'],
    ['no-read', 'Enforced for file reads and shell reads; a program can still read', 'Enforced · for file reads and shell reads; a program can still read'],
    ['no-host', 'Enforced for web fetches and commands that name the host; a program can still connect', 'Enforced · for web fetches and commands that name the host; a program can still connect'],
    ['no-command', 'It sees the command, not what a script runs', 'Enforced · It sees the command, not what a script runs'],
    ['ask-command', 'Stages: never, nobody can answer. It sees the command, not what a script runs', 'Enforced · Stages: never, nobody can answer. It sees the command, not what a script runs'],
  ] as const)('%s: its caveat on the line', (_, caveat, line) => {
    expect(mustStatus({ force: 'enforced', caveat })).toBe(line);
  });

  it('no caveat (the sandbox covers it): no line, never a bare "Enforced"; without perl it says Advice only', () => {
    expect(mustStatus({ force: 'enforced', caveat: null })).toBeNull();
    expect(mustStatus({ force: 'advice', caveat: 'perl not found: the must hook cannot run' })).toBe('Advice only · perl not found: the must hook cannot run');
  });

  it('labelled Must; the caveat moves to its line; "from: <line>"; its file in words; no Make it a must', () => {
    const [g] = ruleGroups({ rules: [must({ canMust: true })], notInForce: [] }, { projectName: 'shop' });
    expect(g.rows[0]).toMatchObject({
      label: 'Must', caveat: null, status: 'Enforced · for file edits and shell writes; a program can still write',
      from: 'from: Do not touch prod/.', source: 'set for shop', sourceIsPath: false, canMust: false,
    });
    // musts.json: both musts without the sandbox carry their limit on the line.
    const [enforced] = ruleGroups(parseRules(JSON.parse(mustsText)));
    expect(enforced.rows.filter((r) => r.must !== null).map((r) => r.status)).toEqual([
      'Enforced · It sees the command, not what a script runs', 'Enforced · for file edits and shell writes; a program can still write',
    ]);
  });

  it('a boundary row prefills the dialog with its line; any other row starts empty', () => {
    const [advice] = ruleGroups({ rules: [
      row({ force: 'advice', kind: 'instructions', text: 'CLAUDE.md', canMust: true }),
      row({ force: 'advice', kind: 'boundary', text: 'Do not commit.', canMust: true }),
    ], notInForce: [] });
    expect([advice.rows[0].line, advice.sub?.rows[0].line]).toEqual(['', 'Do not commit.']);
  });
});

describe("E68's pick preselects one of six, or nothing", () => {
  it.each([
    [{ suggestion: { template: 'no-command', value: 'git push' }, why: null, cost: 0.0011 }, { choice: 'no-command', value: 'git push' }],
    [{ suggestion: { template: 'none' }, why: 'Cannot be enforced: not a tool call.', cost: 0.0009 }, { choice: 'cannot', value: null }],
    // The call failed or found nothing usable: nothing preselected.
    [{ suggestion: null, why: 'Claude gave no pick (exit 1). Pick a template yourself.', cost: 0.0008 }, { choice: null, value: null }],
    [{ suggestion: { template: 'commit-guard' }, why: 'The commit guard already does this.', cost: 0.001 }, { choice: 'commit-guard', value: null }],
    [{ suggestion: { template: 'co-author' }, why: 'w', cost: 0.0012 }, { choice: 'co-author', value: null }],
  ] as const)('%#', (s, pick) => {
    expect(pickOf(s)).toEqual(pick);
  });
});

describe("the dialog's own words", () => {
  it('Ask before commits by its name, never "commit guard"', () => {
    expect(guardWords(false, 'Tako')).toBe('Ask before commits does this; it is off for Tako.');
    expect(guardWords(true, 'me')).toBe('Ask before commits: on for me');
    expect(switchDoesWords('no_coauthor', false, 'Tako')).toBe('Remove co-author line does this; it is off for Tako.');
    expect(switchDoesWords('no_coauthor', true, 'Tako')).toBe('Remove co-author line: on for Tako');
    expect([switchOfChoice('commit-guard'), switchOfChoice('co-author'), switchOfChoice('no-write'), switchOfChoice(null)])
      .toEqual(['commit_guard', 'no_coauthor', null, null]);
  });

  it('who picked, and the cost', () => {
    expect(suggestWords(true, 0.0011)).toBe('Picked by Claude · $0.001');
    expect(suggestWords(false, 0.0008)).toBe('Asked Claude · $0.001');
  });

  it.each([
    [true, true, 'From the next run or chat. This chat keeps its rules.'],
    [true, false, 'From the next run or chat. This run keeps its rules.'],
    [false, false, 'From the next run or chat.'],
  ] as const)('run %s, chat %s', (run, chat, words) => {
    expect(whenWords(run, chat)).toBe(words);
  });
});
