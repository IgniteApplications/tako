import { describe, expect, it } from 'vitest';
import type { Framework, Template } from './contract';
import { frameworkOf, frameworkOption, frameworkRefusal, frameworkWords, offers } from './framework';
import { chosenIn, newRunDraft } from './newRun';
import { parseFrameworks, parseProjects } from './parse';
import { ev } from './fixtures.test-util';

const fw = (name: string, more: Partial<Framework> = {}): Framework => ({
  name, source: 'shipped', prompt: null, userClaudeMd: false, userSkills: true, autoMemory: true, templates: 'all', problem: null, ...more,
});
const tpl = (name: string, source: Template['source'] = 'shipped'): Template => ({
  name, source, purpose: '', parameters: [{ name: 'task', kind: 'text', default: null }], optional: [], task: 'task', context: null, tree: 'worktree', problem: null, account: null, priority: null, todos: [],
});

describe('frameworkOf', () => {
  it('names the framework frozen in run-started; null without one', () => {
    const started = ev({
      seq: 1, type: 'run-started', framework: {
        name: 'full', prompt_source: '/Users/you/.claude/CLAUDE.md', prompt_file: 'framework.md', hash: 'sha256:9f2c',
        user_claude_md: false, user_skills: true, auto_memory: true,
      },
    });
    expect(frameworkOf([started])).toBe('full');
    expect(frameworkOf([ev({ seq: 1, type: 'run-started' })])).toBeNull();
    expect(frameworkOf([])).toBeNull();
  });
});

describe('frameworkWords and frameworkOption', () => {
  it('say what a framework gives from its fields, not its name', () => {
    expect(frameworkWords(fw('x', { userSkills: false, templates: 'none-but-solo' }))).toBe('plain Claude, none of your setup');
    expect(frameworkWords(fw('x'))).toBe('skills + pipelines, no CLAUDE.md');
    expect(frameworkWords(fw('x', { prompt: '/Users/you/.claude/CLAUDE.md' }))).toBe('your CLAUDE.md + skills + pipelines');
    expect(frameworkWords(fw('x', { prompt: '/v/notes/Primer.md' }))).toBe('Primer.md + skills + pipelines');
    expect(frameworkWords(fw('x', { userClaudeMd: true, userSkills: false, templates: 'shipped' }))).toBe('your CLAUDE.md + shipped pipelines');
  });
  it('a framework with a problem: a short reason', () => {
    expect(frameworkOption(fw('pm', { prompt: '/p/Primer.md' }))).toBe('pm — Primer.md + skills + pipelines');
    expect(frameworkOption(fw('pm', { problem: 'The prompt file /p/Primer.md is missing.' }))).toBe('pm (prompt file missing)');
    expect(frameworkOption(fw('pm', { problem: '/x/framework.json is missing.' }))).toBe('pm (cannot be used)');
  });
});

describe('offers', () => {
  it('all, only shipped ones, or only solo', () => {
    expect(offers({ templates: 'all' }, tpl('mine', 'repository'))).toBe(true);
    expect(offers({ templates: 'shipped' }, tpl('mine', 'repository'))).toBe(false);
    expect(offers({ templates: 'shipped' }, tpl('bugfix'))).toBe(true);
    expect(offers({ templates: 'none-but-solo' }, tpl('bugfix'))).toBe(false);
    expect(offers({ templates: 'none-but-solo' }, tpl('solo'))).toBe(true);
  });
});

describe('frameworkRefusal', () => {
  const list = [fw('default'), fw('broken', { problem: 'The prompt file /x.md is missing.' })];
  it('refuses unknown, legacy and a framework with a problem', () => {
    expect(frameworkRefusal(list, 'default')).toBeNull();
    expect(frameworkRefusal(list, 'ful')).toBe('There is no framework "ful".');
    expect(frameworkRefusal([...list, fw('legacy')], 'legacy')).toBe('There is no framework "legacy".');
    expect(frameworkRefusal(list, 'broken')).toBe('Framework broken cannot be used: The prompt file /x.md is missing.');
  });
});

describe('chosenIn', () => {
  const bugfix = tpl('bugfix');
  const solo = tpl('solo');
  it('keeps the chosen template while it is listed, else falls back to solo with the task carried', () => {
    const draft = { ...newRunDraft(bugfix, []), values: { task: 'TKT-1' } };
    expect(chosenIn([solo, bugfix], [], { template: bugfix, draft })).toEqual({ template: bugfix, draft });
    expect(chosenIn([solo], [], { template: bugfix, draft })).toEqual({ template: solo, draft: { values: { task: 'TKT-1' }, skipped: [] } });
    expect(chosenIn([solo, bugfix], [], null)?.template).toBe(solo);
    expect(chosenIn([], [], null)).toBeNull();
  });
});

describe('parsing', () => {
  it('a project without `framework` (a server before frameworks) has full', () => {
    const p = { id: 'a', name: 'a', path: '/a', source: 'claude', used: null };
    expect(parseProjects({ projects: [p, { ...p, framework: 'default' }] }).map((x) => x.framework)).toEqual(['full', 'default']);
  });
  it('E24 with its problem', () => {
    const [f] = parseFrameworks({ frameworks: [{
      name: 'pm', source: 'home', prompt: '/p.md', user_claude_md: false, user_skills: true, auto_memory: true, templates: 'all', problem: 'missing',
    }] });
    expect(f).toEqual(fw('pm', { source: 'home', prompt: '/p.md', problem: 'missing' }));
  });
  it('E24 with a folder whose framework.json is missing: its fields are null, the list still reads', () => {
    // As Framework.rakumod read-framework sends it.
    const broken = {
      name: 'broken', source: 'home', prompt: null, user_claude_md: null, user_skills: null, auto_memory: null, templates: null,
      problem: '/Users/you/.tako/frameworks/broken/framework.json is missing.',
    };
    const ok = { ...broken, name: 'default', source: 'shipped', user_claude_md: false, user_skills: false, auto_memory: false, templates: 'none-but-solo', problem: null };
    const list = parseFrameworks({ frameworks: [ok, broken] });
    expect(list.map((f) => [f.name, f.problem])).toEqual([['default', null], ['broken', broken.problem]]);
    expect(() => parseFrameworks({ frameworks: [{ ...ok, user_skills: null }] })).toThrow(/user_skills/);
  });
});
