// Is a project framework ready (api.md §14)? E13's facts -> the words and the steps of "Make framework ready". Pure.
import type { Readiness, RunSummary } from './contract';

/** The skill step 1 runs (api.md §14.3). */
export const CREATE_AGENTS = 'create-agents';
/** The fixed first message of the chat (api.md §14.3). */
export const CREATE_AGENTS_TASK = '/create-agents';

/** The project's unfinished /create-agents chat, or null. E1 carries no task, so it is told by its id: E11 names a run
 *  `<date>-<template>-<slug of the task>` (api.md §9.3), here `<date>-solo-create-agents`, `-2` on a clash. */
export function setupChatOf(runs: readonly Pick<RunSummary, 'id' | 'pipeline' | 'state'>[]): string | null {
  return runs.find((r) => r.pipeline === 'solo' && r.state !== 'finished' && r.state !== 'stopped'
    && /^\d{4}-\d{2}-\d{2}-solo-create-agents(-\d+)?$/.test(r.id))?.id ?? null;
}

export const NO_CREATE_AGENTS = 'Create agents needs your /create-agents skill in ~/.claude/skills/. Tako does not install skills.';

export interface ReadyView {
  /** The three conditions of api.md §14.1. */
  ready: boolean;
  /** The repository's own agents. */
  agents: number;
  /** What is missing, one line each (api.md §14.4). */
  missing: string[];
  /** Step 1: no agents of its own, so the /create-agents chat. */
  needsAgents: boolean;
  /** Step 2: the framework is not `full`, so E23. */
  needsFull: boolean;
  /** Why the button cannot run now, or null. */
  blocked: string | null;
  /** The button, named by what it does: the chat when agents are missing (E23 follows it), else the switch. */
  action: 'Create agents (chat)' | 'Switch to full' | null;
}

/** `framework`: E13's for the project. `fullProblem`: E24's `problem` of `full`, null when none or not known. */
export function readinessView(framework: string, r: Readiness, fullProblem: string | null): ReadyView {
  const needsAgents = r.agents.repository.length === 0;
  const needsFull = framework !== 'full';
  const lost = r.skills.filter((s) => s.found === null);
  const missing = [
    ...(needsAgents ? ['No agents of its own yet'] : []),
    ...lost.map((s) => `Skill /${s.name} missing from ~/.claude/skills/`),
    ...(needsFull ? [`Framework is ${framework}, needs full`] : []),
  ];
  const canCreate = r.skills.some((s) => s.name === CREATE_AGENTS && s.found !== null);
  const blocked = needsAgents && !canCreate ? NO_CREATE_AGENTS
    : (needsAgents || needsFull) && fullProblem !== null ? `Framework full cannot be used: ${fullProblem}`
    : null;
  return {
    ready: missing.length === 0,
    agents: r.agents.repository.length,
    missing,
    needsAgents,
    needsFull,
    blocked,
    action: needsAgents ? 'Create agents (chat)' : needsFull ? 'Switch to full' : null,
  };
}
