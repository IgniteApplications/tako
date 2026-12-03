// The Rules panel's words (api.md §40.7, §41.8): every row in the group the server gives it (Enforced, Advice only), the
// "Not in force" lines at the foot; the UI words labels and sources, never a row's group, text or caveat. Plain functions; RulesPanel only draws them.
import type { MustOfRow, MustSuggest, MustTemplate, RuleForce, RuleFrom, RuleRow, RuleSwitchName, RulesAnswer } from './contract';
import { draftCost } from './git';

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
export const SWITCH_ACTIONS: Record<RuleSwitchName, string> = { no_coauthor: 'Remove co-author line', commit_guard: 'Ask before commits', sandbox: 'Sandbox' };
/** The order the switches' toggles show in under New runs. */
export const SWITCH_ORDER: readonly RuleSwitchName[] = ['no_coauthor', 'commit_guard', 'sandbox'];
/** New run's Options lists the two switches of §40.7. */
export const NEW_RUN_SWITCHES: readonly RuleSwitchName[] = ['no_coauthor', 'commit_guard'];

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
  must: 'Must',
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
  /** A must row: its force with the caveat on one line ("Enforced · …"), the line it came from, and what E70 needs. */
  status: string | null;
  from: string | null;
  must: MustOfRow | null;
  /** The row offers Make it a must; `line` prefills the dialog (a boundary's own line, else empty). */
  canMust: boolean;
  line: string;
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
      status: null, from: null, must: null, canMust: r.canMust, line: '',
    };
    // A must: never a bare "Enforced"; its caveat says how far (api.md §41.8). Its file in the switches' words.
    if (r.must !== null) {
      return {
        ...base, caveat: null, status: mustStatus(r), from: r.must.from === null ? null : `from: ${r.must.from}`, must: r.must,
        source: switchSource(r.source, projectName), sourceIsPath: false, canMust: false,
      };
    }
    // A switch's text says itself ("Commits ask first: yes"); its source is who set it.
    if (r.kind === 'switch') return { ...base, label: null, code: false, source: switchSource(r.source, projectName), sourceIsPath: false };
    // A boundary is a line of the prompt: no label; its source ("Task text") is a word; the dialog starts with it.
    if (r.kind === 'boundary') return { ...base, label: null, sourceIsPath: false, line: r.text };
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
    status: null, from: null, must: null, canMust: false, line: '',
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

/** A must row's one line (api.md §41.8): its force and the server's caveat, restyled ("Enforced for file edits…" reads
 *  "Enforced · for file edits…"); null when the server gives no caveat, so the row never says a bare "Enforced". */
export function mustStatus(r: Pick<RuleRow, 'force' | 'caveat'>): string | null {
  if (r.caveat === null) return null;
  const force = FORCE_WORDS[r.force];
  const rest = r.caveat.startsWith(`${force} `) ? r.caveat.slice(force.length + 1) : r.caveat;
  return `${force} · ${rest}`;
}

// ---- Make it a must (api.md §41.8) ----

export const MAKE_MUST = 'Make it a must';
export const CANNOT = 'Cannot be enforced';
export const STAYS_ADVICE = 'It stays advice.';
export const TYPE_LINE = 'Type the one line to enforce';
/** Under the dialog's scope: when the must applies; inside a run or chat, that it keeps its rules (as the panel's heading). */
export function whenWords(run: boolean, chat: boolean): string {
  return run ? `From the next run or chat. This ${chat ? 'chat' : 'run'} keeps its rules.` : 'From the next run or chat.';
}
/** Where a must was made or removed from, in the row's place of its button: it reaches new runs only. */
export const MADE_FOR_NEW = 'Made a must for new runs';
export const REMOVED_FOR_NEW = 'Removed for new runs';
/** E69 said `duplicate`: the same template and value are already in that file; nothing to save. */
export const DUPLICATE = 'This must already exists there.';
export const REMOVE_QUESTION = 'Remove this must? New runs and chats will not get it.';

/** The menu: the five templates (api.md §41.1) and Cannot be enforced; each template with its value field. */
export const TEMPLATE_CHOICES: readonly { template: MustTemplate; label: string; value: string; example: string }[] = [
  { template: 'no-command', label: 'No command', value: 'Command words', example: 'git push' },
  { template: 'ask-command', label: 'Ask before a command', value: 'Command words', example: 'npm publish' },
  { template: 'no-write', label: 'No writes in a path', value: 'Path in the project', example: 'prod/**' },
  { template: 'no-read', label: 'No reads in a path', value: 'Path in the project', example: 'secrets/**' },
  { template: 'no-host', label: 'No network host', value: 'Host', example: 'api.stripe.com' },
];

/** What the dialog has picked: a template, Cannot be enforced, or a switch that already does it (E68's `commit-guard`:
 *  Ask before commits; `co-author`: Remove co-author line); null: none yet. */
export type MustChoice = MustTemplate | 'cannot' | 'commit-guard' | 'co-author';
/** The switch E68's answer points at instead of a must (api.md §41.4), or null. */
export function switchOfChoice(c: MustChoice | null): 'commit_guard' | 'no_coauthor' | null {
  return c === 'commit-guard' ? 'commit_guard' : c === 'co-author' ? 'no_coauthor' : null;
}

/** E68's answer as the dialog's pick (api.md §41.4): its template and value, the commit guard, Cannot be enforced for
 *  `none`, or nothing preselected when the call failed or found nothing usable (`null`). */
export function pickOf(s: MustSuggest): { choice: MustChoice | null; value: string | null } {
  if (s.suggestion === null) return { choice: null, value: null };
  if (s.suggestion.template === 'commit-guard') return { choice: 'commit-guard', value: null };
  if (s.suggestion.template === 'co-author') return { choice: 'co-author', value: null };
  if (s.suggestion.template === 'none') return { choice: 'cannot', value: null };
  return { choice: s.suggestion.template, value: s.suggestion.value };
}

/** E68's line, muted under the line: who picked, and what the call cost. */
export function suggestWords(picked: boolean, dollars: number): string {
  return `${picked ? 'Picked by Claude' : 'Asked Claude'} · ${draftCost(dollars)}`;
}

/** E68 said a switch already does the line (api.md §41.4): the switch by its name ("Ask before commits", never "commit
 *  guard"), on or off. `who`: the project's name, or "me". */
export function switchDoesWords(name: 'commit_guard' | 'no_coauthor', on: boolean, who: string): string {
  return on ? `${SWITCH_ACTIONS[name]}: on for ${who}` : `${SWITCH_ACTIONS[name]} does this; it is off for ${who}.`;
}
export const guardWords = (on: boolean, who: string): string => switchDoesWords('commit_guard', on, who);
