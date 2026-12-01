// "Add projects" (api.md §35.4): what the path field asks E56 for, where it starts, and whose siblings show. Pure.
import type { Project } from './contract';

/** E56's `path` and `prefix` for what is typed: the folder up to the last `/`, the rest as prefix (`~/dev/sh` is `~/dev`
 *  and `sh`). Null without a `/`: not a path yet. */
export function completionQuery(typed: string): { path: string; prefix: string } | null {
  const cut = typed.lastIndexOf('/');
  if (cut < 0) return null;
  return { path: cut === 0 ? '/' : typed.slice(0, cut), prefix: typed.slice(cut + 1) };
}

/** The typed path with its last part replaced by `name` (Tab, or a folder entered): `~/dev/sh` + `shop-web`. */
export function completedPath(typed: string, name: string): string {
  return `${typed.slice(0, typed.lastIndexOf('/') + 1)}${name}`;
}

/** The folder a path sits in: `/Users/you/dev/shop-web` is `/Users/you/dev`. */
export function parentFolder(path: string): string {
  const cut = path.replace(/\/+$/, '').lastIndexOf('/');
  return cut <= 0 ? '/' : path.slice(0, cut);
}

/** Siblings' name prefix (api.md §35.4 #2): up to and including the first `-`, `_` or `.` after the first character
 *  (`shop-web` is `shop-`); null without one, then every repo in the parent shows. */
export function siblingPrefix(name: string): string | null {
  const at = name.slice(1).search(/[-_.]/);
  return at < 0 ? null : name.slice(0, at + 2);
}

/** Where the path field starts (api.md §35.5): `~`, then the parent folders of listed projects, once each, by name. */
export function startPoints(projects: readonly Pick<Project, 'path'>[]): string[] {
  const parents = [...new Set(projects.map((p) => parentFolder(p.path)))].sort();
  return ['~/', ...parents.map((p) => (p === '/' ? p : `${p}/`))];
}

/** E56's question for the siblings of `project`: its parent, git repos only, its name prefix unless `all`. */
export function siblingsQuery(project: Pick<Project, 'name' | 'path'>, all: boolean): { path: string; prefix?: string; repos: true } {
  const prefix = siblingPrefix(project.name);
  return { path: parentFolder(project.path), repos: true, ...(prefix !== null && !all ? { prefix } : {}) };
}

/** "Added shop-billing, shop-search". */
export function addedWords(names: readonly string[]): string {
  return `Added ${names.join(', ')}`;
}

/** Tab in the path field, as a shell does: the part every match shares, case-blind, on top of what is typed. One match is
 *  completed whole, a folder (not a repo) with its `/`. Null when Tab adds nothing: the focus moves on. */
export function tabCompletion(typed: string, matches: readonly { name: string; git: boolean }[]): string | null {
  if (matches.length === 0) return null;
  const [first] = matches;
  let common = first.name;
  for (const m of matches.slice(1)) {
    let i = 0;
    while (i < common.length && i < m.name.length && common[i].toLowerCase() === m.name[i].toLowerCase()) i++;
    common = common.slice(0, i);
  }
  // Only appended: the letters typed stay as typed (`~/de` never becomes `~/De`).
  const tail = typed.slice(typed.lastIndexOf('/') + 1);
  const to = typed + common.slice(Math.min(tail.length, common.length)) + (matches.length === 1 && !first.git ? '/' : '');
  return to === typed ? null : to;
}

/** Folders with what E14 just answered marked `listed` (api.md §35.3), before E56 is read again. */
export function markListed<F extends { path: string; listed: string | null }>(folders: readonly F[], added: readonly Pick<Project, 'id' | 'path'>[]): F[] {
  return folders.map((f) => {
    const p = added.find((a) => a.path === f.path);
    return p ? { ...f, listed: p.id } : f;
  });
}
