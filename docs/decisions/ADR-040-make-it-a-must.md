# ADR-040: "Make it a must" turns an advice line into one of five enforced templates, confirmed in plain words; a per-project sandbox switch makes path and host musts hold against programs

Status: accepted 2026-12-02. The maintainer decided the sandbox switch, the
scope and the five templates with a pre-picking Claude call; the file
format, the hook mode and the endpoints are the architect's (veto in
api.md §41.11). Measured on Claude Code 2.1.332 in
[must-rules-constraints.md](../notes/must-rules-constraints.md). Design in
[api.md](../api.md) §41.

## Context

The Rules panel (ADR-039) shows boundary lines and instruction files as
Advice only, which Claude may ignore. Only five shapes of line map to a tool
rule. A Bash `deny` rule matches command text, so `git -C`, `git -c` and
`bash -c` slip past it once anything allows Bash. Path denies do not stop
`python3` or a script unless Claude Code's sandbox is on. Most lines ("write
simply") are not tool calls at all.

## Decision

- **Five templates, nothing else:** no command, ask before a command, no
  writes in a path, no reads in a path, no network host. Tako compiles each
  to `permissions` rules in its `--settings`. Command and host musts also go
  to a new `must` mode of `tako-hook`, which answers `deny` or `ask`.
- **A cheap Claude call pre-picks** a template and its value (`--json-schema`,
  haiku, no tools, E53's isolation). "Cannot be enforced" and "already the
  commit guard" are valid answers. The model never writes rule text.
- **The user always confirms** in a dialog. It shows the plain words and the
  exact rules. It also says what stages do: an "ask before" must means
  "never" in a stage. Lines that are not tool calls show "Cannot be
  enforced" and save nothing.
- **Scope:** this project (`<main folder>/.tako/rules.json`) is preselected;
  all my projects (`~/.tako/rules.json`) is the other choice. Both lists
  apply. A must reaches the next run or chat; a started run keeps its rules.
- **`sandbox` switch, off by default,** in the same files. When on, Tako adds
  `"sandbox": {"enabled": true, "failIfUnavailable": true,
  "allowUnsandboxedCommands": false}` plus host musts as `deniedDomains`.
  Path musts need no sandbox list: their `Edit`/`Read` deny reaches the
  sandbox by itself (runner.md V30, V31). Without it, a path must is labelled
  "Enforced for file edits and shell writes; a program can still write".
- **Musts are frozen in `run-started.rules`** with the switches. No new
  event. They are listed as their own rows with the line they came from, and
  can be removed.

## Consequences

- A command must holds against every measured form except a script file
  (`sh ./p.sh`); the hook sees text, not programs.
- A wrong must degrades work silently: a refused call does not hang a stage.
  The confirm step is the only guard against a bad guess.
- With the sandbox on, a real stage works given a built-in allow list
  (`~/.npm`, `~/.raku`, `~/.cache`, `registry.npmjs.org`) plus a per-project
  `sandbox_allow`; it never removes a prompt and never uses
  `excludedCommands` (runner.md V30, api.md §41.2).
- Three endpoints (E68 to E70), and E66 and E67 grow. No language item.

## Revisit when

Claude Code renames
the `sandbox` keys; or users want a sixth template.
