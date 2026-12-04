import { describe, expect, it } from 'vitest';
import type { RuleRow } from './contract';
import { parseRules } from './parse';
import { guardWords, mustStatus, switchDoesWords, switchOfChoice, pickOf, suggestWords, whenWords, ruleGroups, textParts, rowsHeading, shortSource, switchRowLine, switchSource, whereWords } from './rules';
import mustsText from '../fixtures/rules/musts.json?raw';
import runText from '../fixtures/rules/run.json?raw';
import guardOffText from '../fixtures/rules/guard-off.json?raw';
import newText from '../fixtures/rules/new.json?raw';
import noneText from '../fixtures/rules/none.json?raw';
import perlText from '../fixtures/rules/perl-missing.json?raw';

const row = (over: Partial<RuleRow>): RuleRow => ({
  force: 'enforced', kind: 'hook', name: null, effect: null, text: 'x', caveat: null, where: null, source: 'Tako', changed: null, detail: null, must: null, madeMust: null, canMust: false, ...over,
});

describe("a row's headline is the server's plain text; a value in backticks is code", () => {
  it.each([
    ['Claude cannot run `git push --force …`', [['Claude cannot run ', false], ['git push --force …', true]]],
    ['Claude can use `create_issue` (MCP server `github`) without asking',
      [['Claude can use ', false], ['create_issue', true], [' (MCP server ', false], ['github', true], [') without asking', false]]],
    ['Stages edit files without asking', [['Stages edit files without asking', false]]],
    // An unpaired backtick is text, as typed.
    ['Run `make', [['Run `make', false]]],
  ] as const)('%s', (text, parts) => {
    expect(textParts(text).map((p) => [p.text, p.code])).toEqual(parts);
  });

  it('text, caveat and detail as the server gave them; no label of the UI\'s own', () => {
    const [g] = ruleGroups(answer([row({
      kind: 'permission', effect: 'deny', text: 'Claude cannot run `git push --force …`', caveat: 'A script that runs it is not caught',
      detail: 'deny Bash(git push --force:*)',
    })]));
    expect(g.rows[0]).toMatchObject({
      text: 'Claude cannot run `git push --force …`', caveat: 'A script that runs it is not caught', detail: 'deny Bash(git push --force:*)',
    });
    expect(g.rows[0]).not.toHaveProperty('label');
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

  it('a switch says who set it; paths short', () => {
    const [enforced, advice] = ruleGroups(answer([guardOn, row({ kind: 'permission', effect: 'allow', text: 'Bash(git:*)', source: '/Users/you/dev/Tako/.claude/settings.json' }), coauthorRow]), { projectPath: '/Users/you/dev/Tako', projectName: 'Tako' });
    expect(advice.rows[0]).toMatchObject({ source: 'set for Tako', sourceIsPath: false });
    expect(enforced.rows[0]).toMatchObject({ source: 'default', sourceIsPath: false });
    expect(enforced.rows[1]).toMatchObject({ source: '.claude/settings.json', sourceIsPath: true });
  });

  it('boundary rows go under Advice only, in their own part after instruction files and agents, unlabelled', () => {
    const boundary = (text: string) => row({ force: 'advice', kind: 'boundary', text, source: 'Task text' });
    const [, advice] = ruleGroups(answer([
      guardOn, boundary('Do not commit.'), row({ force: 'advice', kind: 'instructions', text: 'CLAUDE.md' }),
      row({ force: 'advice', kind: 'agent', text: 'Agent backend-engineer' }), boundary('No new screens.'),
    ]));
    expect(advice.rows.map((r) => r.text)).toEqual(['CLAUDE.md', 'Agent backend-engineer']);
    expect(advice.sub?.title).toBe('Boundaries in your prompt');
    expect(advice.sub?.rows.map((r) => [r.text, r.source, r.sourceIsPath, r.parts])).toEqual([
      ['Do not commit.', 'Task text', false, [{ text: 'Do not commit.', code: false }]],
      ['No new screens.', 'Task text', false, [{ text: 'No new screens.', code: false }]],
    ]);
    // A boundary is the user's line as typed: a backtick in it is not code.
    expect(ruleGroups(answer([boundary('Never run `rm`.')]))[0].sub?.rows[0].parts).toEqual([{ text: 'Never run `rm`.', code: false }]);
    // Only boundaries: the group still shows, with its part.
    expect(ruleGroups(answer([boundary('x')])).map((g) => g.title)).toEqual(['Advice only']);
  });

  it('a switch that is off (force "off") leads Not in force, with its headline and caveat; never under Advice only', () => {
    const off = row({ force: 'off', kind: 'switch', name: 'sandbox', text: 'Commands are not fenced in', caveat: 'A program can write anywhere', detail: 'Sandbox off' });
    const groups = ruleGroups(answer([guardOn, off, coauthorRow], ['~/.claude/settings.json: not read']));
    expect(groups.map((g) => g.title)).toEqual(['Enforced', 'Advice only', 'Not in force']);
    expect(groups[1].rows.map((r) => r.text)).toEqual([coauthorRow.text]);
    expect(groups[2].rows.map((r) => [r.text, r.caveat, r.detail])).toEqual([
      ['Commands are not fenced in', 'A program can write anywhere', 'Sandbox off'], ['~/.claude/settings.json: not read', null, null],
    ]);
    expect(ruleGroups(answer([off])).map((g) => g.title)).toEqual(['Not in force']);
  });

  it('leaves out an empty group', () => {
    expect(ruleGroups(answer([row({})])).map((g) => g.title)).toEqual(['Enforced']);
    expect(ruleGroups(answer([]))).toEqual([]);
  });
});

describe('where, sources and switches in words', () => {
  // api.md §40.5 "Where": the server keeps the full list; the UI words it.
  it.each([
    ['a chat or New run (stage_count null)', ['work'], null, null],
    ['one stage', ['work'], 1, null],
    // Every stage: nothing, so the rows for a few stand out.
    ['null in a run: all of them', null, 28, null],
    ['every stage named', ['a', 'b', 'c', 'd'], 4, null],
    ['one of many', ['fix'], 28, { line: 'in FIX', names: null }],
    ['three', ['fix', 'review', 'qa'], 28, { line: 'in FIX, REVIEW, QA', names: null }],
    ['four of 28: folded', ['a', 'b', 'c', 'd'], 28, { line: 'in 4 of 28 stages', names: 'A, B, C, D' }],
    ['none', [], 28, null],
  ] as const)('%s', (_, where, count, view) => {
    expect(whereWords(where, count, (id) => id.toUpperCase())).toEqual(view);
  });

  it("a row's where follows the answer's stage_count", () => {
    const [g] = ruleGroups({ ...answer([row({ where: ['fix'] })]), stageCount: 5 }, { nameOf: (id) => `${id}!` });
    expect(g.rows[0].where).toEqual({ line: 'in fix!', names: null });
    expect(ruleGroups(answer([row({ where: ['fix'] })]))[0].rows[0].where).toBeNull();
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
    expect(switchRowLine([coauthorRow, perl], 'commit_guard', 'Tako')).toEqual({ text: 'Commits ask first: no', source: 'default', caveat: 'perl not found: the guard cannot run' });
    expect(switchRowLine([coauthorRow], 'no_coauthor', 'Tako')).toMatchObject({ text: 'Co-author line: removed', source: 'set for Tako' });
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
    // The server's order: enforced, then advice, then off.
    const rank = { enforced: 0, advice: 1, off: 2 };
    const ranks = a.rules.map((r) => rank[r.force]);
    expect(ranks).toEqual([...ranks].sort((x, y) => x - y));
  });

  it('refuses a row whose force is not enforced, advice or off', () => {
    const bad = JSON.parse(runText);
    bad.rules[0].force = 'strong';
    expect(() => parseRules(bad)).toThrow(/force/);
  });
});

describe('a must row (api.md §41.8)', () => {
  const WRITE = "Blocks Claude's edits and shell writes. A program Claude starts (python3, a script) can still write there";
  const must = (over: Partial<RuleRow>) => row({
    kind: 'must', text: 'Claude may not change files in prod/**', caveat: WRITE, detail: 'permissions.deny: Edit(prod/**)',
    source: '.tako/rules.json', must: { id: 'm-91be', template: 'no-write', scope: 'project', from: 'Do not touch prod/.' }, ...over,
  });

  // House rule: never a bare "Enforced"; the server's caveat on the same line, never re-decided (api.md §41.7's words).
  it.each([
    ['no-write', WRITE],
    ['no-read', "Blocks Claude's reads and shell reads. A program Claude starts can still read there"],
    ['no-host', 'Blocks web fetches and commands that name the host. A program Claude starts can still connect'],
    ['no-command', 'A script that runs it is not caught'],
    ['ask-command', 'In stages it is refused: no one is there to answer. A script that runs it is not caught'],
  ] as const)('%s: its caveat on the line', (_, caveat) => {
    expect(mustStatus({ force: 'enforced', caveat })).toBe(`Enforced · ${caveat}`);
  });

  it('a caveat from before the plain words that starts "Enforced" is not said twice', () => {
    expect(mustStatus({ force: 'enforced', caveat: 'Enforced for file edits and shell writes; a program can still write' }))
      .toBe('Enforced · for file edits and shell writes; a program can still write');
  });

  it('no caveat (the sandbox covers it): no line, never a bare "Enforced"; without perl it says Advice only', () => {
    expect(mustStatus({ force: 'enforced', caveat: null })).toBeNull();
    expect(mustStatus({ force: 'advice', caveat: "perl was not found, so Tako's check cannot run" })).toBe("Advice only · perl was not found, so Tako's check cannot run");
  });

  it('the caveat moves to its line; the exact rules muted; "from: <line>"; its file in words; no Make it a must', () => {
    const [g] = ruleGroups({ rules: [must({ canMust: true })], notInForce: [] }, { projectName: 'shop' });
    expect(g.rows[0]).toMatchObject({
      caveat: null, status: `Enforced · ${WRITE}`, detail: 'permissions.deny: Edit(prod/**)',
      from: 'from: Do not touch prod/.', source: 'set for shop', sourceIsPath: false, canMust: false,
    });
    // musts.json: both musts without the sandbox carry their limit on the line.
    const [enforced] = ruleGroups(parseRules(JSON.parse(mustsText)));
    const statuses = enforced.rows.filter((r) => r.must !== null).map((r) => r.status);
    expect(statuses).toHaveLength(2);
    for (const line of statuses) expect(line).toMatch(/^Enforced · ./);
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
