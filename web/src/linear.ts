// A ticket on a run, Linear or Jira (api.md §26, §28): a pasted ref read as the server reads it, the task line, the
// chip's words and link, and the run's ticket folded from its log. Pure; no React.
import type { TakoEvent, Ticket, Tracker } from './contract';

/** E44's 400s (api.md §28.2), in the server's words. */
export const NOT_A_TICKET = 'Not a ticket. Paste a Linear or Jira URL, or an id like ABC-123.';
export const BOTH_SET_UP = 'Both Linear and Jira are set up. Paste the ticket\'s URL.';
export const SEVERAL_SITES = 'Several Jira sites are set up. Paste the ticket\'s URL.';

/** Where Linear makes a personal API key (Settings → Security & access). */
export const LINEAR_KEY_PAGE = 'https://linear.app/settings/account/security';
/** Where Atlassian makes an API token (id.atlassian.com → Security → API tokens). */
export const JIRA_TOKEN_PAGE = 'https://id.atlassian.com/manage-profile/security/api-tokens';

/** What stands for a saved key: the browser never learns the key (api.md §26.2), only that there is one. */
export const KEY_MASK = 'lin_api_••••••••';

/** A log before §28 has no `tracker`: it is a Linear ticket (api.md §28.1). */
export const trackerOf = (t: Ticket): Tracker => t.tracker ?? 'linear';
const TRACKER_NAME: Record<Tracker, string> = { linear: 'Linear', jira: 'Jira' };
export const trackerName = (t: Ticket): string => TRACKER_NAME[trackerOf(t)];

