# ADR-044: Each run, chat and stage runs under a chosen Claude account: one config folder per account, usage counted per account, never moved by itself

Status: accepted 2026-12-06. Accounts, the account saved per pipeline,
switching, no automatic moves, the Team seat, usage per account and shared
skills are the maintainer's. The rest is the architect's (veto in
[api.md](../api.md) §45.15). Facts in the
[constraint check](../notes/accounts-constraints.md), with $0 probes.

## Context

The maintainer has two Claude subscriptions: a work seat (Team or
Enterprise, used by VS Code) and a private plan. He wants to pick which one
runs each pipeline, chat and stage, so each window is spent on its own work.
Claude Code keeps one login per `CLAUDE_CONFIG_DIR`, so two logins live side
by side. Neither the stream nor `/usage` says which account they read.

## Decision

- **Accounts live in `~/.tako/accounts.json`**: id, name, config folder,
  and the email, org and plan from `claude auth status --json` ($0). The
  account `default` is Claude Code's own login and runs with
  `CLAUDE_CONFIG_DIR` **unset**. Setting it to `~/.claude` would pick
  another login. A new account gets the folder `~/.tako/accounts/<id>/` and
  one terminal command, `CLAUDE_CONFIG_DIR=<dir> claude auth login`. Tako
  never reads credentials.
- **Each pipeline remembers its account**, e.g. `release` always on work.
  It is saved in `~/.tako/projects.json` `pipeline_accounts` (E84), never in
  the `.tako` file, and set on the pipeline row. Its runs and schedules use
  it unless he changes it at Start.
- **Resolution order:** stage, then the choice at Start or in the chat,
  then the pipeline, then the project, then `default`.
  `run-started.account` freezes the result, and `stages` holds per-stage
  choices as model and effort do (ADR-024). Every turn-starting event names
  its account.
- **Usage is kept per account.** Readings, the usage history, the read
  lock, the daily budget, the estimate, the budget pause and spend all use
  the account Tako started the process with. `default` keeps today's files.
- **A chat switches account by a copy:** Tako writes the turn's event,
  closes the process, copies the one transcript file into the other
  account's `projects/`, then resumes. If the copy fails, it starts fresh
  with today's recap (`Runner.rakumod:2327`).
- **Never moved by itself.** A full window pauses or warns as today. A Team
  or Enterprise account carries a note that its organization's managed
  settings apply, in the Rules panel and in New run.

## Consequences

- No language item and no new event type. Five endpoints (E80 to E84). An
  `account` field is added to E4, E5, E11, E15, E16, E33, E35, E38, E55,
  E66 and E74. A pipeline rename (E43) carries its saved account.
- Third exception to "Tako writes only `.tako/` and `~/.tako/`": a switch
  copies a transcript of Tako's own chat into `~/.claude/projects/`. It
  never edits one in place, and it leaves the source where it was.
- The first turn after a switch pays full input, because the prompt cache
  belongs to one organization. A remote MCP server with OAuth needs one
  sign-in per account.
- Skills stay shared: Tako's plugin links `~/.claude/skills` for every account.
- With one account, only the "Account" chip in each run and chat header
  and the "Claude accounts" rail icon show; the other pickers hide (amended
  2026-12-08 by the maintainer: accounts were too hidden; api.md 45.15 #12).

## Revisit when

The real API refuses the old turns' thinking signatures after a switch. Also
when he wants a default other than Claude Code's own login, the account
in the `.tako` text, or Tako to move work when a window is full. And if
Claude Code starts naming the account in the stream.
