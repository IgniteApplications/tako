# Priority and to-dos per run and pipeline: which limits are real

Constraint challenger, 2026-12-10. Ask: a priority with a colour, and a small to-do list, per run and per pipeline. Nothing under the real `~/.tako` or `~/.claude` was read.

**PROBLEM.** "Event log is the only truth" covers runs only (overview.md:69-94). Pipelines have no log, so the pipeline half needs a home of its own. That is the one real design choice here.
**SOLUTION.** Runs: new events through the existing side-event path built for `run-status`. Pipelines: one personal file `~/.tako/pipelines.json`, as `statuses.json`. No language change.
**NEXT.** The maintainer answers the three questions at the end. Then the architect writes the section.

## Findings

1. **Runs: the log costs almost nothing. The ADR-041 path already covers every case.** *Our code, built.*
   - Writes to ready, stopped, archived and imported runs: lock, append, no `!emit`, runner released (Server.rakumod:2164, 3240-3247).
   - Not a start, not activity: State.rakumod:62, 385. A new type joins both lists on both sides, plus fold.ts.
   - Rename never changes the id (ADR-027). A rerun keeps the same log (ADR-030). The log is in `.tako/runs/<id>/` in the main folder, never in a worktree (ADR-007, runner.md:359 R6).
   - Two tabs at once: one event per to-do change (add, tick, edit, remove, keyed by an id) merges both tabs. One event holding the whole list means the last writer wins. If so, it needs E28's `version` check.
   - One writer per log is law (decided). A run driven by another Tako process answers 409, as E71 does.
2. **Pipelines have no log. Every place to store them has a cost.** *Our code. Problem law: "for me" means personal.*
   - **In the `.tako` file:** this is a language change and needs the admission test. Shipped pipelines are read-only (api.md:1433). The value is frozen into every run (ADR-007). Git shares it with everyone.
   - **The project's `.tako/` folder:** git tracks it, because only `runs/` is ignored (runner.md:359). So every edit shows in `git status`. It is also copied into every worktree, where agents can edit it and commit it into a run's diff.
   - **`~/.tako/pipelines.json`, keyed by E13 project id and name:** E43 (rename) and E32 (archive) must move the key. A moved project falls back, as statuses do (api.md §42.1, last bullet).
   - **Browser workspace (ADR-032):** no server work. It is lost when storage is cleared. Fine for a priority, bad for to-dos.
3. **The colour limit is in our docs, not a law.** *Our docs, decided 2026-11-27.*
   - style.md:3 reserves amber (needs you), blue (chosen, running), red (error) and green (done).
   - style.md:61 gives a pill only to needs-you. The left-edge bar is taken by waiting and stopped (style.md:48, 52).
   - So a priority needs hues outside those four plus a word or digit (style.md:43, greyscale test). A free colour picker collides with them.
4. **The ordering half exists already.** *Our code.*
   - ADR-032 was built as "his own priority order" (ADR-032:11): drag order, with needs-you always first.
   - If priority also re-sorts the list, it fights that drag order.
   - Stopgap at $0 today: a name prefix ("P1 · …", E42) plus the drag order.
5. **Nothing that exists holds his own to-dos.** *Platform plus our code.*
   - The status `note` is one line of at most 120 characters (Statuses.rakumod:23).
   - Claude Code's `TaskCreate`/`TodoWrite` (in the strings of the 2.1.332 binary; `CLAUDE_CODE_TASK_LIST_ID`; task files under `<config>/tasks`) are the agent's plan for one session. They are not his list. **Unverified:** what is stored where. To settle it, run a real session that calls TaskCreate and look at `ls <config>/tasks`.
   - Tickets: Tako fetches only the title and state (Linear.rakumod:137, Jira.rakumod:208). Linear's `priority` and Jira's `priority` would be one field more (unverified, no key used). That gives a ticket's priority for ticketed runs only, never for pipelines.

## Ledger

| # | Limit | Bucket | Evidence |
|---|---|---|---|
| 1 | One writer per run log | Law (decided) | Server.rakumod:3240-3247 |
| 2 | A user fact about a run is an event, and the fold reads only the log | Decided (ADR-027, ADR-041) | State.rakumod:370-385 |
| 3 | Pipelines have no log, and their identity is the name | Our code | ADR-027; E43 |
| 4 | `.tako/` except `runs/` is tracked and copied into worktrees | Our code (R6) plus git law | runner.md:359 |
| 5 | Changing the language needs the admission test | Decided | building-blocks.md §1-3 |
| 6 | Colour is reserved for 4 meanings, and only needs-you gets a pill | Our docs (decided) | style.md:3, 61 |
| 7 | Everything must read without colour | Decided rule | style.md:43; ux-reviewer.md:20 |
| 8 | A moved project gets a new E13 id | Our code | api.md §42.1 |

## Candidates by blast radius

1. **Change nothing:** a name prefix plus the drag order. This works today, without colour.
2. **A function:** add the ticket's `priority` to the Linear and Jira calls. This covers ticketed runs only.
3. **New event types plus one personal file:** `run-priority` and `run-todo` for runs; `~/.tako/pipelines.json` behind one GET and one POST for pipelines. Recommended. A `priority` setting in the pipeline language (radius 5) is not needed.

## Only the maintainer knows

1. **Does a run started from a pipeline take the pipeline's priority and to-dos?** Default: it takes the priority, copied once at start and editable after. It does not take the to-dos, because a pipeline's to-dos are about the pipeline itself.
2. **Should priority reorder the list, or only mark and filter it?** Default: a colour, a word and a filter. The drag order stays. "Sort by priority" is one more choice next to "Sort by activity".
3. **Fixed levels, or your own list with your own colours?** Default: fixed levels High, Medium and Low (plus none), with Tako's colours outside amber, blue, red and green, and always the word.

Dropped: 2 findings. Scheduled runs inherit the same way runs started from a pipeline do. The desktop app shares the browser's storage, because it has one origin (ADR-035:27).
