# ADR-039: Two switches, the co-author line and a commit guard hook, go to every Claude process through Tako's `--settings`; a Rules panel lists what is in force, Enforced first, then Advice only

Status: accepted 2026-12-02. The maintainer decided the switches, the hook,
the defaults and the per-project file; the freeze and the hook file are the
architect's (veto in api.md §40.10). Measured on Claude Code 2.1.332 in
[rules-constraints.md](../notes/rules-constraints.md). Design in
[api.md](../api.md) §40.

## Context

Claude adds "Co-Authored-By: Claude …" because Claude Code's own prompt tells
it to, twice per request. A CLAUDE.md line loses to that prompt. Tako runs
every process with `--setting-sources project,local`, so the user's
`~/.claude/settings.json` never applies there. An `ask` rule on
`Bash(git commit:*)` leaked five commit forms when a project allowed git.
Nobody can see today which rules a chat or run is under.

## Decision

- **Two switches, `no_coauthor` and `commit_guard`,** both on unless set.
  They are read from `<main folder>/.tako/rules.json` first, then
  `~/.tako/rules.json`, then the default.
- **`no_coauthor`** adds `"attribution": {"commit": "", "pr": ""}` to
  Tako's `--settings`. This removes the instruction from Claude Code's prompt
  and overrides a project's own value. It does not block anything.
- **`commit_guard`** adds Tako's own PreToolUse hook on `Bash` and
  `"disableAllHooks": false`. The hook answers `ask` for `git commit`,
  `merge`, `pull`, `cherry-pick`, `revert`, `rebase` and `am`, in any form.
  In a chat that is Tako's permission card with the full command. In a stage
  it is refused; Tako's end commit replaces a stage's commits anyway.
- **What loaded:** an `InstructionsLoaded` hook (always on) appends each
  instruction file Claude Code really loads to `<run>/instructions.jsonl`.
  Configured hooks and permission rules are read from the settings files.
- **Frozen per run:** `run-started` gains `rules`: the switches and where
  each came from, the configured rules, and the settings files' hashes. No
  new event; the hook file is a process output, like a stream file.
- **A Rules panel per run and chat** (E66) labels every row **Enforced** or
  **Advice only**, Enforced first, and shows which value won where Tako
  overrides a project setting. E67 sets the switches, personal or project.

## Consequences

- No co-author instruction reaches Claude in Tako; a chat commit always shows
  its command first, whatever the project allows.
- `disableAllHooks: false` also turns back on project hooks that a local
  setting had switched off; the panel says so.
- The hook cannot see inside `make` or `python x.py`. It is a guard, not a
  sandbox.
- Tako merges `--settings` shallowly today (Claude.rakumod:244, :637);
  `permissions` and `hooks` must be merged list by list first.
- No language item: like the framework, no `.tako` text names a rule.

## Revisit when

Claude Code renames `attribution`, `InstructionsLoaded` or the hook answer;
the `init` line starts listing loaded files; or a stage works outside a
worktree.
