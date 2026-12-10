// The left list's order and open state (api.md §18.4). Pure; the rows' words come from status.ts.

/** Groups with a run that needs you first, then the rest; inside each, E33's order. */
export function groupOrder<T extends { needs: number }>(groups: readonly T[]): T[] {
  return [...groups.filter((g) => g.needs > 0), ...groups.filter((g) => g.needs === 0)];
}

/** The user's choice for the group, else open when it has a run that needs you, holds the active tab, or has a run
 *  running or ready (`live`): only a group where nothing needs you and nothing goes on starts folded. */
export function groupOpen(chosen: boolean | undefined, needs: number, holdsActive: boolean, live = false): boolean {
  return chosen ?? (needs > 0 || holdsActive || live);
}

/** A group's `live` for `groupOpen`: one of its runs is running or ready, or carries your own status that is not the last
 *  of its list (api.md §42.8). */
export const hasLive = (states: readonly string[], statuses: readonly ({ end: boolean } | null)[] = []): boolean =>
  states.some((s) => s === 'running' || s === 'ready') || statuses.some((s) => s !== null && !s.end);

/** The groups that started to need you since `before` (project id -> needs count): their stored choice is dropped, so
 *  they open again. */
export function startedNeeding(before: ReadonlyMap<string, number>, now: ReadonlyMap<string, number>): string[] {
  return [...now].filter(([id, n]) => n > 0 && (before.get(id) ?? 0) === 0 && before.has(id)).map(([id]) => id);
}

/** The Sessions view's groups (api.md §27.5): every E13 project, the one Claude Code used last first (`used`, newest
 *  first), those never used after them by name. */
export function sessionOrder<T extends { name: string; used: string | null }>(projects: readonly T[]): T[] {
  return [...projects].sort((a, b) => {
    if (a.used !== null && b.used !== null) return b.used.localeCompare(a.used);
    if (a.used !== null || b.used !== null) return a.used === null ? 1 : -1;
    return a.name.localeCompare(b.name);
  });
}

// ---- Your own order (api.md §33.2) ----

/** `ids` in the own order: those it does not name yet (new) first, as given, then the rest as it lists them. No order:
 *  as given (E33's or E15's order). */
export function ownOrder(ids: readonly string[], order: readonly string[] | undefined): string[] {
  if (order === undefined) return [...ids];
  const here = new Set(ids);
  const known = new Set(order);
  return [...ids.filter((id) => !known.has(id)), ...order.filter((id) => here.has(id))];
}

/** What the list shows: the items that need you first, then the rest, each part in the own order. */
export function ownShown<T>(items: readonly T[], idOf: (t: T) => string, needs: (t: T) => boolean, order: readonly string[] | undefined): T[] {
  const by = new Map(items.map((t) => [idOf(t), t]));
  const base = ownOrder(items.map(idOf), order).flatMap((id) => by.get(id) ?? []);
  return [...base.filter(needs), ...base.filter((t) => !needs(t))];
}

/** `list` with `id` moved to index `to` (where it ends up). */
export function moveIn(list: readonly string[], id: string, to: number): string[] {
  if (!list.includes(id)) return [...list];
  const rest = list.filter((x) => x !== id);
  const at = Math.max(0, Math.min(to, rest.length));
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** A move in the shown list (`id` to index `to`), kept in the own order `base`, which may hold more than is shown: `id`
 *  goes right before the shown item now after it, else right after the one now before it, the one of its own part
 *  (`samePart`, needs you or the rest). So a row that needs you returns to this place once it no longer does. */
export function placeIn(
  base: readonly string[], shown: readonly string[], id: string, to: number, samePart: (other: string) => boolean = () => true,
): string[] {
  const after = moveIn(shown, id, to);
  const at = after.indexOf(id);
  const rest = base.filter((x) => x !== id);
  const next = after[at + 1];
  if (next !== undefined && samePart(next) && rest.includes(next)) {
    const i = rest.indexOf(next);
    return [...rest.slice(0, i), id, ...rest.slice(i)];
  }
  const prev = after[at - 1];
  if (prev !== undefined && samePart(prev) && rest.includes(prev)) {
    const i = rest.indexOf(prev) + 1;
    return [...rest.slice(0, i), id, ...rest.slice(i)];
  }
  return [...base];
}

/** Where an item from index `from` may be dropped (api.md §33.2 "Drop limits"): the insertion places `lo`..`hi` around
 *  the items of its own part (`parts[i]`: needs you). */
export function dropRange(parts: readonly (boolean | string)[], from: number): [number, number] {
  let lo = from;
  while (lo > 0 && parts[lo - 1] === parts[from]) lo -= 1;
  let hi = from + 1;
  while (hi < parts.length && parts[hi] === parts[from]) hi += 1;
  return [lo, hi];
}

/** The insertion place for a pointer at `pos`: the number of items whose middle lies before it. */
export const insertionAt = (middles: readonly number[], pos: number): number => middles.filter((m) => m < pos).length;
