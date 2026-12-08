// Claude accounts (api.md §45): how they read in the pickers, rows and headers, which one a new run starts on, and which
// one a block or a chat uses, from the log. Pure; no React. The server resolves and freezes the account (§45.2); these
// only show what it wrote, and preselect a picker the way §45.2 orders its sources.
import { isContainer, type Account, type AccountFrom, type AccountUsage, type Block, type Graph, type TakoEvent } from './contract';

/** Claude Code's own login (api.md §45.1): always there, the fallback. */
export const DEFAULT_ACCOUNT = 'default';

/** Every account item shows only from two accounts on (api.md §45.11 "One account: nothing changes"). */
export const manyAccounts = (accounts: readonly { id: string }[] | null | undefined): boolean => (accounts?.length ?? 0) >= 2;

/** A plan as the UI names it: `team` is "Team", `max` "Max"; null when unknown. */
export function planName(plan: string | null): string | null {
  return plan === null || plan === '' ? null : `${plan[0].toUpperCase()}${plan.slice(1)}`;
}

/** An account's name by id; an id the registry no longer has is shown as itself. */
export function accountName(accounts: readonly { id: string; name: string }[], id: string): string {
  return accounts.find((a) => a.id === id)?.name ?? id;
}

/** A saved account's words on a row or in a picker: its name, or "private (missing)" when the registry no longer has
 *  it (removed with E85, api.md §45.7): its runs then fail `cannot-start`. */
export function accountLabel(accounts: readonly { id: string; name: string }[], id: string): string {
  const a = accounts.find((x) => x.id === id);
  return a ? a.name : `${id} (missing)`;
}

/** A pipeline picker's "nothing saved" choice, named by where it falls to (api.md §45.2): "Project's account (Work)",
 *  the project's own, else the default. */
export function projectChoice(accounts: readonly { id: string; name: string }[], project: string | null): string {
  return `Project's account (${accountName(accounts, project ?? DEFAULT_ACCOUNT)})`;
}

/** A project picker's "nothing saved" choice: "Default account (Work)". */
export function defaultChoice(accounts: readonly { id: string; name: string }[]): string {
  return `Default account (${accountName(accounts, DEFAULT_ACCOUNT)})`;
}

/** The picker's words for one account: "Private · Max"; the name alone without a plan. */
export function pickerLabel(a: Pick<Account, 'name' | 'plan'>): string {
  const plan = planName(a.plan);
  return plan === null ? a.name : `${a.name} · ${plan}`;
}

/** The Accounts panel's row (api.md §45.11): "Private · you@example.com · Max", what is not known yet left out. */
export function accountRow(a: Pick<Account, 'name' | 'email' | 'plan'>): string {
  return [a.name, a.email, planName(a.plan)].filter((x) => x !== null).join(' · ');
}

/** The account a new run starts on, as §45.2 orders its sources, with where it comes from: the pipeline's saved one (E84),
 *  else the project's own (E83), else `default`. Only a picker's first choice: the server resolves it again at start. */
export interface Preset { id: string; from: Exclude<AccountFrom, 'run'> }
export function presetAccount(pipeline: string | null, project: string | null): Preset {
  if (pipeline !== null) return { id: pipeline, from: 'pipeline' };
  if (project !== null) return { id: project, from: 'project' };
  return { id: DEFAULT_ACCOUNT, from: 'default' };
}

/** "Work (pipeline)", "Private (project)"; the fallback by name alone. */
export function presetWords(accounts: readonly Account[], preset: Preset): string {
  const name = accountName(accounts, preset.id);
  return preset.from === 'default' ? name : `${name} (${preset.from})`;
}

/** The line Schedule… shows when the run would land on a managed seat only because nothing else is set
 *  (api.md §45.11 "Never silently on the work seat"); null otherwise. It informs and does not block. */
export function workSeatLine(accounts: readonly Account[], preset: Preset, chosen: string | undefined): string | null {
  if (chosen !== undefined || preset.from !== 'default') return null;
  const a = accounts.find((x) => x.id === preset.id);
  if (!a || !a.managed) return null;
  const about = [a.org, planName(a.plan)].filter((x) => x !== null).join(', ');
  const org = a.org ?? 'The organization';
  return `Runs on ${a.name}${about ? ` (${about})` : ''}: neither this pipeline nor this project has an account of its own. ${org}'s settings apply.`;
}

// ---- From the log (api.md §45.4) ----

/** run-started `account`: the run's frozen account and its source; null for a run from before (it ran on `default`). */
export function runAccount(events: readonly TakoEvent[]): { id: string; from: AccountFrom } | null {
  const started = events.find((e) => e.type === 'run-started');
  return started?.type === 'run-started' && started.account ? started.account : null;
}

