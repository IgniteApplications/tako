import { describe, expect, it } from 'vitest';
import type { Wait, WorktreeState } from './contract';
import { fixtureServer } from './fixtureSource';
import { mergeWords, needsYou, runStatus, settledWords, type RunFacts } from './status';

const wait = (reason: Wait['reason'], block = 'work', tool: string | null = null): Wait => ({ block, reason, tool });
/** A worktree in `state` whose end commit changed `files` (null: not known). */
const tree = (state: WorktreeState, files: string[] | null = ['README.md']) => ({ state, files });
const facts = (over: Partial<RunFacts>): RunFacts => ({ state: 'waiting', waits: [], worktrees: [], problems: 0, ...over });
const shown = (f: Partial<RunFacts>) => {
  const s = runStatus(facts(f));
  return [s.words, s.needsYou];
};

describe('runStatus: every row of api.md §15.1', () => {
  it('ready; ready with problems', () => {
    expect(shown({ state: 'ready' })).toEqual(['ready to start', false]);
    expect(shown({ state: 'ready', problems: 2 })).toEqual(['problem', false]);
    expect(runStatus(facts({ state: 'ready', problems: 2 }))).toMatchObject({ icon: '!', problem: true });
  });

  it('running with no wait; paused, even with an open wait', () => {
    expect(shown({ state: 'running' })).toEqual(['running', false]);
    expect(shown({ state: 'paused' })).toEqual(['paused', false]);
    expect(shown({ state: 'paused', waits: [wait('gate', 'approve')] })).toEqual(['paused', false]);
  });

  it('a gate', () => {
    expect(shown({ waits: [wait('gate', 'approve')] })).toEqual(['waiting for you · approval · approve', true]);
  });

  it('a question, or AskUserQuestion (in a chat too)', () => {
    expect(shown({ waits: [wait('question')] })).toEqual(['waiting for you · question · work', true]);
    expect(shown({ waits: [wait('tool', 'work', 'AskUserQuestion')] })).toEqual(['waiting for you · question · work', true]);
  });

  it('a tool (in a chat too); ExitPlanMode is a plan to approve', () => {
    expect(shown({ waits: [wait('tool', 'work', 'Bash')] })).toEqual(['waiting for you · allow Bash · work', true]);
    expect(shown({ waits: [wait('tool', 'work', 'ExitPlanMode')] })).toEqual(['waiting for you · approve plan · work', true]);
  });

  it('a chat on "your turn": plain, not needs you (§15.8, 1)', () => {
    const s = runStatus(facts({ waits: [wait('turn')] }));
    expect([s.words, s.needsYou]).toEqual(['your turn · work', false]);
    expect(s.icon).not.toBe('!');
  });

  it('failure, permission, loop limit need you (§15.8, 2)', () => {
    expect(shown({ waits: [wait('failure', 'fix')] })).toEqual(['waiting for you · failed · fix', true]);
    expect(shown({ waits: [wait('permission', 'fix')] })).toEqual(['waiting for you · permission · fix', true]);
    expect(shown({ waits: [wait('loop-limit', 'fix')] })).toEqual(['waiting for you · loop limit · fix', true]);
  });

  it('a result to merge, also on a stopped run (§15.8, 4)', () => {
    expect(shown({ state: 'finished', worktrees: [tree('committed')] })).toEqual(['waiting for you · result to merge', true]);
    expect(shown({ state: 'stopped', worktrees: [tree('committed')] })).toEqual(['waiting for you · result to merge', true]);
  });

  it('a result whose end commit changes no file is not one to merge: plain "no changes"; files not known count as changes', () => {
    expect(shown({ state: 'finished', worktrees: [tree('committed', [])] })).toEqual(['done · no changes', false]);
    expect(shown({ state: 'stopped', worktrees: [tree('committed', [])] })).toEqual(['stopped · no changes', false]);
    expect(runStatus(facts({ state: 'finished', worktrees: [tree('committed', [])] })).icon).not.toBe('!');
    expect(shown({ state: 'finished', worktrees: [tree('committed', null)] })).toEqual(['waiting for you · result to merge', true]);
    expect(needsYou({ state: 'finished', waits: [], worktrees: [tree('committed', [])] })).toBe(false);
    expect(needsYou({ state: 'waiting', waits: [wait('gate')], worktrees: [tree('committed', [])] })).toBe(true);
  });

  it('finished: done, done · merged, done · discarded', () => {
    expect(shown({ state: 'finished' })).toEqual(['done', false]);
    expect(shown({ state: 'finished', worktrees: [tree('merged')] })).toEqual(['done · merged', false]);
    expect(shown({ state: 'finished', worktrees: [tree('discarded')] })).toEqual(['done · discarded', false]);
  });

  it('stopped: stopped, stopped · merged, stopped · discarded', () => {
    expect(shown({ state: 'stopped' })).toEqual(['stopped', false]);
    expect(shown({ state: 'stopped', worktrees: [tree('merged')] })).toEqual(['stopped · merged', false]);
    expect(shown({ state: 'stopped', worktrees: [tree('discarded')] })).toEqual(['stopped · discarded', false]);
  });

  it('several waits are joined by ", ", those that need you first; a running run with a wait reads its wait', () => {
    expect(shown({ waits: [wait('turn', 'chat'), wait('gate', 'approve')] }))
      .toEqual(['waiting for you · approval · approve, your turn · chat', true]);
    expect(shown({ state: 'running', waits: [wait('question', 'fix')] })).toEqual(['waiting for you · question · fix', true]);
  });

  it('names the block by its name when the graph is known, else by its id', () => {
    expect(runStatus(facts({ waits: [wait('gate', 'g1')] }), (id) => (id === 'g1' ? 'approve' : id)).words)
      .toBe('waiting for you · approval · approve');
  });
});

