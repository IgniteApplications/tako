// A new run (api.md §9.2, §9.3): the panel's draft, the E11 body, and what a refusal names. Pure; no React.
import type { Budget, EstimateBody, NewRunBody, Project, StageChoice, Template } from './contract';
import { changedWords, choiceWords } from './models';
import { percent } from './usage';

/** What the new-run panel holds for the chosen template: every parameter's text, and the optional blocks switched off. */
export interface NewRunDraft { values: Record<string, string>; skipped: string[] }

/** The name a kind of task goes by: `solo` is plain Claude Code. */
export function templateLabel(t: Pick<Template, 'name'>): string {
  return t.name === 'solo' ? 'Just Claude' : t.name;
}

/** Kinds of task in the panel's order: Just Claude first, the shipped ones, then the project's own,
 *  the home folder's and imported ones (E15 lists those first). */
export function orderTemplates(list: readonly Template[]): Template[] {
  const rank = (t: Template) => (t.name === 'solo' ? 0 : t.source === 'shipped' ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b));
}

/** The agents an `agent` field offers: those that exist (E15 `agents`), `claude` always. */
export function agentChoices(agents: readonly string[]): string[] {
  return [...new Set(['claude', ...agents])];
}

/** A parameter as a field label: `builder` is "Builder", `test-plan` is "Test plan". */
export function fieldLabel(name: string): string {
  const words = name.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Defaults preselected, an agent only if it exists; the Task and More information texts carried over
 *  from the template chosen before. `picked`: the agent fields last started with for this pipe (lastStart.ts), each
 *  only if that agent still exists. Optional interactive blocks start switched off: Tako cannot run them yet (api.md §9.2). */
export function newRunDraft(
  t: Template, agents: readonly string[], before?: { task: string; context: string }, picked: Readonly<Record<string, string>> = {},
): NewRunDraft {
  const choices = agentChoices(agents);
  const values: Record<string, string> = {};
  for (const p of t.parameters) {
    const last = picked[p.name];
    values[p.name] = p.kind === 'agent' && last !== undefined && choices.includes(last) ? last
      : p.kind === 'agent' && p.default !== null && !choices.includes(p.default) ? '' : p.default ?? '';
  }
  if (before && t.task !== null) values[t.task] = before.task;
  if (before && t.context !== null) values[t.context] = before.context;
  return { values, skipped: t.optional.filter((b) => b.interactive).map((b) => b.name) };
}

/** The template the panel shows from this list: the one chosen if it is still listed (with its draft), else `preferred`
 *  before anything was chosen, else Just Claude
 *  (api.md §12.5: a framework that no longer offers it falls back to `solo`), the task texts carried over.
 *  `picked`: a pipe's agent fields last started with (lastStart.ts). */
export function chosenIn(
  list: readonly Template[], agents: readonly string[], chosen: { template: Template; draft: NewRunDraft } | null,
  preferred: string | null = null, picked: (pipe: string) => Readonly<Record<string, string>> = () => ({}),
): { template: Template; draft: NewRunDraft } | null {
  const kept = chosen && list.find((t) => t.name === chosen.template.name);
  if (chosen && kept) return { template: kept, draft: chosen.draft };
  // Run in the builder opens New run with its template chosen (api.md §13.6); else the pipe last started in the project.
  const wanted = chosen === null && preferred !== null ? list.find((t) => t.name === preferred) : undefined;
  if (wanted) return { template: wanted, draft: newRunDraft(wanted, agents, undefined, picked(wanted.name)) };
  const solo = list.find((t) => t.name === 'solo') ?? orderTemplates(list)[0];
  if (!solo) return null;
  return { template: solo, draft: newRunDraft(solo, agents, chosen ? carried(chosen.template, chosen.draft) : undefined, picked(solo.name)) };
}

/** The Task and More information texts of a draft, to carry over to another template. */
export function carried(t: Template, draft: NewRunDraft): { task: string; context: string } {
  return {
    task: t.task === null ? '' : draft.values[t.task] ?? '',
    context: t.context === null ? '' : draft.values[t.context] ?? '',
  };
}

/** The parameters other than Task and More information: one field each. */
export function otherParameters(t: Template) {
  return t.parameters.filter((p) => p.name !== t.task && p.name !== t.context);
}

/** What Start still needs, as the fields are labelled: the task (api.md §9.3 step 1) and every agent. */
export function missingFields(t: Template, draft: NewRunDraft): string[] {
  const blank = (name: string) => (draft.values[name] ?? '').trim() === '';
  return [
    ...(t.task !== null && blank(t.task) ? ['Task'] : []),
    ...otherParameters(t).filter((p) => p.kind === 'agent' && blank(p.name)).map((p) => fieldLabel(p.name)),
  ];
}

/** E11's body. A blank field is left out, so the template's default applies, or the server names it as missing. */
export function newRunBody(t: Template, draft: NewRunDraft): NewRunBody {
  const parameters: Record<string, string> = {};
  for (const p of t.parameters) {
    const v = draft.values[p.name] ?? '';
    if (v.trim() !== '') parameters[p.name] = v;
  }
  return { template: t.name, parameters, skipped: draft.skipped.filter((s) => t.optional.some((b) => b.name === s)) };
}

/** E38's body (api.md §23.3): E11's, with only the agent parameters, the ones that change the answer, so typing the task
 *  does not ask again. */
export function estimateBody(t: Template, draft: NewRunDraft): EstimateBody {
  const { template, parameters, skipped } = newRunBody(t, draft);
  const agents = new Set(t.parameters.filter((p) => p.kind === 'agent').map((p) => p.name));
  return { template, parameters: Object.fromEntries(Object.entries(parameters).filter(([name]) => agents.has(name))), skipped };
}

/** New run's "Also work in" (api.md §19.7): the other known projects Tako can name (a handle), in E13's order. */
export function alsoChoices(projects: readonly Project[], home: string): Project[] {
  return projects.filter((p) => p.id !== home && p.handle !== null);
}

/** E11's `projects` (api.md §19.3): the ones ticked that are still offered, in the list's order; none, no field. */
export function withProjects(body: NewRunBody, t: Template, choices: readonly Project[], ticked: readonly string[]): NewRunBody {
  const ids = t.tree === 'main' ? choices.filter((p) => ticked.includes(p.id)).map((p) => p.id) : [];
  return ids.length > 0 ? { ...body, projects: ids } : body;
}

/** api.md §9.3: `<date>-<template>-<slug>`, the slug from the task (lower-case, other characters
 *  to `-`, at most 4 words), `-2`, `-3` on a clash. With a Linear ticket (api.md §26.5) the slug is its id, lower-cased,
 *  then the first words of its title (else of the task), 4 words in all. Used by the recorded runs, as the server names them. */
export function runId(
  date: string, template: string, task: string, taken: ReadonlySet<string>, ticket: { id: string; title?: string } | null = null,
): string {
  const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const slug = (ticket ? [ticket.id.toLowerCase(), ...words(ticket.title ?? task).slice(0, 3)] : words(task).slice(0, 4)).join('-');
  const base = [date, template, slug].filter(Boolean).join('-');
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

// ---- New run's Options (new-run-declutter.md): what shows on its face, and the chips next to Start ----

/** The agent fields New run shows on its face (new-run-declutter.md #1): those Start waits for, empty when the template
 *  was chosen. Read once per choice, so a field picked stays where it is; every other parameter is under Options. */
export function shownAgents(t: Template, draft: NewRunDraft): string[] {
  return otherParameters(t).filter((p) => p.kind === 'agent' && (draft.values[p.name] ?? '').trim() === '').map((p) => p.name);
}

/** Where a chip leads in Options: the field it was set in. `optional:<name>`, `param:<name>` name one field. */
export type OptionTarget = 'model' | 'stages' | 'also' | 'budget' | 'framework' | 'conductor' | `optional:${string}` | `param:${string}`;
export interface Chip { target: OptionTarget; text: string }

/** What New run's Options hold now, for its chips. */
export interface OptionFacts {
  template: Template; draft: NewRunDraft; shown: readonly string[];
  /** The general model choice (a pipeline), and the per-stage ones; Just Claude's one stage is in `choices`. */
  general: StageChoice; choices: Readonly<Record<string, StageChoice>>; single: boolean;
  /** The other projects ticked under "Also work in", by name. */
  also: readonly string[];
  budget: Budget | null; framework: string; projectFramework: string;
}

/** A chip for each setting under Options that is not its default (new-run-declutter.md), in Options' order: Model ·
 *  Effort, Per stage, optional blocks, other fields, Also work in, Budget, Framework. */
export function optionChips(f: OptionFacts): Chip[] {
  const chips: Chip[] = [];
  const t = f.template;
  if (f.single) {
    const one = Object.values(f.choices)[0];
    if (one && Object.keys(one).length > 0) chips.push({ target: 'model', text: choiceWords(one) });
  } else {
    if (Object.keys(f.general).length > 0) chips.push({ target: 'model', text: choiceWords(f.general) });
    const changed = changedWords(f.choices);
    if (changed !== null) chips.push({ target: 'stages', text: changed });
  }
  for (const b of t.optional) {
    const on = !f.draft.skipped.includes(b.name);
    if (on === b.interactive) chips.push({ target: `optional:${b.name}`, text: `${b.name} ${on ? 'on' : 'off'}` });
  }
  for (const p of otherParameters(t)) {
    const v = (f.draft.values[p.name] ?? '').trim();
    if (f.shown.includes(p.name) || v === '' || v === (p.default ?? '')) continue;
    chips.push({ target: `param:${p.name}`, text: `${fieldLabel(p.name)}: ${v}` });
  }
  for (const name of f.also) chips.push({ target: 'also', text: `+${name}` });
  if (f.budget !== null) {
    const parts = [
      ...(f.budget.five_hour !== undefined ? [`${percent(f.budget.five_hour)}%`] : []),
      ...(f.budget.cost !== undefined ? [`$${f.budget.cost.toFixed(2)}`] : []),
    ];
    chips.push({ target: 'budget', text: `pause ${parts.join(' or ')}` });
  }
  if (f.framework !== f.projectFramework) chips.push({ target: 'framework', text: `framework ${f.framework}` });
  return chips;
}
