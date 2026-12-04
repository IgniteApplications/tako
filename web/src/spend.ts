// Spend per project and per agent (api.md §43.7, ADR-042): plain functions from E74's answer to the words shown. The
// numbers are the server's; the view only words them, sorts them, and divides a project's dollars by Tako's.
import type { Spend, SpendAgent, SpendProject, SpendRange } from './contract';
import { localWhen, percent } from './usage';

/** Asked again this often while the page is visible (api.md §43.7). */
export const SPEND_POLL_MS = 60_000;

export const RANGE_WORDS: Record<SpendRange, string> = { week: 'This week', today: 'Today', '30d': '30 days', all: 'All time' };
/** Over 30 days and all time a share reads in weekly windows (conductor, 2026-12-04); today and this week in percent. */
const inWindows = (range: SpendRange): boolean => range === '30d' || range === 'all';
/** How the headline ends for a range other than the week: "Tako ≈ 0.8% of a week today", "Tako ≈ 1.6 weekly windows in all time". */
const HEAD_TAIL: Record<Exclude<SpendRange, 'week'>, string> = { today: 'of a week today', '30d': 'in the last 30 days', all: 'in all time' };
/** A range with no cost from Tako: "Nothing from Tako today". */
const NOTHING: Record<SpendRange, string> = { week: 'this week', today: 'today', '30d': 'in the last 30 days', all: 'yet' };

export const OUTSIDE_NOTE = "Use Tako's runs did not make: Claude Code in a terminal, VS Code, claude.ai, and Tako's own calls outside runs.";
/** Said on the estimate's line while the week shows use outside Tako, in every range: all use one factor (api.md §43.3,
 *  first bias). */
export const BIAS_WORDS = 'Reads high while you still use Claude outside Tako: that use raises the estimate per dollar.';
/** What "an estimate" is, as its note: the factor, the second bias (api.md §43.3), and the split by subagent (§43.2). */
export const ESTIMATE_NOTE = "Tako's dollars × one factor learned from your readings; the same factor for every model, though "
  + 'models may use the window differently per dollar; how a stage\'s cost splits between its agent and its subagents is partly estimated. '
  + BIAS_WORDS;
/** In place of the estimate line when the share is unknown but split rows show "≈" (api.md §43.2). */
export const SPLIT_WORDS = "≈: how a stage's cost splits between its agent and its subagents is partly estimated";
/** How a failed E74 starts. */
export const SPEND_FAILED = 'Spend could not load:';

export const dollars = (cost: number): string => `$${cost.toFixed(2)}`;

/** A share in percent to one decimal. `toFixed`, not `* 100` alone: 0.145 * 100 is 14.499…, so the headline read 14%. */
const tenths = (share: number): number => Number((share * 100).toFixed(1));

/** A row's share, said to be an estimate: "≈ 7.5%", or below 0.1% "< 0.1%" (no "≈" before "<"). Over 30 days and all
 *  time in weekly windows: "≈ 0.92 weekly windows", below "< 0.01 weekly windows". */
export function rowShare(share: number, range: SpendRange): string {
  if (inWindows(range)) return share < 0.01 ? '< 0.01 weekly windows' : `≈ ${share.toFixed(2)} weekly windows`;
  return share < 0.001 ? '< 0.1%' : `≈ ${tenths(share)}%`;
}

/** The headline's share: whole percents ("≈ 13%"), under 1% as a row; in weekly windows to one decimal ("≈ 1.6"). */
export function headShare(share: number, range: SpendRange): string {
  if (inWindows(range)) return share < 0.1 ? '< 0.1 weekly windows' : `≈ ${share.toFixed(1)} weekly windows`;
  return share < 0.01 ? rowShare(share, range) : `≈ ${Math.round(tenths(share))}%`;
}

/** api.md §43.3: the factor is shaky when its windows vary more than 2× or fewer than 3 stand behind it. */
export const isRough = (f: Spend['factor']): boolean => f.windows < 3 || (f.spread !== null && f.spread > 2);
/** What "rough" means; none when the server gives no spread (under 2 windows). */
export const roughNote = (f: Spend['factor']): string | null =>
  f.spread === null ? null : `The windows behind the factor vary ${f.spread}×: use outside Tako, or models that use the window differently`;

/** A part of the headline; `note` explains it, shown on hover and focus and read as its description. */
export interface HeadPart { text: string; note: string | null }
/** The bar of the week (api.md §43.7): Tako, outside Tako and free, in percent of the window. */
export interface HeadBar { tako: number; outside: number; free: number }
export interface SpendHead {
  /** The first line, its parts joined by " · ". */
  parts: HeadPart[];
  bar: HeadBar | null;
  /** The line under it starts "$33.20 at API list price · an estimate"; null when there is no estimate to say. */
  price: string | null;
  /** The bias, said on that line while use outside Tako shows. */
  bias: string | null;
  /** "rough" at the end of that line; null when the factor holds. */
  rough: { note: string | null } | null;
  /** With no estimate line, what the "≈" of split rows means; null when no row is split. */
  split: string | null;
}

const part = (text: string, note: string | null = null): HeadPart => ({ text, note });
const clamp = (n: number) => Math.min(100, Math.max(0, n));
const NO_ESTIMATE = { bar: null, price: null, bias: null, rough: null, split: null };
/** A row whose dollars come wholly or partly from splitting a stage's cost: shown with "≈". */
const fromSplit = (a: SpendAgent) => a.subagent > 0;

/** The headline (api.md §43.7 and its table of cases). A range with no project reads "Nothing from Tako …".
 *  `weekOutside`: the outside share of the latest This week answer, for the bias of the other ranges (they have none). */
