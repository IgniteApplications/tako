// The Rules panel's words (api.md §40.7): every row in the group the server gives it (Enforced, Advice only), the
// "Not in force" lines at the foot; the UI words labels and sources, never a row's group, text or caveat. Plain functions; RulesPanel only draws them.
import type { RuleForce, RuleFrom, RuleRow, RuleSwitchName, RulesAnswer } from './contract';

export const FORCE_WORDS: Record<RuleForce, string> = { enforced: 'Enforced', advice: 'Advice only' };
export const NOT_IN_FORCE = 'Not in force';
/** Advice only's last part: the `<boundaries>` lines of the task text or a chat's first message. */
export const BOUNDARIES = 'Boundaries in your prompt';

export const RULES_TOP_LINE = 'Enforced: Claude Code applies it, whatever Claude does. Advice only: text Claude reads and may ignore.';
export const CHANGED_WORDS = 'changed since start';
export const NEW_RUNS = 'New runs';

/** The heading of the rows: what they are the rules of. `chat`: a run of Just Claude. */
export function rowsHeading(run: string | null, frozen: boolean, chat: boolean, projectName: string): string {
  const what = chat ? 'chat' : 'run';
  if (run === null) return `A new run in ${projectName} gets these rules`;
  return frozen ? `This ${what} keeps the rules it started with` : `Not recorded: this ${what} started before rules were recorded`;
}

/** What ticking a switch's box does: the legend of its toggles under New runs. */
export const SWITCH_ACTIONS: Record<RuleSwitchName, string> = { no_coauthor: 'Remove co-author line', commit_guard: 'Ask before commits' };
/** The order the switches show in everywhere. */
export const SWITCH_ORDER: readonly RuleSwitchName[] = ['no_coauthor', 'commit_guard'];

/** The file a switch's value came from, in words. */
export function fromWords(from: RuleFrom, projectName: string): string {
  if (from === 'project') return `set for ${projectName}`;
  if (from === 'mine') return 'set by you';
  return 'default';
}

const KIND_WORDS: Record<string, string> = {
  mode: 'Permission mode',
  hook: 'Hook',
  setting: 'Setting',
  tools: 'Tools',
  instructions: 'Instructions file',
  agent: 'Agent',
  framework: 'Framework',
};
/** Kinds whose text is a rule or a file name, shown in monospace; the others are words. */
const CODE_KINDS = new Set(['permission', 'hook', 'setting', 'instructions']);

/** A row's plain label: what kind of rule it is, a permission with its effect; null when the text already says it
 *  ("Permission mode: manual"). A kind this UI does not know shows as the server's word. */
export function ruleLabel(row: RuleRow): string | null {
  const label = row.kind === 'permission' ? (row.effect === null ? 'Permission' : `Permission ${row.effect}`) : KIND_WORDS[row.kind] ?? row.kind;
  const first = label.split(/[\s:]/)[0].toLowerCase();
  return row.text.toLowerCase().startsWith(first) ? null : label;
}

/** A path in the project as the project sees it; any other source as the server gave it. */
export function shortSource(source: string, projectPath: string | null): string {
  return projectPath !== null && source.startsWith(`${projectPath}/`) ? source.slice(projectPath.length + 1) : source;
}

/** `where` in words: the blocks by name, or nothing when the row holds for all. */
export function whereWords(where: readonly string[] | null, nameOf: (id: string) => string = (id) => id): string | null {
  return where === null || where.length === 0 ? null : `in ${where.map(nameOf).join(', ')}`;
}

/** One row as the panel draws it. */
export interface RuleView {
  key: string;
  label: string | null;
  text: string;
  /** The text is a rule or a file name. */
  code: boolean;
  caveat: string | null;
  where: string | null;
  source: string;
  /** The source is a path, not a word (`Tako`, `default`). */
  sourceIsPath: boolean;
  changed: boolean;
}

/** `sub`: a titled part after the rows (Advice only's boundaries), or null. */
export interface RuleGroup { title: string; rows: RuleView[]; sub: { title: string; rows: RuleView[] } | null }

/** A switch's source (`.tako/rules.json`, `~/.tako/rules.json`, `Tako`) in the words the toggles use. */
export function switchSource(source: string, projectName: string): string {
  if (source === '.tako/rules.json' || (source.endsWith('/.tako/rules.json') && !source.startsWith('~/'))) return fromWords('project', projectName);
  if (source === '~/.tako/rules.json') return fromWords('mine', projectName);
  return source === 'Tako' ? fromWords('default', projectName) : source;
}

/** The groups in order, Enforced, Advice only (its boundaries last, apart), Not in force; an empty one left out. Every
 *  row's group, text and caveat are the server's (api.md §40.5): the UI only words the label and the source. */
export function ruleGroups(
  answer: Pick<RulesAnswer, 'rules' | 'notInForce'>,
  { projectPath = null, projectName = 'the project', nameOf }: { projectPath?: string | null; projectName?: string; nameOf?: (id: string) => string } = {},
): RuleGroup[] {
  const view = (r: RuleRow, i: number): RuleView => {
    const source = shortSource(r.source, projectPath);
    // "Agent backend-engineer" reads as "Agent: backend-engineer", like every other row.
    const agent = r.kind === 'agent' && r.text.startsWith('Agent ');
    const base: RuleView = {
      key: `${i}:${r.kind}:${r.text}`, label: agent ? 'Agent' : ruleLabel(r), text: agent ? r.text.slice('Agent '.length) : r.text,
      code: CODE_KINDS.has(r.kind), caveat: r.caveat,
      where: whereWords(r.where, nameOf), source, sourceIsPath: source !== 'Tako', changed: r.changed === true,
    };
    // A switch's text says itself ("Commits ask first: yes"); its source is who set it.
    if (r.kind === 'switch') return { ...base, label: null, code: false, source: switchSource(r.source, projectName), sourceIsPath: false };
    // A boundary is a line of the prompt: no label; its source ("Task text") is a word.
    if (r.kind === 'boundary') return { ...base, label: null, sourceIsPath: false };
    return base;
  };
  const enforced: RuleView[] = [];
  const advice: RuleView[] = [];
  const boundaries: RuleView[] = [];
  answer.rules.forEach((r, i) => {
    if (r.force === 'enforced') enforced.push(view(r, i));
    else if (r.kind === 'boundary') boundaries.push(view(r, i));
    else advice.push(view(r, i));
  });
  const lines: RuleView[] = answer.notInForce.map((text, i) => ({
    key: `not:${i}`, label: null, text, code: false, caveat: null, where: null, source: '', sourceIsPath: false, changed: false,
  }));
  const groups: RuleGroup[] = [
    { title: FORCE_WORDS.enforced, rows: enforced, sub: null },
    { title: FORCE_WORDS.advice, rows: advice, sub: boundaries.length > 0 ? { title: BOUNDARIES, rows: boundaries } : null },
    { title: NOT_IN_FORCE, rows: lines, sub: null },
  ];
  return groups.filter((g) => g.rows.length > 0 || g.sub !== null);
}

/** New run's line for a switch, from E66's own row: its text and who set it; null when E66 has no row for it. */
export function switchRowLine(rows: readonly RuleRow[], name: RuleSwitchName, projectName: string): { text: string; caveat: string | null } | null {
  const r = rows.find((x) => x.kind === 'switch' && x.name === name);
  return r ? { text: `${r.text}, ${switchSource(r.source, projectName)}`, caveat: r.caveat } : null;
}
