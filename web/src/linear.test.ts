// A ticket on a run, Linear or Jira (api.md §26, §28): the ref, the task line, the chip's words, the fold, and the edge.
import { describe, expect, it } from 'vitest';
import {
  type Saved, BOTH_SET_UP, NOT_A_TICKET, SEVERAL_SITES, chipWords, foldTicket, jiraSiteOf, readTicketRef, refreshed, rowTicketWords, ticketHref, ticketLine,
  withTicketLine,
} from './linear';
import { parseEvent, parseJiraKey, parseLinearKey, parseRunList, parseTicketInfo, parseTicketSetup } from './parse';
import { runId } from './newRun';
import { ev, recorded } from './fixtures.test-util';
import { liveServer } from './data';

const URL = 'https://linear.app/acme/issue/SHOP-42/add-a-discount-field';
const FULL = { id: 'SHOP-42', url: URL, title: 'Add a discount field to the cart', state: 'In Progress' };

const NONE: Saved = { linear: false, sites: [] };
const SITE = 'example.atlassian.net';
const JIRA_URL = `https://${SITE}/browse/SHOP-42`;
const linearRef = (ref: string, saved = NONE) => {
  const read = readTicketRef(ref, saved);
  return 'ticket' in read ? read.ticket : read.error;
};

describe('a pasted Linear ref (api.md §26.1)', () => {
  it('reads a URL: the id from it, the URL without query and fragment', () => {
    expect(linearRef(`  ${URL}?view=board#comment-1 `)).toEqual({ tracker: 'linear', id: 'SHOP-42', url: URL });
    expect(linearRef('linear.app/acme/issue/SHOP-42')).toEqual({ tracker: 'linear', id: 'SHOP-42', url: 'https://linear.app/acme/issue/SHOP-42' });
    expect(linearRef('https://linear.app/acme/issue/eng2-7/x')).toEqual({ tracker: 'linear', id: 'ENG2-7', url: 'https://linear.app/acme/issue/eng2-7/x' });
  });

  it('reads a bare id, upper-cased; it names no workspace, so no URL', () => {
    expect(linearRef('shop-42')).toEqual({ tracker: 'linear', id: 'SHOP-42', url: null });
  });

  it('refuses anything else: a project URL, another site, no number, a leading digit, more than 20 characters', () => {
    for (const ref of [
      'https://linear.app/acme/project/foo-1a2b3c', 'https://example.com/acme/issue/SHOP-42', 'SHOP-', '2SHOP-1', 'SHOP42',
      'ABCDEFGHIJKLMNOPQRST-1', '', 'http://linear.app/acme/issue/SHOP-42', 'MY_PROJ-1',
    ]) {
      expect(linearRef(ref), ref).toBe(NOT_A_TICKET);
    }
  });
});

describe('a pasted Jira ref, and which tracker a ref names (api.md §28.2)', () => {
  it('a browse URL: the site from its host, lower-cased; the link built by Tako, never the pasted one', () => {
    expect(linearRef(`https://Example.atlassian.net/browse/shop-42/x?y=1#c`)).toEqual({ tracker: 'jira', id: 'SHOP-42', url: JIRA_URL });
    expect(linearRef(`https://${SITE}/browse/MY_PROJ-7`)).toEqual({ tracker: 'jira', id: 'MY_PROJ-7', url: `https://${SITE}/browse/MY_PROJ-7` });
  });

  it('a board, backlog or search URL with selectedIssue', () => {
    expect(linearRef(`https://${SITE}/jira/software/projects/SHOP/boards/3?selectedIssue=SHOP-42`)).toEqual({ tracker: 'jira', id: 'SHOP-42', url: JIRA_URL });
    expect(linearRef(`https://${SITE}/jira/your-work?a=1&selectedIssue=SHOP-42&b=2`)).toEqual({ tracker: 'jira', id: 'SHOP-42', url: JIRA_URL });
  });

  it('refuses other hosts: *.jira.com, a self-hosted Jira, plain http, a look-alike, a browse path with no id', () => {
    for (const ref of [
      'https://example.jira.com/browse/SHOP-42', 'https://jira.example.com/browse/SHOP-42', `http://${SITE}/browse/SHOP-42`,
      'https://example.atlassian.net.evil.example/browse/SHOP-42', `https://${SITE}/browse/`, `https://${SITE}/jira/your-work`,
      `https://-x.atlassian.net/browse/SHOP-42`,
    ]) {
      expect(linearRef(ref), ref).toBe(NOT_A_TICKET);
    }
  });

  it('a bare id goes to the one tracker and site set up; else paste the URL', () => {
    expect(linearRef('shop-42', { linear: true, sites: [] })).toEqual({ tracker: 'linear', id: 'SHOP-42', url: null });
    expect(linearRef('shop-42', { linear: false, sites: [SITE] })).toEqual({ tracker: 'jira', id: 'SHOP-42', url: JIRA_URL });
    expect(linearRef('MY_PROJ-1', { linear: false, sites: [SITE] })).toEqual({ tracker: 'jira', id: 'MY_PROJ-1', url: `https://${SITE}/browse/MY_PROJ-1` });
    expect(linearRef('shop-42', { linear: false, sites: [SITE, 'example-two.atlassian.net'] })).toBe(SEVERAL_SITES);
    expect(linearRef('shop-42', { linear: true, sites: [SITE] })).toBe(BOTH_SET_UP);
    // A URL decides whatever is saved.
    expect(linearRef(URL, { linear: true, sites: [SITE] })).toEqual({ tracker: 'linear', id: 'SHOP-42', url: URL });
    expect(linearRef(JIRA_URL, { linear: true, sites: [SITE, 'example-two.atlassian.net'] })).toEqual({ tracker: 'jira', id: 'SHOP-42', url: JIRA_URL });
  });

  it('a site from a host or URL (E45): <sub>.atlassian.net only', () => {
    expect(jiraSiteOf('https://Example.atlassian.net/jira/your-work')).toBe(SITE);
    expect(jiraSiteOf(SITE)).toBe(SITE);
    expect(jiraSiteOf('example.jira.com')).toBeNull();
    expect(jiraSiteOf('atlassian.net')).toBeNull();
  });
});

