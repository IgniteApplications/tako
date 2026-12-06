// Starting a ready run (api.md E4): the start panel's draft, the E4 body, and where a refusal belongs. Pure; no React.
import {
  isContainer, type Block, type Conductor, type EstimateBody, type Graph, type StageBlock, type StageChoice, type Start, type StartBody,
} from './contract';
import { budgetOf, type BudgetDraft } from './budget';
import { sessionChoice, stagesField, withGeneral } from './models';

/** What the start panel holds: every parameter's text as shown, the optional blocks switched off, and the budget fields
 *  (api.md §23.5; absent: empty, no budget). */
/** `stages`: the model and effort chosen per stage, only those that differ from the agent file (api.md §24.6). */
/** `ticket`: a Linear or Jira URL or id picked in the panel (api.md §26.5, §28.7); absent: none. `general`: the one model and effort
 *  for every stage, which `stages` override per stage; absent: none. */
/** `conductor`: who conducts (api.md §34.4); absent: Tako, as the run file says. `account`: the run's account changed at
 *  Start (api.md §45.7), for this run only; absent: the pipeline's, else the project's, else `default`. */
export interface StartDraft {
  values: Record<string, string>; skipped: string[]; budget?: BudgetDraft; stages?: Record<string, StageChoice>; ticket?: string;
  general?: StageChoice; conductor?: Conductor; account?: string;
}

/** The optional blocks a `start` can switch off: in this pipeline, inside loops and parallels, not inside a `use`. */
export function optionalBlocks(graph: Graph): Block[] {
  const walk = (blocks: readonly Block[]): Block[] =>
    blocks.flatMap((b) => [
      ...(b.optional ? [b] : []),
      ...(isContainer(b) && b.kind !== 'use' ? walk(b.children) : []),
    ]);
  return walk(graph.blocks);
}

/** The panel as the run file has it: the `start` value, else the default, else empty; `skip` switched off.
 *  An optional interactive stage starts switched off too: the runner does not run interactive stages yet,
 *  so left on it ends the run in a failure wait. The switch stays, so it can be turned on. */
export function startDraft(graph: Graph, start: Start | null): StartDraft {
  const given = new Map((start?.values ?? []).map((v) => [v.name, v.value]));
  const values: Record<string, string> = {};
  for (const p of graph.parameters) values[p.name] = given.get(p.name) ?? p.default ?? '';
  const named = new Set((start?.skip ?? []).map((s) => s.name));
  const off = (b: Block) => named.has(b.id) || (b.kind === 'stage' && b.interactive);
  return {
    values, skipped: optionalBlocks(graph).filter(off).map((b) => b.id),
    ...(start?.conductor === 'session' ? { conductor: 'session' as const } : {}),
  };
}

/** E4's body. A blank field is left out, so the pipeline's default applies, or the server names it as missing. */
export function startBody(graph: Graph, draft: StartDraft): StartBody {
  const parameters: Record<string, string> = {};
  for (const p of graph.parameters) {
    const v = draft.values[p.name] ?? '';
    if (v.trim() !== '') parameters[p.name] = v;
  }
  const budget = draft.budget ? budgetOf(draft.budget).budget : null;
  return {
    parameters, skipped: [...draft.skipped], ...(budget ? { budget } : {}),
    // A conducted run has one session (api.md §34.4): the general choice is the run's `model` and `effort`; a choice
    // per stage stays in `stages`, which it refuses.
    ...(draft.conductor === 'session'
      ? { ...sessionChoice(draft.general ?? {}), ...stagesField(draft.stages ?? {}) }
      : stagesField(withGeneral(draft.general ?? {}, draft.stages ?? {}, stageBlocks(graph).map((b) => b.id)))),
    ...(draft.ticket ? { ticket: draft.ticket } : {}),
    // api.md §34.4: sent once chosen; Claude conducting switches the optional interactive stages off.
    ...(draft.conductor ? { conductor: draft.conductor } : {}),
    ...(draft.conductor === 'session' ? { skipped: [...new Set([...draft.skipped, ...optionalInteractive(graph)])] } : {}),
    ...(draft.account !== undefined ? { account: draft.account } : {}),
  };
}

/** The optional interactive stages: switched off when Claude conducts (api.md §34.4). */
export function optionalInteractive(graph: Graph): string[] {
  return stageBlocks(graph).filter((b) => b.interactive && b.optional).map((b) => b.id);
}

/** Every stage of the run in file order, inside loops, parallels and `use`s too: what E4's `stages` may key (api.md §24.2). */
export function stageBlocks(graph: Graph): StageBlock[] {
  const walk = (blocks: readonly Block[]): StageBlock[] =>
    blocks.flatMap((b) => (b.kind === 'stage' ? [b] : isContainer(b) ? walk(b.children) : []));
  return walk(graph.blocks);
}

/** E38's body for a ready run's stage defaults (api.md §23.3, §24.2): its pipeline as the template and the agent
 *  parameters. Nothing switched off, so every stage's agent file is named, a switched-off one's too. */
export function startEstimateBody(graph: Graph, draft: StartDraft): EstimateBody {
  const agents = graph.parameters.filter((p) => p.kind === 'agent' && (draft.values[p.name] ?? '').trim() !== '');
  return { template: graph.pipeline, parameters: Object.fromEntries(agents.map((p) => [p.name, draft.values[p.name]])), skipped: [] };
}

/** The field a refusal is about: the first name in quotes that is a field, other than the pipeline's.
 *  The checks quote what they mean (Check.rakumod C12): `start "bugfix": the parameter "ticket" has no default`. */
export function errorField(message: string, fields: readonly string[], pipeline: string): string | null {
  for (const m of message.matchAll(/"([^"]+)"/g)) {
    if (m[1] !== pipeline && fields.includes(m[1])) return m[1];
  }
  return null;
}

/** C12 as the server words it, for the recorded runs: a parameter without a default that the body does not give. */
export function missingParameter(graph: Graph, start: Start | null, body: StartBody): string | null {
  const p = graph.parameters.find((q) => q.default === null && !(q.name in body.parameters));
  if (!p) return null;
  return `Run has problems: line ${start?.line ?? 1}, start "${graph.pipeline}": the parameter "${p.name}" has no default `
    + `and is not given — add a line ${p.kind === 'text' ? `${p.name} "..."` : `${p.name} agent-name`}.`;
}
