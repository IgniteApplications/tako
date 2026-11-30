import { describe, expect, it } from 'vitest';
import type { Readiness } from './contract';
import { NO_CREATE_AGENTS, readinessView, setupChatOf } from './readiness';
import { parseProjects } from './parse';
import projects from '../fixtures/projects.json';

const recorded = parseProjects(projects);
const of = (name: string) => {
  const p = recorded.find((x) => x.name === name);
  if (!p?.readiness) throw new Error(`no readiness for ${name}`);
  return p;
};
const base: Readiness = {
  ready: false,
  agents: { repository: [], home: [] },
  skills: [{ name: 'build-prompt', found: 'home' }, { name: 'walkthrough', found: 'home' }, { name: 'create-agents', found: 'home' }],
  templates: [],
};

describe('readiness (api.md §14)', () => {
  it('E13 readiness parses; absent from an older server it is null', () => {
    expect(of('shop').readiness?.skills[1]).toEqual({ name: 'walkthrough', found: null });
    expect(parseProjects({ projects: [{ id: 'x', name: 'x', path: '/x', source: 'claude', used: null }] })[0].readiness).toBeNull();
  });

  it('agents of its own, the skills and full: ready, nothing to do', () => {
    const p = of('notes');
    const v = readinessView(p.framework, p.readiness!, null);
    expect(v).toMatchObject({ ready: true, agents: 4, missing: [], needsAgents: false, needsFull: false, blocked: null });
  });

  it('only the framework is not full: one line, step 2 only', () => {
    const p = of('Tako');
    expect(readinessView(p.framework, p.readiness!, null)).toMatchObject({
      ready: false, missing: ['Framework is pipelines, needs full'], needsAgents: false, needsFull: true, blocked: null, action: 'Switch to full',
    });
  });

  it('no agents and a skill missing: both named; step 1 can run while /create-agents is found', () => {
    const p = of('shop');
    expect(readinessView(p.framework, p.readiness!, null)).toMatchObject({
      missing: ['No agents of its own yet', 'Skill /walkthrough missing from ~/.claude/skills/'], needsAgents: true, needsFull: false, blocked: null,
    });
  });

  it('agents home only do not count', () => {
    expect(readinessView('full', { ...base, agents: { repository: [], home: ['qa-engineer'] } }, null).needsAgents).toBe(true);
  });

  it('step 1 without /create-agents is blocked with the reason; with agents it is not needed, so not blocked', () => {
    const skills = base.skills.map((s) => (s.name === 'create-agents' ? { ...s, found: null } : s));
    expect(readinessView('full', { ...base, skills }, null).blocked).toBe(NO_CREATE_AGENTS);
    const own = readinessView('full', { ...base, skills, agents: { repository: ['qa'], home: [] } }, null);
    expect(own).toMatchObject({ blocked: null, needsAgents: false, needsFull: false, missing: ['Skill /create-agents missing from ~/.claude/skills/'] });
  });

  it('full with a problem blocks the button, in the server words', () => {
    expect(readinessView('pipelines', base, 'No ~/.claude/CLAUDE.md.').blocked).toBe('Framework full cannot be used: No ~/.claude/CLAUDE.md.');
  });

  it('templates naming agents it lacks do not block readiness', () => {
    const templates: Readiness['templates'] = [
      { name: 'analysis', source: 'shipped', missing: [{ name: 'software-architect', parameter: 'architect' }] },
      { name: 'broken', source: 'repository', missing: null },
    ];
    expect(readinessView('full', { ...base, agents: { repository: ['qa'], home: [] }, templates }, null)).toMatchObject({ ready: true, action: null });
  });

  it('the button is named by what it does: the chat when agents are missing (also with the framework wrong), else the switch', () => {
    expect(readinessView('pipelines', base, null).action).toBe('Create agents (chat)');
    expect(readinessView('full', base, null).action).toBe('Create agents (chat)');
    expect(readinessView('pipelines', { ...base, agents: { repository: ['qa'], home: [] } }, null).action).toBe('Switch to full');
  });
});

describe('setupChatOf: the unfinished /create-agents chat', () => {
  it('a solo run named after the task, not finished or stopped; a clash suffix counts', () => {
    const run = (id: string, state: 'waiting' | 'finished' | 'stopped' | 'running', pipeline = 'solo') => ({ id, pipeline, state });
    expect(setupChatOf([run('2026-11-26-solo-create-agents', 'waiting')])).toBe('2026-11-26-solo-create-agents');
    expect(setupChatOf([run('2026-11-26-solo-create-agents', 'finished'), run('2026-11-26-solo-create-agents-2', 'running')]))
      .toBe('2026-11-26-solo-create-agents-2');
    expect(setupChatOf([run('2026-11-26-solo-create-agents', 'stopped')])).toBeNull();
    expect(setupChatOf([run('2026-11-26-solo-create-agents-for-shop', 'waiting')])).toBeNull();
    expect(setupChatOf([run('2026-11-26-bugfix-create-agents', 'waiting', 'bugfix')])).toBeNull();
  });
});