describe('the task line (api.md §26.8)', () => {
  it('names the ticket, its title and its link', () => {
    expect(ticketLine(FULL)).toBe(`Linear SHOP-42: Add a discount field to the cart. Read the ticket with the Linear tools (${URL}), then plan the change.`);
  });

  it('a Jira ticket: Jira and the Atlassian tools', () => {
    const jira = { tracker: 'jira' as const, id: 'SHOP-42', url: JIRA_URL };
    expect(ticketLine({ ...jira, title: 'Add a discount field to the cart' }))
      .toBe(`Jira SHOP-42: Add a discount field to the cart. Read the ticket with the Atlassian tools (${JIRA_URL}), then plan the change.`);
    expect(ticketLine(jira)).toBe(`Jira SHOP-42. Read the ticket with the Atlassian tools (${JIRA_URL}), then plan the change.`);
  });

  it('without a title: the id alone; without a URL: no brackets', () => {
    expect(ticketLine({ id: 'SHOP-42', url: URL })).toBe(`Linear SHOP-42. Read the ticket with the Linear tools (${URL}), then plan the change.`);
    expect(ticketLine({ id: 'SHOP-42', url: null })).toBe('Linear SHOP-42. Read the ticket with the Linear tools, then plan the change.');
  });

  it('fills an empty task; puts the line at the top of a written one; replaces the earlier line; takes it out', () => {
    const line = ticketLine({ id: 'SHOP-42', url: null });
    expect(withTicketLine('  ', null, line)).toBe(line);
    expect(line.endsWith('then plan the change.')).toBe(true); // a whole sentence: Start right away sends one
    expect(withTicketLine('Keep it small.', null, line)).toBe(`${line}\nKeep it small.`);
    const other = ticketLine(FULL);
    expect(withTicketLine(`${line}\nKeep it small.`, line, other)).toBe(`${other}\nKeep it small.`);
    expect(withTicketLine(`${line}\nKeep it small.`, line, null)).toBe('Keep it small.');
    // Edited by hand so it no longer starts with the line: kept, the new line goes on top.
    expect(withTicketLine('my own words', line, other)).toBe(`${other}\nmy own words`);
  });
});

