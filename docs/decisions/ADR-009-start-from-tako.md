# ADR-009: Tako starts work itself: one server for many projects, one call to create and start a run, a built-in `claude` agent, live text

Status: proposed 2026-11-26. The slice is built on these defaults; the maintainer
can veto each bullet. "One editing run per project" is replaced by ADR-012
(one working turn per working tree).

## Context

The maintainer wants Tako to be their main AI development tool, so they no longer work
from VS Code. Today a run starts from a file `/build-prompt` wrote, and one
`tako serve` serves one repository. They want to pick a local project, pick
the kind of task, give a task and free text, and watch the run and its
outputs.

## Decision

- **Many projects, one server.** A project is a folder with a `.git`
  folder. The list: `--repo` first, then `~/.tako/projects.json` (added in
  the UI), then the `cwd` of Claude Code's session history. Runs are served
  under `/api/projects/{p}/runs…`; `{p}` is the path encoded as Claude Code
  encodes it. E1 to E10 keep their meaning.
- **One call creates and starts a run** (E11): template, parameters,
  skipped blocks. It writes the frozen `run.tako`, then does exactly what E4
  does. Kinds of task are the project's templates (E15).
- **One editing run per project.** E4 and E11 refuse (`409`) while another
  run of the same project is `running`. Two runs in one working tree mix
  their diffs; this is R2's reason, applied across runs.
- **Plain Claude Code is the built-in agent `claude`**, declared in
  `resources/agents.tako` like `/code-review`. The runner passes no
  `--agent` for it. No grammar change; the language stays at twelve items.
  A new shipped template `solo(task, context = "")` runs it once.
- **Live text is a view** (E12): an SSE stream of the assistant text and
  tool names in `blocks/<id>.<exec>.stream.jsonl`. Nothing about it enters
  `events.jsonl`.
- Every shipped template has `context: text = ""`. E15 names the "Task"
  parameter (the first `text` without a default) and the "More information"
  parameter (`context`), so `/build-prompt`'s `ticket` keeps working.

Contract: [api.md](../api.md) section 9.

## Consequences

- The log stays the only truth: the project list is derived from files on
  each call, and the live text never decides a state.
- `runner.lock` still keeps one conductor per run, also across projects and
  across two servers. The server keys its runners by project and run id.
- Tako reads `~/.claude/projects/` and `.claude/agents/`, and writes only
  `~/.tako/projects.json` and each project's `.tako/`.
- A `claude` stage, like every stage, runs without the user-level
  `CLAUDE.md` (ADR-006).
- Listing projects depends on the `cwd` field of Claude Code's session
  format, as `tako import` already does (ADR-008).

## Revisit when

Two runs in one project need to edit at once (then: one git worktree per
run, parked in ideas.md), or Claude Code changes its session format.
