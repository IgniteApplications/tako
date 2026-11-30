# ADR-026: A run can start from a Linear ticket and pin it; an optional local key shows its title and state

Status: accepted 2026-11-29. The maintainer decided the shape: the
id and link come from a pasted URL or id; a personal Linear key is
optional, local, mode 0600, and sent only to Linear; agents read the
ticket through his claude.ai Linear connector. He answered the four
questions of [api.md](../api.md) §26.12 the same day: all four defaults.

## Context

Work often starts from a Linear ticket. The id is in the ticket's URL, and
the claude.ai connectors load under `claude -p`, so agents can read the
ticket without Tako ([probe](notes/subagent-linear-probe.md), findings 6
and 8). Showing a title and state before any agent runs needs a call to
Linear, and that needs a key. Tako has no TLS client: its only dependency
is JSON::Fast.

## Decision

- **New run → "From a Linear ticket…"** parses a URL or id (E39), fills
  the task with a line that asks the agent to read the ticket with the
  Linear tools, and sends `ticket` with E11 or E4.
- **The ticket is frozen in `run-started`** as `{id, url, title?, state?}`.
  A new event, `run-ticket`, pins, changes or unpins it later (E41). It is
  never written into `run.tako`.
- **The key lives in `~/.tako/linear.json`, mode 0600.** E40 saves it only
  after Linear accepts it. It goes only to `https://api.linear.app/graphql`
  through `curl`, read from stdin, and never into an event, a stream, a
  response, a log or a Claude process.
- **Title and state come from a 5-minute memo in the server**, filled by
  E39 when a run tab opens or a ticket is pasted. E11 and E33 never call
  Linear.
- **The key form sits in New run and the run header's ticket menu.** There
  is no rail item (api.md §18.12 #4 stands).

## Consequences

- Three endpoints (E39 to E41), one event type (`run-ticket`), no
  language item.
- Without a key, a bare id has no link: it names no workspace.
- Tako sends data off the machine for the first time other than through
  Claude Code: the ticket id and the key, to Linear only, and only when a
  key is saved.
- Unattended stages read the ticket only if the user's own allow rules
  name the Linear tools (ADR-011).
- `curl` must be installed. It ships with macOS, most Linux systems and
  Windows 10 and later.

## Revisit when

Agents need the description before they run (Tako would then fetch and
freeze it), Linear's connector is not connected for the account, or a
second tracker is wanted.