describe('the chip (api.md §26.8)', () => {
  it('with a key: id · title · state; without: the id', () => {
    expect(chipWords(FULL)).toBe('SHOP-42 · Add a discount field to the cart · In Progress');
    expect(chipWords({ id: 'SHOP-42', url: URL })).toBe('SHOP-42');
    expect(rowTicketWords(FULL)).toBe('SHOP-42 · In Progress');
    expect(rowTicketWords({ id: 'SHOP-42', url: null })).toBe('SHOP-42');
  });

  it('links per tracker: Linear only to linear.app, Jira only to <sub>.atlassian.net/browse/, both over https', () => {
    expect(ticketHref(FULL)).toBe(URL);
    expect(ticketHref({ id: 'SHOP-42', url: null })).toBeNull();
    expect(ticketHref({ id: 'SHOP-42', url: 'https://evil.example/linear.app/' })).toBeNull();
    expect(ticketHref({ id: 'SHOP-42', url: JIRA_URL })).toBeNull(); // no tracker: Linear
    expect(ticketHref({ tracker: 'jira', id: 'SHOP-42', url: JIRA_URL })).toBe(JIRA_URL);
    expect(ticketHref({ tracker: 'jira', id: 'SHOP-42', url: URL })).toBeNull();
    for (const url of [`http://${SITE}/browse/SHOP-42`, `https://${SITE}.evil.example/browse/SHOP-42`, `https://${SITE}/jira/your-work`]) {
      expect(ticketHref({ tracker: 'jira', id: 'SHOP-42', url }), url).toBeNull();
    }
  });

  it('a refresh brings title and state; the pinned id and tracker stay', () => {
    expect(refreshed({ id: 'SHOP-42', url: null }, { ...FULL, id: 'WEB-9' })).toEqual({ ...FULL, id: 'SHOP-42' });
    expect(refreshed(FULL, null)).toEqual(FULL);
    expect(refreshed({ tracker: 'jira', id: 'SHOP-42', url: JIRA_URL }, { tracker: 'jira', id: 'SHOP-99', url: JIRA_URL, title: 'T', state: 'Done' }))
      .toEqual({ tracker: 'jira', id: 'SHOP-42', url: JIRA_URL, title: 'T', state: 'Done' });
  });

  it('a bare Linear id from an old log, now read as Jira\'s (only Jira saved): the other tracker\'s title, state and link stay out', () => {
    const old = { id: 'SHOP-42', url: null };
    expect(refreshed(old, { tracker: 'jira', id: 'SHOP-42', url: JIRA_URL, title: 'T', state: 'Done' })).toEqual(old);
  });
});

describe('the run\'s ticket (api.md §26.7)', () => {
  const started = ev({ seq: 1, type: 'run-started', ticket: { id: 'SHOP-42', url: URL } });
  it('run-started freezes it; the last run-ticket changes or unpins it', () => {
    expect(foldTicket([])).toBeNull();
    expect(foldTicket([started])).toEqual({ id: 'SHOP-42', url: URL });
    const changed = ev({ seq: 2, type: 'run-ticket', ticket: { id: 'SHOP-43', url: null, title: 'Login fails', state: 'Todo' } });
    expect(foldTicket([started, changed])).toEqual({ id: 'SHOP-43', url: null, title: 'Login fails', state: 'Todo' });
    expect(foldTicket([started, changed, ev({ seq: 3, type: 'run-ticket', ticket: null })])).toBeNull();
  });

  it('the recorded run: started with SHOP-42, unpinned, pinned again; a log before §28 has no tracker', () => {
    const { events } = recorded('solo-linear-ticket');
    expect(events.filter((e) => e.type === 'run-ticket').length).toBe(2);
    expect(foldTicket(events)?.state).toBe('In Progress');
    expect(foldTicket(events)?.tracker).toBeUndefined();
  });

  it('the recorded Jira run: started with SHOP-42 and its title, then pinned to a link-only ticket on another site', () => {
    const { events } = recorded('solo-jira-ticket');
    const started = events.find((e) => e.type === 'run-started');
    expect(started?.type === 'run-started' && started.ticket?.tracker).toBe('jira');
    expect(foldTicket(events)).toEqual({ tracker: 'jira', id: 'OPS-7', url: 'https://example-two.atlassian.net/browse/OPS-7' });
  });

  it('names the run after the ticket: its id, then the title\'s first words, 4 in all', () => {
    expect(runId('2026-11-29', 'solo', 'anything', new Set(), FULL)).toBe('2026-11-29-solo-shop-42-add-a-discount');
    expect(runId('2026-11-29', 'solo', 'Fix the login', new Set(), { id: 'SHOP-42' })).toBe('2026-11-29-solo-shop-42-fix-the-login');
  });
});

