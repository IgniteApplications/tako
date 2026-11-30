# Rename constraints (constraint check, 2026-11-29)

The limit that isn't real: **a pipeline's identity is not its file name.**
It is the `pipeline NAME` line inside the file. The file name is only a rule
enforced when Tako writes the file.

## Findings

1. **Pipeline identity = the `pipeline NAME` line; the file name is a write rule.** *Our code today.*
   The lookup matches `*.pipeline.name` and ignores the file name (Runs.rakumod:96-100, 238). The file name counts in two places only: E29 refuses text whose name differs from the file (api.md:1974), and a broken file claims its file name (Runs.rakumod:106-110).
   A display name inside the file has no place: names are lower-case slugs (syntax.md:29), and the only comment convention is `# NAME: PURPOSE` (syntax.md:284, Builder.rakumod:904-916).
2. **Renaming a pipeline breaks only things that name it; started runs are safe.** *Law plus our code today.*
   Started runs keep a full frozen copy (runner.md:38, 53). A `ready` run follows its template by name (Runs.rakumod:238-246, ADR-007) and shows a problem after a rename, the same way it does after Archive (api.md:2398). A `use NAME` in another template breaks the same way (api.md:2093).
3. **Appending a run-rename event while the run is live is already solved.** *Our code today.*
   E31 (`run-archived`) and E41 (`run-ticket`) write through the run's own runner (Server.rakumod:1684-1708, Runner.rakumod:361-374). That runner shares one `EventLog` lock (EventLog.rakumod:32-47) and holds `runner.lock` (Runner.rakumod:189-208). A run driven by a `tako` CLI process in another terminal gets 409, not a race.
   Catch: any event other than `run-archived`/`run-restored` takes a run out of `ready` (State.rakumod:314, Runner.rakumod:319, fold.ts:234). A rename event must join that list, or renaming a ready run would make recovery start it.
4. **The run id (its folder name) must not change.** *Platform property.*
   Too much keys on it: the worktree path and the `tako/<id>` branch (runner.md:412, 421), Claude Code's session folder, which is named after the cwd (runner.md:516), and the absolute `framework.md` path that `--resume` needs (V16, exit 1 if missing). Saved UI tabs also store the id (workspace.ts:128-139).
   So the display name is separate from the id. `RunName.tsx:2-10` is the one place that turns an id into a label. The status cache is keyed by the log's size and modification time (ADR-016:30), so an appended event refreshes it by itself.
5. **The filesystem gives atomic rename, but not refusal or case.** *Platform property, measured.*
   APFS here ignores case: `foo.tako` opens as `Foo.tako`. Tako names are lower-case only (syntax.md:29), so Tako's own writes cannot collide. `rename(2)` silently replaces an existing target. Raku's `:createonly` refuses it ("destination exists"), but checks first and then renames, so it is not atomic. Do the check under the server lock, as E32 does (api.md:2301).

Import sessions (E36/E37) in its own rail item: E36 lists one project's sessions (api.md:88). Claude Code stores sessions per project folder. So a rail view must pick a project, or call E36 for each project. Today the list sits inside New run for that panel's project (App.tsx:1641-1650). `View` is a fixed list of three (Rail.tsx:27, workspace.ts:12).

## Constraint ledger

| Limit | Bucket | Evidence |
|---|---|---|
| `events.jsonl` is append-only and the only truth | Law (decided) | overview.md "Decided", runner.md:14-16 |
| One writer per run log | Law (decided) | Runner.rakumod:189-208 |
| Started runs frozen; ready runs follow the template by name | Law (decided) | ADR-007, runner.md:53 |
| Run id = folder name, fixed for life | Platform (worktree, Claude session folder, `--resume`) | runner.md:412, 516, V16 |
| Pipeline file named after its pipeline | Our code today | api.md:1974, E26 api.md:1417 |
| Only archive events keep a run `ready` | Our code today | State.rakumod:314, fold.ts:234 |
| Names are lower-case slugs; no free-text display name in the language | Law (12-item language, no new keywords) | syntax.md:29, 36 |
| E36 is per project | Our code today, on top of a platform property (Claude stores sessions per cwd) | api.md:88, 3370 |

## Only the maintainer knows

- Should a renamed pipeline carry its `ready` runs and `use` lines with it (rewrite them), or let them show a problem as Archive does?
- Is renaming a pipeline also renaming its file (one name), or may a file hold a pipeline of another name (ends the E29 rule)?
- Import as a rail item: does it list sessions from all projects, or only the current one?

Dropped: 2 findings (E28 already has a block `rename` op, api.md:1509; E11 builds runs while holding the lock, ideas.md:30, which does not affect renames).
