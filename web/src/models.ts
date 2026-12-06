// Model and effort (api.md §24): how they read on a card, in the details and in the pickers, and which choices go into
// E11's and E4's `stages`. Pure; no React.
import { EFFORTS, MODEL_ALIASES, isContainer, type Block, type EstimateStage, type Graph, type StageChoice, type TakoEvent } from './contract';
import type { Asked, BlockView, RunView } from './fold';

/** A full model id by its short name: `claude-opus-5-5` is "opus 5.5". Any other form stays as written. */
export function shortModel(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(.*)$/.exec(id);
  return m ? `${m[1]} ${m[2]}${m[3] === undefined ? '' : `.${m[3]}`}${m[4]}` : id;
}

/** "sonnet · high"; no effort chosen, the model alone. */
export function modelEffort(model: string, effort: string | null): string {
  return effort === null ? model : `${model} · ${effort}`;
}

/** A card's quiet line (api.md §24.6): what was asked while it runs or waits, the real model's short name once done.
 *  Null before it starts, and on runs from before, which record none. */
export function cardModel(view: BlockView): string | null {
  const { asked } = view;
  if (asked === null) return null;
  if (view.status === 'done') return modelEffort(view.model === null ? asked.model : shortModel(view.model), asked.effort);
  if (view.status === 'running' || view.status === 'waiting' || view.status === 'stopped') return modelEffort(asked.model, asked.effort);
  return null;
}

/** This run's choice for a block, from run-started `stages` (api.md §24.2); null when the run has none at all. */
export function runChoice(events: readonly TakoEvent[], block: string): StageChoice | null {
  const started = events.find((e) => e.type === 'run-started');
  if (started?.type !== 'run-started' || started.stages === undefined) return null;
  return started.stages[block] ?? {};
}

/** The details' line (api.md §24.6): "Model: claude-opus-5-5 (asked: opus) · Effort: high (asked)". In a run with
 *  `stages`, where each value came from: "this run" or "agent file" (not said after a chat changed it). */
export function detailModel(asked: Asked | null, real: string | null, choice: StageChoice | null): string | null {
  if (asked === null) return null;
  const from = (field: 'model' | 'effort') =>
    choice === null || asked.chat ? null : field in choice ? 'this run' : 'agent file';
  const notes = (...parts: (string | null)[]) => {
    const said = parts.filter((p) => p !== null);
    return said.length > 0 ? ` (${said.join(', ')})` : '';
  };
  const model = real === null || real === asked.model
    ? `Model: ${asked.model}${notes(from('model'))}`
    : `Model: ${real}${notes(`asked: ${asked.model}`, from('model'))}`;
  const effort = `Effort: ${asked.effort ?? 'default'}${notes(asked.effort === null ? null : 'asked', from('effort'))}`;
  return `${model} · ${effort}`;
}

/** The hover on a chat's effort (api.md §24.6). */
export const EFFORT_ASKED = 'as asked; Claude Code does not report the effort it used.';

/** The note under a chat's message box when the next message changes the model or effort. */
export const SWITCH_NOTE = "Switching model restarts the chat's Claude process; this turn costs a bit more.";

export const isAlias = (model: string): boolean => (MODEL_ALIASES as readonly string[]).includes(model);

/** The model pickers' list (chat, New run, Start): the specific models by their full id first, then the aliases, which
 *  follow the latest of their family. "Other…" comes after these. */
export const MODEL_CHOICES: readonly { value: string; label: string }[] = [
  { value: 'claude-opus-5-5', label: 'Opus 5.5 (claude-opus-5-5)' },
  { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5 (claude-sonnet-5-5)' },
  { value: 'claude-haiku-5-5', label: 'Haiku 5.5 (claude-haiku-5-5)' },
  { value: 'claude-fable-5-2', label: 'Fable 5.2 (claude-fable-5-2)' },
  ...MODEL_ALIASES.map((a) => ({ value: a, label: `Latest ${a[0].toUpperCase()}${a.slice(1)} (alias)` })),
];

/** Whether the pickers list `model`; any other name shows in "Other…". */
export const isListed = (model: string): boolean => MODEL_CHOICES.some((c) => c.value === model);

/** A model as the run header names it: "Opus 5.5" for a full id, "Latest Opus" for an alias, any other name as written. */
export function modelName(model: string): string {
  if (isAlias(model)) return `Latest ${model[0].toUpperCase()}${model.slice(1)}`;
  const short = shortModel(model);
  return short === model ? model : `${short[0].toUpperCase()}${short.slice(1)}`;
}
export const isEffort = (effort: string): boolean => (EFFORTS as readonly string[]).includes(effort);

/** Whether `model` has the form the server takes (api.md §24.2): 1 to 100 of letters, digits, `.`, `_`, `-`, `:`, `[`,
 *  `]`, the first a letter. Whether Claude Code knows it is Claude Code's to say. */
export function modelForm(model: string): boolean {
  return /^[A-Za-z][A-Za-z0-9._:[\]-]{0,99}$/.test(model);
}

/** A chat's unknown model (api.md §24.4 step 5): the latest turn failed `cannot-start` naming the model it asked for.
 *  Then the picker opens on that name. */
export function unknownModel(events: readonly TakoEvent[], block: string, exec: number, asked: string | null): boolean {
  if (asked === null) return false;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.block !== block || e.exec !== exec) continue;
    if (e.type === 'block-failed') return e.class === 'cannot-start' && (e.detail ?? '').includes(`"${asked}"`);
    if (e.type === 'block-started' || (e.type === 'block-continued' && (e.reason === 'answer' || e.reason === 'chat'))) return false;
  }
  return false;
}