const LINEAR_ID = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
const JIRA_ID = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;
const LINEAR_URL = /^(?:https:\/\/)?linear\.app\/[^/?#]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)(?=$|[/?#])/;
/** `<sub>.atlassian.net` (api.md §28.2): `<sub>` is `[a-z0-9][a-z0-9-]*`, at most 63 characters. */
const SUB = '[a-z0-9][a-z0-9-]{0,62}';
const JIRA_KEY = '[A-Za-z][A-Za-z0-9_]*-\\d+';
const JIRA_BROWSE = new RegExp(`^https://(${SUB}\\.atlassian\\.net)/browse/(${JIRA_KEY})(?=$|[/?#])`, 'i');
const JIRA_SELECTED = new RegExp(`^https://(${SUB}\\.atlassian\\.net)/[^?#]*\\?(?:[^#]*&)?selectedIssue=(${JIRA_KEY})(?=$|[&#])`, 'i');
const JIRA_SITE = new RegExp(`^${SUB}\\.atlassian\\.net$`);
const JIRA_LINK = new RegExp(`^https://${SUB}\\.atlassian\\.net/browse/`);

/** What is saved on this machine, as E44 lists it: a bare id goes to the one tracker and site set up (api.md §28.2). */
export interface Saved { linear: boolean; sites: readonly string[] }

/** A pasted ref as api.md §28.2 reads it: the ticket, or the server's 400 words. Used by the recorded runs, as the
 *  server reads a ref. */
export function readTicketRef(text: string, saved: Saved): { ticket: Ticket } | { error: string } {
  const ref = text.trim();
  const ok = (ticket: Ticket) => (ticket.id.length > 20 ? { error: NOT_A_TICKET } : { ticket });
  const linear = LINEAR_URL.exec(ref);
  if (linear) {
    return ok({ tracker: 'linear', id: linear[1].toUpperCase(), url: `https://${ref.replace(/^https:\/\//, '').replace(/[?#].*$/, '')}` });
  }
  const jira = JIRA_BROWSE.exec(ref) ?? JIRA_SELECTED.exec(ref);
  if (jira) return ok(jiraTicket(jira[1].toLowerCase(), jira[2]));
  if (!JIRA_ID.test(ref)) return { error: NOT_A_TICKET };
  if (saved.sites.length > 0 && saved.linear) return { error: BOTH_SET_UP };
  if (saved.sites.length > 1) return { error: SEVERAL_SITES };
  if (saved.sites.length === 1) return ok(jiraTicket(saved.sites[0], ref));
  return LINEAR_ID.test(ref) ? ok({ tracker: 'linear', id: ref.toUpperCase(), url: null }) : { error: NOT_A_TICKET };
}

/** A Jira ticket's link is built by Tako, never taken from Jira's answer (api.md §28.1). */
const jiraTicket = (site: string, id: string): Ticket =>
  ({ tracker: 'jira', id: id.toUpperCase(), url: `https://${site}/browse/${id.toUpperCase()}` });

/** The Jira site a host or URL names (api.md §28.6): its host, lower-cased, if it is `<sub>.atlassian.net`; else null. */
export function jiraSiteOf(text: string): string | null {
  const host = text.trim().replace(/^https:\/\//i, '').replace(/[/?#].*$/, '').toLowerCase();
  return JIRA_SITE.test(host) ? host : null;
}

/** The site of a Jira ticket: its link's host. */
export const ticketSite = (t: Ticket): string | null => (t.url === null ? null : jiraSiteOf(t.url));

/** The line New run puts in the task, a whole sentence so Start right after a paste sends one (api.md §26.5, §28.7):
 *  `Linear ABC-123: <title>. Read the ticket with the Linear tools (<url>), then plan the change.`, for Jira
 *  `Jira SHOP-42: … with the Atlassian tools …`; no title: `Linear ABC-123. …`; no url: no brackets. */
export function ticketLine(t: Ticket): string {
  const name = trackerName(t);
  const title = t.title?.trim().replace(/\.+$/, '');
  const head = title ? `${name} ${t.id}: ${title}.` : `${name} ${t.id}.`;
  const tools = trackerOf(t) === 'jira' ? 'Atlassian' : 'Linear';
  return `${head} Read the ticket with the ${tools} tools${t.url ? ` (${t.url})` : ''}, then plan the change.`;
}

/** The task with the ticket's line: in an empty task the line alone; else the line on its own line at the top.
 *  `before`: the line put there earlier, replaced while the task still starts with it. `line` null takes it out. */
export function withTicketLine(task: string, before: string | null, line: string | null): string {
  const rest = before !== null && task.startsWith(before) ? task.slice(before.length).replace(/^\n/, '') : task;
  if (line === null) return rest;
  return rest.trim() === '' ? line : `${line}\n${rest}`;
}

/** The chip's words (api.md §26.8): `ABC-123 · title · state`, as far as they are known. */
export function chipWords(t: Ticket): string {
  return [t.id, t.title, t.state].filter((w) => w !== undefined && w !== '').join(' · ');
}

/** The run row's words (api.md §26.8): the id, plus the state when known. */
export function rowTicketWords(t: Ticket): string {
  return t.state ? `${t.id} · ${t.state}` : t.id;
}

/** Where the chip links, per tracker (api.md §28.8): a Linear ticket only to `https://linear.app/`, a Jira ticket only to
 *  `https://<sub>.atlassian.net/browse/`; else no link. */
export function ticketHref(t: Ticket): string | null {
  if (t.url === null) return null;
  const ok = trackerOf(t) === 'jira' ? JIRA_LINK.test(t.url) : t.url.startsWith('https://linear.app/');
  return ok ? t.url : null;
}

/** The run's ticket (api.md §26.7): the last `run-ticket`'s (null unpins), else `run-started`'s, else none. */
export function foldTicket(events: readonly TakoEvent[]): Ticket | null {
  const pinned = events.findLast((e) => e.type === 'run-ticket');
  if (pinned?.type === 'run-ticket') return pinned.ticket;
  const started = events.find((e) => e.type === 'run-started');
  return started?.type === 'run-started' ? started.ticket ?? null : null;
}

/** The run's ticket with E44's fresh title and state (api.md §26.3, §28.4). The id and tracker stay as they were
 *  pinned: a moved ticket is pinned anew with E41. A fresh answer from the other tracker is not this ticket: a bare
 *  Linear id pinned before Jira was set up is now read as Jira's (api.md §28.2). */
export function refreshed(frozen: Ticket, fresh: Ticket | null): Ticket {
  if (fresh === null || trackerOf(fresh) !== trackerOf(frozen)) return frozen;
  const title = fresh.title ?? frozen.title;
  const state = fresh.state ?? frozen.state;
  return {
    ...(frozen.tracker === undefined ? {} : { tracker: frozen.tracker }),
    id: frozen.id, url: frozen.url ?? fresh.url,
    ...(title === undefined ? {} : { title }), ...(state === undefined ? {} : { state }),
  };
}

/** The ref E44 is asked with for a run's ticket: its URL, else its id. */
export const refOf = (t: Ticket): string => t.url ?? t.id;
