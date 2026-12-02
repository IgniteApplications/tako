import { describe, expect, it } from 'vitest';
import type { ClaudeCommand, Snippet } from './contract';
import {
  boxTrigger, pickerPlace, shortFolder, slashTrigger, firstLine, insertAt, insertCommand, matchingCommands, openTrigger, pickerKey, searchSnippets, snippetName, snippetTrigger, titleFrom,
} from './snippets';

/** The trigger with the cursor at the end of `text`. */
const at = (text: string) => snippetTrigger(text, text.length);

describe('the # trigger (api.md §39.5)', () => {
  it.each([
    ['#a', { start: 0, query: 'a', kind: '#' }],
    ['#lev', { start: 0, query: 'lev', kind: '#' }],
    ['please #leverage', { start: 7, query: 'leverage', kind: '#' }],
    ['line one\n#we', { start: 9, query: 'we', kind: '#' }],
    ['tab\t#Über', { start: 4, query: 'Über', kind: '#' }],
    ['#we-have-3', { start: 0, query: 'we-have-3', kind: '#' }],
  ])('%j opens with %j', (text, want) => {
    expect(at(text)).toEqual(want);
  });

  it.each([
    ['# '], ['# heading'], ['#1'], ['#123 is the issue'], ['C#'], ['x#a'], ['see C#a'], ['#'], ['#lev '], ['#lev more'], ['plain'],
  ])('%j stays plain', (text) => {
    expect(at(text)).toBeNull();
  });

  it('only the text before the cursor counts', () => {
    expect(snippetTrigger('#lev and more', 4)).toEqual({ start: 0, query: 'lev', kind: '#' });
    expect(snippetTrigger('#lev and more', 6)).toBeNull();
  });

  it('Escape keeps #query: the picker stays closed at that #, the text is untouched; a new # opens again', () => {
    const text = 'see #lev';
    expect(openTrigger(text, text.length, null)).toEqual({ start: 4, query: 'lev', kind: '#' });
    expect(openTrigger(text, text.length, 4)).toBeNull();
    expect(openTrigger(`${text}er`, text.length + 2, 4)).toBeNull();
    expect(openTrigger(`${text} #we`, text.length + 4, 4)).toEqual({ start: 9, query: 'we', kind: '#' });
  });
});

describe('the picker keys', () => {
  it.each([
    ['ArrowDown', 0, 3, { kind: 'move', active: 1 }],
    ['ArrowDown', 2, 3, { kind: 'move', active: 0 }],
    ['ArrowUp', 0, 3, { kind: 'move', active: 2 }],
    ['Enter', 1, 3, { kind: 'insert', active: 1 }],
    ['Tab', 2, 3, { kind: 'insert', active: 2 }],
    ['Escape', 1, 3, { kind: 'close' }],
    ['a', 1, 3, { kind: 'none' }],
    ['Enter', 0, 0, { kind: 'none' }],
  ] as const)('%s at %i of %i: %j', (key, active, count, want) => {
    expect(pickerKey(key, active, count)).toEqual(want);
  });

  it('Enter inserts and never sends while open; Shift+Enter and composing stay the box\'s', () => {
    expect(pickerKey('Enter', 0, 2).kind).toBe('insert');
    expect(pickerKey('Enter', 0, 2, { shift: true }).kind).toBe('none');
    expect(pickerKey('Enter', 0, 2, { composing: true }).kind).toBe('none');
  });
});

describe('inserting', () => {
  it('a snippet replaces #query; the cursor goes after its text', () => {
    const text = 'Please #lev now';
    expect(insertAt(text, 7, 11, 'Use the agents.')).toEqual({ text: 'Please Use the agents. now', cursor: 22 });
  });

  it('a click inserts at the cursor or over the selection', () => {
    expect(insertAt('ab', 1, 1, 'X')).toEqual({ text: 'aXb', cursor: 2 });
    expect(insertAt('abcd', 1, 3, 'X')).toEqual({ text: 'aXd', cursor: 2 });
  });

  it('a command takes #query out and goes to the start as /name ; the cursor after it', () => {
    const text = 'fix the login #rev';
    expect(insertCommand(text, { start: 14, query: 'rev', kind: '#' }, text.length, '/review')).toEqual({ text: '/review fix the login ', cursor: 8 });
  });

  it('a command replaces a /word already at the start', () => {
    const text = '/release-notes since v2 #rev';
    expect(insertCommand(text, { start: 24, query: 'rev', kind: '#' }, text.length, '/review')).toEqual({ text: '/review since v2 ', cursor: 8 });
    expect(insertCommand('#rev', { start: 0, query: 'rev', kind: '#' }, 4, '/review')).toEqual({ text: '/review ', cursor: 8 });
  });
});

const snip = (scope: Snippet['scope'], title: string, text: string): Snippet => ({ scope, name: snippetName(title) ?? 'x', title, text, version: 'sha256:0' });