export function spendHead(s: Spend, now: Date, weekOutside: number | null = null): SpendHead {
  const share = s.tako.share;
  const range = s.range.name;
  const empty = s.projects.length === 0;
  const nothing = part(`Nothing from Tako ${NOTHING[range]}`);
  if (share === null) {
    const split = s.projects.some((p) => p.agents.some(fromSplit)) ? SPLIT_WORDS : null;
    return { parts: [empty ? nothing : part(`Tako ${dollars(s.tako.cost)} at API list price`), part('window % unknown yet')], ...NO_ESTIMATE, split };
  }
  const first = empty ? nothing
    : range === 'week' ? part(`Tako ${headShare(share, range)} of this week`) : part(`Tako ${headShare(share, range)} ${HEAD_TAIL[range]}`);
  const head: SpendHead = empty ? { parts: [first], ...NO_ESTIMATE } : {
    parts: [first], bar: null, price: `${dollars(s.tako.cost)} at API list price`, bias: null, split: null,
    rough: isRough(s.factor) ? { note: roughNote(s.factor) } : null,
  };
  if (range !== 'week') return { ...head, bias: !empty && weekOutside !== null && weekOutside > 0 ? BIAS_WORDS : null };
  if (s.window === null) return { ...head, parts: [first, part('no reading this week yet')] };
  const parts = [first];
  let bar: HeadBar | null = null;
  let bias: string | null = null;
  if (s.outside?.why === 'above') {
    parts.push(part("outside Tako: can't tell, Tako's estimate is above the week's reading", OUTSIDE_NOTE));
  } else if (s.outside !== null) {
    parts.push(part(`outside Tako ${s.outside.share === 0 ? '≈ 0%' : headShare(s.outside.share, range)}`, OUTSIDE_NOTE));
    const tako = clamp(share * 100);
    const outside = clamp(Math.min(s.outside.share * 100, 100 - tako));
    bar = { tako, outside, free: clamp(100 - tako - outside) };
    if (s.outside.share > 0 && !empty) bias = BIAS_WORDS;
  }
  const seen = s.window.seenAt === null ? null : localWhen(s.window.seenAt, now);
  parts.push(part(`week at ${percent(s.window.used)}%${seen === null ? '' : ` (as of ${seen})`}`));
  return { ...head, parts, bar, bias };
}

/** The agent's name as shown: `claude` is the main thread of Just Claude and of a conductor. */
export const agentName = (agent: string): string => (agent === 'claude' ? 'Claude (main thread)' : agent);

export interface SpendRowWords {
  /** The main number: the share ("≈", or "<" below what shows), or the dollars when the share is unknown. */
  main: string;
  /** The muted details, one line under it. */
  details: string[];
}

/** "59% of Tako's": the project's dollars over Tako's (api.md §43.7). */
function ofTako(cost: number, takoCost: number): string | null {
  if (takoCost <= 0) return null;
  const p = Math.round((cost / takoCost) * 100);
  return p === 0 && cost > 0 ? "< 1% of Tako's" : `${p}% of Tako's`;
}

/** "shop ≈ 7.9%", then "$19.60 · 59% of Tako's · 4 runs". */
export function projectWords(p: SpendProject, takoCost: number, range: SpendRange): SpendRowWords {
  const of = ofTako(p.cost, takoCost);
  const rest = [...(of === null ? [] : [of]), `${p.runs} ${p.runs === 1 ? 'run' : 'runs'}`];
  return p.share === null ? { main: dollars(p.cost), details: rest } : { main: rowShare(p.share, range), details: [dollars(p.cost), ...rest] };
}

/** "≈ $7.10 · 5 uses · stage ≈ $5.90 · subagent ≈ $1.20": dollars from a split are partly estimated (§43.2) and say so;
 *  only as a subagent: "subagent"; only as the main thread: nothing more. */
export function agentWords(a: SpendAgent, range: SpendRange): SpendRowWords {
  const uses = `${a.uses} ${a.uses === 1 ? 'use' : 'uses'}`;
  const cost = fromSplit(a) ? `≈ ${dollars(a.cost)}` : dollars(a.cost);
  const split = a.stage > 0 && a.subagent > 0 ? [`stage ≈ ${dollars(a.stage)}`, `subagent ≈ ${dollars(a.subagent)}`] : a.stage === 0 && a.subagent > 0 ? ['subagent'] : [];
  return a.share === null ? { main: cost, details: [uses, ...split] } : { main: rowShare(a.share, range), details: [cost, uses, ...split] };
}

export type SpendSort = 'spend' | 'name';
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });

/** One switch for both levels (api.md §43.7): Spend keeps the server's order (largest cost first); Name sorts projects
 *  and their agents by the name shown. */
export function sortSpend(projects: readonly SpendProject[], by: SpendSort): SpendProject[] {
  if (by === 'spend') return [...projects];
  return [...projects]
    .sort((a, b) => byName(a.name, b.name))
    .map((p) => ({ ...p, agents: [...p.agents].sort((a, b) => byName(agentName(a.agent), agentName(b.agent))) }));
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The gaps line at the foot (api.md §43.7); null when nothing was left out. An unsplit execution is counted, for its
 *  agent as a whole. */
export function gapsLine(g: Spend['gaps']): string | null {
  const parts = [
    ...(g.imported > 0 ? [`Not counted: ${counted(g.imported, 'imported run', 'imported runs')} (no cost recorded).`] : []),
    ...(g.unsplit > 0
      ? [g.unsplit === 1 ? '1 execution counted wholly for its agent, not split by subagent (an older stream).'
        : `${g.unsplit} executions counted wholly for their agents, not split by subagent (older streams).`]
      : []),
  ];
  return parts.length === 0 ? null : parts.join(' ');
}