// ---- New run and Start (api.md §24.6) ----

/** One row of the fold "Model / effort per stage": a stage of E38's answer, and whether it is switched off now. */
export interface StageRow { stage: EstimateStage; off: boolean }

/** The fold's rows: E38's stages in file order. A stage switched off leaves E38's answer but stays, greyed out, where it
 *  was; a row gone for another reason (another agent, another template) goes. */
export function stageRows(before: readonly StageRow[], now: readonly EstimateStage[], skipped: readonly string[]): StageRow[] {
  const rows: StageRow[] = now.map((stage) => ({ stage, off: skipped.includes(stage.block) }));
  const has = (block: string) => rows.some((r) => r.stage.block === block);
  before.forEach((r, i) => {
    if (has(r.stage.block) || !skipped.includes(r.stage.block)) return;
    // After the nearest row before it that is still shown; first if none.
    const prev = before.slice(0, i).reverse().find((p) => has(p.stage.block));
    const at = prev ? rows.findIndex((x) => x.stage.block === prev.stage.block) + 1 : 0;
    rows.splice(at, 0, { stage: r.stage, off: true });
  });
  return rows;
}

/** The agent file's values as the pickers name them: "from agent file (sonnet · high)"; `(default)` for a value it
 *  does not give. Nothing known (a server before §24): "from agent file". */
export function fromAgentFile(stage: Pick<EstimateStage, 'model' | 'effort'>, field?: 'model' | 'effort'): string {
  if (field === 'model') return stage.model === null ? 'from agent file' : `from agent file (${stage.model})`;
  if (field === 'effort') return `from agent file (${stage.effort ?? 'default'})`;
  return stage.model === null ? 'from agent file' : `from agent file (${modelEffort(stage.model, stage.effort)})`;
}

/** A row's choice after one picker changed: a value the agent file already gives is no change, so only rows that differ
 *  go into `stages` (api.md §24.6). `undefined` is "from agent file". */
/** With a `general` choice for the field, a value equal to the agent file's still counts: it overrides the general one. */
export function chooseStage(
  choices: Readonly<Record<string, StageChoice>>, stage: Pick<EstimateStage, 'block' | 'model' | 'effort'>,
  field: 'model' | 'effort', value: string | null | undefined, general: StageChoice = {},
): Record<string, StageChoice> {
  const next: StageChoice = { ...choices[stage.block] };
  const same = !(field in general) && (field === 'model' ? value === stage.model : stage.model !== null && value === stage.effort);
  if (value === undefined || same) delete next[field];
  else if (field === 'model' && value !== null) next.model = value;
  else if (field === 'effort') next.effort = value;
  const rest = Object.fromEntries(Object.entries(choices).filter(([b]) => b !== stage.block));
  return Object.keys(next).length > 0 ? { ...rest, [stage.block]: next } : rest;
}

/** A stage's own account after its picker changed (api.md §45.11 "Per stage…"); `undefined`: as for the run. */
export function chooseStageAccount(choices: Readonly<Record<string, StageChoice>>, block: string, account: string | undefined): Record<string, StageChoice> {
  const { account: _was, ...rest } = choices[block] ?? {};
  const next: StageChoice = account === undefined ? rest : { ...rest, account };
  const others = Object.fromEntries(Object.entries(choices).filter(([b]) => b !== block));
  return Object.keys(next).length > 0 ? { ...others, [block]: next } : others;
}

/** E38's `stages` (api.md §45.6): only each stage's own account, which is all the estimate reads of them; none, no field. */
export function stageAccountsField(choices: Readonly<Record<string, StageChoice>>): { stages?: Record<string, StageChoice> } {
  const kept = Object.entries(choices).flatMap(([block, c]) => (c.account === undefined ? [] : [[block, { account: c.account }] as const]));
  return kept.length > 0 ? { stages: Object.fromEntries(kept) } : {};
}

/** E11's and E4's `stages`: the rows that differ, a model typed in "Other…" only when it has the server's form; none,
 *  no field. */
