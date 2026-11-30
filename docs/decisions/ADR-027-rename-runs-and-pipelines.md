# ADR-027: A run's name is a `run-renamed` event, never a folder; a pipeline rename changes its `pipeline` line and its file together

Status: accepted 2026-11-29. The asks are the maintainer's: rename a run,
rename a pipeline, "Import a Claude Code session…" as its own rail item.
He answered [api.md](../api.md) §27.6 the same day: all five defaults,
Sessions as a rail item, and the New run declutter as proposed.

## Context

A run's id is its folder name. The worktree path, the branch `tako/<id>`,
Claude Code's session folder, `--resume` and the saved tabs all key on it
([constraint check](notes/rename-constraints.md) #4). A pipeline's identity
is its `pipeline NAME` line, and its file is named after it (E26, E30).
Started runs hold a frozen copy (ADR-007); `ready` runs and `use` lines
follow a pipeline by name.

## Decision

- **Run: one new event, `run-renamed {name | null}`**, written by E42
  through the run's runner and `runner.lock`, as E31 and E41. The fold's
  last `name` wins; `null` goes back to the id-based default. E1 and E33
  rows gain `name`. The id, folder, branch and worktree never change.
- **Every run can be renamed**, `ready` and imported ones included.
  `run-renamed` joins `run-archived` and `run-restored` in the "not a start"
  rule, so a renamed `ready` run stays `ready` and recovery never starts it.
- **Pipeline: E43 rewrites the `pipeline` line and the purpose's `OLD:`,
  then renames the file**, under the server lock, with E28's `version`
  check and a refusal if the target file exists. Repository files only;
  home and shipped ones are copied under the new name with E26 `from`.
- **References are not rewritten.** Ready runs and `use` lines that name
  the old name show a problem, as after Archive; E43 lists them in
  `still_named`.
- **Import sessions is UI only** on E13, E36 and E37: a fourth rail item
  "Sessions", one group per project. This amends ADR-019 (§18.5, three
  rail items become four). The New run declutter amends ADR-019 too:
  readiness and the framework default move into New run's Options section.

## Consequences

- Amended 2026-11-29 (maintainer, after the UX check): `run-renamed` does not set `updated`; a rename does not move a run up the list or reset its age.

- Two endpoints (E42, E43), one event type, no language item.
- The "not a start" list lives in five places (State, Runner, Attention,
  Projects, fold.ts). Missing one would let recovery start a ready run. Each
  side gets one shared list and a fixture test.
- A renamed pipeline has no estimate history (E38 matches by
  `run-started.pipeline`).
- A crash mid-rename can leave both pipeline files; each is valid, and
  nothing is lost.
- Run names are not unique; the id stays the address in URLs, commits and
  E36.

## Revisit when

References should follow a rename (the user renames often and fixes
`start` lines by hand), a run's name is wanted in commit messages or
branch names, or the rail outgrows four items.
