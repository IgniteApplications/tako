# ADR-013: Each run picks a framework (prompt, CLAUDE.md, skills, memory, templates) and freezes it at start

Status: accepted 2026-11-26. The idea, the three choices and the fallback
(`full`) are the maintainer's; the folder format and the freezing are defaults they
can veto bullet by bullet.

## Context

The maintainer works with a "framework": pipeline templates plus a communication
format (PROBLEM/INFORMATION → SOLUTION/ACTION → NEXT), kept in
`~/.claude/CLAUDE.md`, user-level skills and a private notes folder. Today it reaches Tako's
runs only by accident: for repositories under the home folder Claude Code
loads `~/.claude/CLAUDE.md` as a project file (ADR-006 correction,
[framework-probe](notes/framework-probe.md)). The goal is to choose per
project and per run: none of it, pipelines only, or all of it.

## Decision

- **A framework is a folder** `<name>/framework.json` with five fields:
  `prompt` (a path or `null`), `user_claude_md`, `user_skills`,
  `auto_memory`, `templates` (`all`, `shipped`, `none-but-solo`). Shipped
  ones in `resources/frameworks/`; the user's in `~/.tako/frameworks/`, theirs
  winning on the same name. `prompt` may point straight at a notes folder or at
  `~/.claude/CLAUDE.md`: one source of truth.
- **Three ship:** `default` (nothing of the user's, only `solo`), `pipelines`
  (templates and skills), `full` (plus `~/.claude/CLAUDE.md` as the
  prompt, with the file itself excluded so it loads once). Auto memory is
  off in `default` only.
- **`legacy`** is built in, never selectable: no prompt, nothing excluded,
  skills on. Runs without a `framework` (all before today, imported ones)
  run as `legacy`, exactly as before.
- **Choosing.** Each project has a default in `~/.tako/projects.json` (E23
  sets it, E13 shows it); unset means `full` (the maintainer's choice). New run has a Framework
  dropdown; E11 and E4 take `framework`; E15 lists only the templates it
  offers. `tako run` uses the project's default.
- **Freezing.** At start Tako copies the prompt to `<run>/framework.md`;
  `run-started` carries `framework` (name, source, file, hash, the three
  bools). Every process of the run, resumes and chats included, uses those
  values, never the live files. A chat keeps its framework for life.
- **Flags.** `--append-system-prompt-file` for the prompt;
  `claudeMdExcludes` and `autoMemoryEnabled: false` in the one `--settings`
  JSON Tako already builds; `--plugin-dir` only with `user_skills`. Same
  for stages and chats.

Contract: [api.md](../api.md) §12, [runner.md](../runner.md) §7.

## Consequences

- The log stays the only truth: the frozen values are in `run-started`,
  the text in a run file it names. `projects.json` holds only a choice
  for new runs, like the project list.
- The framework stays out of the language: no 13th item, run files do not
  name it. Choosing it in a run file would go through the admission test.
- Tako only reads the user's CLAUDE.md, skills, prompt file and frameworks; it
  writes only `projects.json` and the run folder.
- `user_claude_md: true` means "not excluded", not "always loaded": a
  repository outside the home folder never gets the file. `full` uses
  `prompt` for that reason.
- Existing projects fall back to `full`: nothing changes for them, the user's
  format and skills apply as today, now on purpose. `default` is one
  click away (E23). V16 and V17 verified: the prompt is read from a
  worktree and next to `--agent`; `framework.md` stays in the run folder
  for the life of the run.

## Revisit when

Claude Code changes `--append-system-prompt-file`, `claudeMdExcludes` or
the resume snapshot, or the maintainer wants a run file or a repository to name its
own framework.

Amended 2026-11-27 (maintainer): on a machine without `~/.claude/CLAUDE.md`,
where `full` has a problem, an unset project uses `pipelines` instead of
`default`, so a new user sees the pipelines at once. With the file, an unset
project still uses `full`. Contract: [api.md](../api.md) §12.2.