export function stagesField(choices: Readonly<Record<string, StageChoice>>): { stages?: Record<string, StageChoice> } {
  const kept = Object.entries(choices).flatMap(([block, c]) => {
    const model = c.model !== undefined && modelForm(c.model) ? { model: c.model } : {};
    // api.md §45.2: a stage's own account is one more key.
    const v: StageChoice = { ...model, ...('effort' in c ? { effort: c.effort ?? null } : {}), ...(c.account !== undefined ? { account: c.account } : {}) };
    return Object.keys(v).length > 0 ? [[block, v] as const] : [];
  });
  return kept.length > 0 ? { stages: Object.fromEntries(kept) } : {};
}

/** A conducted run's one model and effort (api.md §34.4): the general choice as E4's and E11's `model` and `effort`. */
export function sessionChoice(general: StageChoice): { model?: string; effort?: string | null } {
  return stagesField({ run: general }).stages?.run ?? {};
}

/** "2 stages changed" on the closed fold; nothing when none. */
export function changedWords(choices: Readonly<Record<string, StageChoice>>): string | null {
  const n = Object.keys(stagesField(choices).stages ?? {}).length;
  return n === 0 ? null : `${n} ${n === 1 ? 'stage' : 'stages'} changed`;
}

// ---- The general choice (one row for every stage) ----

/** The general choice after one picker changed; `undefined` is "from agent files". */
export function chooseGeneral(general: StageChoice, field: 'model' | 'effort', value: string | null | undefined): StageChoice {
  const next: StageChoice = { ...general };
  if (value === undefined) delete next[field];
  else if (field === 'model' && value !== null) next.model = value;
  else if (field === 'effort') next.effort = value;
  return next;
}

/** Every stage's choice as E11's and E4's `stages` take it (api.md §24.2): the general choice fills each block of
 *  `blocks`, a per-stage choice overrides it field by field. No general choice: the per-stage ones as they are. */
export function withGeneral(
  general: StageChoice, choices: Readonly<Record<string, StageChoice>>, blocks: readonly string[],
): Record<string, StageChoice> {
  if (Object.keys(general).length === 0) return { ...choices };
  const out: Record<string, StageChoice> = { ...choices };
  for (const b of blocks) out[b] = { ...general, ...choices[b] };
  return out;
}

/** One choice in words: "Opus 5.5 · high"; a field not chosen comes from the agent files. */
export function choiceWords(c: StageChoice): string {
  const model = c.model !== undefined ? modelName(c.model) : 'from agent files';
  return 'effort' in c ? `${model} · ${c.effort ?? 'default effort'}` : model;
}

/** The run header's words for a pipeline's choice: the one choice every stage shares, "from agent files" when none
 *  is made, else "mixed" with each stage's words for the tooltip. */
export function choiceSummary(blocks: readonly string[], stages: Readonly<Record<string, StageChoice>> | undefined): { text: string; title: string | null } {
  const each = blocks.map((b) => [b, stages?.[b] ?? {}] as const);
  const key = (c: StageChoice) => JSON.stringify([c.model ?? null, 'effort' in c ? c.effort ?? null : '#agent']);
  const first = each[0]?.[1] ?? {};
  if (each.every(([, c]) => key(c) === key(first))) return { text: choiceWords(first), title: null };
  return { text: 'mixed', title: each.map(([b, c]) => `${b}: ${choiceWords(c)}`).join('\n') };
}

/** The run header's words for a chat (api.md §24.6): what it asks for now, or the real model of its last turn when
 *  that is another name, with a tooltip saying both. */
export function chatWords(asked: Asked, real: string | null): { text: string; title: string | null } {
  const shown = real ?? asked.model;
  const text = modelEffort(modelName(shown), asked.effort);
  return { text, title: real !== null && real !== asked.model ? `Asked for ${asked.model}; the last turn ran ${real}.` : null };
}

/** The run header's model words (api.md §24.6): a chat's (its block id in `chat`), else the pipeline's choice: a ready
 *  run's from the Start panel's `draft`, a started one's from run-started `stages`. */
export function runModelWords(
  graph: Graph, run: RunView, events: readonly TakoEvent[], draft: { general?: StageChoice; stages?: Record<string, StageChoice> } | null,
): { text: string; title: string | null; chat: string | null } {
  const walk = (blocks: readonly Block[]): Block[] => blocks.flatMap((b) => (b.kind === 'stage' ? [b] : isContainer(b) ? walk(b.children) : []));
  const stages = walk(graph.blocks);
  const chats = stages.flatMap((b) => {
    const view = run.blocks.get(b.id);
    return view && view.asked !== null && (view.chat || (b.kind === 'stage' && b.interactive)) ? [{ id: b.id, view, asked: view.asked }] : [];
  });
  const chat = chats.find((c) => c.view.chat) ?? chats[0];
  if (chat) return { ...chatWords(chat.asked, chat.view.model), chat: chat.id };
  const blocks = stages.map((b) => b.id);
  const started = events.find((e) => e.type === 'run-started');
  const chosen = draft !== null
    ? withGeneral(draft.general ?? {}, draft.stages ?? {}, blocks)
    : started?.type === 'run-started' ? started.stages : undefined;
  return { ...choiceSummary(blocks, chosen), chat: null };
}