describe('needsYou: one rule, both sides (api.md §15.1)', () => {
  it('an open wait other than "your turn", in a run that is not paused, or a result to merge', () => {
    expect(needsYou({ state: 'waiting', waits: [wait('gate')], worktrees: [] })).toBe(true);
    expect(needsYou({ state: 'waiting', waits: [wait('turn')], worktrees: [] })).toBe(false);
    expect(needsYou({ state: 'waiting', waits: [wait('turn'), wait('tool', 'work', 'Bash')], worktrees: [] })).toBe(true);
    expect(needsYou({ state: 'paused', waits: [wait('gate')], worktrees: [] })).toBe(false);
    expect(needsYou({ state: 'running', waits: [], worktrees: [] })).toBe(false);
    expect(needsYou({ state: 'stopped', waits: [], worktrees: [tree('committed')] })).toBe(true);
    expect(needsYou({ state: 'finished', waits: [], worktrees: [tree('merged')] })).toBe(false);
  });

  it('the recorded server answers E33 from its runs with the same rule: a gate, a chat asking a question, a result to merge '
    + 'need you; a chat on "your turn" does not; a project without .tako/ is left out', async () => {
    const list = (await fixtureServer().allRuns()).projects;
    expect(list.map((p) => p.name)).toEqual(['Tako', 'shop', 'notes', 'blog']);
    expect(list.map((p) => [p.name, p.runs.filter(needsYou).map((r) => r.id)])).toEqual([
      ['Tako', ['bugfix-tkt-1234', 'bugfix-rerun', 'budget-paused', 'quick-worktree']],
      ['shop', ['2026-11-27-fullstack-discount']],
      ['notes', ['scheduled-open', 'scheduled-run', 'bugfix-conducted', 'solo-question', 'solo-subagents']],
      ['blog', ['2026-11-27-bugfix-tkt-1301', 'daily-budget-paused']],
    ]);
    expect(list.find((p) => p.name === 'Tako')?.runs.find((r) => r.id === 'solo-chat')?.state).toBe('waiting');
    // As the server: a started run's problems are not checked (null); a ready one's are counted.
    expect(list[0].runs.every((r) => (r.state === 'ready') === (r.problems !== null))).toBe(true);
  });
});

describe('results in several repositories (api.md §19.12)', () => {
  const home = (state: WorktreeState, files: string[] | null = ['src/order.ts']) => ({ project: null, state, files });
  const web = (state: WorktreeState, files: string[] | null = ['src/Cart.tsx']) => ({ project: 'shop-web', state, files });

  it('a result to merge in any repository needs you; "result to merge" names the repositories when not all have one', () => {
    expect(shown({ state: 'finished', worktrees: [home('committed'), web('committed')], home: 'shop' }))
      .toEqual(['waiting for you · result to merge', true]);
    expect(shown({ state: 'finished', worktrees: [home('merged'), web('committed')], home: 'shop' }))
      .toEqual(['waiting for you · result to merge · shop-web', true]);
    expect(shown({ state: 'finished', worktrees: [home('committed'), web('discarded')], home: 'shop' }))
      .toEqual(['waiting for you · result to merge · shop', true]);
    // An empty end commit has nothing to merge: it is not named, the other is.
    expect(mergeWords([home('committed', []), web('committed')], 'shop')).toBe('result to merge · shop-web');
    expect(needsYou({ state: 'finished', waits: [], worktrees: [home('merged'), web('committed')] })).toBe(true);
    expect(needsYou({ state: 'finished', waits: [], worktrees: [home('merged'), web('discarded')] })).toBe(false);
  });

  it('done only once every repository is settled: one word when they agree, else each by its repository', () => {
    expect(shown({ state: 'finished', worktrees: [home('merged'), web('merged')], home: 'shop' })).toEqual(['done · merged', false]);
    expect(shown({ state: 'finished', worktrees: [home('discarded'), web('merged')], home: 'shop' }))
      .toEqual(['done · shop discarded, shop-web merged', false]);
    expect(settledWords([home('committed', []), web('merged')], 'shop')).toBe('shop no changes, shop-web merged');
    // Still committing in one repository: nothing to say about the results yet.
    expect(settledWords([home('merged'), web('open')], 'shop')).toBeNull();
    expect(settledWords([], 'shop')).toBeNull();
  });

  it('a stopped run reads the same per repository; one still committing is not named, the other to merge is', () => {
    expect(shown({ state: 'stopped', worktrees: [home('committed'), web('open')], home: 'shop' }))
      .toEqual(['waiting for you · result to merge · shop', true]);
    expect(shown({ state: 'stopped', worktrees: [home('merged'), web('open')], home: 'shop' })).toEqual(['stopped', false]);
    expect(shown({ state: 'stopped', worktrees: [home('committed', []), web('discarded')], home: 'shop' }))
      .toEqual(['stopped · shop no changes, shop-web discarded', false]);
    // Files not known (an older server) count as a result to merge.
    expect(shown({ state: 'finished', worktrees: [home('merged'), web('committed', null)], home: 'shop' }))
      .toEqual(['waiting for you · result to merge · shop-web', true]);
  });
});
