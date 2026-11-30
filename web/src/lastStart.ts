// What New run opens on, per project, per browser: the last pipe started there, and per pipe the agent fields picked last
// time. Nothing else (no task text, no options). A convenience only: storage may be blocked or empty.
import type { Template } from './contract';
import type { NewRunDraft } from './newRun';

const KEY = 'tako.newRun.last';

/** Per project (E13 id): the last pipe started, and per pipe its agent fields (parameter name -> agent). */
export type LastStarts = Record<string, { pipe: string; agents: Record<string, Record<string, string>> }>;

const strings = (v: unknown): Record<string, string> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'));
};

/** Anything stored, read as far as it goes: a part that does not fit is dropped. */
export function parseLastStarts(v: unknown): LastStarts {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
  const out: LastStarts = {};
  for (const [project, p] of Object.entries(v)) {
    if (typeof p !== 'object' || p === null || !('pipe' in p) || typeof p.pipe !== 'string') continue;
    const agents = 'agents' in p && typeof p.agents === 'object' && p.agents !== null ? p.agents : {};
    out[project] = { pipe: p.pipe, agents: Object.fromEntries(Object.entries(agents).map(([pipe, a]) => [pipe, strings(a)])) };
  }
  return out;
}

/** A Start that went through: the project's last pipe is this one, and its agent fields are these. */
export function withStart(last: LastStarts, project: string, t: Template, draft: NewRunDraft): LastStarts {
  const agents = Object.fromEntries(
    t.parameters.filter((p) => p.kind === 'agent').map((p) => [p.name, draft.values[p.name] ?? ''] as const).filter(([, a]) => a !== ''),
  );
  return { ...last, [project]: { pipe: t.name, agents: { ...last[project]?.agents, [t.name]: agents } } };
}

export function loadLastStarts(): LastStarts {
  try {
    return parseLastStarts(JSON.parse(window.localStorage.getItem(KEY) ?? '{}'));
  } catch {
    return {};
  }
}

export function saveLastStarts(last: LastStarts): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(last));
  } catch {
    // Not remembered; New run opens on the default next time.
  }
}