describe("E59's search (api.md §39.2)", () => {
  const all = [
    snip('mine', 'Plain words', 'Answer in plain words.'),
    snip('mine', 'Leverage our agents', 'Use the agents you have.'),
    snip('project', 'Leverage our agents', 'Use the agents in .claude/agents.'),
    snip('project', 'We have 3 repos', 'Check shop-web, shop-api and shop-infra.'),
    snip('mine', 'Agents first', 'Plan, build, review.'),
  ];
  const titles = (list: Snippet[]) => list.map((s) => `${s.scope}:${s.title}`);

  it('no q: all by title, case-free, project first on a tie', () => {
    expect(titles(searchSnippets(all, ''))).toEqual([
      'mine:Agents first', 'project:Leverage our agents', 'mine:Leverage our agents', 'mine:Plain words', 'project:We have 3 repos',
    ]);
  });

  it('with q: every word in the title or text; title starts with it, then title has it, then text only', () => {
    expect(titles(searchSnippets(all, 'agents'))).toEqual(['mine:Agents first', 'project:Leverage our agents', 'mine:Leverage our agents']);
    expect(titles(searchSnippets(all, 'SHOP api'))).toEqual(['project:We have 3 repos']);
    expect(titles(searchSnippets(all, 'nothing here'))).toEqual([]);
  });
});

describe('names and titles', () => {
  it.each([
    ['We have 3 repos', 'we-have-3-repos'],
    ['Leverage our agents!', 'leverage-our-agents'],
    ['Über café', 'uber-cafe'],
    ['  ..release.notes..  ', 'release.notes'],
    ['a/b\\c', 'a-b-c'],
    ['x'.repeat(80), 'x'.repeat(60)],
    ['!!!', null],
  ])('%j is named %j', (title, name) => {
    expect(snippetName(title)).toBe(name);
  });

  it("a row's first line; Save as snippet's title: the first non-empty line cut to 60", () => {
    expect(firstLine('one\ntwo')).toBe('one');
    expect(titleFrom('\n  First line here  \nsecond')).toBe('First line here');
    expect(titleFrom('y'.repeat(70))).toBe('y'.repeat(60));
  });

  it('commands match on the name, case-free, at most 5', () => {
    const c = (name: string): ClaudeCommand => ({ name, kind: 'command', scope: 'project', description: '', hint: null });
    const list = ['/review', '/Re-run', '/write', '/rel1', '/rel2', '/rel3', '/rel4'].map(c);
    expect(matchingCommands(list, 'RE').map((x) => x.name)).toEqual(['/review', '/Re-run', '/rel1', '/rel2', '/rel3']);
    expect(matchingCommands(list, 'wri').map((x) => x.name)).toEqual(['/write']);
  });
});

describe('/ starting the chat message', () => {
  it.each([
    ['/', { start: 0, query: '', kind: '/' }],
    ['/rev', { start: 0, query: 'rev', kind: '/' }],
    ['/tako-user:walk', { start: 0, query: 'tako-user:walk', kind: '/' }],
  ])('%j opens commands', (text, want) => {
    expect(slashTrigger(text, text.length)).toEqual(want);
  });
  it.each([[' /rev'], ['a /rev'], ['/rev more'], ['x']])('%j does not', (text) => {
    expect(slashTrigger(text, text.length)).toBeNull();
  });
  it('only in the chat box; # stays as it was', () => {
    expect(boxTrigger('/rev', 4, false)).toBeNull();
    expect(boxTrigger('/rev #pla', 9, true)).toEqual({ start: 5, query: 'pla', kind: '#' });
  });
  it('a command replaces the /query, keeping what follows', () => {
    expect(insertCommand('/rev src/a.ts', { start: 0, query: 'rev', kind: '/' }, 4, '/review')).toEqual({ text: '/review src/a.ts', cursor: 8 });
  });
});

describe('where the picker opens', () => {
  it.each([
    [{ top: 455, bottom: 520 }, { top: 130, bottom: 560 }, { below: false, maxHeight: 317 }],
    [{ top: 150, bottom: 215 }, { top: 130, bottom: 560 }, { below: true, maxHeight: 320 }],
    [{ top: 700, bottom: 760 }, { top: 0, bottom: 800 }, { below: false, maxHeight: 320 }],
    [{ top: 40, bottom: 60 }, { top: 30, bottom: 90 }, { below: true, maxHeight: 60 }],
  ])('box %j in %j: %j', (box, area, want) => {
    expect(pickerPlace(box, area)).toEqual(want);
  });
});

describe('folders in the empty state', () => {
  it.each([
    ['/Users/you/dev/Tako/.tako/snippets', 'Tako', 'Tako/.tako/snippets/'],
    ['~/.tako/snippets', null, '~/.tako/snippets/'],
    ['/Users/you/.tako/snippets/', null, '~/.tako/snippets/'],
    ['/home/me/.tako/snippets', null, '~/.tako/snippets/'],
  ])('%j (%j) shows as %j', (path, project, want) => {
    expect(shortFolder(path, project)).toBe(want);
  });
});
