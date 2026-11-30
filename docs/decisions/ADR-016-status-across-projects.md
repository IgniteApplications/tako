# ADR-016: Run status comes from the fold as facts; a new E29 lists waits across projects, served from in-memory memos

Status: accepted 2026-11-27. The shape (a), (b), (c) and the five choices
in [api.md](../api.md) §15.8 are the maintainer's (2026-11-27): a chat on "your
turn" is not highlighted (#1 no); failure waits count, paused runs do not,
a stopped run's result counts, 5 s polling (#2 to #5 yes).
Superseded in part 2026-11-27 by [ADR-019](ADR-019-all-projects-one-list-runs-as-tabs.md):
E29 is removed; E33 `GET /api/all-runs` lists every project's runs from the same memo.

## Context

The user cannot see which runs need them, nor which project a run, chat or
builder belongs to. The left list shows one project's runs (App.tsx:60);
E1 gives `state` and waiting block ids, not why they wait. A wait in another
project is invisible until the user switches. Polling E13 for it is out: E13
reads session files, calls git and computes readiness per project.

## Decision

- **The server sends facts, the UI says words.** E1 rows gain `waits`
  (`block`, `reason`, `tool`). One UI function maps facts to words and to
  "needs you", for E1 rows, E29 and the open run's live fold.
- **"Needs you"** = an open wait other than a chat's "your turn", in a run
  that is not paused, or a result to merge. A chat's questions and tool
  approvals count. Those rows are marked (`!`, bold, double border) and
  listed first; a chat on "your turn" no longer is (ADR-011's order ends).
- **New `GET /api/attention` (E29):** the runs that need the user, per
  project, in every project. Polled every 5 s with E1 while the page is
  visible. No SSE.
- **Two in-memory memos make E29 cheap:** per run, the folded facts, keyed
  by `events.jsonl` size and modified time; the project list, keyed by the
  modified times of `~/.claude/projects/` and `~/.tako/projects.json`.
- **Every header names its project** (E13 `name`, path as tooltip). UI only.

## Consequences

- The log stays the only truth: no status event, nothing on disk; each memo
  is a fold that a stat proves current, and no POST reads it.
- This ends "nothing is cached" in the server (Server.rakumod:19-22,
  Runs.rakumod:1-3): the first memo in Tako.
- A run that needs the user anywhere shows within 5 s; an unchanged poll costs
  a few stats, no log read, no git.
- E1 order changes: a result to merge rises with the waits.
- The needs-you rule exists in Raku (E29 filter) and TypeScript (rows). A
  shared fixture (`attention.json`) keeps them equal.

## Revisit when

5 s feels slow, the memo shows a stale status even once, a second client
needs the words (then the server sends them), or projects grow so many
that the stats themselves cost.