describe('the edge (api.md §26.4 to §26.7, §28.5, §28.6)', () => {
  it('reads E44, E40 and E45', () => {
    const sites = [{ site: SITE, email: 'you@example.com', token: true }];
    expect(parseTicketSetup({ linear: { key: true }, jira: sites })).toEqual({ linear: { key: true }, jira: sites });
    expect(() => parseTicketSetup({ linear: { key: true }, jira: [{ site: SITE, email: 'you@example.com' }] })).toThrow('ticket response.jira[0].token: expected true or false');
    const linkOnly = { tracker: 'jira', id: 'SHOP-42', url: JIRA_URL };
    expect(parseTicketInfo({ tracker: 'jira', credentials: false, ticket: linkOnly, checked: null, error: null }))
      .toEqual({ tracker: 'jira', credentials: false, ticket: linkOnly, checked: null, error: null });
    expect(() => parseTicketInfo({ tracker: 'github', credentials: false, ticket: null, checked: null, error: null })).toThrow('ticket response.tracker: expected one of linear, jira');
    expect(parseLinearKey({ key: true, name: 'You' })).toEqual({ key: true, name: 'You' });
    expect(parseLinearKey({ key: false })).toEqual({ key: false, name: null });
    expect(parseJiraKey({ credentials: true, site: SITE, name: 'You' })).toEqual({ credentials: true, site: SITE, name: 'You' });
    expect(parseJiraKey({ credentials: false, site: SITE })).toEqual({ credentials: false, site: SITE, name: null });
  });

  it('E44 asks with the ref in its query; E45\'s token goes in the body only, never in a URL; a refusal is the server\'s words', async () => {
    const token = 'ATATT3xSecretToken';
    const calls: { url: string; init?: RequestInit }[] = [];
    let answer = new Response(JSON.stringify({ tracker: 'jira', credentials: false, ticket: { tracker: 'jira', id: 'SHOP-42', url: JIRA_URL }, checked: null, error: null }));
    const server = liveServer((url, init) => {
      calls.push({ url, init });
      return Promise.resolve(answer);
    });
    expect((await server.ticket(JIRA_URL)).ticket?.url).toBe(JIRA_URL);
    answer = new Response(JSON.stringify({ error: 'Jira did not accept this email and token.' }), { status: 400 });
    const body = { site: SITE, email: 'you@example.com', token };
    const refused = await server.saveJiraKey(body).catch((e: unknown) => e);
    expect(calls.map((c) => [c.url, c.init?.method, c.init?.body])).toEqual([
      [`/api/ticket?ref=${encodeURIComponent(JIRA_URL)}`, undefined, undefined], ['/api/jira/key', 'POST', JSON.stringify(body)],
    ]);
    expect((refused as Error).message).toBe('Jira did not accept this email and token.');
    expect(calls.some((c) => c.url.includes(token))).toBe(false);
  });

  it('the key goes in E40\'s body only: never in a URL; a refusal is the server\'s words, never the key', async () => {
    const key = 'lin_api_secret123';
    const calls: { url: string; init?: RequestInit }[] = [];
    let answer = new Response(JSON.stringify({ key: true, name: 'You' }), { status: 200 });
    const server = liveServer((url, init) => {
      calls.push({ url, init });
      return Promise.resolve(answer);
    });
    await server.saveLinearKey(key);
    answer = new Response(JSON.stringify({ error: 'Linear did not accept this key.' }), { status: 400 });
    const refused = await server.saveLinearKey(key).catch((e: unknown) => e);
    expect(calls.map((c) => [c.url, c.init?.method, c.init?.body])).toEqual([
      ['/api/linear/key', 'POST', JSON.stringify({ key })], ['/api/linear/key', 'POST', JSON.stringify({ key })],
    ]);
    expect((refused as Error).message).toBe('Linear did not accept this key.');
  });

  it('reads run-ticket, and a row\'s ticket (null when absent)', () => {
    expect(parseEvent({ seq: 4, time: 't', type: 'run-ticket', ticket: null })).toMatchObject({ type: 'run-ticket', ticket: null });
    expect(() => parseEvent({ seq: 4, time: 't', type: 'run-ticket', ticket: { url: null } })).toThrow('event.ticket.id: expected a string');
    expect(parseEvent({ seq: 4, time: 't', type: 'run-ticket', ticket: { tracker: 'jira', id: 'SHOP-42', url: JIRA_URL } }))
      .toMatchObject({ ticket: { tracker: 'jira', id: 'SHOP-42', url: JIRA_URL } });
    expect(() => parseEvent({ seq: 4, time: 't', type: 'run-ticket', ticket: { tracker: 'gitlab', id: 'SHOP-42', url: null } }))
      .toThrow('event.ticket.tracker: expected one of linear, jira');
    const row = { id: 'r', pipeline: 'solo', state: 'stopped', started: null, updated: null, cost: 0, problems: 0, imported: null };
    const list = parseRunList({ runs: [row, { ...row, id: 's', ticket: FULL }] });
    expect(list.runs.map((r) => r.ticket)).toEqual([null, FULL]);
  });
});
