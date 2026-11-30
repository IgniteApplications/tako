// Renames (api.md §27): what the builder says after E43. Pure; no React.

/** What still names a renamed pipeline (E43 `still_named`), one item each: a ready run or a `.tako/` template. */
export type StillNamed = { kind: 'run' | 'template'; name: string };

/** The words before the items: they will not start until changed (api.md §27.4: C12 on a ready run, C11 on a `use`). */
export const stillNamedLead = (old: string): string => `Still named ${old} — won't start until changed: `;

/** E43's `still_named` as items, the ready runs first; nothing left, null. */
export function stillNamedItems(still: { runs: readonly string[]; templates: readonly string[] }): StillNamed[] | null {
  const items: StillNamed[] = [
    ...still.runs.map((name) => ({ kind: 'run' as const, name })),
    ...still.templates.map((name) => ({ kind: 'template' as const, name })),
  ];
  return items.length === 0 ? null : items;
}
