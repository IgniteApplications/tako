// The URL names the active tab only (api.md §18.7). No React.
import type { TabAddress } from './workspace';

/** `?project=P&run=R`, `?project=P&pipeline=NAME`, `?project=P&changes=1`, or Files: `?project=P&files=1` with `&run=R`
 *  for a run's (api.md §49.8); anything else names no tab. A link with a run and no project
 *  (older than projects) names it in `fallback`, the project chosen last or the first. */
export function tabFromUrl(fallback: string | null = null): TabAddress | null {
  const q = new URLSearchParams(window.location.search);
  const project = q.get('project') ?? fallback;
  const run = q.get('run');
  const pipeline = q.get('pipeline');
  if (!project) return null;
  if (q.get('files') === '1' && q.get('project')) return { kind: 'files', project, run: run || null };
  if (run) return { kind: 'run', project, run };
  if (pipeline) return { kind: 'pipeline', project, name: pipeline };
  if (q.get('changes') === '1' && q.get('project')) return { kind: 'git', project };
  return null;
}

/** The link to a tab, to open or paste; no tab: no query. */
export function tabHref(t: TabAddress | null): string {
  if (t === null) return '';
  if (t.kind === 'files') return `?${new URLSearchParams([['project', t.project], ...(t.run === null ? [] : [['run', t.run]]), ['files', '1']])}`;
  return `?${new URLSearchParams([['project', t.project], t.kind === 'run' ? ['run', t.run] : t.kind === 'pipeline' ? ['pipeline', t.name] : ['changes', '1']])}`;
}

/** The link to a run of a project, as before tabs: old links still open. */
export function runHref(project: string | null, run: string | null): string {
  return project !== null && run !== null ? tabHref({ kind: 'run', project, run }) : project !== null ? `?${new URLSearchParams([['project', project]])}` : '';
}

/** Switching tabs replaces the URL, never pushes: Back and Forward do not move between tabs. */
export function showTabInUrl(t: TabAddress | null): void {
  const url = new URL(window.location.href);
  url.search = tabHref(t);
  if (url.href !== window.location.href) window.history.replaceState(null, '', url);
}