const turnStart = (e: TakoEvent): boolean =>
  e.type === 'block-started' || (e.type === 'block-continued' && (e.reason === 'answer' || e.reason === 'chat'));

/** The account a block's newest launch or turn names (api.md §45.4); null when none names one (from before). */
export function launchAccount(events: readonly TakoEvent[], block: string, exec?: number): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.block !== block || (exec !== undefined && e.exec !== exec) || !turnStart(e)) continue;
    if ((e.type === 'block-started' || e.type === 'block-continued') && e.account !== undefined) return e.account;
  }
  return null;
}

/** The account a block of a started run runs on, as frozen at start: its own `stages` choice, else the run's (§45.2
 *  rows 3 and 4); null without run-started `account`. */
export function frozenAccount(events: readonly TakoEvent[], block: string): { id: string; from: AccountFrom | 'stage' } | null {
  const started = events.find((e) => e.type === 'run-started');
  if (started?.type !== 'run-started') return null;
  const own = started.stages?.[block]?.account;
  if (own !== undefined) return { id: own, from: 'stage' };
  return started.account ?? null;
}

/** The stage details' line (api.md §45.11): "Account: Private (pipeline)", naming §45.2's `from`. A launch that ran on
 *  another account than frozen (a chat switched) names that one, "(chat)". Null when the log names no account. */
export function stageAccountWords(accounts: readonly Account[], events: readonly TakoEvent[], block: string): string | null {
  const frozen = frozenAccount(events, block);
  const now = launchAccount(events, block);
  if (now !== null && (frozen === null || now !== frozen.id)) return `Account: ${accountName(accounts, now)} (chat)`;
  if (frozen === null) return null;
  const from = frozen.from === 'stage' || frozen.from === 'run' ? 'this run' : frozen.from;
  return `Account: ${accountName(accounts, frozen.id)} (${from})`;
}

function stageIds(blocks: readonly Block[]): string[] {
  return blocks.flatMap((b) => (b.kind === 'stage' ? [b.id] : isContainer(b) ? stageIds(b.children) : []));
}

/** Each stage of a run and the account it uses: its newest launch's, else its frozen one, else `default` (a run from
 *  before accounts ran on it, api.md §45.2). */
function stageAccounts(graph: Graph, events: readonly TakoEvent[]): { stage: string; id: string }[] {
  return stageIds(graph.blocks).map((stage) => ({ stage, id: launchAccount(events, stage) ?? frozenAccount(events, stage)?.id ?? DEFAULT_ACCOUNT }));
}

/** The header chip of a started pipeline run (read-only): one account's name, or "mixed" with each stage's account in
 *  the tooltip; an account since removed is "private (missing)". `checked` is the one account, null when mixed. */
export interface StartedChip { label: string; title: string | null; checked: string | null; stages: { stage: string; id: string }[] }
export function startedChip(accounts: readonly Account[], graph: Graph, events: readonly TakoEvent[]): StartedChip {
  const stages = stageAccounts(graph, events);
  const ids = new Set(stages.map((s) => s.id));
  if (ids.size <= 1) {
    const id = stages[0]?.id ?? runAccount(events)?.id ?? DEFAULT_ACCOUNT;
    return { label: accountLabel(accounts, id), title: null, checked: id, stages };
  }
  return { label: 'mixed', title: stages.map((s) => `${s.stage}: ${accountLabel(accounts, s.id)}`).join('\n'), checked: null, stages };
}

/** The account a chat runs its next message on (api.md §45.2 rows 1 to 4): the one chosen for it, else its newest
 *  turn's, else its frozen one, else `default`. */
export function chatAccount(events: readonly TakoEvent[], block: string, chosen: string | undefined, exec?: number): string {
  return chosen ?? launchAccount(events, block, exec) ?? frozenAccount(events, block)?.id ?? DEFAULT_ACCOUNT;
}

/** The note under a chat's message box when the next message goes to another account (api.md §45.11). */
export function switchNote(name: string): string {
  return `Tako copies this conversation to ${name}. The first turn there costs more (no shared cache).`;
}

// ---- The usage line (api.md §45.11) ----

/** E33's accounts in the usage line's order: the one the active tab uses first, the others in registry order. */
export function usageOrder(accounts: readonly AccountUsage[], inUse: string | null): AccountUsage[] {
  const first = accounts.find((a) => a.id === inUse);
  return first ? [first, ...accounts.filter((a) => a !== first)] : [...accounts];
}
