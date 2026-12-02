// E59 to E65 on the recorded server (api.md §39.6): fixtures/snippets/list.json as the first project's and the personal
// snippets, kept and changed in memory by the server's rules; E65 from commands.json.
import type { ClaudeCommand, Snippet, SnippetList, SnippetScope } from './contract';
import { Refused, StaleSnippet, type SnippetApi } from './data';
import { searchSnippets, snippetFile, snippetName } from './snippets';

/** 64 KB per file, title included (api.md §39.1). */
export const SNIPPET_CAP = 65_536;

/** A stand-in for the file's sha256 (FNV-1a over the bytes, as hex): it changes when the file does. */
function version(title: string, text: string): string {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(snippetFile(title, text))) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return `sha256:${h.toString(16).padStart(8, '0')}`;
}

const bytes = (title: string, text: string) => new TextEncoder().encode(snippetFile(title, text)).length;

/** `recorded`: E59's answer for `firstProject`, whose project snippets it holds; `pathOf` answers a project's main folder
 *  or throws the 404. */
export function fixtureSnippets(recorded: SnippetList, commands: readonly ClaudeCommand[], firstProject: string, pathOf: (project: string) => string): SnippetApi {
  let mine = recorded.snippets.filter((s) => s.scope === 'mine');
  const projects = new Map<string, Snippet[]>([[firstProject, recorded.snippets.filter((s) => s.scope === 'project')]]);

  /** The folder's snippets; with scope `project`, a known project is needed (400 without, 404 unknown). */
  const folder = (scope: SnippetScope, project: string | null): Snippet[] => {
    if (scope === 'mine') return mine;
    if (project === null) throw new Refused(400, 'project: needed with scope project.');
    pathOf(project);
    return projects.get(project) ?? [];
  };
  const put = (scope: SnippetScope, project: string | null, list: Snippet[]) => {
    if (scope === 'mine') mine = list;
    else if (project !== null) projects.set(project, list);
  };
  /** Names differing only in case are one name (APFS). */
  const find = (list: readonly Snippet[], name: string) => list.find((s) => s.name.toLowerCase() === name.toLowerCase());
  const one = (scope: SnippetScope, name: string, project: string | null): Snippet => {
    const s = find(folder(scope, project), name);
    if (!s) throw new Refused(404, `There is no snippet ${name}.`);
    return s;
  };
  const checked = (title: string, text: string) => {
    if (bytes(title, text) > SNIPPET_CAP) throw new Refused(413, `${title} is over 64 KB.`);
  };
  const nameOf = (title: string): string => {
    const name = snippetName(title);
    if (name === null) throw new Refused(400, 'title: use at least one letter or digit.');
    return name;
  };
  const later = <T,>(f: () => T): Promise<T> => Promise.resolve().then(f);

  return {
    list: (project, q = '') => later(() => {
      const path = project === null ? null : pathOf(project);
      const all = [...mine, ...(project === null ? [] : projects.get(project) ?? [])];
      return {
        snippets: searchSnippets(all, q),
        folders: { mine: recorded.folders.mine, project: path === null ? null : `${path}/.tako/snippets` },
        skipped: recorded.skipped.filter((s) => s.scope === 'mine' || project === firstProject),
      };
    }),
    get: (scope, name, project) => later(() => one(scope, name, project)),
    create: (scope, { title, text }, project) => later(() => {
      const list = folder(scope, project);
      const name = nameOf(title);
      if (text.trim() === '') throw new Refused(400, "text: write the snippet's text.");
      checked(title, text);
      if (find(list, name)) throw new Refused(409, `There is a snippet named ${name} already.`);
      const made: Snippet = { scope, name, title: title.trim(), text, version: version(title.trim(), text) };
      put(scope, project, [...list, made]);
      return made;
    }),
    save: (scope, name, { text, version: was }, project) => later(() => {
      const now = one(scope, name, project);
      if (now.version !== was) throw new StaleSnippet(`${now.title} changed on disk since you opened it.`, now);
      if (text.trim() === '') throw new Refused(400, "text: write the snippet's text.");
      checked(now.title, text);
      const saved = { ...now, text, version: version(now.title, text) };
      put(scope, project, folder(scope, project).map((s) => (s === now ? saved : s)));
      return saved;
    }),
    rename: (scope, name, title, project) => later(() => {
      const now = one(scope, name, project);
      const to = nameOf(title);
      const list = folder(scope, project);
      const taken = find(list, to);
      if (taken && taken !== now) throw new Refused(409, `There is a snippet named ${to} already.`);
      checked(title.trim(), now.text);
      // The same name made again (only case or punctuation changed): only the first line.
      const renamed = { ...now, name: taken === now ? now.name : to, title: title.trim(), version: version(title.trim(), now.text) };
      put(scope, project, list.map((s) => (s === now ? renamed : s)));
      return renamed;
    }),
    remove: (scope, name, project) => later(() => {
      const now = one(scope, name, project);
      put(scope, project, folder(scope, project).filter((s) => s !== now));
    }),
    commands: (project) => later(() => {
      pathOf(project);
      return [...commands];
    }),
  };
}
