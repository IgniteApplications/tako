# ADR-008: `tako import` turns a past Claude Code session into a finished run and a template

Status: accepted, decided by the maintainer 2026-11-25.

## Context

The user runs agents from a Claude Code session without a pipeline. They want
to see afterwards which agents ran, and to turn that into a pipeline they can
edit and start again. The session file already records every agent call
with its prompt, result and times (`~/.claude/projects/<dir>/<uuid>.jsonl`).

## Decision

- `tako sessions [--repo .] [--json]` lists the repository's sessions, newest
  first: id, file, updated, calls, first message. `tako import [SESSION] [--repo .] [--name NAME]` imports one; no
  SESSION means the newest session with agent calls.
- Import writes three things, all or nothing: a finished run
  (`.tako/runs/<date>-<name>-imported/`), a template (`.tako/<name>.tako`),
  and a `ready` run that starts it (`.tako/runs/<date>-<name>/`).
- The imported run uses the existing events only. `run-started` carries
  `imported` and `conductor: "session"`; it never looks as if Tako ran it.
- One stage per agent call, in order. Calls from one message become a
  `parallel`, unless one of them edited files (R2). Prompts go into the
  run's log, never into the committable template.
- Contract: [api.md](../api.md) section 8.

## Consequences

- The log stays the only truth: the imported run is an ordinary
  `events.jsonl`, folded by the unchanged fold on both sides.
- An imported run is a record. It ends final; Tako never starts, resumes
  or recovers it.
- Tako only reads `~/.claude/projects/` and writes only inside `.tako/`.
- The importer depends on Claude Code's session format (2.1.332), which is
  not a public contract. A change there breaks import, not runs.
- Unknown agent types (`general-purpose`, `explore`) parse but fail C10 in
  the template. The user edits them.

## Revisit when

Claude Code changes its session format, or skills and `SendMessage`
continuations need to show as blocks.
