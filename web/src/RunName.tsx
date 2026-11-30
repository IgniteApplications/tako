/** "2026-11-27-g-review" -> "g-review": the date is on the status line already. An id with nothing after the date stays. */
export function runName(id: string): string {
  return id.replace(/^\d{4}-\d{2}-\d{2}-(?=.)/, '');
}

/** How a run is named (api.md §27.1): its own name (`run-renamed`), else its id without the date. */
export function runLabel(id: string, name: string | null = null): string {
  return name ?? runName(id);
}

/** A run's name (its own, else its id without the date), the full id as tooltip. When space is short its end is cut (CSS
 *  ellipsis), never its start: runs of one task share their tail ("…-discount-field"), they differ at the start. */
export function RunName({ id, name = null, className, strong = false }: { id: string; name?: string | null; className?: string; strong?: boolean }) {
  const Tag = strong ? 'strong' : 'span';
  return <Tag className={className} title={id}>{runLabel(id, name)}</Tag>;
}
