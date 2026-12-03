// E72 and E73 on the recorded server (api.md §42.5, §42.9): `~/.tako/statuses.json` in memory, starting from
// fixtures/statuses/statuses.json (an E72 answer), checked as the server checks it (§42.1). E71's list in force comes
// from here too (fixtureSource.ts).
import type { StatusChoice, StatusListBody, StatusLists } from './contract';
import { Refused, type StatusesApi } from './data';

/** The list with no file (api.md §42.1). */
export const BUILT_IN_STATUSES: readonly StatusChoice[] = [
  { id: 'in-review', label: 'In review' }, { id: 'merged-to-dev', label: 'Merged to dev' },
  { id: 'integration', label: 'Integration' }, { id: 'done', label: 'Done' },
];

/** At most this many statuses in one list (api.md §42.1). */
export const MAX_STATUSES = 12;
const MAX_LABEL = 30;
const ID = /^[a-z0-9-]{1,40}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const graphemes = (text: string) => [...new Intl.Segmenter().segment(text)].length;

/** The file as the server keeps it: `default` absent means the built-in list. */
export interface StatusFile { default?: StatusChoice[]; projects: Record<string, StatusChoice[]> }

/** The file an E72 answer was served from. */
export const fileOf = (lists: StatusLists): StatusFile => ({
  ...(lists.defaultFrom === 'mine' ? { default: lists.default } : {}), projects: { ...lists.projects },
});

/** The list in force for a project (api.md §42.1): its own, else the default, else the built-in one. */
export const listInForce = (file: StatusFile, project: string): readonly StatusChoice[] =>
  file.projects[project] ?? file.default ?? BUILT_IN_STATUSES;

/** E72's answer for the file. */
export const answerOf = (file: StatusFile): StatusLists => ({
  default: [...(file.default ?? BUILT_IN_STATUSES)], defaultFrom: file.default ? 'mine' : 'built-in', projects: { ...file.projects }, problem: null,
});

/** E73's checks on one list (api.md §42.1), then the list with new ids made; a refusal throws the server's 400. */
export function checkedList(entries: readonly { id?: string; label: string }[], taken: () => string): StatusChoice[] {
  if (entries.length > MAX_STATUSES) throw new Refused(400, `A list holds at most ${MAX_STATUSES} statuses.`);
  const labels = new Set<string>();
  const ids = new Set<string>();
  const out: StatusChoice[] = [];
  for (const e of entries) {
    const label = typeof e.label === 'string' ? e.label.trim() : '';
    if (graphemes(label) < 1 || graphemes(label) > MAX_LABEL || CONTROL.test(label)) {
      throw new Refused(400, `A status is one line of 1 to ${MAX_LABEL} characters.`);
    }
    const key = label.toLocaleLowerCase();
    if (labels.has(key)) throw new Refused(400, `Two statuses are called "${label}".`);
    labels.add(key);
    if (e.id !== undefined && (typeof e.id !== 'string' || !ID.test(e.id))) throw new Refused(400, `"${String(e.id)}" is not a status id: a-z, 0-9 and -, at most 40.`);
    if (e.id !== undefined && ids.has(e.id)) throw new Refused(400, `Two statuses have the id "${e.id}".`);
    if (e.id !== undefined) ids.add(e.id);
    out.push({ id: e.id ?? '', label });
  }
  return out.map((s) => {
    if (s.id !== '') return s;
    let id = taken();
    while (ids.has(id)) id = taken();
    ids.add(id);
    return { ...s, id };
  });
}

/** `s-` and 4 hex characters (api.md §42.1). */
const newId = () => `s-${Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0')}`;

/** E72 and E73 over `file`, changed in place. `known`: an E13 project id the server lists. */
export function fixtureStatuses(file: StatusFile, known: (project: string) => boolean): StatusesApi {
  return {
    read: () => Promise.resolve().then(() => answerOf(file)),
    save: (body: StatusListBody) =>
      Promise.resolve().then(() => {
        if (body.scope === 'project' && !known(body.project)) throw new Refused(404, `There is no project ${body.project}.`);
        const list = body.statuses === null ? null : checkedList(body.statuses, newId);
        if (body.scope === 'default') {
          if (list === null) delete file.default;
          else file.default = list;
        } else if (list === null) {
          delete file.projects[body.project];
        } else {
          file.projects[body.project] = list;
        }
        return answerOf(file);
      }),
  };
}
