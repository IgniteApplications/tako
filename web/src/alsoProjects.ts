// The other projects a run works in (api.md §19.7), as E13 names them, for their badges. Pure.
import type { Project, TakoEvent } from './contract';

/** One other project of a run: its E13 name (the badge) and its folder (the tooltip). */
export interface OtherProject { name: string; path: string }

/** An E1 or E33 row's `projects` (E13 ids), in the row's order. An id E13 no longer lists is left out. */
export function rowProjects(ids: readonly string[], projects: readonly Project[]): OtherProject[] {
  return ids.flatMap((id) => {
    const p = projects.find((q) => q.id === id);
    return p ? [{ name: p.name, path: p.path }] : [];
  });
}

/** run-started's `projects` (api.md §19.2, handle -> path), frozen at start: named as E13 names that folder now, else
 *  by the handle. None for a run in one repository. */
export function startedProjects(events: readonly TakoEvent[], projects: readonly Project[]): OtherProject[] {
  const started = events.find((e) => e.type === 'run-started');
  if (started?.type !== 'run-started' || !started.projects) return [];
  return Object.entries(started.projects).map(([handle, path]) => ({ name: projects.find((p) => p.path === path)?.name ?? handle, path }));
}

/** One repository of a chat, for its "Changes" (api.md §19.6, §19.7): `project` is the handle E10 takes (null: the home
 *  tree), `label` names it ("Changes in shop-web"), `name` is its E13 name, for its badge. */
export interface Repo { project: string | null; label: string; name: string }

/** A chat's repos, home first: the home by its handle, else its name; each other by its frozen handle, its badge as E13
 *  names that folder now. Just the home for a run in one repository. */
export function chatRepos(home: Pick<Project, 'name' | 'handle'>, events: readonly TakoEvent[], projects: readonly Project[]): Repo[] {
  const started = events.find((e) => e.type === 'run-started');
  const others = started?.type === 'run-started' && started.projects ? Object.entries(started.projects) : [];
  return [
    { project: null, label: home.handle ?? home.name, name: home.name },
    ...others.map(([handle, path]) => ({ project: handle, label: handle, name: projects.find((p) => p.path === path)?.name ?? handle })),
  ];
}

/** Another project of the run by its frozen handle (api.md §19.2): its E13 project now, found by the folder run-started
 *  froze; null when the run does not name it or E13 no longer lists that folder. */
export function handleProject(handle: string, events: readonly TakoEvent[], projects: readonly Project[]): Project | null {
  const started = events.find((e) => e.type === 'run-started');
  const path = started?.type === 'run-started' ? started.projects?.[handle] : undefined;
  return path === undefined ? null : projects.find((p) => p.path === path) ?? null;
}
