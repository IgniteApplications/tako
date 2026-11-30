// Frameworks (api.md §12): what a run's Claude processes see of the user's own setup. Pure; no React.
import type { Framework, TakoEvent, Template } from './contract';

/** The run's framework name, frozen in its run-started (api.md §12.3); null for a run from before frameworks or an imported one. */
export function frameworkOf(events: readonly TakoEvent[]): string | null {
  const first = events.find((e) => e.type === 'run-started');
  return first?.type === 'run-started' ? first.framework?.name ?? null : null;
}

/** What a framework gives a run, from its E24 fields, never from its name: "your CLAUDE.md + skills + pipelines",
 *  "Primer.md + skills + pipelines", "skills + pipelines, no CLAUDE.md", or "plain Claude, none of your setup". */
export function frameworkWords(f: Pick<Framework, 'prompt' | 'userClaudeMd' | 'userSkills' | 'templates'>): string {
  const file = f.prompt?.split('/').at(-1) ?? null;
  const prompt = file === 'CLAUDE.md' || (file === null && f.userClaudeMd) ? 'your CLAUDE.md' : file;
  const parts = [
    ...(prompt === null ? [] : [prompt]),
    ...(f.userSkills ? ['skills'] : []),
    ...(f.templates === 'all' ? ['pipelines'] : f.templates === 'shipped' ? ['shipped pipelines'] : []),
  ];
  if (parts.length === 0) return 'plain Claude, none of your setup';
  return prompt === null ? `${parts.join(' + ')}, no CLAUDE.md` : parts.join(' + ');
}

/** A framework as the New run dropdown names it: what it gives, or, with a problem, why it cannot be chosen (the full text is its title). */
export function frameworkOption(f: Framework): string {
  if (f.problem === null) return `${f.name} — ${frameworkWords(f)}`;
  return /^The prompt file .* is missing\.?$/.test(f.problem) ? `${f.name} (prompt file missing)` : `${f.name} (cannot be used)`;
}

/** Whether E15 lists the template under this framework (api.md §12.1 `templates`): everything, only shipped ones, or only `solo`. */
export function offers(f: Pick<Framework, 'templates'>, t: Pick<Template, 'name' | 'source'>): boolean {
  if (f.templates === 'none-but-solo') return t.name === 'solo';
  if (f.templates === 'shipped') return t.source === 'shipped';
  return true;
}

/** Why E11 and E23 refuse this framework name (api.md §12.2, §12.4), or null when it can be used. */
export function frameworkRefusal(list: readonly Framework[], name: string): string | null {
  const f = name === 'legacy' ? undefined : list.find((x) => x.name === name);
  if (!f) return `There is no framework "${name}".`;
  return f.problem === null ? null : `Framework ${name} cannot be used: ${f.problem}`;
}
