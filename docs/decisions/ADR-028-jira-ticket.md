# ADR-028: Linear and Jira share one ticket seam; a Jira URL gives a link, an optional token gives title and state

Status: accepted 2026-11-29. The maintainer asked for "start a run from a
Jira ticket", the same as Linear, and decided Jira Cloud only
(`<site>.atlassian.net`), self-hosted later. He answered
[api.md](../api.md) §28.10 the same day: all defaults except #4, several
Jira sites with a picker.

## Context

ADR-026 built the Linear ticket and named "a second tracker" as its revisit
trigger. The event, the fold and `Ticket` are already tracker-free; only the
parsing, the call and the link are Linear's
([constraint check](notes/jira-constraints.md) #5). A bare `ABC-123` names
neither tracker. A Jira URL holds its site, so it links without a token.
Jira Cloud still takes Basic `email:token`, and curl builds that header
from a config on stdin (#2, #3).

## Decision

- **One ticket seam.** `ticket` gains `tracker` (`linear` | `jira`;
  absent reads as `linear`). `run-ticket`, E41, E11 and E4 stay; they now
  read Jira refs too. E39 and E40 stay as they are.
- **One read, credentials per tracker.** E44 `GET /api/ticket` says which
  tracker and site a ref names and returns the ticket. E45 `POST
  /api/jira/key` adds or removes one site (site, email, token) after
  `/myself` accepts it.
- **The token is optional, as Linear's key.** Without it: id and link.
  With it: one `GET …/issue/<id>?fields=summary,status` per 5 minutes.
- **A site's token goes only to that site**, through `curl -q --config -`
  with `user =` on stdin. A URL picks its site by host; a host with no
  saved site is link-only. All sites live in `~/.tako/jira.json`, 0600.
- **Tako never reads the description.** Agents read the ticket with the
  Atlassian tools. New run's "From a Linear ticket…" becomes "From a
  ticket…".

## Consequences

- Two endpoints (E44, E45), one optional field, no event type, no
  language item.
- Old logs, fixtures and E39/E40 callers keep working.
- A bare id with both trackers or several Jira sites set up is refused:
  paste the URL.
- Jira tokens expire within a year, so "refused, add a new one" will
  come up by design.
- Linear.rakumod's generic half (secret file, curl call, memo) becomes one
  shared module with two adapters.

## Revisit when

Self-hosted Jira or custom domains are wanted, agents need the
description before they run (Tako would then convert ADF), or the org
blocks classic API tokens.
