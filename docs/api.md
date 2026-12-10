# Tako API (version 1)

Status: designed 2026-11-25 ([ADR-004](decisions/ADR-004-local-http-api-with-sse.md)),
extended 2026-11-26 with projects, new runs and live text (section 9,
[ADR-009](decisions/ADR-009-start-from-tako.md)), and with chat stages
(section 10, [ADR-011](decisions/ADR-011-chat-stage.md)), and with a
git worktree per pipeline run (section 11, [ADR-012](decisions/ADR-012-worktree-per-run.md)),
and with selectable frameworks (section 12, [ADR-013](decisions/ADR-013-frameworks.md)),
and with the pipeline builder (section 13, [ADR-014](decisions/ADR-014-pipeline-builder.md)),
and with "Make framework ready" (section 14, [ADR-015](decisions/ADR-015-framework-ready.md), proposed),
and, accepted 2026-11-27, with run status and waits across projects (section 15, [ADR-016](decisions/ADR-016-status-across-projects.md)),
and, accepted 2026-11-27, with editing texts in the builder (section 16, [ADR-017](decisions/ADR-017-builder-text-editing.md)),
and, accepted 2026-11-27, with History: archive and restore runs and pipelines (section 17, [ADR-018](decisions/ADR-018-archive-to-history.md)),
and, accepted 2026-11-27, with one list for all projects and runs as tabs (section 18, [ADR-019](decisions/ADR-019-all-projects-one-list-runs-as-tabs.md)),
and, accepted 2026-11-27, with multi-repo runs (section 19, [ADR-020](decisions/ADR-020-multi-repo-runs.md)),
and, approved 2026-11-28, with importing a Claude Code session from the UI (section 22),
and, accepted 2026-11-28, with a usage estimate and an optional budget per run (section 23, [ADR-023](decisions/ADR-023-usage-estimate-and-budget.md)),
and, accepted 2026-11-29, with subagents as cards (section 25, [ADR-025](decisions/ADR-025-subagent-cards.md)) and a run from a Linear ticket (section 26, [ADR-026](decisions/ADR-026-linear-ticket.md)),
and, accepted 2026-11-29, with renaming runs and pipelines (section 27, [ADR-027](decisions/ADR-027-rename-runs-and-pipelines.md)),
and, accepted 2026-11-29, with a run from a Jira ticket (section 28, [ADR-028](decisions/ADR-028-jira-ticket.md)),
and, accepted 2026-11-29, with a git panel for a project's main folder (section 29, [ADR-029](decisions/ADR-029-git-panel.md)),
and, accepted 2026-11-29, with running a run again from a stage (section 30, [ADR-030](decisions/ADR-030-run-again-from-a-stage.md)).
The only seam between the Raku backend and the React frontend in `web/`.
Covers the prototype only: list projects, list runs, show a run, follow it
live, start it, start a new one, answer a waiting block, pause, resume,
stop, read a block's output, diff and live text, chat with a stage, merge
or discard a run's result, pick a framework, build a template on the canvas,
make a project framework ready.

Out for now: editing a run's pipeline, loops and parallel in the builder, the AI-conducted mode, permissions of
unattended stages, removing a project; in a chat: rewind, @-mentions,
a UI per slash command.

## 1. Basics

| Rule | Value |
|---|---|
| Address | `http://127.0.0.1:8256` (configurable). Never another interface |
| Server | Plain Raku: `IO::Socket::Async` for HTTP, `IO::Path.watch` on `events.jsonl` for new lines. No Cro ([ADR-004](decisions/ADR-004-local-http-api-with-sse.md)) |
| Projects | One server serves many projects (git repositories), section 9. Every run endpoint lives under `/api/projects/{p}`; `/api/runs…` in E1 to E10 below stands for `/api/projects/{p}/runs…` |
| Format | JSON, UTF-8. Times as in the event log (ISO 8601 with offset) |
| Run id | The run's folder name in `<project>/.tako/runs/`; unique within its project. `/build-prompt` creates the folder with `run.tako` in it ([ADR-007](decisions/ADR-007-one-folder-per-run.md)), E11 does it from the UI |
| Frontend | The server also serves the built `web/dist` at `/`. In development, Vite proxies `/api` to the server |
| Host check | Requests whose `Host` is not `127.0.0.1:PORT` or `localhost:PORT` get `403` (DNS rebinding) |
| POST | Must send `Content-Type: application/json`; a present `Origin` must be `http://127.0.0.1:PORT` or `http://localhost:PORT`, else `403` (§37.4; until built, E34 hide and `usage/refresh` accept a cross-site form). No CORS headers are ever sent. Files travel as base64 inside the JSON (section 10.2): a cross-site form can post `multipart/form-data` without a preflight, JSON it cannot |
| Body size | At most 32 MiB (32 × 1024 × 1024 bytes) per request, else `413` |
| Errors | `400` bad body, `403` host, `404` unknown project or run, `409` not allowed in the run's current state, `413` body too large. Body: `{"error": "text for a human"}` |

**The log decides.** A POST writes one event, then acts (runner.md §1). Its
response only names that event's `seq`. The UI changes state when the event
arrives on the stream, never from the POST response.

## 2. Endpoints

| # | Method and path | Does |
|---|---|---|
| E1 | `GET /api/runs` | List all runs, newest first |
| E2 | `GET /api/runs/{id}` | One run: stage graph, start values, problems, all events |
| E3 | `GET /api/runs/{id}/events` | Live events (SSE), section 3 |
| E4 | `POST /api/runs/{id}/start` | Start a `ready` run |
| E5 | `POST /api/runs/{id}/answer` | Answer a waiting block |
| E6 | `POST /api/runs/{id}/pause` | Pause the run |
| E7 | `POST /api/runs/{id}/resume` | Resume a paused run |
| E8 | `POST /api/runs/{id}/stop` | Stop the run for good |
| E9 | `GET /api/runs/{id}/blocks/{block}/{exec}/output` | One execution's output |
| E10 | `GET /api/runs/{id}/blocks/{block}/{exec}/diff` | One execution's diff |
| E11 | `POST /api/projects/{p}/runs` | Create a run and start it (section 9) |
| E12 | `GET /api/runs/{id}/blocks/{block}/{exec}/live` | One execution's live text (SSE, section 9) |
| E13 | `GET /api/projects` | List the projects: without temp-folder, gone and removed ones; `label` tells same names apart (section 9.1) |
| E14 | `POST /api/projects` | Add a project by path, or several (section 35) |
| E15 | `GET /api/projects/{p}/templates` | The project's templates and agents |
| E16 | `POST /api/runs/{id}/blocks/{block}/chat` | Continue a finished stage as a chat (section 10) |
| E17 | `POST /api/runs/{id}/blocks/{block}/interrupt` | Stop Claude's current turn in a chat (section 10) |
| E18 | `GET /api/runs/{id}/attachments/{name}` | One attachment, as stored (section 10) |
| E19 | `GET /api/runs/{id}/diff` | The whole run's diff, base → end (section 11) |
| E20 | `GET /api/runs/{id}/merge` | Can the result be merged now? (section 11) |
| E21 | `POST /api/runs/{id}/merge` | Merge the result into the user's current branch (section 11) |
| E22 | `POST /api/runs/{id}/discard` | Throw the result and its worktree away (section 11) |
| E23 | `POST /api/projects/{p}/framework` | Set the project's default framework (section 12) |
| E24 | `GET /api/frameworks` | List the frameworks (section 12) |
| E25 | `GET /api/projects/{p}/agents` | The agents with their details (section 13) |
| E26 | `POST /api/projects/{p}/templates` | Create a template (section 13) |
| E27 | `GET /api/projects/{p}/templates/{name}` | One template: text, version, graph, problems (section 13) |
| E28 | `POST /api/projects/{p}/templates/{name}/edit` | Apply graph edits to a template (section 13) |
| E29 | ~~`GET /api/attention`~~ | **Removed 2026-11-27, replaced by E33** (section 18.12 #1). Was: runs waiting for the user, in every project (section 15) |
| E30 | `POST /api/projects/{p}/templates/{name}/text` | Save a template's whole text (section 16) |
| E31 | `POST /api/runs/{id}/archive`, `…/restore` | Put a run in History, or take it back (section 17) |
| E32 | `POST /api/projects/{p}/templates/{name}/archive`, `POST /api/projects/{p}/archive/{file}/restore` | Move a pipeline's file to `.tako/archive/`, or back (section 17) |
| E33 | `GET /api/all-runs` | Every project's live runs, for the one left list (section 18) |
| E34 | `POST /api/projects/{p}/hide` | "Remove from list": leave the project out of E13 and E33 (section 9.1) |
| E35 | `POST /api/usage/refresh` | One minimal Claude call to refresh E33's `usage` (section 20) |
| E36 | `GET /api/projects/{p}/sessions` | The project's Claude Code sessions, newest first, for "Import a Claude Code session…" (section 22) |
| E37 | `POST /api/projects/{p}/sessions/{id}/import` | Import one session as `tako import` does: a finished run, a template, a ready run (section 22) |
| E38 | `POST /api/projects/{p}/estimate` | A rough cost and 5-hour-window estimate for a template and its parameters; writes nothing (section 23) |
| E39 | `GET /api/linear` | Whether a Linear key is saved; with `?ticket=`, the ticket parsed and, with a key, its title and state (section 26) |
| E40 | `POST /api/linear/key` | Save a Linear key after Linear accepts it, or remove it (section 26) |
| E41 | `POST /api/runs/{id}/ticket` | Pin, change or unpin a started run's ticket; writes `run-ticket` (section 26) |
| E42 | `POST /api/runs/{id}/rename` | Give a run a name of its own, or back to the default; writes `run-renamed` (section 27) |
| E43 | `POST /api/projects/{p}/templates/{name}/rename` | Rename a pipeline: its `pipeline` line and its file (section 27) |
| E44 | `GET /api/ticket` | Which trackers are set up; with `?ref=`, the tracker it names and the ticket, with title and state when that tracker has credentials (section 28) |
| E45 | `POST /api/jira/key` | Add one Jira site with its email and token after Jira accepts them, or remove one site (section 28) |
| E46 | `GET /api/projects/{p}/git` | The main folder's branch, ahead/behind, changed files and last commits, from git (section 29) |
| E47 | `GET /api/projects/{p}/git/diff?path=&staged=` | One changed file's diff, staged or not (section 29) |
| E48 | `POST /api/projects/{p}/git/stage` | Stage or unstage whole files (section 29) |
| E49 | `POST /api/projects/{p}/git/commit` | Commit what is staged, hooks and signing as configured (section 29) |
| E50 | `POST /api/projects/{p}/git/fetch` | Fetch the upstream's remote (section 29) |
| E51 | `POST /api/projects/{p}/git/pull` | Fetch, then fast-forward only (section 29) |
| E52 | `POST /api/projects/{p}/git/push` | Push the branch to its upstream, never forced (section 29) |
| E53 | `POST /api/projects/{p}/git/draft` | Draft a commit message from the staged diff with one Haiku call; returns its cost (section 29) |
| E54 | `POST /api/runs/{id}/rerun` | Run a finished or stopped run again from a stage, earlier results kept; writes `run-rewound` (section 30) |
| E55 | `POST /api/usage/daily-budget` | Set the working days and mode of the weekly pace (section 32) |
| E56 | `GET /api/folders` | The subfolders of one folder, git repos and listed ones marked, for adding projects (section 35) |
| E57 | `POST /api/quit` | Stop this Tako: `202`, or `409` naming the work unless `force` (section 37) |
| E58 | `GET /api/presence` | SSE, pings only: one held per browser says a page is open (section 37) |
| E59 | `GET /api/snippets?project=&q=` | Personal snippets and one project's, searched (section 39) |
| E60 | `GET /api/snippets/{scope}/{name}?project=` | One snippet with its `version` (section 39) |
| E61 | `POST /api/snippets/{scope}` | Create a snippet from a title and a text (section 39) |
| E62 | `POST /api/snippets/{scope}/{name}` | Replace a snippet's text if `version` matches (section 39) |
| E63 | `POST /api/snippets/{scope}/{name}/rename` | A new title and the name made from it (section 39) |
| E64 | `POST /api/snippets/{scope}/{name}/delete` | Delete a snippet (section 39) |
| E65 | `GET /api/commands?project=&run=` | The Claude Code commands and skills a chat there can run (section 39) |
| E66 | `GET /api/rules?project=&run=` | The rules a run is under, or a new run would be, Enforced first, then Advice only (section 40) |
| E67 | `POST /api/rules` | Set `no_coauthor`, `commit_guard` or `sandbox`, personal or for a project, for new runs (sections 40, 41) |
| E68 | `POST /api/rules/suggest` | A cheap Claude call pre-picks one of five must templates for a line, or says it cannot be enforced (section 41) |
| E69 | `POST /api/rules/musts` | Preview (`dry_run`) or save a must, personal or for a project (section 41) |
| E70 | `POST /api/rules/musts/{id}/delete` | Remove a must (section 41) |
| E71 | `POST /api/runs/{id}/status` | Set or clear a run's own status and note; writes `run-status` (section 42) |
| E72 | `GET /api/statuses` | The default status list and every project's own list (section 42) |
| E73 | `POST /api/statuses` | Replace or remove the default list or a project's list (section 42) |
| E74 | `GET /api/spend?range=` | Tako's spend per project and per agent (subagents split from the stream files), as an estimated share of the weekly window and in dollars; this week also shows the use outside Tako (section 43) |
| E75 | `GET /api/schedules` | Every schedule with its next fire time, its last result and its newest 10 entries (section 44) |
| E76 | `POST /api/schedules` | Create or replace a schedule; writes `~/.tako/schedules.json`, then its LaunchAgent (section 44) |
| E77 | `POST /api/schedules/{id}/switch` | Turn a schedule on or off; installs or removes its LaunchAgent (section 44) |
| E78 | `POST /api/schedules/{id}/delete` | Delete a schedule and its LaunchAgent; its runs keep their mark (section 44) |
| E79 | `POST /api/schedules/{id}/fire` | What `tako fire` calls: skip (last run open, daily budget) or start the run as E11 does, with `run-started.schedule` (section 44) |
| E80 | `GET /api/accounts` | The Claude accounts: id, name, folder, email, plan, logged in, managed, and the login command (section 45) |
| E81 | `POST /api/accounts` | Add an account (makes `~/.tako/accounts/<id>/`, returns the one terminal command) or rename one (section 45) |
| E82 | `POST /api/accounts/check` | Run `claude auth status --json` for one account or all; stores email, org, plan, logged in (section 45) |
| E83 | `POST /api/projects/{p}/account` | Set or clear the project's own account in `~/.tako/projects.json` (section 45) |
| E84 | `POST /api/projects/{p}/pipelines/{name}/account` | Save or clear a pipeline's account in `~/.tako/projects.json` `pipeline_accounts`; its runs and schedules use it (section 45) |
| E85 | `POST /api/accounts/{id}/remove` | Remove an account's entry from `~/.tako/accounts.json`; its folder and usage files stay; `default` is refused (section 45) |
| E86 | `POST /api/runs/{id}/priority` | Set or clear a run's priority (high, medium, low); writes `run-priority` (section 48) |
| E87 | `POST /api/runs/{id}/todos` | Add, edit, check, uncheck, move or delete one of a run's to-dos; writes `run-todo` (section 48) |
| E88 | `POST /api/projects/{p}/pipelines/{name}/priority` | Set or clear a pipeline's priority in `~/.tako/pipelines.json`; runs copy it once at start (section 48) |
| E89 | `POST /api/projects/{p}/pipelines/{name}/todos` | One to-do op on a pipeline's list in `~/.tako/pipelines.json` (section 48) |
| E90 | `GET /api/runs/{id}/files?dir=`, `GET /api/projects/{p}/files?dir=` | One folder of a run's tree or the main folder, changed files marked (section 49) |
| E91 | `GET …/files/file?path=` | One file as JSON text: size cap, binary and image detection, links never followed (section 49) |
| E92 | `GET …/files/image?path=` | A PNG, JPEG, GIF or WebP file's bytes with `Content-Security-Policy: sandbox` (section 49) |
| E93 | `GET …/files/search?q=&case=` | Find in files with `git grep`, ignored files never searched (section 49) |
| E94 | `GET /api/runs/{id}/files/changes` | Who changed each file: stage, subagent, command or turn, folded from diffs and streams (section 49) |

On start the server listens first, then recovers unfinished runs (runner.md §6).
POSTs wait for the recovery; a GET in that moment may show a run before its
`recovered` event, which then arrives on the stream.

### E1 `GET /api/runs`

Every folder in `.tako/runs/` with a `run.tako`. `state` is the fold of its
`events.jsonl` (section 6); no events other than `run-archived` and `run-restored` means `ready` (section 17). Order: runs that
need you first (section 15.2: an open wait other than a chat's "your turn",
or a result to merge), then `ready` runs, then the rest; within each, by
`updated`, newest first (ADR-011, changed by ADR-016).

```json
{"runs": [
  {"id": "bugfix-tkt-1234", "pipeline": "bugfix", "state": "waiting",
   "waiting": ["approve"], "started": "2026-11-25T09:14:02+01:00",
   "updated": "2026-11-25T09:44:30+01:00", "cost": 3.71, "problems": 0,
   "imported": null,
   "worktree": {"branch": "tako/bugfix-tkt-1234", "state": "open", "files": []}}
]}
```

`worktree`: `null` for a run in the main tree; else `branch`, `state` and
`files` as in section 11.3 (the list shows unmerged results; `files` tells
a result to merge from an end commit that changes nothing, section 15.1).

Each row also carries `waits` (section 15.1).

`waiting` lists block ids that need the human. `problems` counts parse and
check errors. `started` and `updated` are `null` for a `ready` run.
`pipeline` is the template the `start` names; a `run.tako` that does not
parse is still listed, with `pipeline` read from its `start` line, or
`null` when that line cannot be read.
`imported` is the `imported` field of the run's `run-started` (section 8),
`null` for every run Tako conducted. `cost` is `null` for an imported run
(unknown, shown as "cost unknown"), a number otherwise.

### E2 `GET /api/runs/{id}`

```json
{
  "id": "bugfix-tkt-1234",
  "state": "waiting",
  "pipeline": "bugfix",
  "source": "start bugfix {\n  ticket \"TKT-1234: ...\"\n ...",
  "graph": { "pipeline": "bugfix", "file": ".tako/runs/bugfix-tkt-1234/run.tako", "line": 10, "parameters": [], "blocks": [] },
  "start": { "pipeline": "bugfix", "line": 1,
             "values": [ {"name": "ticket", "kind": "text", "value": "TKT-1234: ...", "line": 2},
                         {"name": "builder", "kind": "name", "value": "backend-engineer", "line": 4} ],
             "skip": [ {"name": "explain", "line": 5} ], "conductor": "tako" },
  "problems": [],
  "events": [ {"seq": 1, "time": "2026-11-25T09:14:02+01:00", "type": "run-started", "pipeline": "bugfix"} ]
}
```

- `pipeline`: as in E1, `null` when no `start` line can be read.
- `source`: the text of `run.tako`, unchanged. The detail panel shows a
  block's `line` from it.
- `graph`: section 4. `null` if `run.tako` does not parse.
- `start`: the `start` declaration as written (section 4); defaults are not filled in.
- `problems`: `[{"check": "C3", "file": "...", "line": 13, "block": "fix", "message": "..."}]`.
  `check` is `parse` or `C1` to `C12` (syntax.md §7).
- `events`: every line of `events.jsonl`, in order. Empty for a `ready` run.
- `worktree`: the fold of section 11.3, `null` for a run in the main tree.

Full examples: `web/fixtures/*/graph.json` and `events.jsonl`.

### E3 `GET /api/runs/{id}/events`

Section 3.

### E4 `POST /api/runs/{id}/start`

Body: `parameters` (name to text) and `skipped` (block names), both
optional; `{}` starts the run as written. Changing them keeps the run
linked to its template (building-blocks.md §5).

| Field | Meaning |
|---|---|
| `parameters` | Values over those in the `start`. A parameter left out keeps the `start`'s value, else its default. An `agent` parameter is written as a name, a `text` one in quotes |
| `skipped` | Replaces the `start`'s `skip`. Only `optional` blocks (C12). Absent: the `skip` as written |
| `conductor`, `model`, `effort` | Who conducts, and the conducted session's model and effort (section 34.4) |

Allowed only when the run is `ready`. The server writes the resulting
`start` into `run.tako` and runs the checks on it; any problem refuses the
start and leaves `run.tako` as it was. Then it freezes the pipeline: if
`run.tako` holds only the `start`, the server appends the template's
`pipeline` to it, and every pipeline it `use`s (syntax.md §1, ADR-007).
Both land in one write, before `run-started`. From then on the run reads
only `run.tako`. Then it writes `run-started` (its `parameters` are the
merged values plus defaults), the `block-skipped` events for switched-off
blocks, and starts the first block. On `run-started` the frontend reads E2
again: `source` and `graph` now come from the frozen `run.tako`.

```json
POST {"parameters": {"ticket": "TKT-1234: reminder mail sent twice", "builder": "backend-engineer"},
      "skipped": ["explain"]}
200  {"seq": 1}
400  {"error": "Run has problems: line 1, start \"bugfix\": the parameter \"ticket\" has no default and is not given — add a line ticket \"...\"."}
400  {"error": "conductor session is not built yet — remove the line to let Tako conduct"}
409  {"error": "Run is already running."}
```

`400`: the body is not of this shape, or the checks fail on the resulting
`start` (or on `run.tako` itself). The text is `Run has problems: ` and the
check messages, one per line; each quotes the parameter or block it is about.
`400` also when the `start` says `conductor session`: not built yet
(runner.md §11). Nothing is written; Tako never conducts in its place.
`409`: the run is not `ready`, or it works in the main tree (section 11.1)
and a block of another run is working there (section 11.2, one working
turn per working tree). In that case the body also carries
`"run": "<the working run's id>"` and `"run_project": "<its project's E13 id>"`, as in E11. A run that gets a worktree is
never refused for this: its tree is new.

### E5 `POST /api/runs/{id}/answer`

`waiting` is the `seq` of the `block-waiting` event being answered.
`choice` must be one of that event's `choices`. `text` is required for
`answer`, optional for `approve`, `reject` and `deny`, ignored otherwise.
A chat adds `attachments`, `mode` and `verdict` (section 10.3).

```json
POST {"waiting": 22, "choice": "approve", "text": "Looks right."}
200  {"seq": 23}
409  {"error": "Block approve is no longer waiting."}
```

`409` when that wait is no longer open: it was already answered (a double
click), or the block has a later event. An answer never lands on a later
wait of the same block. The chat's `409`s are in section 10.3.

### E6 to E8 pause, resume, stop

Body `{}`. Each writes one event, then acts.

| Endpoint | Allowed when the run is | Writes | Then |
|---|---|---|---|
| `pause` | `running`, `waiting` | `run-paused` | Running blocks finish; no new block starts |
| `resume` | `paused` | `run-resumed` | The next blocks start |
| `stop` | `running`, `waiting`, `paused` | `run-stopped` | Running processes are ended. Final until E54 (section 30) |

```json
POST /api/runs/bugfix-tkt-1234/pause   {}
200  {"seq": 23}
```

### E9, E10 output and diff

`{block}` is the block id from section 4, percent-encoded
(`encodeURIComponent`): `fix/review` is `fix%2Freview`. `{exec}` is the
`exec` of its events. The server returns the file from runner.md §2 as it
is: `output` as `text/markdown; charset=utf-8`, `diff` as
`text/plain; charset=utf-8`. Which kinds have which result: syntax.md §4.

```
GET /api/runs/bugfix-tkt-1234/blocks/fix/1/diff
200  diff --git a/src/Reminder.kt b/src/Reminder.kt ...
404  {"error": "Block fix has no diff for execution 3."}
```

`404` when the file does not exist: the kind has no such result, or the
execution has not finished.

## 3. Live events: Server-Sent Events

`GET /api/runs/{id}/events` answers with `Content-Type: text/event-stream`.
Each event of the log is one SSE message: `id` is its `seq`, `data` is its
line from `events.jsonl`, unchanged.

```
id: 23
data: {"seq":23,"time":"2026-11-25T10:02:41+01:00","type":"human-answered","block":"approve","exec":1,"waiting":22,"choice":"approve","text":"Looks right."}

: ping

```

| Rule | |
|---|---|
| Where to begin | The server sends every event with `seq` greater than N, in order, without gaps. N is the `Last-Event-ID` header if present, else the `after` query parameter, else 0 |
| First connect | After E2 returned events up to `seq` 22: `new EventSource("/api/runs/bugfix-tkt-1234/events?after=22")` |
| Reconnect | The browser's `EventSource` reconnects by itself and sends `Last-Event-ID`. Nothing is lost or repeated |
| Duplicates | The frontend ignores any event whose `seq` it already has |
| Keep-alive | A comment line (`: ping`) every 15 seconds |
| End | The frontend closes the stream after `run-finished` or `run-stopped`; in a run with a worktree, after `run-stopped` it waits for `worktree-committed` first. After E16, E21, E22 or E54 it opens the stream again with `after` = the last `seq` it has (E21, E22: closed after `worktree-removed` or `worktree-failed`). A reconnect to such a run with nothing new gets `204`, which stops `EventSource` from retrying |

## 4. The stage graph

What the grammar's actions class (plus the checks pass) produces from a
`pipeline` declaration. A plain tree in source order; the canvas lays it out.

**Pipeline**

| Field | Content |
|---|---|
| `pipeline` | Its name |
| `file` | The file it was parsed from; `line` fields refer to it, except inside a `use` |
| `line` | Line of the `pipeline` keyword |
| `parameters` | `[{"name", "kind": "text" \| "agent", "default": string \| null, "line"}]` |
| `blocks` | The top-level blocks, in order |

**Every block**

| Field | Content |
|---|---|
| `id` | The name. Loops and parallels have none, so they get `loop:N` and `parallel:N`, numbered per kind from 1 in source order. Blocks inside a `use` get the `use` block's id in front: `fix/review`, `fix/loop:1`. Runner events use the same ids in `block` |
| `kind` | `stage`, `run`, `gate`, `use`, `loop`, `parallel` |
| `name` | As written; `null` for `loop` and `parallel` |
| `line` | Line of the block's first word (`optional`, `interactive` or the keyword) |
| `optional` | `true` if written with `optional` |

**Per kind**

| Kind | Fields |
|---|---|
| `stage` | `interactive`, `performer`, `inputs`, `task` (text or `null`), `when` |
| `run` | `command`: `{"kind": "text", "value": "make verify"}` or `{"kind": "parameter", "name": "verify"}`; `when` |
| `gate` | `inputs`, `message` (text or `null`), `when` |
| `use` | `pipeline` (its name), `file` (where that pipeline was read from), `inputs`, `when`, `children` (the used pipeline's blocks, ids prefixed). The `line` of every block in `children`, nested ones too, refers to this `file`; a nested `use` sets its own |
| `loop` | `until` (a test), `max` (number), `children` |
| `parallel` | `children` |

**Parts**

| Part | Shape |
|---|---|
| `performer` | `{"kind": "agent" \| "skill" \| "parameter", "name": "qa-engineer" \| "/code-review" \| "builder", "project": "shop-web" \| null}`. `project` is the handle of an agent written `shop-web/qa-engineer` (§19.9), else `null` |
| input | `{"ref": "fix", "result": "diff" \| "output" \| "verdict" \| "question" \| null, "maybe": true \| false}`. `result` is `null` when not written (a parameter, or a block's output). `maybe` is the `?` |
| test (`when`, `until`) | `{"block": "qa", "not": false, "value": "clean"}`. `when` is `null` when absent |

**Other declarations.** `start` appears in E2; `agent` and `skill` are the
same shape for the checks and later endpoints.

| Declaration | Shape |
|---|---|
| `start` | `{"pipeline", "line", "values": [{"name", "kind": "text" \| "name", "value", "line"}], "skip": [{"name", "line"}], "conductor": "tako" \| "session"}`. `kind` is how the value was written: a string or a name |
| `agent`, `skill` | `{"name", "line", "task": string \| null, "verdicts": [string]}`. A skill's `name` keeps its slash: `/code-review` |

Example, `fix` from `bugfix`:

```json
{"id": "fix", "kind": "stage", "name": "fix", "line": 13, "optional": false,
 "interactive": false, "performer": {"kind": "parameter", "name": "builder"},
 "inputs": [{"ref": "ticket", "result": null, "maybe": false},
            {"ref": "qa", "result": null, "maybe": true}],
 "task": null, "when": null}
```

## 5. Event details the API relies on

The format is runner.md §3. The API adds these exact fields. A client
ignores fields it does not know.

| Event | Fields |
|---|---|
| `block-waiting` | `reason`; `text` (the question, the gate's message, the failure detail; absent if none); `choices` (below) |
| `human-answered` | `waiting` (the `seq` it answers), `choice`, `text` (absent if none) |
| `block-failed` | `class`: `turn-limit`, `missing-verdict`, `service`, `process-died`, `no-progress`, `cannot-start`; `detail` |
| `block-started` | `tree` (stages only): a git tree id for the runner's diff. The UI ignores it |
| `block-skipped` | `reason`: `switched off`, `when`, or `human` (the human chose `skip`). Switched-off blocks are written right after `run-started` |
| `loop-round`, loop `block-waiting` | `block` is the loop's id (`loop:1`) |
| loop `block-finished` | The human chose `accept` at the loop limit. `block` is the loop's id; no other fields. The loop is `done` |
| `recovered` | `found`: a list of `{block, state, exec, process}` (`process`: `alive`, `gone`, or `unknown` where processes cannot be listed, e.g. on Windows; running stages only); `action`: text for the human. Changes no block state |
| `run-resumed` | Ends `paused` (kept, 2026-11-25). Section 23: `budget` (the new budget, or `null`), `reason: "window reset"` when Tako resumed it |
| `run-paused` | Section 23: `reason: "budget"`, `budget`, `reached`, `next`, `resumes_at`; no extra fields after E6 |
| `run-started` | `imported` (object, section 8) only in an imported run; absent otherwise. `framework` (object, section 12.3); absent in runs started before 2026-11-26 and in imported runs. `budget` (section 23.4); absent when none |
| `block-started` | `message` (stages, imported runs only): the prompt the session sent, as `block-continued` carries its message |
| chat events | `turn`, `mode`, `attachments`, `stream`, `cost` on turn waits, reason `tool`, `block-interrupted`: section 10.1 |
| `worktree-*` | Six run events for the worktree: section 11.3 |
| `run-started`, `block-started`, turn `block-continued`, `block-finished`, `turn` waits | `stages`, `model_requested`, `effort_requested`, `model`: section 24 |
| `block-waiting` reason `tool` | `subagent`, `subagent_type` when a subagent asks: section 25.4 |
| `run-started`, `run-ticket` (new) | `ticket`: section 26 |
| `run-started` | `schedule` (`{"id", "when"}`): only in a run a schedule started, section 44.5 |

A gate writes `block-started`, then `block-waiting` (runner.md §4: only a
running block can wait).

**Choices per reason.** The runner writes them; the UI shows one button per
choice and does not decide them. Stopping the run (E8) is always available.

| Reason | Choices |
|---|---|
| `gate` | `approve`, `reject` |
| `question` | `answer` |
| `turn` (a chat, section 10) | `answer` (the next message), `accept` (Done: closes the chat) |
| `tool` (a chat asks to use a tool) | `allow`, `always`, `deny`; for `ExitPlanMode` only `allow`, `deny` |
| `failure` | `retry` (continue the session), `afresh` (new session, new exec), `skip` |
| `permission` | `retry`, `accept` (the result as it is) |
| `loop-limit` | `another-round`, `accept` |

## 6. Folding events (what the frontend computes)

The frontend computes every state from the graph and the events; the API
sends no states except `state` in E1 and E2.

| Event | Block state |
|---|---|
| none yet | `pending` |
| `block-started`, `block-continued` | `running` |
| `block-failed` | stays `running` (a retry or a `block-waiting` follows) |
| `block-waiting` | `waiting` |
| `human-answered` | stays `waiting` until the runner's next event for the block |
| `block-finished` | `done` |
| `block-skipped` | `skipped` |
| `loop-round` | every block inside that loop, nested ones too, back to `pending` |
| `run-rewound` | every block in its `blocks` back to `pending`, as `loop-round` does; `exec` and cost kept (section 30.1) |
| `run-stopped` | every block still `running` or `waiting` shows as `stopped` (display only; no event per block, decided 2026-11-25) |
| `limit-wait` | stays `running`; until the block's next event it shows as a limit wait with its reset time (`until`), no elapsed clock (display only) |
| `block-interrupted` | `running` until the turn's `block-waiting`; from a `tool` wait too, which it closes |

- **A loop or parallel** is `waiting` if it or any child is `waiting`, else
  `running` if any child is `running`, `done` if all children are `done` or
  `skipped`, else `pending`.
- **The run:** no events other than `run-archived` and `run-restored`: `ready` (section 17); `run-stopped` is final until a `run-rewound` (section 30), which also clears `run-finished` and a pause; `run-finished`
  decides unless a `block-continued` follows it (a finished stage continued
  as a chat, E16: the run is open again until the next `run-finished`);
  `run-paused` without a later `run-resumed` is `paused`; else
  `waiting` if a block waits and none runs; else `running`. `worktree-*`
  events never change the run's state; they may follow `run-finished` and
  `run-stopped`.
- **The worktree:** section 11.3.
- **Cost per block:** the sum of `cost` over its `block-finished` events
  and its `block-waiting` events with reason `turn`.
- **Verdict of a block:** that of its last `block-finished`.

## 7. Fixtures

Recorded runs for building the frontend with no backend:

| Path | Content |
|---|---|
| `web/fixtures/runs.json` | E1 response for the four runs below |
| `web/fixtures/bugfix-tkt-1234/` | `run.tako`, `graph.json`, `start.json`, `events.jsonl`: a question answered, QA `blocking` so the loop runs a second round, a turn-limit retry, then the gate `approve` waiting. `blocks/` holds round 2's outputs and diff for E9, E10 |
| `web/fixtures/quick-readme-typo/` | The same four files for a finished `quick` run |
| `web/fixtures/bugfix-tkt-1288/` | The same four files for a `ready` run; `events.jsonl` is empty. For the start form (E4) |
| `web/fixtures/bugfix-tkt-1300/` | `run.tako` that does not parse and its `problems.json` (E2 `problems`); no graph. A run with problems |
| `web/fixtures/projects.json` | E13 response: the example in section 9.1 |
| `web/fixtures/folders.json` | E56 responses for a `shop-*` family (section 35.6) |
| `web/fixtures/snippets/` | E59 and E65 responses: `list.json`, `empty.json`, `commands.json` (section 39.6) |
| `web/fixtures/rules/` | E66 responses: `run.json`, `guard-off.json`, `new.json`, `none.json` (section 40.8); `musts.json`, `suggest.json`, `must-preview.json` (section 41.9) |
| `web/fixtures/templates.json` | E15 response for the first project: the five shipped templates and some agents |
| `web/fixtures/bugfix-tkt-1234/blocks/fix.2.live.jsonl` | E12 for `fix` exec 2: one `{"id", "parts"}` per line, as in section 9.3. Next to it `fix.2.stream.jsonl`, the trimmed stream it comes from (backend test) |
| `web/fixtures/solo-chat/` (to be recorded) | A `solo` chat: the events of section 10.5, `blocks/work.1.live.jsonl` with `delta`, `parts`, `turn`, `blocks/work.1.turn-2.diff`, `attachments/1-login-error.png` |
| `web/fixtures/quick-worktree/` (to be recorded) | A finished `quick` run in a worktree: the events of section 11.6, `result.diff` (E19), and `merge-ok.json`, `merge-conflict.json`, `merge-dirty.json` (E20) |

`start.json` is E2's `start`.

`graph.json` doubles as the expected output of the actions class for the
`run.tako` next to it.

## 8. Imported runs

`tako import` turns the agent calls of a past Claude Code session into a
finished run ([ADR-008](decisions/ADR-008-session-import.md)). It uses only
the events above; no new event type. The run is a record: Tako never
starts, resumes or recovers it (it ends final, so E4 to E8 answer `409`).

**What it writes.** All three or nothing. If any path exists, it writes
nothing and names it.

| Path | Content |
|---|---|
| `.tako/<name>.tako` | The template, section 8.3 |
| `.tako/runs/<session-date>-<name>-imported/` | `run.tako` (template plus `start` with `conductor session`), `blocks/<id>.1.output.md` per call, `events.jsonl` |
| `.tako/runs/<today>-<name>/run.tako` | `start <name> { task "<first user message>" }`: a `ready` run |

Each run folder is built in `.tako/tmp/` and renamed into `.tako/runs/`.
A half-written folder with a `run.tako` would list as a `ready` run.

### 8.1 Events

One `run-started`, per call `block-started` and `block-finished` (or
`block-failed`), then `run-finished` — or `run-stopped` if any call has no
result; that call's `block-failed` takes the time of the session's last
line. Times are the session's; `seq`
follows time order. No `cost`, no `tree`, no diff file (E10 `404`).

```json
{"seq":1,"time":"2026-11-25T09:02:11+01:00","type":"run-started","pipeline":"api-contract-fixture","conductor":"session","parameters":{"task":"Design the API ...","context":""},"imported":{"session":"0f3c9a2e-5b71-4d8a-9e6f-2a1c7b4d8e90","file":"~/.claude/projects/-Users-you-dev-Tako/0f3c9a2e-5b71-4d8a-9e6f-2a1c7b4d8e90.jsonl","at":"2026-11-25T15:40:00+01:00"}}
{"seq":2,"time":"2026-11-25T09:02:15+01:00","type":"block-started","block":"architect-api-contract","exec":1,"performer":"software-architect","session":"a1f0c2d3e4b5a6978","round":1,"message":"Design the API ..."}
{"seq":3,"time":"2026-11-25T09:20:40+01:00","type":"block-finished","block":"architect-api-contract","exec":1,"duration":1105}
{"seq":4,"time":"2026-11-25T09:21:02+01:00","type":"block-started","block":"challenger-verify-cli","exec":1,"performer":"constraint-challenger","session":"a2e1d0c9b8a7f6e54","round":1,"message":"..."}
{"seq":5,"time":"2026-11-25T09:21:02+01:00","type":"block-started","block":"react-engineer-ux-fixes","exec":1,"performer":"react-engineer","session":"a3d2c1b0a9f8e7d65","round":1,"message":"..."}
{"seq":6,"time":"2026-11-25T09:30:10+01:00","type":"block-finished","block":"challenger-verify-cli","exec":1,"duration":548}
{"seq":7,"time":"2026-11-25T09:31:55+01:00","type":"block-failed","block":"react-engineer-ux-fixes","exec":1,"class":"process-died","detail":"imported: the session holds no result for this call"}
{"seq":8,"time":"2026-11-25T09:31:55+01:00","type":"run-stopped"}
```

| Field | Meaning |
|---|---|
| `run-started` `time` | The session's first line |
| `imported.session`, `.file` | The session's id and the file read (`~` for the home folder) |
| `imported.at` | When the import ran |
| `conductor` | `session`: the session conducted, not Tako |
| `block-started` `time`, `session`, `performer`, `message` | The `Agent`/`Task` call's line, `agentId`, `subagent_type` as written, `input.prompt` |
| `block-finished` `time`, `duration` | The result's line; seconds between start and result |
| `blocks/<id>.1.output.md` | The result text (E9). Written before the events |
| Last event | `run-finished` when every call has a result; else `run-stopped`, after a `block-failed` (`process-died`) for each call without one |

**The UI relies on:** `run-started.imported` present means imported (header
label "imported from session" plus the first 8 characters of `session`;
"no diff (imported)" where E10 gives `404`). `message` is the stage's
input. Nothing else differs; the fold is unchanged.

### 8.2 Reading the session

| What | Where |
|---|---|
| Session file | `~/.claude/projects/<dir>/<uuid>.jsonl`; `<dir>` is the repository's real path, every non-alphanumeric character as `-` |
| A call | `type:"assistant"`, `message.content[]` `tool_use` with `name` `Agent` or `Task` |
| Its result | The `tool_result` with that `tool_use_id`. For `isAsync` calls: `input.message` of the last `SubagentHandback` in `<uuid>/subagents/agent-<agentId>.jsonl`, else that file's last assistant text. A `.meta.json` without `finished: true` (a running subagent has no `finished` key), or no result: no result. A `SendMessage` continuation writes into the same file, so the result shown may be the continuation's |
| Ignored in this version | `Skill` and `SendMessage` calls |

### 8.3 The template

```
# Imported from Claude Code session 0f3c9a2e (2026-11-25). Edit freely.
pipeline api-contract-fixture(task: text, context: text = "") {
  stage architect-api-contract: software-architect <- task, context
  parallel {
    stage challenger-verify-cli: constraint-challenger <- task, context, architect-api-contract
    stage react-engineer-ux-fixes: react-engineer <- task, context, architect-api-contract
  }
}
```

A fourth call after the `parallel` would read `<- task, context,
challenger-verify-cli, react-engineer-ux-fixes`. Both forms pass
`tako check` (2026-11-25).

| Rule | |
|---|---|
| Stage name | Slug of `description`: lower-case, runs of other characters to one `-`, at most 4 words, must start with a letter. Not a reserved word, not `task` or `context`; a repeat gets `-2`, `-3` (C1) |
| Performer | `subagent_type` slugged the same way (`Explore` to `explore`, `plugin:agent` to `plugin-agent`), so the file always parses. Unknown agents are left to C10 |
| Inputs | `task, context`, then every stage of the previous step (one stage, or all stages of the previous `parallel`) |
| `parallel` | Calls from one assistant message, if none of their subagents used `Edit`, `Write` or `NotebookEdit` (R2 runs them read-only). Otherwise those calls are stages in launch order |
| No task text | Prompts stay in the imported run only; `.tako/runs/` is not committed |
| Name | `--name`, else slug of the first user message, at most 4 words |

## 9. Projects, new runs, live text

Added 2026-11-26 ([ADR-009](decisions/ADR-009-start-from-tako.md)): start
work from Tako, in any local project, and watch it.

### 9.1 Projects (E13, E14)

A project is a folder with a `.git` **folder** (a worktree's `.git` file
and a subfolder of a repository do not count). The list comes from three
sources, rebuilt from the files on every E13; nothing is cached as truth.

| Order | Source | `source` |
|---|---|---|
| 1 | `tako serve --repo DIR` (default `.`), if it is a project | `serve` |
| 2 | `~/.tako/projects.json`: `{"projects": ["/abs/path", ...]}`, written by E14 | `added` |
| 3 | Claude Code's history: per folder in `~/.claude/projects/`, the newest `*.jsonl`, the first line in its head (64 KB) with a top-level `cwd` | `claude` |

**Left out** (2026-11-28, list hygiene). Nothing is deleted; Claude Code's
history is never changed.

| Left out | Unless |
|---|---|
| A folder that no longer exists (or has no `.git` folder) | never |
| A folder from Claude Code's history under a system temp folder: `/tmp`, `/private/tmp`, `/var/folders` (and their real paths), `$*TMPDIR`, `TMPDIR`. Agents' test folders | it is in `projects` (added by path, E14) |
| A project whose id is in `~/.tako/projects.json` `hidden` (E34) | it is the `serve` folder |

E33 leaves out the same (it reads E13's list, §15.4). A left-out project is
not a project for the other endpoints (`{p}`: `404`).

**`label`**: `name`, or `"<name> · <parent folder>"` when two listed
projects have the same `name` (`/x/live16/repo` is `"repo · live16"`).
For the UI; `name` and `handle` are unchanged.

A folder in several sources is listed once, at its first. After the first
source, order is `used` newest first, then `null`s by name. `used` is the
modified time of that newest session file, `null` without one.
`worktrees` is the number of folders in `~/.tako/worktrees/<id>/` (the
project's worktrees; the disk is shown by count only; section 11.5). `orphans`
(`{"count", "folders", "branches", "pins"}`, e.g. `{"count": 3, "folders": ["~/.tako/worktrees/-Users-you-dev-shop/<run-id>"], "branches": ["tako/<run-id>"], "pins": ["refs/tako/<run-id>/"]}`) lists the folders in `~/.tako/worktrees/<id>/` and the `tako/*` branches whose run folder is gone; Tako never removes them (runner.md §12, "Orphans"). `pins`: the `refs/tako/<run-id>/` prefixes of gone runs that still have a folder or branch there, one entry per run, `[]` for none; `count` counts entries of all three; pins without either are removed at start (§30.3, "Leftover pins"); a project with neither `.tako/` nor that folder has `{"count": 0, ...}` without a git call. A worktree's own cwd in
Claude Code's history is never listed: its `.git` is a file.

`id` is the real path with every non-alphanumeric character as `-`, as
Claude Code names its folders (`/Users/you/dev/shop` is
`-Users-you-dev-shop`). URL-safe and stable. On a clash the first wins.
`{p}` not in the list: `404`.

```json
GET /api/projects
200 {"projects": [
  {"id": "-Users-you-dev-Tako", "name": "Tako",
   "path": "/Users/you/dev/Tako", "source": "serve", "used": "2026-11-26T09:12:40+01:00", "worktrees": 2},
  {"id": "-Users-you-dev-shop", "name": "shop",
   "path": "/Users/you/dev/shop", "source": "claude", "used": "2026-11-24T17:03:11+01:00", "worktrees": 0}
]}

POST /api/projects  {"path": "~/dev/blog"}
200 {"project": {"id": "-Users-you-dev-blog", "name": "blog", "path": "/Users/you/dev/blog", "source": "added", "used": null, "worktrees": 0}}
400 {"error": "/Users/you/dev/blog is not a git repository (it has no .git folder)."}
```

Each project also carries `framework`, its default framework (section 12.2),
and `readiness`, whether it is framework ready (section 14).

E14: `path` is absolute or starts with `~/`. Already listed: `200`, nothing
written. Otherwise appended to `~/.tako/projects.json` (written to a
temporary file, then renamed; a path already there is not written twice)
and its id taken off `hidden`. The server then recovers that project's
unfinished runs, as at start.

**E34 `POST /api/projects/{p}/hide`**, "Remove from list". No body. Puts
the project's id on `hidden` in `~/.tako/projects.json` (temporary file,
then rename; `projects` and `frameworks` are kept). E13 and E33 leave it
out from then on; E14 with its path lists it again. Its runs, worktrees
and Claude Code's history stay as they are.

```json
POST /api/projects/-private-tmp-x-repo/hide
200 {"hidden": "-private-tmp-x-repo"}
409 {"error": "shop has runs that are running, waiting or paused (2026-11-28-bugfix-x). Stop them or let them finish, then remove it from the list."}
409 {"error": "Tako was started on Tako (--repo), so it stays in the list."}
```

`409` while a run of the project is `running`, `waiting` or `paused` (the
fold, from E33's memo; a paused run is still live and must never vanish),
and for the `serve` folder. `404`
for a project not listed. `~/.tako/projects.json` = `{"projects": [...],
"frameworks": {...}, "hidden": ["<id>", ...]}`.

**Per project, unchanged meaning.** E1 to E10 and E12 work as before on that
project's `.tako/runs/`. `seq`, Last-Event-ID and the fold are per run, so
SSE needs nothing new. At start the server recovers the unfinished runs of
every listed project. `runner.lock` (runner.md §6) still keeps one
conductor per run, also across two `tako serve` processes. In memory, the
server keys runners by project and run id: two projects may hold the same
run id. `/api/runs…` stays an alias for the first project until `web/` has
moved to the new paths, then it goes.

### 9.2 Templates and agents (E15)

What the new-run panel needs: the templates the project can start, in
lookup order (its `.tako/`, `~/.tako/`, shipped; first of a name wins, as
`tako templates`), and the agents an `agent` parameter can name.

```json
GET /api/projects/-Users-you-dev-Tako/templates
200 {"templates": [
  {"name": "solo", "source": "shipped", "purpose": "one stage of plain Claude Code, no pipeline.",
   "parameters": [{"name": "task", "kind": "text", "default": null},
                  {"name": "context", "kind": "text", "default": ""}],
   "optional": [], "task": "task", "context": "context"},
  {"name": "bugfix", "source": "shipped", "purpose": "a bug from a ticket. ...",
   "parameters": [{"name": "ticket", "kind": "text", "default": null},
                  {"name": "context", "kind": "text", "default": ""},
                  {"name": "builder", "kind": "agent", "default": null},
                  {"name": "tester", "kind": "agent", "default": "qa-engineer"}],
   "optional": [{"name": "explain", "interactive": true}], "task": "ticket", "context": "context"}
 ],
 "agents": ["claude", "backend-engineer", "qa-engineer", "react-engineer"]}
```

| Field | Rule |
|---|---|
| `task` | The first parameter of kind `text` without a default; `null` if none. The UI's "Task" box, required |
| `context` | `"context"` if the template has a `text` parameter of that name, else `null`. The UI's "More information" box |
| other parameters | One field each: `agent` is a dropdown of `agents`, `text` one line; defaults preselected |
| `agents` | `claude` (built in, plain Claude Code, ADR-009), then the names of `.claude/agents/*.md` in the project and in `~`, sorted, once each |
| `optional` | `[{"name", "interactive"}]`. Checkboxes; switched-off ones go to E11 `skipped`. `interactive: true` ones start switched off, as in the Start panel today |
| `source` | `repository`, `home` or `shipped` (where the template file was found) |
| `tree` | `main` if the pipeline is one interactive stage and nothing else (it runs in the main tree, ADR-012), or has no blocks (E11 refuses it, section 13.6; no worktree is ever made for it), else `worktree`. The UI uses it for the early busy line |

`?framework=NAME` filters the list to what that framework offers; without it,
the project's default framework (section 12.2).

### 9.3 Create and start a run (E11)

```json
POST /api/projects/-Users-you-dev-shop/runs
{"template": "bugfix",
 "parameters": {"ticket": "TKT-1234: reminder mail sent twice",
                "context": "Started after the scheduler change on 2026-11-20.\nLogs are attached to TKT-1234.",
                "builder": "backend-engineer"},
 "skipped": ["explain"]}
200 {"id": "2026-11-26-bugfix-tkt-1234-reminder-mail", "seq": 1}
400 {"error": "There is no template \"bugfx\" in shop."}
400 {"error": "The task \"ticket\" is empty."}
400 {"error": "Run has problems: line 4, start \"bugfix\": \"backend-enginer\" is no known agent — ..."}
404 {"error": "There is no project -Users-you-dev-shp."}
409 {"error": "Claude is working in shop's main tree (2026-11-26-solo-why-does-login-fail). Wait for its turn to end, or press Stop.",
     "run": "2026-11-26-solo-why-does-login-fail", "run_project": "-Users-you-dev-shop"}
```

`parameters` and `skipped` mean what they mean in E4; so do `conductor`, `model` and `effort` (section 34.4). `framework`
(optional, default: the project's) is section 12.4. `stages` (optional) is section 24.2. `attachments`
(optional, shape and limits as in section 10.2) are allowed for every
template and saved under the run's `attachments/` in step 4. A chat stage
that takes the `task` parameter gets them as blocks in its first message,
listed on its `block-started`. For every other template, their
absolute paths (`<project>/.tako/runs/<id>/attachments/…`, so a stage in a
worktree finds them) are appended to the `context` value as
`Attached files: …`, so agents read them with Read; the frozen `start`
shows them. In order, nothing written until step 4:

1. Check the body, the template (in E15's list), that it has blocks
   (`The template "NAME" has no blocks yet.`, section 13.6) and that the
   `task` parameter (E15) is given and not blank: `400`.
2. The run will work in the main tree (section 11.1) and a block of another
   run is working there: `409`. Two runs editing one working tree mix their
   diffs (the reason for R2). A run that gets a worktree skips this step.
3. Build `start TEMPLATE { … }` as E4 writes one (agents as names, texts
   quoted, `skip`), freeze it with the template (ADR-007), check it. Any
   problem: `400`, `Run has problems: ` and one message per line, as E4.
4. Write the folder in `.tako/tmp/<id>/`, rename it into `.tako/runs/<id>/`.
5. From here exactly E4: `run-started`, the `block-skipped`, the first block.

`id` is `<date>-<template>-<slug>`, the slug from the task text (lower-case,
other characters to `-`, at most 4 words), `-2`, `-3` on a clash. A crash
between steps 4 and 5 leaves a `ready` run, listed and startable by E4.
The UI then loads E2 and follows E3, as for any run.

### 9.4 Live text (E12)

While a stage works, its panel shows what Claude writes. E12 is a view of
`blocks/<id>.<exec>.stream.jsonl` (runner.md §2); events.jsonl alone still
decides every state. SSE, like E3:

```
id: 14
data: {"parts":[{"text":"The reminder is scheduled twice because the retry handler ..."}]}

id: 17
data: {"parts":[{"text":"I'll fix the job."},{"tool":"Edit"}]}
```

| Rule | |
|---|---|
| One message | Per stream line of `type` `assistant` that has `text` or `tool_use` content. `parts` in order: `{"text"}` as written, `{"tool", "about"}` the tool's name and one short line: `file_path` (Read, Edit, Write), `command` (Bash, first 120 characters), `pattern` (Grep, Glob), else no `about`. No tool results or thinking |
| `id` | The line's number in the stream file, from 1. Begin after Last-Event-ID, else `after`, else 0 |
| Granularity | One message per assistant message, as Claude Code writes them. A chat's process also writes partial messages: each `stream_event` with a `text_delta` is one `{"delta": "…"}` message. Deltas build a draft; the next `parts` message replaces the draft |
| `turn` | Chat executions only: the turn the line belongs to (section 10.1), from the `stream` field of the turn-starting events |
| End | When the exec is no longer running (its block's last event is not `block-started` or `block-continued` of that exec), or the run has ended (`run-finished`/`run-stopped`), and every line is sent. A reconnect with nothing new gets `204` |
| Continued session | Appends to the same file: on `block-continued` the UI opens E12 again with `after` = the last `id` |
| `404` | The run has no `block-started` for that block and exec, or the block is not a stage. A started stage without a file yet sends nothing until it appears |

## 10. Chat stages

Added 2026-11-26 ([ADR-011](decisions/ADR-011-chat-stage.md)). A chat is
a stage the user talks to turn by turn: an `interactive stage` (the shipped
`solo` is one), or a finished stage continued from its panel (E16). One
Claude Code process per open chat (runner.md §7). The log decides as
everywhere: every message, permission answer, Stop and Done is an event
first, then an action.

### 10.1 Events

One new type, `block-interrupted`. Everything else is an existing type with
new fields.

| Event | In a chat | Fields added |
|---|---|---|
| `block-started` | Turn 1 begins (an interactive stage) | `turn: 1`, `mode`, `stream: 0`, `attachments` (from E11, if any), `message` (the first message sent: for `solo` the task) |
| `block-continued` | A turn begins: reason `answer` (a message on a turn wait) or `chat` (E16). Also after a tool answer: reason `allow`, `always`, `deny` | `turn`, `mode`, `tree` (git tree before the turn), `stream` (lines already in the stream file), `attachments`; `message` is the user's text |
| `block-waiting` reason `turn` | Claude's turn ended: your turn | `turn`, `cost` (this turn), `duration`, `tree` (after the turn), `choices`, `verdicts` (only if the pipeline tests the block); `text` only after a failure or a restart |
| `block-waiting` reason `tool` | Claude asks to use a tool | `request` (Claude's request id), `tool`, `input` (any string over 8 KB cut, with `…`), `text` (Claude's description; for `ExitPlanMode` the plan), `choices`, `tool_use_id` (the `tool_use` line the request belongs to) |
| `human-answered` | The user answered | `attachments`, `mode`, `verdict` (on `accept`), `answers` (on a question, section 10.7) |
| `block-interrupted` (new) | The user pressed Stop. The block is `running` again, also when it was on a `tool` wait | none |
| `block-failed` | A turn ended without a result | as today; a turn wait follows, never an automatic retry |
| `block-finished` | Done | as today; `verdict` is the user's choice; `cost` only if spent since the last turn |

- **Turns.** Turn 1 is the stage's first message (for a stage continued by
  E16: its original work). Each `block-continued` with reason `answer` or
  `chat` begins the next turn.
- **Mode** of the chat: the `mode` of its last `block-started` or
  `block-continued`. `manual` (Claude Code 2.1.332's name for the default:
  edits and commands ask), `acceptEdits`, or `plan`. The header switch
  takes effect with the next E5 or E16 that carries `mode`; there is no
  mode change between two answers.
- **Allow always** rules of a chat: its `always` answers, as tool name plus,
  for `Bash`, the exact command. Kept in the log only; never written to
  `.claude/settings*.json`.
- **Never in the log:** file bytes. Attachments are files, events name them.
- **A working turn holds the working tree**, not an open chat. A turn works
  from its `block-started` or `block-continued` until its `block-waiting`
  (`turn`); a `tool` wait is still working. A chat on "your turn" holds
  nothing: other runs and chats in its tree may start and work. The tree
  is the run's own (section 11.1): a `solo` chat holds the main tree, a
  chat stage of a pipeline run holds only that run's worktree.
- **Subagents stay inside the turn.** Every chat process starts with
  `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` in its environment. Without it,
  Claude Code 2.1.332 runs subagents in the background: the turn's
  `result` comes before their permission requests, which then sit unread,
  and the idle close can kill them (runner.md V18). With it they run in
  the turn, still in parallel, and the turn ends at one `result`.
  Unattended stages get the same variable: without it `-p` waits for the
  subagents and writes three `result` lines, only the first with
  `structured_output`, so a stage with verdicts failed `missing-verdict`
  and paid two extra calls (measured, framework-ready-probe round 2).
- **Idle.** After 30 minutes on "your turn" Tako ends the process quietly.
  No event: the turn wait stays as it is. The next message resumes with
  `--resume <session>` without asking. The same after a Tako restart. A
  `tool` wait is never ended for being idle.

### 10.2 Attachments

Sent as `attachments: [{"name", "type", "data"}]`, `data` base64, in E5,
E11 and E16. The server saves each to
`.tako/runs/<id>/attachments/<n>-<name>` (`n` counts up per run; other
characters than letters, digits, `.`, `-`, `_` become `-`) before it writes
the event that names them: `human-answered` (E5), `block-continued` (E16),
and for E11 the `attachments` of the chat stage's `block-started`. Every
attachment is named by an event; a file no event names is not part of the run.

| Type | Limit | Sent to Claude as |
|---|---|---|
| `image/png`, `image/jpeg`, `image/gif`, `image/webp` | 5 MiB | an `image` block |
| `application/pdf` | 10 MiB | a `document` block |
| anything else | 10 MiB | its absolute path, in a line under the text; Claude reads it |

At most 10 per message. Over a limit or a bad type: `400`. Body over 32 MiB: `413`. Limits are in MiB (1024 × 1024 bytes).

### 10.3 E5 in a chat

| On a wait with reason | `choice` | Body fields | Runner then |
|---|---|---|---|
| `turn` | `answer` | `text` (required unless `attachments`), `attachments`, `mode` | `block-continued`, sends the message |
| `turn` | `accept` (Done) | `verdict`, required when the wait has `verdicts` | Ends the process, writes output and diff, `block-finished` |
| `tool` | `allow`, `always` | `mode` (optional) | `block-continued`, answers allow |
| `tool` | `deny` | `text` (optional: what Claude should do instead) | `block-continued`, answers deny with `text`, else "The user denied this in Tako." |
| `tool`, `AskUserQuestion` | `allow` | `answers` (required, section 10.7) | `block-continued`, answers allow with the input plus `answers` |

On an `ExitPlanMode` wait the UI shows `allow` as "Approve plan" and `deny`
as "Keep planning". After an approval the mode becomes `manual`, or the
answer's `mode`.

| Status | When |
|---|---|
| `409` | The wait is not open (answered, or the block has a later event) |
| `409` | `answer`: another block in the same tree is working (this run or another); the body carries `run`, as E11 |
| `409` | Any answer that would start or continue another block while a chat turn in the same tree is working: "Wait for Claude's turn in work to end, or press Stop." A chat on "your turn" blocks no answer, in its own run or another |
| `409` | E4, E11 of a main-tree run: a chat turn in the main tree is working, also on a `tool` wait (its run counts as `running` for the rule of section 9.3) |

"The same tree" is section 11.2: a worktree belongs to one run, so only the
main tree is ever shared between runs.
| `400` | `verdict` missing or not in `verdicts`, or given when the wait has no `verdicts`; `mode` unknown; `attachments` with another choice than `answer`; `answers` missing or sent on another wait (a question left out is allowed, 10.7) |

**A lost conversation.** If `--resume` finds no conversation for the
chat's session, the turn starts a fresh session with the same id
(runner.md §5). Its `block-waiting` (`turn`) then carries `fresh: true` and
the `text` "Claude lost the earlier conversation; it starts fresh from here."
Before that, at the moment of the fresh start, the log gets a second
`block-continued` with `reason: "session-lost"`, `resumed: false` and a
`detail`. The fresh session receives a recap of under 4,000 characters:
the first message plus the last reply.

### 10.4 E16 continue as a chat, E17 interrupt

E16 continues the block's last execution. Body: `text`, `attachments`,
`mode` (default `manual`). Writes `block-continued` with reason `chat`,
then resumes the session with the message.

```json
POST /api/runs/bugfix-tkt-1234/blocks/fix/chat
     {"text": "Also rename sendTwice to sendOnce.", "mode": "acceptEdits"}
200  {"seq": 31}
409  {"error": "Block fix is not done; it can be continued as a chat once it has finished."}
```

`409` unless all hold: the block is a stage and `done`; its execution has a
session (not imported); the run is `waiting` or `finished`; no block in the
run's tree is working (a chat on "your turn" does not count); a run with a
worktree has not been discarded ("The worktree of this run is gone: it was
discarded."). A merged run is continued in a new round (§42.7, since 2026-12-03). The chat resumes with cwd = the run's tree.

E17 body `{}`. Writes `block-interrupted`, denies an open tool wait, then
sends Claude's interrupt. The turn ends with its `block-waiting`.

```json
POST /api/runs/2026-11-26-solo-login-error/blocks/work/interrupt  {}
200  {"seq": 12}
409  {"error": "Claude is not working in work."}
```

`409` unless the block is a chat whose last event is `block-started`,
`block-continued`, or a `block-waiting` with reason `tool`.

**The diff per turn.** `GET …/blocks/{block}/{exec}/diff?turn=N` (E10)
returns `blocks/<id>.<exec>.turn-N.diff`: the tree in the turn's
`block-continued` (or `block-started`) against the tree at its end. Written
before the turn's `block-waiting`. `404` when that turn has none (yet).
Without `turn`, E10 is the whole execution, written at Done.
Turns never overlap another working block in their tree (section 10.1), so
a turn's diff is that turn's work alone. Files another run (or a merge,
E21) changed in the main tree between two turns fall into neither turn's
diff: the next turn starts from the tree at its start. The execution's
diff (E10 without `turn`) does include them.

### 10.5 One turn, worked example

A `solo` chat. Turn 1 began from E11 with a screenshot; the user now asks for
a fix, switches to `acceptEdits`, and Claude asks to run the tests.

```json
POST /api/projects/-Users-you-dev-shop/runs
{"template": "solo", "parameters": {"task": "Why does login fail? See the screenshot."},
 "attachments": [{"name": "login error.png", "type": "image/png", "data": "iVBORw0KGgo…"}]}
200 {"id": "2026-11-26-solo-why-does-login-fail", "seq": 1}

POST /api/runs/2026-11-26-solo-why-does-login-fail/answer
{"waiting": 3, "choice": "answer", "text": "Fix it and run the tests.", "mode": "acceptEdits"}
200 {"seq": 4}

POST …/answer {"waiting": 6, "choice": "always"}
200 {"seq": 7}

GET  …/blocks/work/1/diff?turn=2
200  diff --git a/src/auth/session.ts b/src/auth/session.ts …

POST …/answer {"waiting": 9, "choice": "accept"}
200 {"seq": 10}
```

`events.jsonl`:

```json
{"seq":1,"time":"2026-11-26T11:02:00+01:00","type":"run-started","pipeline":"solo","conductor":"tako","parameters":{"task":"Why does login fail? See the screenshot.","context":""}}
{"seq":2,"time":"2026-11-26T11:02:01+01:00","type":"block-started","block":"work","exec":1,"performer":"claude","session":"3f2a9c1e-…","round":1,"tree":"a1b2c3…","turn":1,"mode":"manual","stream":0,"attachments":["1-login-error.png"]}
{"seq":3,"time":"2026-11-26T11:02:19+01:00","type":"block-waiting","block":"work","exec":1,"reason":"turn","turn":1,"cost":0.042,"duration":18,"tree":"a1b2c3…","choices":["answer","accept"]}
{"seq":4,"time":"2026-11-26T11:03:40+01:00","type":"human-answered","block":"work","exec":1,"waiting":3,"choice":"answer","text":"Fix it and run the tests.","mode":"acceptEdits"}
{"seq":5,"time":"2026-11-26T11:03:40+01:00","type":"block-continued","block":"work","exec":1,"reason":"answer","message":"Fix it and run the tests.","turn":2,"mode":"acceptEdits","tree":"a1b2c3…","stream":41}
{"seq":6,"time":"2026-11-26T11:04:05+01:00","type":"block-waiting","block":"work","exec":1,"reason":"tool","request":"07ce1700-…","tool":"Bash","input":{"command":"npm test -- login","description":"Run the login tests"},"text":"Run the login tests","choices":["allow","always","deny"]}
{"seq":7,"time":"2026-11-26T11:04:09+01:00","type":"human-answered","block":"work","exec":1,"waiting":6,"choice":"always"}
{"seq":8,"time":"2026-11-26T11:04:09+01:00","type":"block-continued","block":"work","exec":1,"reason":"always"}
{"seq":9,"time":"2026-11-26T11:04:50+01:00","type":"block-waiting","block":"work","exec":1,"reason":"turn","turn":2,"cost":0.118,"duration":70,"tree":"d4e5f6…","choices":["answer","accept"]}
{"seq":10,"time":"2026-11-26T11:05:30+01:00","type":"human-answered","block":"work","exec":1,"waiting":9,"choice":"accept"}
{"seq":11,"time":"2026-11-26T11:05:31+01:00","type":"block-finished","block":"work","exec":1,"duration":210,"files":["src/auth/session.ts"]}
{"seq":12,"time":"2026-11-26T11:05:31+01:00","type":"run-finished","duration":211,"cost":0.16}
```

What Tako and Claude exchange on stdin and stdout between seq 5 and 9:

```json
→ {"type":"user","message":{"role":"user","content":[{"type":"text","text":"Fix it and run the tests."}]}}
← {"type":"control_request","request_id":"07ce1700-…","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"npm test -- login",…},…}}
→ {"type":"control_response","response":{"subtype":"success","request_id":"07ce1700-…","response":{"behavior":"allow"}}}
← {"type":"result","subtype":"success","total_cost_usd":0.16,…}
```

Before seq 5 the mode changed from `manual` to `acceptEdits` (runner.md §7).
The `Edit` of `session.ts` did not ask: `acceptEdits`. A second
`npm test -- login` in this chat would be allowed without a wait.

### 10.6 What the UI shows

| Fold | Canvas card | Chat view |
|---|---|---|
| `running` | "Claude is working" | Draft from `delta`s, tool lines from `parts`, Stop |
| `waiting`, reason `tool` | "Claude asks: Bash" | Inline Allow / Always / Deny (plan: Approve plan / Keep planning), Stop |
| `waiting`, reason `turn` | "Your turn" | Input with paste/drop, mode switch, Done (with verdict buttons when `verdicts`), the turn's diff and cost |
| `waiting`, reason `tool`, `AskUserQuestion` | "Claude asks you" | The questions, section 10.7 |

After `/compact`, Claude Code repeats earlier command outputs as
`assistant` lines (probe); the chat view shows each text once.

The user's messages come from `human-answered` and `block-continued`
(`message`, `attachments`); Claude's from E12, grouped by `turn`.
Attachments show as thumbnails from E18 (`404` if missing). E18 serves a file
as an image only when its first bytes are PNG, JPEG, GIF or WebP, else as
`application/octet-stream` with `Content-Disposition: attachment` (a download);
every answer has `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`
([ADR-049](decisions/ADR-049-serve-user-files-safely.md); E9, E10, E19 and E47 send both headers too). Slash commands (`/compact`, `/build-prompt …`) are sent as typed;
verified for custom commands, skills, `/cost`, `/model`, `/mcp` and
`/compact` (runner.md V12).

**Subagents** a chat or stage fires (the `Agent` tool) appear as cards in
the chat view and the stage panel, and as small child cards under their
stage on the canvas, all from E12: section 25 (accepted 2026-11-29).

### 10.7 Questions (`AskUserQuestion`)

Claude asks with the tool `AskUserQuestion`; it arrives as a `tool` wait
like any other (`tool: "AskUserQuestion"`, the questions in `input`), in
every mode, and never under "Always". Its `choices` are `["allow",
"deny"]`. A plain allow tells Claude "The user did not answer the
questions", so E5 `allow` must carry `answers`: each question's text to
the chosen label (runner.md V19). Deny works as for any tool.

```json
{"seq":14,"type":"block-waiting","block":"work","exec":1,"reason":"tool","request":"5d1e…","tool":"AskUserQuestion",
 "input":{"questions":[{"question":"Which agent set should I write?","header":"Agents","multiSelect":false,
   "options":[{"label":"Full set","description":"Eight agents, one per lane"},{"label":"Minimal","description":"Builder and QA"}]}]},
 "text":"Which agent set should I write?","choices":["allow","deny"]}

POST …/answer {"waiting": 14, "choice": "allow", "answers": {"Which agent set should I write?": "Full set"}}
200 {"seq": 15}
```

| Rule | |
|---|---|
| Value | The option's `label`. With `multiSelect`: the chosen labels joined by `, `, or an array of labels when any chosen label itself contains `, `. "Other": the typed text as is. A question left out is allowed. (Measured, V19, framework-ready-probe round 2.) |
| Log | `human-answered` carries `answers` as sent |
| UI | Per question: `header`, the question, its options with their `description` (radio, or checkboxes when `multiSelect`), and an "Other" text field. One Send for all questions; Deny with an optional text |

## 11. Worktrees

Added 2026-11-26 ([ADR-012](decisions/ADR-012-worktree-per-run.md)). A
pipeline run works in its own git worktree, so two pipeline runs and a chat
can edit one project at once. The git commands are in runner.md §12.

### 11.1 Which run works in which tree

| Run | Works in |
|---|---|
| A pipeline that is one `interactive stage` and nothing else (`solo`, "Just Claude") | The main tree, next to the user's IDE |
| Every other run Tako starts (E4, E11, `tako run`) | `~/.tako/worktrees/<project-id>/<run-id>` (`<project-id>` as in E13), on branch `tako/<run-id>`. Outside the project, so IDE search, `tsc`, jest and the like never see it |
| An imported run; a run with no `worktree-created` (started before 2026-11-26) | The main tree |

The run folder stays at `<project>/.tako/runs/<id>/`. Every process of the
run (stage, chat, `run` command, resume, E16) starts with cwd = its tree.
`tako run` works the same way and leaves the result on `tako/<run-id>`;
merging it is done in the UI (or by hand: `git cherry-pick tako/<run-id>`).

### 11.2 One working turn per working tree

Replaces "one editing run per project" (ADR-009). A tree is held while a
block in it works: a stage or `run` block `running`, a chat turn working or
on a `tool` wait (section 10.1). A worktree belongs to one run, so only the
main tree is ever shared between runs.

| Call | `409` when |
|---|---|
| E4, E11, worktree run | Never for a busy tree: its tree is new |
| E4, E11, main-tree run | A block of another run works in the main tree |
| E5, E16 | The answer would start or continue a block while another block works in the same tree (section 10.3) |
| E21 merge | A block of any run works in the main tree |

The body carries `run`, the id of the working run, as today, and
`run_project`, the E13 id of the project that run belongs to (2026-11-28):
under §19.5 it may be another project's chat holding this tree.

### 11.3 Events and the fold

Six new run events. Each is written before the git action it names, except
`worktree-removed` and `worktree-failed`, which report a finished action.

| Type | Written | Fields |
|---|---|---|
| `worktree-created` | After `run-started` and its `block-skipped`, before `git worktree add` | `path` (absolute), `branch`, `base` (the snapshot commit: the user's tree at start, uncommitted and untracked work included), `head` (the commit `base` sits on; `null` on an unborn branch), `setup` (planned: `[{"path", "how": "copy" \| "clone" \| "link"}]`); `setup_notes` (texts, only when something was left out, e.g. `"node_modules not cloned: other volume"`) |
| `worktree-committed` | When no process of the run can change the tree any more: before `run-finished`; after `run-stopped`, once its processes are gone. Again in E21 when the user edited the worktree by hand since. Before the branch moves | `commit` (the end), `files` (changed base → end, renames as two names); `reason: "hand edits"` on the commit E21 makes, absent otherwise |
| `worktree-merged` | E21, before the user's branch moves | `into` (their branch), `onto` (its commit before), `commit` (the new commit on it) |
| `worktree-discarded` | E22, before anything is removed | none |
| `worktree-removed` | After the folder and the branch are gone | none |
| `worktree-failed` | A merge or a removal failed after its event | `step`: `merge`, `remove`; `detail`: git's message |

A failed setup has no event: the block that needs the tree fails with
`cannot-start` (runner.md §12) and waits with reason `failure`; `retry`
makes the tree again.

**The fold** (E1, E2 `worktree`; `null` without `worktree-created`):

```json
{"path": "/Users/you/.tako/worktrees/-Users-you-dev-shop/2026-11-26-quick-fix-readme-typo",
 "branch": "tako/2026-11-26-quick-fix-readme-typo",
 "base": "5e0c41d…", "end": "a7f93b2…", "files": ["README.md"],
 "state": "committed", "removed": false, "failed": null}
```

| Field | Rule |
|---|---|
| `state` | `open` while the run is not `finished` or `stopped`, or has no `worktree-committed` since its last block event (E16 opens it again). Else by the last worktree event: `committed`, `merged`, `discarded`. A `worktree-failed` with `step` `merge` puts it back to `committed` |
| `end`, `files` | From the last `worktree-committed`; `null` and `[]` before |
| `removed` | `true` after `worktree-removed` |
| `failed` | The last `worktree-failed` (`{step, detail}`) unless a `worktree-merged` or `worktree-discarded` follows it; else `null` |

### 11.4 Result: E19 diff, E20 check, E21 merge, E22 discard

**E19** `GET /api/runs/{id}/diff`: the file `<run>/result.diff`, `git diff
-M <base> <end>`, written before each `worktree-committed`. Kept after
merge and discard. `text/plain; charset=utf-8`.

```
GET /api/runs/2026-11-26-quick-fix-readme-typo/diff
200  diff --git a/README.md b/README.md …
404  {"error": "Run 2026-11-26-quick-fix-readme-typo has no result yet."}
```

`404` for a run without a worktree or before its first `worktree-committed`.

**E20** `GET /api/runs/{id}/merge`: whether E21 would merge now. Computed
from git on every call, never stored, never in the log (like E13's list).
The UI calls it when the result panel opens and when the window gets focus
again.

```json
200 {"into": "main", "busy_git": null, "conflicts": [], "dirty": [], "run": null, "applied": false, "can": true}
200 {"into": "main", "busy_git": null, "conflicts": ["README.md"], "dirty": [], "run": null, "applied": false, "can": false}
200 {"into": "main", "busy_git": null, "conflicts": [], "dirty": ["README.md"], "run": null, "applied": false, "can": false}
200 {"into": null, "busy_git": "rebase", "conflicts": [], "dirty": [], "run": null, "applied": false, "can": false}
409 {"error": "The result of 2026-11-26-quick-fix-readme-typo is not committed yet: the run is running."}
```

| Field | Rule |
|---|---|
| `into` | The branch checked out in the main tree; `null` on a detached or unborn HEAD |
| `busy_git` | The git operation the main tree is in the middle of: `merge`, `rebase`, `cherry-pick`, `revert`, `bisect` (from `MERGE_HEAD`, `rebase-merge/` or `rebase-apply/`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_LOG`); else `null`. Set: `can` is false, and E21 answers 409 "Your main tree is in the middle of a git <op>. Finish or abort it, then merge again." with `busy_git` in the body |
| `conflicts` | Files `git merge-tree --write-tree --name-only --merge-base=<base> HEAD <end>` names (exit 1) |
| `dirty` | Files of `files` that are modified, staged, or untracked in the main tree |
| `run` | A run whose block works in the main tree, else `null` |
| `run_project` | The E13 id of the project `run` belongs to (its own, or another project's chat holding this tree, §19.5), else `null` |
| `applied` | The merged tree equals `HEAD`'s tree: the change is already there (the user merged it themselves). Judged with the hand edits: if they are not in their branch, it is not applied |
| `hand_edits` | Only when the user changed the worktree after its end commit: the files of `git -C <worktree> status --porcelain` (linked paths excluded). Every field above is then judged against the end E21 would commit from them (the same helper; nothing is written), so E20 and E21 always agree |
| `can` | `into` set, `busy_git` null, `conflicts`, `dirty` empty, `run` null, `applied` false |

`409` unless `worktree.state` is `committed`.

**E21** `POST /api/runs/{id}/merge`, body `{}`. Applies only the run's own
change (base → end) to the user's current branch as one commit. Their other
uncommitted files, staged or not, stay as they are.

```json
200 {"seq": 9}
409 {"error": "These files have uncommitted changes in your tree, and the run changed them too: README.md. Commit or stash them, then merge again.",
     "dirty": ["README.md"]}
409 {"error": "The run's change conflicts with main in: README.md. Merge it yourself: git cherry-pick tako/2026-11-26-quick-fix-readme-typo, then press Clean up.",
     "conflicts": ["README.md"]}
```

**Hand edits first.** If `git -C <worktree> status --porcelain` is not
empty (the user edited the worktree after the end commit), E21 first commits
those changes as a new end on `base`: `result.diff`, then
`worktree-committed` with `reason: "hand edits"`, then the branch moves
(runner.md §12). The checks below run first against a candidate end that
includes those edits; only if they all pass is the new end committed, so
a refused merge writes nothing and the `409` names the reason as usual.
Once the new end is committed, any later failure ends in `worktree-failed`.

`409` unless E20 says `can`, with the same reasons: `dirty` and
`conflicts` in the body as shown; `run` and `run_project` when the main tree is busy;
`busy_git` when git is mid-operation there; a detached HEAD; `applied` ("The change is already in main. Press Clean up.").
Then: `worktree-merged`, the merge, the clean-up, `worktree-removed`. If
git refuses after the event (the user saved a run file in between), the
runner writes `worktree-failed` (`step: merge`) and nothing has changed.

**E22** `POST /api/runs/{id}/discard`, body `{}` or `{"force": true}`.
The UI's Discard and Clean up both send it. Writes `worktree-discarded`,
removes the worktree and deletes the branch, writes `worktree-removed`.
The end commit stays in the log; until git's garbage collection,
`git branch tako/<id> <end>` brings it back. Hand edits in the worktree
that were never committed are lost, hence the check below.

```json
200 {"seq": 9}
409 {"error": "You changed files in the worktree after the run ended: README.md, notes.txt. They are lost if you discard. Merge to keep them, or discard anyway.",
     "dirty_worktree": ["README.md", "notes.txt"]}
409 {"error": "Run 2026-11-26-quick-fix-readme-typo is still running. Stop it first."}
```

`409` unless the run is `finished` or `stopped` and `worktree.state` is
`committed`. `409` with `dirty_worktree` (the files of
`git -C <worktree> status --porcelain`) when that list is not empty and
the body lacks `force: true`. Nothing is written in either case.

**What the UI shows** at a finished or stopped run with a worktree: the
files and E19's diff; "Merge into <into>" only when E20 says `can`;
otherwise the reason (conflicting files with the `cherry-pick` line, dirty
files, the busy run). "Discard" always, with a confirmation; "Clean up"
instead when E20 says `applied`. After E21 or E22 the result panel shows
"Merged into main" or "Discarded"; after E22, E16 is off; after E21, E16
starts a new round (§42.7).

| E20 says | "Ask Claude to merge it" starts Just Claude (E11, `solo`) in the main folder with the task |
|---|---|
| `conflicts` | "Cherry-pick tako/<id> onto <into> and resolve the conflicts in <files>. Never use git merge on that branch: it holds a snapshot of my uncommitted work. Show me the result before committing." |
| `dirty` | "Commit or set aside my uncommitted changes in <files>, then cherry-pick tako/<id> onto <into>. Never use git merge on that branch: it holds a snapshot of my uncommitted work. Ask me before committing." |

The chat then opens. E11's `409` (the main folder is busy) shows as for
any new run.

**E22's `409` with `dirty_worktree`:** the UI asks again, listing the
files ("These edits in the worktree are lost: …"), and on yes sends
`{"force": true}`. The same for Clean up.

### 11.5 Disk

E13 carries `worktrees`, a folder count. No size: `du` over `node_modules`
is slow, and on APFS it counts cloned blocks that use no space.

### 11.6 Worked example

A `quick` run in `shop`, merged into `main`.

```json
{"seq":1,"time":"2026-11-26T14:00:02+01:00","type":"run-started","pipeline":"quick","parameters":{"task":"Fix the typo in the install section of README.md.","context":"","builder":"claude","verify":"make verify"},"skipped":[],"conductor":"tako"}
{"seq":2,"time":"2026-11-26T14:00:02+01:00","type":"worktree-created","path":"/Users/you/.tako/worktrees/-Users-you-dev-shop/2026-11-26-quick-fix-the-typo-in","branch":"tako/2026-11-26-quick-fix-the-typo-in","base":"5e0c41d9…","head":"c2a8e710…","setup":[{"path":".claude","how":"copy"},{"path":"node_modules","how":"clone"}]}
{"seq":3,"time":"2026-11-26T14:00:09+01:00","type":"block-started","block":"build","exec":1,"performer":"claude","session":"9b0d…","round":1,"tree":"77e1…"}
{"seq":4,"time":"2026-11-26T14:01:40+01:00","type":"block-finished","block":"build","exec":1,"cost":0.21,"duration":91,"files":["README.md"]}
{"seq":5,"time":"2026-11-26T14:01:40+01:00","type":"block-started","block":"check","exec":1}
{"seq":6,"time":"2026-11-26T14:02:21+01:00","type":"block-finished","block":"check","exec":1,"verdict":"ok","duration":41,"files":[]}
{"seq":7,"time":"2026-11-26T14:02:21+01:00","type":"worktree-committed","commit":"a7f93b2e…","files":["README.md"]}
{"seq":8,"time":"2026-11-26T14:02:21+01:00","type":"run-finished","duration":139,"cost":0.21}
{"seq":9,"time":"2026-11-26T14:20:05+01:00","type":"worktree-merged","into":"main","onto":"d41f0c3a…","commit":"0b6e95d1…"}
{"seq":10,"time":"2026-11-26T14:20:06+01:00","type":"worktree-removed"}
```

The user had an uncommitted change to `src/app.ts` at seq 1 and still has it
after seq 10: it was in `base`, so it is not part of base → end, and the
merge did not touch it.

## 12. Frameworks

Added 2026-11-26 ([ADR-013](decisions/ADR-013-frameworks.md)). A
framework decides what of the user's own setup a run's Claude processes see:
an extra system prompt, their `~/.claude/CLAUDE.md`, their skills, Claude's
auto memory, and which templates New run offers. It is picked per run and
frozen at start. It is not part of the language: no `.tako` text names it.

### 12.1 A framework

A folder with a `framework.json` and, optionally, its own files.

| Where | Rule |
|---|---|
| `resources/frameworks/<name>/framework.json` | Shipped: `default`, `pipelines`, `full` |
| `~/.tako/frameworks/<name>/framework.json` | The user's. Same name as a shipped one: theirs wins |
| `<name>` | Lower-case letters, digits, `-`. `legacy` is reserved (12.3): a folder of that name gets a `problem` |

All five fields are required; anything missing or of the wrong kind is a
`problem` (E24).

| Field | Kind | Means |
|---|---|---|
| `prompt` | path or `null` | A markdown file appended to the system prompt. Absolute, `~/…`, or relative to the framework's folder. Read as it is, no copy is kept outside runs: it may point straight at a notes folder or at `~/.claude/CLAUDE.md`. Tako reads that one file; links and `@imports` inside it are not followed |
| `user_claude_md` | bool | `false`: `~/.claude/CLAUDE.md` is excluded. `true`: not excluded, so it loads where Claude Code finds it by walking up, which is every repository under the home folder and none outside it (ADR-006 correction) |
| `user_skills` | bool | Tako's plugin with `~/.claude/skills` loads (ADR-006, route A) |
| `auto_memory` | bool | Claude's per-repository `MEMORY.md` in `~/.claude/projects/` loads |
| `templates` | `all`, `shipped`, `none-but-solo` | What E15 lists and E11 accepts, by name after the usual lookup: everything; only names Tako ships (a repository's own `bugfix` still replaces the shipped one); only `solo` |

| Shipped | `prompt` | `user_claude_md` | `user_skills` | `auto_memory` | `templates` |
|---|---|---|---|---|---|
| `default` | `null` | `false` | `false` | `false` | `none-but-solo` |
| `pipelines` | `null` | `false` | `true` | `true` | `all` |
| `full` | `"~/.claude/CLAUDE.md"` | `false` (so it is not loaded twice) | `true` | `true` | `all` |
| `legacy` (built in, no file, never listed or selectable) | `null` | `true` | `true` | `true` | `all` |

Example of a user's own, `~/.tako/frameworks/team/framework.json`:

```json
{"prompt": "~/notes/system-prompt/Primer.md",
 "user_claude_md": false, "user_skills": true, "auto_memory": true, "templates": "all"}
```

### 12.2 Listing and choosing: E24, E13, E23

**E24** `GET /api/frameworks`. Order: `default`, `pipelines`, `full`, then
the others by name. Read from the files on every call. `prompt` is the
resolved absolute path.

```json
GET /api/frameworks
200 {"frameworks": [
  {"name": "default", "source": "shipped", "prompt": null, "user_claude_md": false,
   "user_skills": false, "auto_memory": false, "templates": "none-but-solo", "problem": null},
  {"name": "full", "source": "shipped", "prompt": "/Users/you/.claude/CLAUDE.md", "user_claude_md": false,
   "user_skills": true, "auto_memory": true, "templates": "all", "problem": null},
  {"name": "team", "source": "home", "prompt": "/Users/you/notes/system-prompt/Primer.md",
   "user_claude_md": false, "user_skills": true, "auto_memory": true, "templates": "all", "problem": null}
]}
```

`source`: `shipped` or `home`. `problem`: why it cannot be used now (bad
`framework.json`, prompt file missing or not a file), else `null`; e.g.
`"The prompt file /Users/you/…/Primer.md is missing."`. A
framework with a problem is listed, but E11, E4 and E23 refuse it. When
`framework.json` itself is missing or invalid, `prompt`, the three flags
and `templates` are `null`; they are set whenever `problem` is `null`.

**E13** gains `framework` per project: the name stored for it in
`~/.tako/projects.json`, else `"full"` (maintainer, 2026-11-26: the user's format
already applies everywhere, so an unset project keeps it). If `full` has a
`problem` (no `~/.claude/CLAUDE.md`), an unset project gets `"pipelines"`
instead (maintainer, amended 2026-11-27; was `"default"`), so a fresh install
starts without a refusal and sees the pipelines at once. A stored name that no longer
exists is still shown; E11 without `framework` then answers `400`.

**E23** `POST /api/projects/{p}/framework` sets the project's default.

```json
POST /api/projects/-Users-you-dev-shop/framework  {"framework": "full"}
200 {"project": {"id": "-Users-you-dev-shop", "name": "shop", "path": "/Users/you/dev/shop",
                 "source": "claude", "used": "2026-11-24T17:03:11+01:00", "worktrees": 0, "framework": "full"}}
400 {"error": "There is no framework \"ful\"."}
```

`400` for an unknown name, `legacy`, or a framework with a `problem`.
Written to `~/.tako/projects.json` (temporary file, then rename), keyed by
the project's real path, next to the existing list; E14 keeps it:

```json
{"projects": ["/Users/you/dev/blog"],
 "frameworks": {"/Users/you/dev/shop": "full", "/Users/you/dev/Tako": "pipelines"}}
```

Changing the default never touches a started run.

### 12.3 Freezing a run's framework

At start, before `run-started` (E11 step 4, E4, `tako run`), Tako copies
the prompt file's text to `<run>/framework.md`. `run-started` then names
it, as events name attachments:

```json
"framework": {"name": "full", "prompt_source": "/Users/you/.claude/CLAUDE.md",
              "prompt_file": "framework.md", "hash": "sha256:9f2c…",
              "user_claude_md": false, "user_skills": true, "auto_memory": true}
```

| Field | Rule |
|---|---|
| `prompt_file` | `framework.md` in the run folder, or `null` with no prompt. `prompt_source` and `hash` are then `null` too |
| `prompt_source` | The live file it was copied from. For display only |
| `hash` | SHA-256 of `framework.md`. A record: two runs with the same hash had the same prompt |
| the three bools | As resolved at start. `templates` is not frozen: it only matters before start |
| absent | The run started before frameworks, or was imported: it runs as `legacy`, exactly as before |

**Every process of the run uses the frozen values**, never the live
framework: each stage, retry, `afresh`, `--resume`, E16 and recovery after
a restart. A chat keeps its framework for life. Tako passes the same
`--append-system-prompt-file` on resume and never `--system-prompt-snapshot
off`; Claude Code replays the system prompt the session started with
anyway (framework probe Q4). Flags: runner.md §7.

### 12.4 E11 and E4 take `framework`

`framework` is optional; absent means the project's default (E13). In E11
step 1, `400` when the framework is unknown, `legacy`, has a `problem`, or
does not offer the `template` (E15 with `?framework=`). E4 takes the same
field and the same checks, except the template check: a run file has
already chosen its pipeline. `tako run FILE` uses the project's default.

Worked example: a `bugfix` run in `shop` with `full`.

```json
GET /api/projects/-Users-you-dev-shop/templates?framework=default
200 {"templates": [{"name": "solo", …}], "agents": ["claude", …]}

POST /api/projects/-Users-you-dev-shop/runs
{"template": "bugfix", "framework": "full",
 "parameters": {"ticket": "TKT-1234: reminder mail sent twice", "builder": "backend-engineer"}}
200 {"id": "2026-11-26-bugfix-tkt-1234-reminder-mail", "seq": 1}
400 {"error": "Framework default does not offer the template bugfix."}
400 {"error": "Framework team cannot be used: The prompt file /Users/you/notes/system-prompt/Primer.md is missing."}
```

```json
{"seq":1,"time":"2026-11-26T15:10:02+01:00","type":"run-started","pipeline":"bugfix","parameters":{"ticket":"TKT-1234: reminder mail sent twice","context":"","builder":"backend-engineer","tester":"qa-engineer"},"skipped":[],"conductor":"tako","framework":{"name":"full","prompt_source":"/Users/you/.claude/CLAUDE.md","prompt_file":"framework.md","hash":"sha256:9f2c41d0…","user_claude_md":false,"user_skills":true,"auto_memory":true}}
{"seq":2,"time":"2026-11-26T15:10:02+01:00","type":"worktree-created","path":"/Users/you/.tako/worktrees/-Users-you-dev-shop/2026-11-26-bugfix-tkt-1234-reminder-mail","branch":"tako/2026-11-26-bugfix-tkt-1234-reminder-mail","base":"5e0c41d9…","head":"c2a8e710…","setup":[{"path":".claude","how":"copy"}]}
{"seq":3,"time":"2026-11-26T15:10:08+01:00","type":"block-started","block":"fix","exec":1,"performer":"backend-engineer","session":"9b0d…","round":1,"tree":"77e1…"}
```

The `fix` process (cwd the worktree) is started with, among its usual flags:

```
--setting-sources project,local --plugin-dir /Users/you/.tako/plugins/tako-user
--append-system-prompt-file /Users/you/dev/shop/.tako/runs/2026-11-26-bugfix-tkt-1234-reminder-mail/framework.md
--settings {"claudeMdExcludes":["/Users/you/.claude/CLAUDE.md"],"permissions":{"allow":["Read(//Users/you/dev/shop/.tako/runs/2026-11-26-bugfix-tkt-1234-reminder-mail/attachments/**)"]}}
```

### 12.5 What the UI shows

- **New run:** a Framework dropdown from E24, preset to the project's
  `framework`. Frameworks with a `problem` are disabled, the problem as
  their hint. Changing it reloads E15 with `?framework=`; a template no
  longer listed falls back to `solo`. When the choice differs from the
  project's default: "Make default for <project>" (E23).
- **A run's header:** the name from `run-started`'s `framework`; nothing
  when absent.

## 13. Building a pipeline

Added 2026-11-26 ([ADR-014](decisions/ADR-014-pipeline-builder.md),
accepted). The user drags agents onto the canvas, connects them and presses
Run. **The `.tako` file stays the only source.** The UI sends graph edits;
the server writes the text (one writer, next to the parser), checks it and
returns the new graph; the canvas draws that. Nothing else is stored: no
positions, no draft, no event log (a template is not a run). v1: stages,
gates and connections. Loops, parallel, `run`, `use`, parameters and task
texts stay text-only for now; a file that has them opens, draws and keeps
them. Section 16 adds a Text editor and block texts. Section 21 adds
moving and loops on the canvas.

Choices marked (accepted) were defaults the maintainer accepted on 2026-11-26.

### 13.1 Which file

| Rule | |
|---|---|
| Editable | A template whose file is in the project's `.tako/` (E15 `source: repository`). Only the named `pipeline` declaration changes; every other byte of the file stays |
| Home and shipped | Read-only. "Make it mine" is E26 with `from`: a copy in `.tako/`, which wins the lookup (section 9.2) (accepted) |
| New | E26 writes `.tako/<name>.tako`: a normal template, listed by E15, startable by E11, in git like any repository file |
| Not written | A file that does not parse (fix the text first), `.tako/agents.tako`, anything outside `.tako/` |

### 13.2 Endpoints

| # | Method and path | Does |
|---|---|---|
| E25 | `GET /api/projects/{p}/agents` | The agents with their details, for the sidebar |
| E26 | `POST /api/projects/{p}/templates` | Create a template, empty or as a copy |
| E27 | `GET /api/projects/{p}/templates/{name}` | One template: text, version, graph, problems |
| E28 | `POST /api/projects/{p}/templates/{name}/edit` | Apply graph edits; returns what E27 returns |

**E25** lists every agent the project can run, the same set as E15's
`agents` (which stays a name list for the New run dropdown): `claude`
first, then `.claude/agents/*.md` of the project and of `~`, sorted. On a
name in both, the project's file wins, as in Claude Code. Fields come from
the frontmatter (`name`, `description`, `tools`, `model`, `color`, read by
the existing frontmatter reader, no YAML library) and from Tako's contracts
(`task`, `verdicts`, syntax.md §5). `prompt` is the file's body, so a click
shows the details without a second call (accepted). `tools: null` means all
tools. A file Tako cannot read is listed with `problem` set.

```json
GET /api/projects/-Users-you-dev-Tako/agents
200 {"agents": [
  {"name": "claude", "source": "builtin", "file": null, "description": "Plain Claude Code, no agent file.",
   "tools": null, "model": null, "color": null, "task": "Work on the task as plain Claude Code, with no agent file.",
   "verdicts": [], "prompt": null, "problem": null},
  {"name": "backend-qa", "source": "repository", "file": ".claude/agents/backend-qa.md",
   "description": "QA for Tako's Raku backend — reviews a change …", "tools": ["Read", "Edit", "Write", "Bash", "Grep", "Glob"],
   "model": "opus", "color": "green", "task": null, "verdicts": [], "prompt": "## Identity\n…", "problem": null}
]}
```

`source`: `builtin`, `repository` or `home`. `file` is relative to the
project when inside it, else absolute.

**E26** creates `.tako/<name>.tako`. Body: `name` (required), `purpose`
(optional, one line), `from` (optional, a template name in E15's lookup).

- Without `from`: the canonical new file (syntax.md §9), parameters
  `task: text, context: text = ""` so New run's two boxes work (accepted).
- With `from`: the purpose comment and the `pipeline` declaration of that
  template, as written, the name replaced. Pipelines it `use`s are not
  copied; the lookup still finds them.
- `name` must be a name (syntax.md §2), not `agents`, and not a name E15
  already lists, except a copy of itself (`from` = `name`), which replaces
  a home or shipped template for this project (accepted).

```json
POST /api/projects/-Users-you-dev-Tako/templates
{"name": "review-fix", "purpose": "a builder, then QA on its diff, then you approve."}
200 {"name": "review-fix", "file": ".tako/review-fix.tako", "source": "repository", "editable": true,
     "version": "sha256:4b1e…", "text": "# review-fix: a builder, then QA on its diff, then you approve.\n\npipeline review-fix(task: text, context: text = \"\") {\n}\n",
     "graph": {"pipeline": "review-fix", "file": ".tako/review-fix.tako", "line": 3, "parameters": […], "blocks": []},
     "problems": []}
409 {"error": "There is already a template \"bugfix\" (shipped). Pick another name, or copy it with from: \"bugfix\"."}
```

`400` bad body or name; `404` unknown project or `from`; `409` name taken
or `.tako/<name>.tako` exists. Written to `.tako/tmp/`, then renamed.

**E27** reads any template in the lookup. `version` is `sha256:` of the
file's bytes, computed on every read. `graph` is section 4 (with `use`
children), `null` when the file does not parse; `problems` as E2, checked
as `tako check` checks a template. `editable` is `true` for `source:
repository` when the file parses.

```json
GET /api/projects/-Users-you-dev-Tako/templates/bugfix
200 {"name": "bugfix", "file": "/…/resources/templates/bugfix.tako", "source": "shipped", "editable": false,
     "version": "sha256:77d0…", "text": "# bugfix: …", "graph": {…}, "problems": []}
```

**E28** applies `ops` (section 13.3) in order, all or none, to the text
whose `version` the UI last saw, writes the file and answers like E27. No
Save button: every gesture is one call and saved at once (accepted). In
order, under the server's lock (one command at a time, as E11):

1. Read the file and hash it; not `version`: `409`.
2. Splice, parse, check.
3. Write `.tako/tmp/<name>.tako`.
4. Read and hash the file again; changed since step 1: `409`, the tmp file
   removed. Then rename. Only the rename itself (under 1 ms) is left open:
   editors take no lock.

```json
POST /api/projects/-Users-you-dev-Tako/templates/review-fix/edit
{"version": "sha256:4b1e…",
 "ops": [{"op": "add-stage", "name": "build", "agent": "raku-engineer", "inputs": ["task", "context"]},
         {"op": "add-stage", "name": "qa", "agent": "backend-qa", "inputs": ["build.diff", "task"]},
         {"op": "add-gate", "name": "approve", "inputs": ["build.diff", "qa"]}]}
200 {"name": "review-fix", "version": "sha256:c90a…", "editable": true,
     "text": "# review-fix: …\n\npipeline review-fix(task: text, context: text = \"\") {\n  stage build: raku-engineer <- task, context\n  stage qa: backend-qa <- build.diff, task\n  gate approve <- build.diff, qa\n}\n",
     "graph": {…}, "problems": [], …}
400 {"error": "Op 2: there is no block or parameter \"bild\".", "op": 2}
409 {"error": "The file changed on disk; your edit was not applied. The canvas now shows the file.",
     "version": "sha256:91ff…", "text": "…", "graph": {…}, "problems": […]}
```

| Code | When |
|---|---|
| `400` | Bad body, or an op is refused (13.3). `op` is its index from 1. Nothing written |
| `404` | Unknown project or template |
| `409` | `version` is not the file's: it changed on disk (the user's editor, a second tab). The body carries the file as it is now. Never overwritten silently |
| `409` | Not editable: home or shipped ("copy it first", E26 `from`), or the file does not parse ("fix the text first") |

**Problems never block a save, only a run** (accepted). An edit whose text
parses is written even if C1–C12 report problems (a `when` on a removed
block); the canvas shows them on the blocks, and E11 refuses to start
until they are gone. The writer never writes text that does not parse;
such an op is refused.

### 13.3 Graph edits (v1)

A reference is written as in the language, without `?`: `task`, `build`,
`build.diff`. The server adds `?` where C3 needs it (the source is
`optional` or has a `when`). Blocks are named by their id; ids inside a
`use` (`fix/review`) and `loop:N`, `parallel:N` are refused (section 21.1
lets ops name `loop:N` and `parallel:N`).

| Op | Fields | Does |
|---|---|---|
| `add-stage` | `name`, `agent`, `inputs`?, `after` or `before`? | `stage NAME: AGENT <- INPUTS`. Without `after`/`before`: at the end of the pipeline. Next to a block inside a loop: in that loop |
| `add-gate` | `name`, `message`?, `inputs`?, `after` or `before`? | `gate NAME <- INPUTS "MESSAGE"`, placed as above |
| `remove` | `block` | Removes a stage, gate, `run` or `use` and every input that refers to it. A `when` or `until` naming it stays and shows as a problem |
| `connect` | `from`, `to` | Adds `from` to the inputs of `to` (a stage, gate or `use`). Already there: nothing changes |
| `disconnect` | `from`, `to` | Removes every input of `to` naming `from`, whatever its result |
| `set-agent` | `block`, `agent` | A stage's performer: an agent, an `agent` parameter or a skill |
| `rename` | `block`, `name` | Renames a block; every input, `when` and `until` naming it follows |

`name` is chosen by the UI (it has the graph): the agent's name, made free
with `-2`, `-3`. Refused (`400`): an unknown block or parameter; a name
that is not a name or is taken (C1); `from` = `to`; a `remove` that would
empty a loop or parallel (it would not parse).

**Order** (accepted). Blocks run in file order; an input, a `when` and an
`until` must point to an earlier block (C2). After each op that adds a
reference (`add-stage`, `add-gate`, `connect`), in op order, the server
fixes the order, moving blocks with their comments:

1. **Units.** Take the innermost container that holds both ends (the
   pipeline's top level, or a loop). Each end is replaced by the child of
   that container holding it: a block, or a whole loop or parallel. No
   block ever leaves its loop.
2. **The taker moves down (the one rule, pinned by a test).** If the
   taker's unit comes before the source's, it moves to just after the
   source's unit. Every unit between them that depends on it, directly or
   not, moves with it, keeping their order. Nothing else moves.
3. **Edges** are inputs and `when`/`until` tests. An input with `?` to a
   later block is a loop's feedback (C4) and ignored, but only when both
   ends are in one loop at some level; elsewhere it counts.
4. **Refused (`400`)** only on a cycle (the source depends on the taker),
   or when both ends are siblings in one `parallel`, with C2's message
   (`the reference "b" points to a block that comes later — move "b"
   before "a"`).

### 13.4 Positions: the file order is the layout

No positions are stored (accepted). The canvas lays the graph out as it
does today (`web/src/layout.ts`): file order, left to right, wrapping rows.
A drop's x/y means "insert here": the UI turns it into `after` or `before`
the nearest card (`screenToFlowPosition`). A sidecar of x/y per block was
rejected: it would be a second store that goes stale with every hand edit,
and blocks have no position the run uses.

### 13.5 Comments and hand-written files

The server splices, it does not re-print: the parser gives every block its
span, and only the blocks an op touches are written anew (syntax.md §9).

| Text | After an edit |
|---|---|
| Everything outside the edited `pipeline` (the purpose comment, other declarations) | Byte for byte |
| A block no op touches | Byte for byte, with its comments, blank lines and alignment |
| A touched block (its inputs, agent or name changed) | Re-printed in canonical form; its comments stay where they were; string texts keep their exact source |
| The comment lines directly above a block (no blank line between) and a comment on its last line | Belong to the block: removed with it, moved with it |
| A comment separated by a blank line, or before `}` | Stays in place |
| A comment inside a block's text (after `<-`, between two inputs, before `when`) | Moved to the line above the block when it is re-printed |
| CRLF line endings | The file comes back with LF |

Comments are found by the grammar (a `ws` that records each `#` it
matches, like `Tracking` in `lib/Tako/Parse.rakumod`), never by a regex: a
`#` inside a text is not a comment.

Loop ids are by position (`loop:N`); v1 adds no loops, so they do not
change. Test: for every file F and op list, the result re-parses to the
graph of "F's graph with the ops applied", and with no ops the bytes are
unchanged.

### 13.6 Run

Run opens the New run panel (section 9.3) with this template chosen: the
Task box needs text, and the framework may be changed there. Start is E11
with `template` as usual; E11 freezes the template into the run, so later
edits never touch a started run. E11 answers `400` "The template \"NAME\" has
no blocks yet." for a pipeline with no blocks (section 9.3, step 1). A `ready` run that only names the
template (`start` alone) gets the edited shape when it starts, as today
(building-blocks.md §5). Run is disabled while the template has problems
or no blocks, or when the project's framework does not offer it (E15 with
`?framework=`; `shipped` and `none-but-solo` hide new names).

### 13.7 What the UI shows

- **Sidebar:** every agent from E25, always; dragging one leaves it there.
  A click shows its description, model, tools, verdicts and prompt.
- **Edges are inputs.** One solid edge per `<-` reference, from the source
  card (or from the pipeline's parameters node at the left) to the
  taker. File order is shown by position and a faint arrow, so both are
  visible and never confused. Feedback inputs in a loop (`review?` into
  `fix`) are drawn too.
- **Gestures** (`@xyflow/react`): drop → `add-stage`; `onConnect` →
  `connect`; delete → `onBeforeDelete` sends `remove` or `disconnect` and
  resolves on `200`; `isValidConnection` refuses a block to itself. The
  canvas redraws only from the response, never from its own guess.
- **409 stale:** the canvas reloads from the body and says the file changed
  on disk.

## 14. Making a project framework ready

Accepted 2026-11-26 ([ADR-015](decisions/ADR-015-framework-ready.md)). One
button per project grounds agents for that repository with the user's
`/create-agents` skill, in a Just Claude chat, and sets the project to
`full`. Tako itself only reads: E13 reports facts, the action is E11 and
E23. **No new endpoint; E29 stays free.** Choices the maintainer can veto are
marked (veto).

### 14.1 Ready, in plain words

A project is **framework ready** when all three hold:

1. **It has its own agents:** at least one `.claude/agents/*.md` in the
   repository. Agents only in `~/.claude/agents/` do not count (veto). Two
   reasons: they are not grounded in this repository, and a chat cannot
   use them as subagents, because Claude Code does not load
   `~/.claude/agents` under `--setting-sources project,local` (runner.md
   V20). Stages still run them: Tako inlines the file.
2. **The user's skills are there:** `build-prompt`, `walkthrough` and
   `create-agents`, each a folder in `~/.claude/skills/` or the project's
   `.claude/skills/` (existence only). Not C10: C10 knows `~/.claude/skills`
   under every framework, also where they do not load. The three names are
   a fixed list in the server (veto: it could become a framework field).
3. **Its framework is `full`:** E13's `framework` is `"full"` (stored, or
   the fallback for an unset project, section 12.2).

Which templates can run is computed (E13 `templates`) but not shown and not required: the shipped templates
name generic agents (`qa-engineer`, `business-analyst`) that a grounded
set may not have, and New run lets the user pick another (veto).

### 14.2 E13 adds `readiness`

Each project in E13 gains `readiness`. Read from the files on every call,
never stored, never written. No check is run: templates come from
`template-infos` (as E15) and each `agent` default is looked up with
`agent-path` (as C12 does at start), measured 0.3 s.

```json
GET /api/projects
200 {"projects": [
  {"id": "-Users-you-dev-shop", "name": "shop", "path": "/Users/you/dev/shop",
   "source": "claude", "used": "2026-11-24T17:03:11+01:00", "worktrees": 0, "framework": "pipelines",
   "readiness": {
     "ready": false,
     "agents": {"repository": [], "home": ["code-reviewer", "qa-engineer"]},
     "skills": [{"name": "build-prompt", "found": "home"},
                {"name": "walkthrough", "found": "home"},
                {"name": "create-agents", "found": null}],
     "templates": [
       {"name": "solo", "source": "shipped", "missing": []},
       {"name": "bugfix", "source": "shipped", "missing": []},
       {"name": "analysis", "source": "shipped",
        "missing": [{"name": "software-architect", "parameter": "architect"},
                    {"name": "constraint-challenger", "parameter": "challenger"},
                    {"name": "ai-engineer", "parameter": "summarizer"}]},
       {"name": "feature", "source": "shipped",
        "missing": [{"name": "business-analyst", "parameter": "analyst"}, …]}
     ]}}
]}
```

| Field | Rule |
|---|---|
| `ready` | The three conditions of 14.1 |
| `agents` | Names of `.claude/agents/*.md`, sorted, per folder: the repository's and `~`'s. A name in both is in both lists. `claude` is never listed |
| `skills` | The fixed three, in this order. `found`: `repository`, `home`, or `null`. The repository wins when both have it |
| `templates` | Every template E15 lists for the project (as `templates: all`), in E15's order |
| `missing` | Each `agent` parameter whose default has no agent file (`agent-path`, repository then `~`), in parameter order. `parameter` names it: New run can pick another agent. Parameters without a default (`builder`) are never missing. A template that does not parse: `missing: null` |

### 14.3 The action: E11, then E23

The UI's "Make framework ready" does only what is missing, in this order:

1. **No repository agents:** E11 with a fixed body. A normal `solo` run:
   a Just Claude chat in the main tree (ADR-012), where `/create-agents`
   does its recon, proposes the set, waits for the user's yes and writes
   `.claude/agents/`, `docs/agent-roles/` and the CLAUDE.md pointer. Claude
   writes them, with the user allowing the tool uses in the chat; the Tako
   server writes none of them (ADR-005, contract option B).

   ```json
   POST /api/projects/-Users-you-dev-shop/runs
   {"template": "solo", "framework": "full", "parameters": {"task": "/create-agents"}}
   200 {"id": "2026-11-26-solo-create-agents", "seq": 1}
   409 {"error": "Claude is working in shop's main tree (2026-11-26-solo-why-does-login-fail). Wait for its turn to end, or press Stop.",
        "run": "2026-11-26-solo-why-does-login-fail"}
   400 {"error": "Framework full cannot be used: …"}
   ```

   - **The first message is exactly `/create-agents`** (for `solo` it is
     the task, section 10.1). It resolves to the plugin's
     `tako-user:create-agents` (framework-ready probe, 1).
   - **`framework: "full"` is always sent**, whatever the project's
     default. Without Tako's skills plugin (`default`), `/create-agents`
     is a silent, paid miss: no error, just a turn that did nothing
     (probe, 1b).
   - **The UI refuses** when `create-agents` is not `found`. E11 is
     generic and does not know the task is a skill.
   - **Its confirm step** is an `AskUserQuestion` wait if the skill uses
     one (section 10.7), else a plain turn.
   - **Writes into `.claude/` always ask**, also in `acceptEdits` and
     under allow rules: a Claude Code safety check (runner.md V20).
     "Always" on the first `Write` makes it one click per tool for the
     rest of the chat. `docs/agent-roles/` and `CLAUDE.md` follow the
     chat's mode. Recon in the repository (`ls`, `git log`, `grep`)
     mostly does not ask.
   - The task text is fixed in the UI and has no arguments (veto).
2. **Framework not `full`:** E23 `{"framework": "full"}`, only after step 1
   answered `200` or was not needed. A failed step 1 leaves the project
   as it was. This replaces an explicit choice such as `pipelines` (veto).
3. **A skill missing:** nothing. Tako never installs, copies or links a
   skill. The UI names the missing skill and where it belongs.

The chat is an ordinary run: listed, followed and ended (Done) like any
other. There is no "ready" event and no ready state: after a run of the
project finishes, the UI reloads E13, and the files decide.

### 14.4 What the UI shows

- **Project header:** when `ready` is false, a line of what is missing
  ("No agents of its own yet", "Skill /walkthrough missing from
  ~/.claude/skills/", "Framework is pipelines, needs full"), and a button
  named by what it does: **Create agents (chat)** (step 1) or **Switch to
  full** (only step 2). Hidden while the setup chat is open; its run row
  is the way back. When `ready`: a small
  "Framework ready" mark, no button.
- **Button disabled**, the reason as its hint: step 1 is needed and
  `create-agents` is not `found` ("Make framework ready needs your
  /create-agents skill in ~/.claude/skills/. Tako does not install
  skills."); or `full` has a `problem` (E24).
- **After the click:** the new chat opens, as after New run.
- **Templates:** New run and the builder are unchanged.

### 14.5 README text, when built

> **Make framework ready.** A project without agents of its own shows
> **Make framework ready**. It opens a Just Claude chat that runs your
> `/create-agents`: Claude looks at the repository, proposes a set of
> agents, asks you, and writes them to `.claude/agents/`, with primers in
> `docs/agent-roles/` and a pointer in `CLAUDE.md`. Every write into
> `.claude/` asks, whatever the mode; press **Always** once to allow the
> rest. The project is then set to the `full` framework. Your skills
> (`build-prompt`, `walkthrough`, `create-agents`) must be in
> `~/.claude/skills/`; Tako never installs them, it only tells you which
> is missing.

### 14.6 Settled

1. Nothing in the repo says `/create-agents` writes outside the
   repository; its footprint is `.claude/agents/`, `docs/agent-roles/` and
   the CLAUDE.md pointer. A write outside would be a visible tool wait;
   Tako never allows it unasked.
2. The answer format is in 10.7 (measured).

## 15. Status in the run list, the project in every header

**Accepted 2026-11-27** ([ADR-016](decisions/ADR-016-status-across-projects.md)).
The maintainer's asks of 2026-11-26 and 2026-11-27, in the shape accepted:
(a) every header names its project, (b) every row says running, stopped or
waiting for you, highlighted where the user must act, (c) one line names the runs
waiting in other projects. One new endpoint (E29), one new E1 field
(`waits`). No new event; nothing is written to disk.

### 15.1 Status: facts from the server, words from the UI

The server folds the log and sends facts, never words. The UI turns the
facts into words with one pure function, used for E1 rows, E29 entries and
the open run's live fold (section 6). No status is ever stored.

| Fact | Rule |
|---|---|
| `state` | The run's fold, as today (section 6) |
| `waits` | Every open wait: `{"block", "reason", "tool"}`. `reason` from its `block-waiting`; `tool` for reason `tool`, else `null`. In block id order |
| `worktree.state` | Section 11.3 |

**Needs you** (one rule, both sides): `state` is not `paused` and one of
`waits` has a `reason` other than `turn`, or `worktree.state` is
`committed` and its end commit changes a file (`worktree.files` is not
empty). A chat on "your turn" is not counted; its questions and tool
approvals are (15.8, 1).

| Facts | Words (row and run header) | Needs you |
|---|---|---|
| `ready` | ready to start | no |
| `ready`, `problems` > 0 | problem | no (as today) |
| `running`, no wait | running | no |
| `paused` | paused | no (15.8, 3) |
| wait `gate` | waiting for you · gate approve | yes |
| wait `question`, or `tool` `AskUserQuestion` (in a chat too) | waiting for you · question · work | yes |
| wait `tool` (in a chat too) | waiting for you · allow Bash · work (`ExitPlanMode`: approve plan) | yes |
| wait `turn` (a chat) | your turn · work | no (15.8, 1) |
| wait `failure`, `permission`, `loop-limit` | waiting for you · failed · fix (permission, loop limit) | yes (15.8, 2) |
| `worktree.state` `committed` and its end commit changes a file (`files` not empty) | waiting for you · result to merge | yes (15.8, 4) |
| `worktree.state` `committed`, `files` empty | as `finished` / `stopped` | no (nothing to merge: E20 says `applied`, the result panel offers Clean up) |
| `finished` | done; done · merged; done · discarded | no |
| `stopped` | stopped; stopped · merged; stopped · discarded | no |

- There is no failed run: a failure out of retries is a `failure` wait (runner.md §4).
- Several waits: their words joined by ", ".
- The block is named by its title when the UI has the graph, else by its id (as today).
- **Readable without colour:** a row that needs you has the `!` mark, the
  words "waiting for you" in bold, a double left border, and comes first.
  Colour adds to these, never replaces them.

### 15.2 E1 gains `waits`; rows that need you come first

```json
{"id": "bugfix-tkt-1234", "pipeline": "bugfix", "state": "waiting",
 "waiting": ["approve"], "waits": [{"block": "approve", "reason": "gate", "tool": null}], "…": "…"}
```

- `waits`: as in 15.1. `waiting` (ids) stays until `web/` reads `waits`, then it goes.
- Order: needs you, then `ready`, then the rest; within each, `updated`
  newest first. Replaces "waiting first": a result to merge rises too, and
  a chat on "your turn" no longer does (ADR-011's "listed first" ends).
- Fixture: `web/fixtures/runs.json` gains `waits` (to be recorded).

### 15.3 E29 `GET /api/attention`

**Replaced by E33 (§18, removed 2026-11-27).** Needs-you now comes from
E33's rows; the memos of 15.4 serve E33. Kept below as the record.

The runs that need the user, in every project E13 lists. Only for line (c).

```json
GET /api/attention
200 {"projects": [
  {"id": "-Users-you-dev-blog", "name": "blog",
   "runs": [
     {"id": "2026-11-27-bugfix-tkt-1301", "waits": [{"block": "approve", "reason": "gate", "tool": null}], "result": false},
     {"id": "2026-11-26-quick-fix-readme", "waits": [], "result": true}]}
]}
```

| Field | Rule |
|---|---|
| `projects` | Only projects with at least one run that needs you, in E13's order. The chosen project is included; the UI leaves it out |
| `runs` | The runs that need you (15.1), in E1's order |
| `result` | `worktree.state` is `committed` and its end commit changes a file |

Never `404`. Nothing waits: `{"projects": []}`. A project whose folder or
`.tako/runs/` cannot be read is left out, not an error. Fixture:
`web/fixtures/attention.json` (to be recorded), E29 for three projects:
a gate wait, a chat on a `tool` wait, a result to merge, and one project
whose only open wait is a chat on "your turn" and is therefore absent. The
scenario that records it also holds a run in `shop` whose end commit
changes no file (`files: []`): it is absent too.
Raku and TypeScript tests both check the needs-you rule against it.

### 15.4 Fresh and cheap

The two memos below now serve E33 (§18.2), which replaced E29.

The UI reads E29 on the timer that reads E1 (every 5 s while the page is
visible, one read at a time, App.tsx:41), and once when the page becomes
visible again. No SSE (15.7).

The server keeps two memos in memory. Each is rebuildable from the files at
any moment; neither is written to disk or read by a POST (a POST loads its
run as today). After a restart both are empty and refill on the first call.

| Memo | Holds | Thrown away when |
|---|---|---|
| Per run, keyed by the path of `events.jsonl` | The facts of 15.1, `updated` | The size or modified time of `events.jsonl` differs from the stat taken on this call. The log only grows (runner.md §3), so every event changes the size. A run folder that is gone drops its entry |
| The project list | `id`, `name`, `path` only | The modified time of `~/.claude/projects/` (a folder added or removed) or of `~/.tako/projects.json` (E14, E23, E34) differs. Every E13 also replaces it |

- **Nothing changed:** two stats, one folder listing per project that has
  `.tako/runs/`, one stat per run. No log read, no parse, no git.
- **A run changed:** one read and fold of its log (measured 2026-11-27:
  8 runs, 209 events, 0.02 s together). No `events.jsonl` means `ready`: never read.
- **No graph needed:** waits come from the events. State.rakumod:250 takes
  them from graph ids only, so E29 reads them from every block record with
  an open wait, or parses the frozen `run.tako`. The raku-engineer picks; E1
  and E29 must agree.

### 15.5 What the UI shows

**(a) The project in every header.** The first item is the project's E13
`name`, then ` · `; its `path` is the tooltip. No API change.

| Header | Today | Proposed |
|---|---|---|
| Run (a chat opens inside it, so it shows there too) | `2026-11-26-bugfix-tkt-1234 · pipeline bugfix · …` (App.tsx:873-875) | `Tako · 2026-11-26-bugfix-tkt-1234 · pipeline bugfix · …` |
| Builder | `pipeline bugfix · .tako/bugfix.tako` (Builder.tsx:168-169) | `Tako · pipeline bugfix · …` |
| New run panel | `new run` (NewRunPanel.tsx:177-178) | `new run · Tako` |

**(b) Every row** carries the words of 15.1 and, when it needs you, the
marks of 15.1. The open run's row comes from its live fold, as today.

**(c) The top line**, above the project picker, only when another project
has a run that needs you: `! 2 waiting in blog · 1 in shop`, one
link per project. A click switches the project and opens that project's
first run in E29 (`runHref(project, id)`); Back returns.

### 15.6 Out

Not asked: a tab title, notification or sound for waits; answering a wait
from the top line; E1 reading the run memo (its `problems` depend on agent
files, which the memo does not watch).

### 15.7 Constraints treated as fixed

| Constraint | Class | Where |
|---|---|---|
| `events.jsonl` is the only truth; nothing is stored that it could not rebuild | law | overview.md:69-96, runner.md §1.1 |
| A POST writes its event first; the UI changes state only from events | law | runner.md §1.2, api.md §1 |
| Backend and frontend meet only at the API; the UI builds against recorded runs | law | overview.md:65-67 |
| One local server on 127.0.0.1 serves many projects | law | api.md §1, §9.1 |
| A browser keeps at most 6 HTTP/1.1 connections per host; each open SSE stream holds one; E3 and E12 already use some | platform | the server speaks HTTP/1.1 only (Server.rakumod:168-219) |
| A folder's modified time changes when an entry is added or removed | platform | POSIX, APFS |
| `events.jsonl` only grows: one line per append, file closed after | our code today | EventLog.rakumod:32-52 |
| Run state: `running` beats `waiting`; waits are listed for graph blocks only | our code today | State.rakumod:242-253 |
| E1 puts only `waiting` runs first; a result to merge is not | our code today | Runs.rakumod:220-226 |
| E1 parses and checks every run on every call | our code today | Runs.rakumod:183-226 |
| "Nothing is cached": the server holds only runners. This design adds the two memos | our code today, changed | Server.rakumod:19-22, Runs.rakumod:1-3 |
| E13 per project: session head read, git for orphans, readiness 0.3 s | our code today | Projects.rakumod:48-72, 114-122; api.md §14.2 |
| The list shows one project and reads E1 every 5 s while visible | our code today | App.tsx:41, 60, 221-238 |
| Block names in rows come from one E2 per waiting run | our code today | App.tsx:115-126 |
| Waiting rows: `!`, bold, double left border | our code today | App.tsx:816-846, App.module.css:68-75 |
| No header names the project | our code today | App.tsx:873-875, Builder.tsx:168-169, NewRunPanel.tsx:177-178 |

**Why no SSE for E29:** one stream would need a watch on every
`.tako/runs/` of every project in one process, and would hold one of the
browser's six connections for good. The 5 s poll costs a few stats (15.4)
and matches E1. Revisit if 5 s feels slow.

### 15.8 Decided (maintainer, 2026-11-27)

1. **No.** A chat on "your turn" shows plain "your turn": not highlighted, not counted in the top line. Its questions and tool approvals are.
2. **Yes.** Failure, permission and loop-limit waits need you: the run is stuck until you choose.
3. **Yes.** A paused run with an open wait shows "paused", not highlighted: you paused it.
4. **Yes.** A stopped run's committed result needs you until Merge or Discard.
5. **Yes.** E29 is polled every 5 s while the page is visible; no SSE.

## 16. Editing texts in the builder

Accepted 2026-11-27 ([ADR-017](decisions/ADR-017-builder-text-editing.md));
The maintainer's answers are in 16.9. Built 2026-11-27. The goal: a pipeline never needs an editor outside Tako.
Two pieces, in this order (the constraint-challenger's option (c),
[probe](decisions/notes/builder-text-probe.md)):

1. **Text**: the whole file in a CodeMirror 6 editor in the builder (16.4a),
   saved with the same `version` (new E30). It can do everything the canvas cannot: parameters,
   the purpose comment, loops, `parallel`, `run`, `use`, and it can fix a
   file that does not parse.
2. **`set-text`**: one new E28 op for the text of one block: a stage's
   task, a gate's message, a `run`'s command. A box in the card panel.

No parameter ops in this slice (16.6, 16.9 #4). The language does not
change: still 12 items, C1–C12, the same three escapes.

### 16.1 E30 `POST /api/projects/{p}/templates/{name}/text`

Replaces the file with `text`, when the file on disk is still `version`.
Answers like E27. Under the server's lock, the steps of E28 (§13.2): hash,
write `.tako/tmp/<name>.tako`, hash again, rename (`write-template`, as
today).

```json
POST /api/projects/-Users-you-dev-Tako/templates/review-fix/text
{"version": "sha256:c90a…",
 "text": "# review-fix: a builder, then QA, then you.\n\npipeline review-fix(task: text, context: text = \"\") {\n  loop until qa is clean, max 3 {\n    stage build: raku-engineer <- task, context, qa?\n    stage qa: backend-qa <- build.diff, task\n  }\n  gate approve <- build.diff, qa\n}\n"}
200 {"name": "review-fix", "file": ".tako/review-fix.tako", "source": "repository", "editable": true,
     "version": "sha256:5d02…", "text": "…", "graph": {…}, "problems": []}
200 {"name": "review-fix", …, "version": "sha256:e817…", "graph": null,
     "problems": [{"check": "parse", "file": ".tako/review-fix.tako", "line": 5, "block": null,
                   "message": "line 5: this text has no closing quote."}]}
409 {"error": "The file changed on disk; your text was not saved. It is still in the box.",
     "version": "sha256:91ff…", "text": "…", "graph": {…}, "problems": […]}
```

| Rule | |
|---|---|
| Which files | As E28: `.tako/` of the project, not `agents.tako`. A home or shipped template is copied first (E26 `from`), by the UI, as for a gesture |
| A file that does not parse | Can be saved (16.9 #1). The answer has `graph: null` and the parse problem with its line. Run stays blocked by the problem |
| The name | When the text parses, it must still declare `pipeline NAME`: the file is named after it (`400`). When it does not parse, this is not checked |
| Line breaks | `\r\n` becomes `\n`. Otherwise written exactly as sent; nothing is re-printed |
| No change | Text equal to the file: nothing written, `200` |

| Code | When |
|---|---|
| `400` | Bad body; the parsed text lost `pipeline NAME` |
| `404` | Unknown project or template |
| `409` | `version` is not the file's (body: the file now); or home or shipped ("copy it first") |
| `413` | Over the body limit (§1) |

**Changes elsewhere, for 16.9 #1:**

| Where | Change |
|---|---|
| E27, E28, E30 `editable` | `true` for a file in the project's `.tako/` (not `agents.tako`), whether or not it parses. Canvas gestures need `graph` not `null`, as the UI checks today |
| §13.1 "Not written: a file that does not parse" | E30 writes it; ops still do not |
| E28 on a file that does not parse | Still `409`, now: `The file .tako/NAME.tako does not parse — fix it in Text first.` Ops need a parse |
| E15 | A `.tako/NAME.tako` that does not parse is listed as `NAME`, first of its name as usual, with `"problem": "line 5: …"`, no parameters, `task` and `context` `null`. Every other entry has `"problem": null`. So the Pipelines list still opens it, and a broken copy of `bugfix` never lets the shipped `bugfix` run in its place |
| E11 | That template: `400 The template "NAME" does not parse (line 5) — fix it in the builder's Text.` |

### 16.2 E28 op `set-text`

| Op | Fields | Does |
|---|---|---|
| `set-text` | `block`, `text` (a text, or `null`) | Sets the block's text: a stage's task, a gate's message, a `run`'s command. `null` or only whitespace removes it (stage and gate). The block is re-printed like any touched block (§13.5) |

```json
POST /api/projects/-Users-you-dev-Tako/templates/review-fix/edit
{"version": "sha256:5d02…",
 "ops": [{"op": "set-text", "block": "build", "text": "Fix it and add a test.\nKeep the \"Run\" button."}]}
200 {…, "text": "…\n    stage build: raku-engineer <- task, context, qa? \"Fix it and add a test.\n      Keep the \\\"Run\\\" button.\"\n…"}
```

The text is the value, as E27's graph shows it (`task`, `message`,
`command.value`): no quotes, no escapes. The server writes it (16.3).

### 16.3 How a text is written (syntax.md §9)

| Case | Written as |
|---|---|
| Escapes | `\` as `\\`, `"` as `\"`. Nothing else is escaped. These are the only escapes the grammar has (`\n` is the third) |
| One line | `"Fix it."` |
| Several lines (16.9 #5) | Over several lines: the first right after `"`, each next one indented two spaces more than the block, blank lines empty. Used only when reading it back gives exactly the text sent (the indentation rule, syntax.md §2, can strip a shared indent); otherwise on one line with `\n` |
| Untouched texts | Byte for byte, as today |

Example:

```
  stage build: raku-engineer <- task, context "Fix it and add a test.
    Keep the \"Run\" button."
```

### 16.4 What the UI shows while typing

| Box | Where | Saves |
|---|---|---|
| Task / Message / Command | Card panel, under Agent; a monospace textarea. A stage without a text shows the agent's standard task (E25 `task`) as a grey placeholder | `set-text`: when the box loses focus, and after 1 s without typing. Never per keystroke. Enter is a line break |
| Text | The existing Text panel (Builder.tsx:263), now the CodeMirror editor of 16.4a, full height | E30: the same two moments |

- **One version, one queue.** Both boxes go through the builder's edit
  queue (Builder.tsx:87-123), each on the version the step before returned.
  A click on the canvas first takes focus from the box, so its save goes
  first.
- **The box is not overwritten under the cursor.** After a save, the box
  takes the server's text only when it differs from what was sent (a
  gesture, the other box, the disk). In Text that is one CodeMirror
  transaction, so Cmd+Z can still go back past it. In the card's textarea,
  setting the value may clear its undo history (unverified, probe finding 3).
- **Esc** leaves the box, as today (Builder.tsx:158-171); leaving saves.
  The handler must also count CodeMirror's editable area (`.cm-content`)
  as a field, or Esc in Text closes the panel.
- **While saving:** "Saving…" next to the box's label; the box stays
  editable. Saved: the label shows nothing.
- **Problems in Text:** 16.4a. Under the editor, the same list as today
  (`line N: …`), each a button that puts the cursor on that line. While
  the file does not parse, the canvas says "This file does not parse —
  fix it in Text" and the Text panel stays open.
- **400** (an op refused): the box keeps what was typed; the refusal under it.
- **409 stale:** the box keeps what was typed, marked "Not saved — the
  file changed on disk". Two buttons: **Keep mine** (save it on the new
  version) and **Take the file**. Never overwritten silently.
- **Parameters** stay as read-only rows in the Inputs panel, with one
  line: "Edit parameters in Text." Which one is New run's Task box (E15
  `task`) is marked.

### 16.4a The Text editor: CodeMirror 6

The maintainer's choice (16.9 #3). The card's Task / Message / Command box stays a
plain textarea: it holds prose, not `.tako`.

| Part | How |
|---|---|
| Packages | `@codemirror/state` 6.7.6, `@codemirror/view` 6.43.15, `@codemirror/language` 6.13.1, `@codemirror/commands` 6.11.1, `@codemirror/lint` 6.9.7, and `@lezer/highlight` 1.2.5 (see below). Exact versions in `web/package.json`, no `^`. Each was published by 2026-10-19, so it is at least two weeks old (npm, checked 2026-11-27) |
| `@lezer/highlight` | Not under `@codemirror/`, but CodeMirror's own, and `@codemirror/language` already depends on it. Colours need it (`classHighlighter`, `tags`); without it the only highlight style is the built-in one, which is light only. Pinned so the lock file cannot float it |
| Not used | `codemirror` (the bundle package), `@codemirror/autocomplete`, `search`, `lang-*`, `theme-one-dark`, `@lezer/lr`, Monaco, Prism. No other editor library |
| Loaded | With `import()` when the Text panel first opens, so the canvas does not wait for it |
| Line numbers | `lineNumbers()` (view) |
| Undo | `history()` with `historyKeymap` and `defaultKeymap` (commands) |
| Colours | A `StreamLanguage` (language) for `.tako`, no Lezer grammar. Tokens: the reserved words (syntax.md §2) as `keyword`; the name after `pipeline`, `stage`, `gate`, `run`, `use` as `definition`; texts as `string`, over lines, `\"` `\\` `\n` inside; `#` to the end of the line as `comment`, but not inside a text; `<-` as `operator`. `classHighlighter` gives `tok-*` classes |
| Light and dark | The `tok-*` classes and `EditorView.theme` use CSS variables only (`--text`, `--surface`, `--line`, `--error` and four new `--code-*` variables), set in both blocks of `index.css` (`:18`, `prefers-color-scheme`). No colour is written in code |
| Problems | `setDiagnostics` (lint) from E27/E30 `problems`: a marker in the gutter (`lintGutter()`) and the whole line marked, for every problem with a `line` in this file. A problem without a line shows in the list only. Replaced after every save; Tako's checks run on the server only, never in the editor |
| Saving | An update listener: 1 s after the last change, E30; and on blur (`EditorView.domEventHandlers`). Never per keystroke |
| Tests | jsdom has no layout: tests read the editor's state (text, diagnostics, history), not where things are drawn |

### 16.5 Refusals (400, E28 `set-text`)

| When | Error |
|---|---|
| `text` not a text or `null` | `Op 1: "text" must be a text, or null to remove it.` |
| A `use` | `Op 1: "fix" is a use — it has no text of its own.` |
| A loop or parallel | `Op 1: the loop "until qa is clean" (line 2) — only a stage, gate, run or use can be named here.` (a parallel: `the parallel on line 2`). A loop's test and limit: `set-loop` (§21.2) |
| `run NAME: PARAM` | `Op 1: "check" runs the parameter "verify" — change it in Text.` |
| A `run` given `null` or blank | `Op 1: a run needs a command — remove "check" instead.` |
| Inside a `use` | As today: `Op 1: "fix/review" is inside a use — edit the pipeline it uses.` |

### 16.6 Out of this slice

- Parameter ops (`add-parameter`, `rename-parameter`, …). Text covers them.
  Even a following rename cannot reach a ready run's `start` or another
  template's `use` (C11, C12): they show problems where they are checked.
- An op for the purpose comment. Text covers it; New run reads it as today.
- Agent prompts (`.claude/agents/*.md`) and `.tako/agents.tako`: Tako
  never writes them.
- In the editor: completion, search, folding, a Lezer grammar, checks
  run in the browser.

### 16.7 Fixture server (`web/src/fixtureTemplates.ts`)

| Piece | The fixture does |
|---|---|
| `set-text` | A case in `apply()` (`:205-276`): sets `task`, `message` or `command.value`, with the refusals of 16.5. Printed by `printTemplate` on one line with `\n` (`:21`); the several-line rule is the live server's |
| E30 | `saveText(name, version, text)`: the same version check (`Stale`); stores the text as sent. It has no `.tako` parser: it keeps the last graph, unless the text's `"` or `{ }` do not pair or `pipeline NAME(` is missing, then `graph: null` and one `parse` problem at the line where it noticed |
| Known limit | In fixture mode the canvas does not follow a text edit, and the next gesture re-prints from the graph, dropping it. The live server never does. Enough to build the box, the queue, 409 and the problems list |
| E15 | `listed()` includes a broken file with `problem` |

### 16.8 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The `.tako` file is the only source: no draft, no stored layout. The box between two saves is not a store: nothing reads it but the box | law | api.md:1302-1305, ADR-014 |
| A write names the version it was made on; the file is never overwritten silently | law | api.md:1422, Server.rakumod:635-637 |
| The language does not change: 12 items; escapes only `\"`, `\\`, `\n` | law | overview.md:104, syntax.md:31, Grammar.rakumod:73 |
| Continuation lines of a text lose their common indentation | law (language rule, 2026-11-26) | syntax.md:41-45, Actions.rakumod:17-24 |
| Tako writes only `.tako/`; agent files and `agents.tako` stay unwritten | law | api.md:1312-1319 |
| Started runs are frozen; a ready run naming the template gets it as it is at start | law | ADR-007, api.md:1512-1514 |
| A per-file edit cannot follow references in other files (`start`, `use`) | law (of the problem) | syntax.md:241-242 (C11, C12) |
| A textarea's value has `\n` line breaks | platform | HTML standard, textarea API value |
| Setting a textarea's value from code may clear its undo history (card box only) | platform, unverified | probe finding 3 |
| CodeMirror's editable area is a `contenteditable` div, not a `textarea` | platform | `@codemirror/view` |
| Versions published at least two weeks before 2026-11-27 | platform (npm registry) | `npm view <pkg> time`, checked 2026-11-27 |
| jsdom does no layout | platform | jsdom |
| A click elsewhere takes focus (blur) before its click handler runs | platform | DOM event order: mousedown, blur, click |
| Raku strings are NFC | platform | ADR-014:58-60 |
| E28 refuses a file that does not parse | our code today, changed (message) | Server.rakumod:694 |
| `write-template` writes any text under the version check | our code today | Server.rakumod:629-641 |
| Every op parses first; the splicer never writes text that does not parse | our code today, kept for ops | Builder.rakumod:81, 233-234 |
| A new text is written on one line with `\n` | our code today, changed by 16.9 #5 | Runs.rakumod:311-313, syntax.md:303 |
| A touched block is re-printed; untouched texts keep their bytes | our code today | Builder.rakumod:157-204 |
| A file that does not parse lists no template (E15) | our code today, changed | Runs.rakumod:57-71, Server.rakumod:599-601 |
| `editable` needs a parse | our code today, changed | Server.rakumod:612 |
| The Text panel is a `<pre>`; the Inputs panel is read-only | our code today | Builder.tsx:251, 263, 285-321 |
| One edit queue, one version; a 409 drops queued gestures | our code today | Builder.tsx:78-123 |
| No code-editor package yet; this slice adds the six of 16.4a | our code today, changed | web/package.json |
| Light and dark come from CSS variables under `prefers-color-scheme` | our code today | web/src/index.css:1-31 |
| Esc in a field blurs it, matched by `textarea, input` | our code today, extended to `.cm-content` | Builder.tsx:162 |
| The fixture re-prints from the graph | our code today | fixtureTemplates.ts:49-67 |
| Body limit 32 MiB | our code today | api.md §1, Server.rakumod:66 |

### 16.9 Decided (maintainer, 2026-11-27)

1. **Yes.** Text that does not parse is saved: a broken file is fixable
   in Tako, and Run stays blocked by its problem. With the condition of
   16.1: E15 lists the broken file (`problem`), E11 refuses it (`400`).
2. **Yes.** "Task text" is a block's text in the template (task, message,
   command), not an agent's standard task or prompt.
3. **No textarea: CodeMirror 6**, with line numbers, `.tako` colours and
   problems in the gutter and on the line, in light and dark (16.4a).
   `@codemirror/*` core packages only, exact versions at least two weeks
   old; plus `@lezer/highlight`, CodeMirror's own, for the colours.
4. **Yes.** Parameters and the purpose only in Text this slice.
5. **Yes.** A multi-line text is written over several lines when it reads
   back exactly, else on one line with `\n`.

## 17. History: archive runs and pipelines

**Accepted 2026-11-27** (maintainer: yes to all five defaults in 17.8) ([ADR-018](decisions/ADR-018-archive-to-history.md)).
The maintainer's ask (2026-11-27): runs and pipelines the user no longer wants to see go
to History, never to the bin. The shape approved: (1) a run goes to
History by itself once nothing is left to do; Archive takes any other run
that has stopped; (2) Archive in a pipeline's row moves its file to
`.tako/archive/`; (3) "History (N)" at the bottom of the left list, each
row with Restore; (4) no real delete. Two new run events, E31, E32, one new
E1 parameter, one new E15 field. The language does not change.

### 17.1 A run in History: one fold rule

Two new run events, written only by E31. Neither has extra fields.

| Type | Written | Fields |
|---|---|---|
| `run-archived` | E31 archive | none |
| `run-restored` | E31 restore | none |

The fold gives `archived`: `null`, or `{"at", "by"}`.

| Order | Rule | `archived` |
|---|---|---|
| 1 | The log holds a `run-archived` or `run-restored`: the last of them decides | `run-archived`: `{"at": its time, "by": "user"}`. `run-restored`: `null` |
| 2 | Else, nothing is left to do (below) | `{"at": updated, "by": "auto"}` |
| 3 | Else | `null` |

**Nothing left to do** (rule 2, derived, never written; since 2026-12-03 also only when the run has no status or its last one, §42.3):

- `worktree.state` is `merged` or `discarded` (a finished or stopped run);
- the run is `finished` and its end commit changes no file
  (`worktree.state` `committed`, `files` empty: "done · no changes");
- the run is `finished` and works in the main tree (`worktree` null): Just
  Claude after Done, an imported run (17.8 #1).

Rules:

- **Auto is derived, not written.** It holds for every run finished before
  this slice, with no migration, and needs no writer in E21, E22 or the
  runner.
- **A restore stays.** Restore writes `run-restored`, so rule 1 decides
  from then on: a restored auto run stays in the list until archived by hand.
- **Rule 2 is live.** A run that opens again (E16 on a finished chat) no
  longer meets it and leaves History by itself; at its next Done it goes back.
- **Neither event changes the run's state.** `ready` = no events other than
  `run-archived` and `run-restored` (section 6 said "no events"). Both set
  `updated`, like any event.
- **One rule, two sides:** `fold` (State.rakumod) and `web/src/fold.ts`,
  both tested against the fixtures of 17.7, as needs-you is (§15.3).

Example: a `quick` run that finished with no changes (§11.6, `files: []`),
restored, then archived by hand.

```json
{"seq":8,"time":"2026-11-26T14:02:21+01:00","type":"run-finished","duration":139,"cost":0.21}
{"seq":9,"time":"2026-11-27T09:10:00+01:00","type":"run-restored"}
{"seq":10,"time":"2026-11-27T09:30:12+01:00","type":"run-archived"}
```

After seq 8: `{"at": "2026-11-26T14:02:21+01:00", "by": "auto"}`. After
seq 9: `null`. After seq 10: `{"at": "2026-11-27T09:30:12+01:00", "by": "user"}`.

### 17.2 Which runs Archive takes

Archive takes a `ready` run (17.8 #2), and a `finished` or `stopped` run
with no result to merge whose worktree is not `open`.

| Run | E31 archive |
|---|---|
| `running`, `waiting`, `paused` | `409` `Run X is still running. Stop it first.` (`waiting`, `paused` likewise) |
| A result to merge (`worktree.state` `committed`, `files` not empty) | `409` `Run X has a result to merge. Merge or discard it — either sends it to History.` with `"result": true` (17.8 #3) |
| `stopped`, `worktree.state` still `open` (its end commit is not written yet) | `409` `Run X is still committing its result. Try again in a moment.` |
| Already in History (rule 1 or 2) | `409` `Run X is already in History.` |

**A run archived by hand** (`by: "user"`): E4 and E16 answer `409` `Run X
is in History. Restore it first.` No other POST applies to such a run,
except E22 (Discard, Clean up), which still works: it only removes.
**A run in History by rule 2** refuses nothing; see "Rule 2 is live".

### 17.3 E1 and E29

- **E1** lists only runs whose `archived` is `null`, in today's order. The
  answer gains `archived`: how many runs are in History. E1 folds every run
  anyway (Runs.rakumod:287-297), so the count costs nothing.
- **`GET /api/runs?archived=1`**: only the runs in History, `archived.at`
  newest first. Same rows.
- Every E1 row and E2 carry `archived` (`null` in the default list).
- **E29** (replaced by E33, §18; E33 counts such runs in `history.runs`
  and never lists them) never lists a run whose `archived` is not `null`. By 17.2 no such
  run can need you; the filter keeps it so. Its memo re-folds a run on any
  append (§15.4), so an archive shows within one poll.

```json
GET /api/projects/-Users-you-dev-shop/runs
200 {"runs": [{"id": "2026-11-27-bugfix-tkt-1301", "state": "waiting", "archived": null, "…": "…"}],
     "archived": 3}

GET /api/projects/-Users-you-dev-shop/runs?archived=1
200 {"runs": [
  {"id": "2026-11-26-quick-fix-the-typo-in", "state": "finished", "archived": {"at": "2026-11-27T09:30:12+01:00", "by": "user"},
   "worktree": {"branch": "tako/2026-11-26-quick-fix-the-typo-in", "state": "committed", "files": []}, "…": "…"}]}
```

### 17.4 E31 archive or restore a run

`POST /api/runs/{id}/archive` and `POST /api/runs/{id}/restore`, body `{}`.
Each writes one event through the run's runner, as E21 and E22 do
(`runner.lock`, runner.md §6), and answers its `seq`.

```json
POST /api/projects/-Users-you-dev-shop/runs/2026-11-25-bugfix-tkt-1288/archive  {}
200 {"seq": 1}
409 {"error": "Run 2026-11-25-bugfix-tkt-1290 has a result to merge. Merge or discard it — either sends it to History.", "result": true}

POST /api/projects/-Users-you-dev-shop/runs/2026-11-26-quick-fix-the-typo-in/restore  {}
200 {"seq": 9}
409 {"error": "Run 2026-11-27-bugfix-tkt-1301 is not in History."}
```

- Archive: the refusals of 17.2. Restore: `409` unless `archived` is not
  `null`; restoring an auto run writes `run-restored` too (17.1).
- The UI changes when the event arrives, never from the response (§1). For
  an open run whose stream is closed, it opens E3 again with `after` = its
  last `seq`, as after E21, and closes it after that event. For the list,
  it reads E1 again.

### 17.5 E32 archive or restore a pipeline

`POST /api/projects/{p}/templates/{name}/archive` and
`POST /api/projects/{p}/archive/{file}/restore`, body `{}`. `{file}` is the
last part of an E15 `archived` entry's `file`. Both under the server's lock
(one command at a time, as E26 to E30). Nothing is written but one rename.

**Archive:**

1. `name` is in the lookup (E15) with `source: repository`, and its file is
   not `agents.tako`. Unknown: `404`. Home or shipped: `409` `The template
   "bugfix" is shipped with Tako and is not a file of this project; only
   .tako/ files go to History.` (`in ~/.tako` likewise).
2. The target is `.tako/archive/<its file name>`. Taken (archived before):
   `<stem>.2.tako`, then `.3`, the first free. A name has no dot (syntax.md
   §2), so the suffix never makes another name.
3. Create `.tako/archive/`, then rename. One rename inside one folder
   tree: atomic, every byte kept.

```json
POST /api/projects/-Users-you-dev-Tako/templates/review-fix/archive  {}
200 {"file": ".tako/archive/review-fix.2.tako", "names": ["review-fix"]}
409 {"error": "The template \"bugfix\" is shipped with Tako and is not a file of this project; only .tako/ files go to History."}
```

`names`: every template that left the lookup with the file (a hand-written
file may declare several; a broken one claims its names, §16.1).

**No `version`.** A move writes no byte, so nothing can be overwritten.
A builder save still queued for that template gets `404` afterwards.

**Restore:**

1. `{file}` is a plain `*.tako` file name in `.tako/archive/`. Else `404`.
2. The target is `.tako/<stem>.tako`, the stem without its `.N`. Exists:
   `409`, nothing moved.
3. Rename. The answer as for archive, with the new `file`.

```json
POST /api/projects/-Users-you-dev-Tako/archive/review-fix.2.tako/restore  {}
200 {"file": ".tako/review-fix.tako", "names": ["review-fix"]}
409 {"error": "There is a .tako/review-fix.tako already. Archive it first, or rename its pipeline in Text."}
```

Both directions refuse when `.tako/archive` is a link or a file, and move nothing (QA, 2026-11-27):
`409 ".tako/archive is a link; Tako moves pipelines only inside .tako/. Make .tako/archive a plain folder, then try again."`
(or "… is not a folder" when it is a file).

### 17.6 The lookup, E15, and what names an archived pipeline

- **The lookup never reads `.tako/archive/`.** It reads only the `*.tako`
  files directly in `.tako/` (Runs.rakumod:40-52, already so). An archived
  pipeline leaves E15, New run, E11, E27, the Pipelines list, readiness
  (§14) and every `use`.
- **An archived file shadows nothing.** ADR-017's shadow is part of the
  lookup, so an archived broken `bugfix.tako` no longer hides the shipped
  `bugfix`; neither does an archived "Make it mine" copy. Restore shadows
  it again.
- **E15 gains `archived`**, not filtered by `?framework`, by `name`, then
  `file`:

```json
"archived": [{"name": "review-fix", "file": ".tako/archive/review-fix.2.tako",
              "purpose": "a builder, then QA on its diff, then you approve."}]
```

  `name`: the file's stem without `.N` (where Restore puts it). `purpose`:
  as E15 reads it for the pipeline `name`, else `""`.
- **A started run** is frozen (ADR-007): untouched.
- **A `ready` run that only names an archived pipeline** shows the C12
  problem (`start` names no known pipeline), and E4 refuses it, until the
  pipeline is restored (17.8 #4). A template that `use`s it shows C11 the
  same way. E32 neither refuses nor lists them.
- **Git:** `.tako/.gitignore` holds `runs/` only (R6), so
  `.tako/archive/` is tracked and the move shows as a rename in
  `git status`. Whether to commit it is the user's call, as for any file.

### 17.7 What the UI shows

| Where | Shows |
|---|---|
| A run's row in the run list | "Archive", next to the row as Run sits in a pipeline row, only when E31 would take it (17.2, from E1's facts). One click, no confirmation |
| A pipeline's row (PipelineList.tsx) | "Archive", next to Run. One click. When `names` holds more than this name: one line "Also archived: a, b". If the builder shows it, the builder closes |
| Bottom of the left list, below Pipelines | **History (N)**, N = E1 `archived` + the length of E15 `archived`; only when N > 0. Closed by default; a click opens it |
| History, group "Runs" | One row per run of E1 `?archived=1`, read when History opens and on the 5 s tick while it is open: id · the §15.1 words (done · merged, stopped, ready to start) · cost · the day of `archived.at` · **Restore**. A click on the row opens the run as today; its header says "in History" |
| History, group "Pipelines" | One row per E15 `archived` entry: the name (purpose as tooltip) · **Restore**. No open: restore first |
| After Restore | One click, no confirmation. The run returns to the run list (by `updated`, so near the top); the pipeline to Pipelines. A `409` shows under the row |
| A run that goes to History while open | It stays open, its header says "in History"; its row leaves the list |

**Fixtures** (to be recorded):

| Path | Content |
|---|---|
| `web/fixtures/runs.json` | Gains `archived` (count) and `archived: null` on each row |
| `web/fixtures/runs.archived.json` | E1 `?archived=1`: a merged run (auto), a finished Just Claude chat (auto), a stopped run (user), a `ready` run (user) |
| `web/fixtures/templates.json` | Gains `archived`: `review-fix.tako` and `review-fix.2.tako` |
| `web/fixtures/history/` | `events.jsonl` files the fold rule is tested on, in Raku and TypeScript: 17.1's example; a `ready` run with `run-archived`, `run-restored` (still `ready`); a finished run reopened by E16 (out of History) |

**Changes elsewhere:**

| Where | Change |
|---|---|
| Section 6, "The run" | `ready` = no events other than `run-archived` and `run-restored` |
| E2 | Carries `archived`. `events` of a `ready` run may hold those two |
| E4, E16 | `409` for a run archived by hand (17.2) |
| runner.md §3 | The two events |
| Recovery | Unchanged. It must never take up a `ready` run that was archived: the fold change above keeps it `ready` (Server.rakumod:148) |

### 17.8 Open for the maintainer (a yes takes the default)

1. **Finished runs in the main tree** (Just Claude after Done, imported
   runs) go to History by themselves? Default **yes**: there is nothing to
   merge; continuing one (E16) brings it back.
2. **A `ready` run never started** can be archived? Default **yes**.
3. **A run with a result to merge:** Archive refuses ("Merge or discard
   it"), no "archive anyway"? Default **yes, refuse**: both send it to
   History, and History never hides unmerged work.
4. **Archiving a pipeline a `ready` run names** is allowed, and that run
   shows a problem until Restore? Default **yes**, no warning list.
5. **History closed by default**, Archive and Restore one click with no
   confirmation? Default **yes**: nothing is lost, Restore undoes it.

### 17.9 Out

Not asked: a real delete or "empty History"; archiving shipped or home
templates (not files of this project; hiding them would need a list, a
second store); a date on archived pipelines (templates have no log, and a
rename keeps the file's time); search in History; Archive in the run header.

### 17.10 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| `events.jsonl` is the only truth; nothing is stored that it could not rebuild | law | overview.md:84-96, runner.md:14-16 |
| Write first, then act; the UI changes only from events | law | runner.md:17-20, api.md:39-41 |
| One runner per run writes its log, under `runner.lock` | law | runner.md:222-227 |
| Started runs are frozen; a `ready` run follows its template | law | ADR-007, api.md:1510-1515 |
| Tako writes only `.tako/` and `~/.tako/` | law | api.md:1312-1319, 2050 |
| Nothing is deleted (maintainer, 2026-11-27) | law (the ask) | this section |
| A rename within one file system is atomic and keeps the bytes and the modified time | platform | POSIX `rename(2)` |
| Git shows a moved tracked file as a rename once both paths are staged | platform | git rename detection |
| `.tako/.gitignore` holds `runs/` only, so `.tako/archive/` is tracked | our code today | runner.md:343 (R6) |
| `ready` = no events at all; any event folds to a state, `running` by default | our code today, changed | State.rakumod:246-251, web/src/fold.ts:209, App.tsx:312 |
| Recovery takes up every run that folds to `running`, `waiting` or `paused` | our code today | Server.rakumod:148 |
| Every event sets `updated` | our code today | State.rakumod:216 |
| E4 only for `ready` | our code today | Server.rakumod:979 |
| The lookup reads only `*.tako` directly in `.tako/` and `~/.tako/`, no subfolder | our code today | Runs.rakumod:40-52 |
| A broken file shadows only from `.tako/` itself | our code today | Runs.rakumod:74, 88-94 |
| E1 loads and folds every run on every call | our code today | Runs.rakumod:287-297 |
| E29 re-folds a run when its log's size changes | our code today | Attention.rakumod:78-95 |
| Needs you: a wait other than `turn`, or a result with files | our code today | State.rakumod:287-297, status.ts:32-34 |
| "done · no changes" = committed, no files | our code today | status.ts:91-96 |
| After E21 or E22, E16 is off | our code today | api.md:1089-1090 |
| The Pipelines list shows E15 `source: repository` only | our code today | PipelineList.tsx:20-24 |
| Project routes take only `runs`, `templates`, `framework`, `agents` | our code today, extended (`archive`) | Server.rakumod:423 |
| One server lock for every template write | our code today | Server.rakumod:43, 660, 692, 732 |

## 18. One list for all projects, runs as tabs

**Accepted 2026-11-27** (maintainer: yes to all four defaults in 18.12) ([ADR-019](decisions/ADR-019-all-projects-one-list-runs-as-tabs.md)).
The maintainer's asks (2026-11-27), step 2 of the Quiet restyle (layout:
[style.md](design/style.md) "Structure"): (1) every project's runs in one
left list, grouped under letter badges; (2) open runs as tabs on top, like
an editor; (3) a thin icon rail on the far left. One new endpoint (E33).
No new event; nothing new on the server's disk. The browser keeps which tabs
are open, as it keeps the last project today (remember.ts).

### 18.1 E33 `GET /api/all-runs`

The left list for every project, in one call.

```json
GET /api/all-runs
200 {"projects": [
  {"id": "-Users-you-dev-Tako", "name": "Tako", "path": "/Users/you/dev/Tako",
   "history": {"runs": 12, "pipelines": 1},
   "runs": [
     {"id": "2026-11-27-feature-run-status", "pipeline": "feature", "state": "running", "waits": [],
      "started": "2026-11-27T10:02:11+01:00", "updated": "2026-11-27T10:09:40+01:00", "cost": 0.84,
      "problems": null, "imported": null, "archived": null,
      "worktree": {"branch": "tako/2026-11-27-feature-run-status", "state": "open", "files": []}}]},
  {"id": "-Users-you-dev-blog", "name": "blog", "path": "/Users/you/dev/blog",
   "history": {"runs": 3, "pipelines": 0},
   "runs": [
     {"id": "2026-11-27-bugfix-tkt-1301", "pipeline": "bugfix", "state": "waiting",
      "waits": [{"block": "approve", "reason": "gate", "tool": null}],
      "started": "2026-11-27T09:14:02+01:00", "updated": "2026-11-27T09:44:30+01:00", "cost": 1.12,
      "problems": null, "imported": null, "archived": null,
      "worktree": {"branch": "tako/2026-11-27-bugfix-tkt-1301", "state": "open", "files": []}}]}
]}
```

| Field | Rule |
|---|---|
| `projects` | Every E13 project that has a `.tako/` folder, in E13's order. A project without one has no runs, pipelines or History; New run still lists it (from E13) |
| `runs` | E1's rows (§2 E1, §15.2, §17.3) without `waiting`: same fields, same order, History left out. May be empty |
| `problems` | For a `ready` run: counted as E1 counts them. For a started run: `null`, not checked (it is frozen; the words read `problems` only for `ready`, status.ts:76-80; E2 still has the full list) |
| `history.runs` | E1's `archived` count for the project |
| `history.pipelines` | The `*.tako` files directly in `.tako/archive/` (§17.5) |
| `usage` | Top level, beside `projects`: the newest Claude usage reading, or `null` when none was seen yet (§20) |

Never `404`. Nothing anywhere: `{"projects": []}`. A project whose folder or
`.tako/runs/` cannot be read is left out, as in E29.

### 18.2 Fresh and cheap

- **The E29 memo, widened.** E33 reads the run memo of §15.4
  (Attention.rakumod:60-65). Its facts grow to the E1 row: `pipeline`,
  `started`, `cost` and `imported` come from the same fold. One memo, two
  readers; still keyed by the size and modified time of `events.jsonl`,
  still never read by a POST.
- **A `ready` run has no log**, so the memo never holds it. E33 loads it as
  E1 does (parse, then check) on every call: its problems depend on template
  and agent files that no stat here covers. Such runs are few: E11 starts
  its run at once.
- **An unchanged poll costs:** two stats for the project list; per project
  with `.tako/`: one listing of `.tako/runs/`, one stat per run, one listing
  of `.tako/archive/`. No log read, no git.
- **Polled** every 5 s while the page is visible, one read at a time, and
  once when it shows again (§15.4). The UI stops polling E1 and E29.
- **Small:** History is left out, and finished runs go there by themselves
  (§17.1 rule 2), so the answer holds the live runs only.
- **No SSE**, for the reasons of §15.7.

**Why not E1 per project:** E1 parses and checks every run on every call
(Runs.rakumod:222-262, 296-297). Polling it for N projects is N times that,
every 5 s, over N requests that share the browser's six connections with
the open run's stream.

### 18.3 What E33 replaces

| Today | With E33 |
|---|---|
| E1 polled for the chosen project (App.tsx:262-295) | E33 polled. E1 stays for History's `?archived=1`, the tests and the CLI |
| E29 polled for the "waiting in" line | Needs-you comes from E33's rows (status.ts). E29 is removed (18.12 #1, done 2026-11-27) |
| Block titles of waiting rows: one E2 per waiting run (App.tsx:152-164) | Unchanged, now across projects; asked once per run |
| `/api/runs…`, the alias for the first project (Server.rakumod:404-409) | Unchanged. E33 is a new path, so the alias keeps its meaning |

### 18.4 The left list

| Part | Shows |
|---|---|
| Head | "Runs" · **+** (add a project by path, E14) · **New run** |
| Group | One per E33 project with at least one run: chevron · badge · name (path as tooltip) · how many runs · `! N` in amber text when N runs need you. Hover or focus: a **+** for "New run here" |
| Rows | As today (style.md "Side column rows"), one per run of the group, in E33's order. The badge is not repeated per row |
| Group order | Groups with a run that needs you first, then the rest; inside each, E33's order. A group moves only when its needs-you changes |
| Open or closed | Default: open when it has a run that needs you, or holds the active tab; closed otherwise. A click toggles; the choice is kept per browser (18.7). A group that starts to need you opens again |
| **+** | A path field under the head (E14). Added: New run opens with that project chosen (it has no runs, so no group yet). A refusal shows under the field, in the server's words |

Gone: the project picker (ProjectPicker.tsx, App.tsx:948-950), the "N
waiting in other project" line (App.tsx:928-947), and the per-project
blocks under the list (App.tsx:951-1048), moved by 18.9.

### 18.5 The rail

Three items, top to bottom (four since 2026-11-29: **Sessions** after History, §27.5, ADR-027). One view at a time; the view is kept per browser.

| Item | Shows in the side column |
|---|---|
| **Runs** (default) | The list of 18.4 |
| **Pipelines** | A group per E33 project, open by default (UX, 2026-11-27); a group with archived pipelines shows "N archived · in History", a link to History. Opening one reads its E15; rows as PipelineList today (open in a builder tab, Run, Archive) and **New pipeline** at the group's foot |
| **History** | A group per E33 project whose `history.runs` + `history.pipelines` > 0, open by default (UX, 2026-11-27). Opening one reads E1 `?archived=1` and E15 `archived` for it, again on each 5 s tick while open; rows and Restore as §17.7 |

- While Pipelines or History shows, the Runs item carries `! N`: the runs
  that need you, over all projects. Read from E33, which keeps polling.
- No Settings item (18.12 #4).

### 18.6 Tabs

A tab is a run (`project`, `run`) or a pipeline in the builder (`project`,
`name`). New run is a panel over the active tab, not a tab (18.12 #3).

| Action | Result |
|---|---|
| Single click on a row | Opens it as the **preview** tab (title in italics), in place of the current preview. Already open: activates it |
| Double click on a row or on the preview tab | The tab is **kept** (pinned): no italics, never replaced |
| Typing in the tab (a chat message, the start panel), an answer or an edit | The tab is **kept** (UX, 2026-11-27); unsent chat text stays per open tab until it is sent or the tab closes |
| Any POST from the tab (E4 to E8, E16, E17, a chat message, E21, E22, E31; E28 and E30 in the builder) | Keeps it |
| E11 from New run | The new run opens kept and active |
| Close | × or middle click, always. Alt+W closes the active tab only when the focus is not in a text field, a textarea or CodeMirror (there, on a Mac, Option+W types `∑`) (18.12 #2). The active tab passes to its left neighbour, else its right one, else nothing |
| Where a new tab goes | Right of the active tab. A preview that is replaced keeps its place |

- **A tab shows** the badge · the run's name, cut in its middle · its
  status sign (style.md "Status language") · ×. The sign comes from E33's
  row; for the active tab, from its live fold. A pipeline tab: badge ·
  `pipeline <name>`.
- **One stream.** Only the active tab holds E3 (and E12 when shown).
  Activating a tab reads E2 and opens E3 with `after` (§3), as opening a
  run does today. Its view (the chosen block, Expand) stays in memory for
  the session, never in storage.
- **Gone things close.** A run or template that answers `404`, or a project
  E13 no longer lists, closes its tab on load or activation. A run in History
  still opens (its header says "in History", §17.7).
- **No tab:** "Nothing open. Pick a run on the left, or New run." On a
  first load with no saved tabs and no run in the URL, the first run that
  needs you opens as the preview (as App.tsx:248-252 does now).

### 18.7 The URL and the saved tabs

- **The URL names the active tab only:** `?project=P&run=R` (as url.ts
  today, so old links work) or `?project=P&pipeline=NAME`. No tab: no query.
- **Switching tabs replaces the URL** (`replaceState`), never pushes. Back
  and forward no longer move between runs; the popstate handler
  (App.tsx:227-236) goes.
- **On load:** the saved tabs come back; then the URL's tab is activated,
  added as the preview when it was not saved. A pasted link opens.
- **Storage:** one key, `tako.workspace`, in `localStorage`:

```json
{"v": 1, "view": "runs", "active": 0,
 "tabs": [{"kind": "run", "project": "-Users-you-dev-blog", "run": "2026-11-27-bugfix-tkt-1301", "kept": true},
          {"kind": "pipeline", "project": "-Users-you-dev-Tako", "name": "review-fix", "kept": false}],
 "open": {"-Users-you-dev-blog": true}}
```

- Read and write in `try`/`catch`, as remember.ts:5-18. Blocked, missing,
  unparseable or another `v`: an empty workspace, never an error.
- **Addresses and choices only:** never a state, cost, wait or event. A
  tab's status always comes from E33 or its run's fold.
- `tako.project` (remember.ts) now means "the project of the last New
  run": New run's default.
- The recorded runs (18.10) use `tako.fixtures.workspace`, so recorded
  tabs never mix with real ones.

### 18.8 New run

- **Project** is its first field: every E13 project, default `tako.project`,
  else E13's first. A group's **+** chooses that project.
- Under it, for the chosen project: framework readiness and Make it ready
  (§14.4, ProjectReadiness.tsx) and the framework with Make default (§12.5),
  moved here from under the picker. Changing the project reads its E15.
- Header: `new run · <badge> <name>` (§15.5a).
- After E11: the run opens as a kept, active tab; `tako.project` is set.

### 18.9 Where the per-project things go

| Thing | Today | Proposed |
|---|---|---|
| Project picker | Top of the list | Gone: the groups, and New run's project field |
| "N waiting in other project" | Above the picker | Gone: needs-you groups come first and open; the rail's `! N` |
| Framework ready | Under the picker | New run, for the chosen project |
| Framework default | New run (§12.5) | Unchanged |
| Pipelines, New pipeline | Under the run list | Rail: Pipelines |
| History | Bottom of the list | Rail: History |
| Add project by path | Inside the picker | **Add project…**, the last item of New run's Project list (UX, 2026-11-27: a "+" in the runs list read as "new run"); with no project yet, the path field shows in the Runs view |
| The project in every header (§15.5a) | Name | Badge and name |

### 18.10 The recorded runs (fixture server)

- `fixtureServer().allRuns()` answers E33 by folding its in-memory sources,
  as `attention()` does today (fixtureSource.ts:633-645): an answer given in
  a recorded run shows in the list.
- It needs a project, not first in E13's order, with a run that waits: add
  `web/fixtures/blog.runs.json` (a gate wait), loaded by the name rule
  that loads `notes.runs.json` (fixtureSource.ts:495-498).
  `projects.json` keeps one project with no runs, seen only in New run.
- `web/fixtures/all-runs.json`, recorded from the real server (three
  projects: one with a wait, one with nothing waiting, one with History
  only). The Raku and TypeScript tests check the row shape, the order and
  needs-you against it, as `attention.json` does now.
- `attention()` and `attention.json` went with E29 (2026-11-27). The Raku
  test writes `all-runs.json` again with `TAKO_RECORD_FIXTURES=1`
  (t/33-all-runs.rakutest).

### 18.11 Out

Not asked: dragging tabs, split views, "close others", tabs shared across
browsers, a Settings view, searching projects, hiding or removing a project,
notifications.

### 18.12 Decided (maintainer, 2026-11-27)

1. **Yes. E33 replaces E29.** E29 goes once `web/` reads E33; needs-you is
   derived from E33's rows.
2. **Yes. Close key: Alt+W** (Option+W), only when the focus is not in a text
   field, a textarea or CodeMirror: there, on a Mac, Option+W types `∑`. × and
   middle click always work. Browsers keep Cmd/Ctrl+W for themselves.
3. **Yes. New run is a panel, the builder a tab.** New run lives seconds and
   ends in a run tab; a pipeline is worked on for minutes.
4. **Yes. No Settings item on the rail.** The framework is chosen in New
   run, the theme follows the system.

### 18.13 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| `events.jsonl` is the only truth; nothing is stored that it could not rebuild | law | overview.md:69-96 |
| Backend and frontend meet only at the API; the UI builds against recorded runs | law | overview.md:65-67 |
| One local server on 127.0.0.1 serves many projects | law | api.md §1, §9.1 |
| Amber means "needs you", blue means "chosen"; nothing else is coloured | law (style) | style.md:3 |
| A browser keeps at most 6 HTTP/1.1 connections per host; each open SSE stream holds one | platform | Server.rakumod:168-219 speaks HTTP/1.1 only |
| Chrome, Edge, Firefox and Safari keep Cmd/Ctrl+W, T and N; a page cannot stop them (to confirm in each browser before building) | platform | browser reserved shortcuts |
| `localStorage` is per origin: `127.0.0.1:8256`, `localhost:8256` and Vite's port each keep their own; it may be blocked | platform | Web Storage |
| `replaceState` changes the URL without a history entry | platform | History API |
| E1 parses and checks every run on every call | our code today | Runs.rakumod:222-262, 296-297 |
| The run memo folds a run without a graph, re-folded on a stat change | our code today, widened | Attention.rakumod:60-108 |
| The UI polls E1 and E29 every 5 s while visible | our code today, changed | App.tsx:262-295 |
| The URL is `?project=&run=`; choosing a run pushes; Back switches runs | our code today, changed | url.ts:1-23, App.tsx:227-236, 707 |
| The last project is kept in `localStorage`, read in `try`/`catch` | our code today | remember.ts:1-18 |
| Picker, "waiting in" line, readiness, Pipelines and History sit in one `<nav>` | our code today, changed | App.tsx:927-1048 |
| The first waiting run opens when the URL names none | our code today | App.tsx:248-252 |
| Status words read `problems` only for `ready` | our code today | status.ts:76-80 |
| `/api/runs…` is the first project's alias, used by nine Raku test files | our code today | Server.rakumod:404-409 |
| The fixture server builds E29 from its sources; extra projects load by `<name>.runs.json` | our code today | fixtureSource.ts:495-498, 633-645 |
| The mock-up's badge is green (`#5fb865`, the done colour) | our code today, changed | style-directions.html:87 |

## 19. Multi-repo runs

**Accepted 2026-11-27** (maintainer: yes to all five defaults in 19.15) ([ADR-020](decisions/ADR-020-multi-repo-runs.md)).
The maintainer's case (2026-11-27): working in the backend repository, he
delegates part of a feature to the frontend engineer of the frontend
repository. Today: two runs, the spec passed by hand. Facts from the
[probe](decisions/notes/multi-repo-probe.md). Two phases:

| Phase | What | Language |
|---|---|---|
| 1 | **Just Claude with a second repo.** A chat in the main tree also works in other projects' main trees, with their agents and skills | Unchanged |
| 2 | **A stage in another project.** `stage ui: frontend/frontend-engineer <- spec`: the agent comes from that repository and works in its own worktree there; one result per repository, merged separately | A project prefix on an agent name (19.9) |

Phase 1 is complete below. Phase 2 is written far enough to accept the
language change; its endpoints follow the same shapes.

### 19.1 A project's handle (both phases)

The name a project goes by in `.tako` text and file names. E13 gains `handle`.

| Rule | |
|---|---|
| Form | The folder name, lower-cased, each run of characters other than `a-z0-9` as one `-`, no `-` at either end. `Tako` → `tako`, `blog_server` → `blog-server` |
| Clash | Two E13 projects with one handle: each becomes `<parent folder>-<handle>` by the same rule (`client-a-frontend`). Still clashing: `null` |
| Not nameable | Not a `name` of syntax.md §2 (starts with a digit) or a reserved word, or `turn-N` (a turn's diff file name): `null` |
| Home | A run's own project. Its handle is allowed and means "home" |

```json
GET /api/projects
200 {"projects": [
  {"id": "-Users-you-dev-shop-api", "name": "shop-api", "handle": "shop-api", "path": "/Users/you/dev/shop-api", "…": "…"},
  {"id": "-Users-you-dev-shop-web", "name": "shop-web", "handle": "shop-web", "path": "/Users/you/dev/shop-web", "…": "…"}
]}
```

A handle is resolved once, at start, and frozen in `run-started` (19.2).
A later clash or rename never changes a started run.

### 19.2 `run-started` gains `projects` (both phases)

Every project the run works in besides its home, handle → real path.
Absent for a run in one repository.

```json
{"seq":1,"time":"2026-11-27T10:00:02+01:00","type":"run-started","pipeline":"solo","parameters":{"task":"Add the discount field to the order API and show it in the cart.","context":""},"skipped":[],"conductor":"tako","framework":{"name":"full","…":"…"},"projects":{"shop-web":"/Users/you/dev/shop-web"},"append_file":"append.md"}
```

`append_file` (phase 1, 19.4): the text Tako appends to the chat's system
prompt, frozen in the run folder; absent without `projects`.

### 19.3 Phase 1: E11 takes `projects`

```json
POST /api/projects/-Users-you-dev-shop-api/runs
{"template": "solo", "parameters": {"task": "Add the discount field to the order API and show it in the cart."},
 "projects": ["-Users-you-dev-shop-web"]}
200 {"id": "2026-11-27-solo-add-the-discount-field", "seq": 1}
400 {"error": "Only Just Claude can work in a second repository for now; template bugfix works in a worktree."}
400 {"error": "shop-web has no handle Tako can use: two projects are called frontend (/a/frontend, /b/frontend)."}
409 {"error": "Claude is working in shop-web's main tree (2026-11-27-solo-fix-cart-css). Wait for its turn to end, or press Stop.",
     "run": "2026-11-27-solo-fix-cart-css", "run_project": "-Users-you-dev-shop-web"}
```

- `projects`: E13 ids. Optional. Only for a template E15 marks `tree: main`
  (Just Claude); else `400`. Each must be listed in E13, not the home
  project, listed once, and have a `handle`; else `400`.
- Step 2 of §9.3 (`409` for a busy main tree) applies to every project named.
- Frozen in step 4 as `run-started.projects` and `<run>/append.md`.
- No adding or removing a project once the chat has started (19.15 #2).

### 19.4 Phase 1: the chat process

The chat keeps its cwd in the home main tree. Per project in `projects`:

| What | How | Fact |
|---|---|---|
| Write access | `--add-dir <path>` | Under `acceptEdits` it grants writes (probe 5) |
| Its skills | Loaded by `--add-dir` | Verified (probe 1) |
| Its agents | Passed inline in the chat's `--agents` JSON as `<handle>-<name>` (`shop-web-frontend-engineer`), from its `.claude/agents/*.md`, each prompt opened with the line below. Never written to a file | `--add-dir` also loads them under their plain names, but the same names exist in both repositories and have drifted; the home copy wins under the plain name, the prefix keeps them apart (V21, verified) |
| Its `CLAUDE.md` | Not loaded by Claude Code. `append.md` names it and tells Claude to read it before working there | Probe 1: not even with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` |
| Its MCP servers, settings | Not loaded: they follow the cwd | Out (19.14) |

The line opening each inline agent's prompt, and the section of `append.md`:

```
You work in the repository shop-web at /Users/you/dev/shop-web. Your cwd is another
repository: use absolute paths under /Users/you/dev/shop-web, and run commands as
`cd /Users/you/dev/shop-web && …`. Read /Users/you/dev/shop-web/CLAUDE.md first.
```

A subagent always runs in the session's cwd (probe 1); this line is how it
finds its repository. `append.md` = the framework's frozen prompt
(`framework.md`, §12.3) followed by one such section per project, passed as
the one `--append-system-prompt-file`. It replaces `framework.md` on the
command line for this run only, on every launch and `--resume`.

### 19.5 Phase 1: one working turn per tree, across projects

A working turn of such a chat holds its home main tree **and** each
project's main tree (§10.1, §11.2). "A block works in P's main tree" now
also counts every run, in any project, whose `run-started.projects` names
P's path and whose chat turn is working.

| Call | `409` when (added) |
|---|---|
| E11, E4 of a main-tree run in P | Such a chat's turn is working |
| E21 merge into P | The same |
| E5 `answer` in the chat | A block of another run works in any tree the chat holds |

The server finds these runs in the run memo (§18.2), whose fold gains
`projects`. Today `!busy` reads only P's own runs (Server.rakumod:929-939).

Every answer that names the busy `run` (the `409`s above, E4, E5, E11, E16,
E21, and E20's `run`) also carries `run_project`: the E13 id of the
project that run belongs to, which is not P when another project's chat
holds P's tree (added 2026-11-28, so the UI opens the right run).

### 19.6 Phase 1: diffs per tree

Each field that names the chat's git tree (`tree` on `block-started`,
`block-continued`, `block-waiting` `turn`) gains a sibling `trees`:
`{"shop-web": "<tree>"}`. Each turn and the Done write one diff per
project next to today's: `blocks/work.1.turn-2.shop-web.diff`,
`blocks/work.1.shop-web.diff`. `block-finished` gains
`project_files: {"shop-web": ["src/Cart.tsx"]}`.

```
GET /api/projects/-Users-you-dev-shop-api/runs/2026-11-27-solo-add-the-discount-field/blocks/work/1/diff?project=shop-web
200  diff --git a/src/Cart.tsx b/src/Cart.tsx …
```

E10 without `project`: the home diff, as today. These diffs are records
only: nothing is merged, the chat edits the main trees as Just Claude does.

### 19.7 Phase 1: E1, E33, the UI

- **The run is listed once, under its home project.** E1 and E33 rows gain
  `projects`: the E13 ids of the other projects (`[]` without). History,
  needs-you and Archive are unchanged.
- **New run**, when the template's `tree` is `main`: "Also work in", a
  multi-select of the other E13 projects with a handle. Sent as E11 `projects`.
- **Run header and row:** the home badge, then each other project's badge,
  path as tooltip.
- **Chat diff view:** one section per tree, home first, each headed by its badge.

### 19.8 Phase 1 worked example

```json
{"seq":1,"time":"2026-11-27T10:00:02+01:00","type":"run-started","pipeline":"solo","parameters":{"task":"Add the discount field to the order API and show it in the cart.","context":""},"skipped":[],"conductor":"tako","framework":{"name":"full","prompt_file":"framework.md","…":"…"},"projects":{"shop-web":"/Users/you/dev/shop-web"},"append_file":"append.md"}
{"seq":2,"time":"2026-11-27T10:00:03+01:00","type":"block-started","block":"work","exec":1,"performer":"claude","session":"4e1a…","round":1,"turn":1,"mode":"acceptEdits","stream":0,"message":"Add the discount field…","tree":"9c0e…","trees":{"shop-web":"51d2…"}}
{"seq":3,"time":"2026-11-27T10:06:40+01:00","type":"block-waiting","block":"work","exec":1,"reason":"turn","turn":1,"cost":0.92,"duration":397,"tree":"a311…","trees":{"shop-web":"7f04…"},"choices":["answer","accept"]}
{"seq":4,"time":"2026-11-27T10:09:12+01:00","type":"human-answered","block":"work","exec":1,"waiting":3,"choice":"accept"}
{"seq":5,"time":"2026-11-27T10:09:12+01:00","type":"block-finished","block":"work","exec":1,"duration":550,"files":["src/main/kotlin/Order.kt"],"project_files":{"shop-web":["src/Cart.tsx"]}}
{"seq":6,"time":"2026-11-27T10:09:12+01:00","type":"run-finished","duration":550,"cost":0.92}
```

The process (cwd `/Users/you/dev/shop-api`) is started with, among its usual flags:

```
--add-dir /Users/you/dev/shop-web
--append-system-prompt-file /Users/you/dev/shop-api/.tako/runs/2026-11-27-solo-add-the-discount-field/append.md
--agents {"shop-web-frontend-engineer": {"description": "…", "prompt": "You work in the repository shop-web at …\n\n<body of shop-web/.claude/agents/frontend-engineer.md>"}, …}
```

### 19.9 Phase 2: the language (built 2026-11-28, 2d5f606)

An agent may be named with a project in front: `PROJECT/AGENT`. Everywhere
an agent is named: a stage's performer, an `agent` parameter's default, a
value in `start`. syntax.md §10 has the grammar.

```
pipeline fullstack(task: text, api: agent = backend-engineer, web: agent = shop-web/frontend-engineer) {
  stage spec: analyst <- task
  gate approve-spec <- spec
  stage build: api <- spec
  stage ui: web <- spec, build.diff
  stage qa: shop-web/qa-engineer <- spec, ui.diff
}
```

| Rule | |
|---|---|
| Meaning | The agent file comes from that project (its `.claude/agents/`, then `~/.claude/agents`), its contract from that project's `.tako/agents.tako`, and the stage works in that project's worktree of the run |
| Resolution | The prefix is a handle (19.1), resolved against E13 at check time and frozen at start (19.2) |
| Not prefixed | A skill (`/name`), a `run` command, a gate: they belong to the home project. A skill of another repository is deferred (its agents can call it: the stage's cwd is that repository) |
| C10, extended | A prefix names exactly one project with a handle, and that project has the agent. Messages: `"shop-wb" is no project Tako knows — add it (New run → Add project…) or check the spelling.`; `"frontend" names two projects (/a/frontend, /b/frontend): write a-frontend or b-frontend.` A broken `.tako/agents.tako` in another project is reported only in files that name that project (Parse.rakumod:56-60) |
| Stage graph (§4) | `performer` gains `project`: `{"kind": "agent", "name": "qa-engineer", "project": "shop-web"}`; `null` when not prefixed. A `start` value keeps the text: `{"kind": "name", "value": "shop-web/frontend-engineer"}` |
| Builder | E28 `add-stage` and `set-agent` accept `PROJECT/AGENT`. E25 gains `projects` (built, d3439d6): per other E13 project with a handle and its own `.claude/agents/*.md`, `{"id", "handle", "agents": [same rows as E25]}`, so the sidebar groups them; a project with none is left out. `~/.claude/agents` are not repeated: they are already in the home list (Server.rakumod:486) |

Admission (building-blocks.md §2). This changes the form of the performer;
it adds no item, so the language stays at 12. It replaces the Deferred
`in` per block, whose trigger was "a pipeline spanning two repositories".

| Test | Answer |
|---|---|
| T1 Evidence | The maintainer's backend → frontend delegation (2026-11-27); today two runs and a hand-carried spec |
| T2 No substitute | Two runs cannot pass `spec` or `build.diff`. The agent's name alone is ambiguous: all 9 frontend agent names also exist, drifted, in the backend repository (probe 3) |
| T3 Visible | The agent field of a card, with the project's badge; the stage's status as today |
| T4 Bounded | The project comes from Tako's list, never invented, never computed with |
| T5 One sentence | "A stage can run an agent from another of your projects, and it then works in that project." |

### 19.10 Phase 2: where each block works

| Block | Works in |
|---|---|
| Stage with a prefix naming another project P | P's worktree of the run: `~/.tako/worktrees/<P-id>/<run-id>`, branch `tako/<run-id>` in P |
| Every other block | The home tree, as §11.1 |
| A pipeline of one interactive stage with a prefix | P's worktree (the main-tree exception is for Just Claude only) |

- **Lazy.** P's worktree is made right before the first block that works
  in P: base (objects only, §11.3), `worktree-created` with `project`, `git
  worktree add`, setup from P's main tree, then `block-started`. Its base is
  P's tree at that moment. A block skipped by `when` never makes one. The
  home worktree is still made at start, as today.
- **Run id** free across repositories: E11 adds `-2`, `-3` until the id has
  no run folder or worktree folder of that id and no `tako/<id>` branch in
  any project the pipeline names (built, QA 2026-11-28). For E4, and as the
  backstop for a race, an existing branch in P fails the block
  `cannot-start` with the detail `Branch tako/<id> already exists in shop-web` (built, Runner.rakumod:355).
- **Inputs are text**, as today. A diff from a block in another repository
  than the taking block's is headed `## <block>.diff (repository <handle>)`,
  e.g. `## build.diff (repository shop-api)` (built, Runner.rakumod:784).
- **Frameworks.** The run's framework (§12.4, default: the home project's)
  applies to every process in every repository. Each stage still loads its
  own repository's `.claude/`, `CLAUDE.md`, `.mcp.json` and MCP entry,
  because its cwd is that repository's worktree. P's default framework is
  not used.
- **`parallel`:** R2 as before.

### 19.11 Phase 2: events and the fold (built 2026-11-28, d3439d6)

| Event | Gains |
|---|---|
| `run-started` | `projects` (19.2): every handle the frozen pipeline and its start name, resolved |
| `block-started` | `project`: the handle, only when the stage works in another project. Its `tree`, `files` and diff are of that tree |
| `worktree-created`, `-committed`, `-merged`, `-discarded`, `-removed`, `-failed` | `project`: the handle; absent for the home worktree |

**The fold** gives `worktrees`: one entry per `worktree-created`, home first,
each the §11.3 object plus `project` (`null` for home). The rules of §11.3
apply per entry: `open` until a `worktree-committed` of that project
follows its last block event in that project. The end (runner.md §12)
commits every worktree, one `worktree-committed` each. `worktree` stays,
meaning the home entry, until `web/` reads `worktrees`, then it goes.

### 19.12 Phase 2: one result per repository (built 2026-11-28, d3439d6)

Git cannot merge two repositories in one step (probe 4): a "merge both"
could half succeed. Each worktree is a result of its own.

**Rows** (Runs.rakumod:280-290). E1 and E33 rows gain `worktrees`:
`[{"project": null | handle, "branch", "state", "files"}]`, home first,
`[]` without worktrees. `worktree` (the home entry, `null` without) and
`projects` (19.7) stay. E2 gains `worktrees`: the full fold entries of 19.11,
each with `project` (State.rakumod:309-311).

```json
{"id": "2026-11-27-fullstack-discount", "state": "finished", "…": "…",
 "worktree": {"branch": "tako/2026-11-27-fullstack-discount", "state": "committed", "files": ["src/main/kotlin/Order.kt"]},
 "worktrees": [{"project": null, "branch": "tako/2026-11-27-fullstack-discount", "state": "committed", "files": ["src/main/kotlin/Order.kt"]},
               {"project": "shop-web", "branch": "tako/2026-11-27-fullstack-discount", "state": "merged", "files": ["src/Cart.tsx"]}],
 "projects": ["-Users-you-dev-shop-web"]}
```

| Endpoint | Change |
|---|---|
| E19 diff | `GET …/diff?project=<handle>`. File `result.diff` (home), `result.<handle>.diff` |
| E20 check | `GET …/merge?project=<handle>`. `into`, `dirty`, `busy_git`, `run` (with `run_project`) are judged in that project's main tree |
| E21 merge | `POST …/merge` `{"project": "shop-web"}`. The commit message ends `Tako run <id> (from <home folder name>)`; the conflict text says `conflicts with <into> in <handle>: … Merge it yourself there` |
| E22 discard | `POST …/discard` `{"project": "shop-web", "force": false}` |
| All four | No `project`: home. `404` `Run <id> has no worktree in <handle>.` when the run has none there; `400` when `project` is not a text (Server.rakumod:192-199, 1326-1365) |

```json
POST /api/projects/-Users-you-dev-shop-api/runs/2026-11-27-fullstack-discount/merge  {"project": "shop-web"}
200 {"seq": 14}
409 {"error": "The run's change conflicts with main in shop-web: src/Cart.tsx. Merge it yourself there: git cherry-pick tako/2026-11-27-fullstack-discount, then press Clean up.",
     "conflicts": ["src/Cart.tsx"]}
```

- **Result panel:** one section per worktree, home first, headed by badge,
  name and branch; each with its files, diff, Merge / Discard / Clean up.
- **Needs you** (§15.1): any entry `committed` with files. Words: "waiting
  for you · result to merge", plus the handles when not all of them.
- **History** (§17.1 rule 2): every entry is merged, discarded, or (run
  `finished`) committed with no files. One merged and one open: the run
  stays in the list and needs you.
- **Archive** (§17.2): `409` while any entry has a result to merge.
- **Orphans** (E13): a folder or `tako/*` branch in P is not an orphan when
  a run of that id in any listed project names P in `run-started.projects`.
- **E1 and E33:** listed under the home project only; `projects` as in 19.7.

### 19.13 Phase 2 worked example (shortened)

```json
{"seq":1,"type":"run-started","pipeline":"fullstack","parameters":{"task":"Discount field","api":"backend-engineer","web":"shop-web/frontend-engineer"},"projects":{"shop-web":"/Users/you/dev/shop-web"},"…":"…"}
{"seq":2,"type":"worktree-created","path":"/Users/you/.tako/worktrees/-Users-you-dev-shop-api/2026-11-27-fullstack-discount","branch":"tako/2026-11-27-fullstack-discount","base":"5e0c…","head":"c2a8…","setup":[]}
{"seq":9,"type":"worktree-created","project":"shop-web","path":"/Users/you/.tako/worktrees/-Users-you-dev-shop-web/2026-11-27-fullstack-discount","branch":"tako/2026-11-27-fullstack-discount","base":"81fe…","head":"77b0…","setup":[{"path":"node_modules","how":"clone"}]}
{"seq":10,"type":"block-started","block":"ui","exec":1,"performer":"shop-web/frontend-engineer","project":"shop-web","session":"d3c9…","round":1,"tree":"0a4e…"}
{"seq":12,"type":"worktree-committed","commit":"a7f9…","files":["src/main/kotlin/Order.kt"]}
{"seq":13,"type":"worktree-committed","project":"shop-web","commit":"e21b…","files":["src/Cart.tsx"]}
{"seq":14,"type":"worktree-merged","project":"shop-web","into":"main","onto":"9d3c…","commit":"b40a…"}
{"seq":15,"type":"worktree-removed","project":"shop-web"}
```

After seq 15 the run still needs you: the home result (seq 12) is not merged.

### 19.14 Out

Adding or removing a project once a chat has started; a second repository
for a chat stage of a pipeline (it would edit P's main tree from a pipeline
run); P's MCP servers and settings in a phase 1 chat; a skill from another
project; `run` and `gate` in another project; a "Merge all" button; a run
listed under several projects; `tako sessions` telling apart the sessions
of P's worktrees that belong to another project's run.

### 19.15 Decided (maintainer, 2026-11-27)

1. **Yes. Both phases, chat first.** Delegation is a chat today (the AI decides)
   and sometimes a fixed pipeline: build phase 1 now, phase 2 after it.
   Answer "only ever a chat" and phase 2 is dropped, with no language change.
2. **Yes. In a phase 1 chat, the second repository works in its main tree**, as
   Just Claude does and as your session reaches it today (`--add-dir` or
   absolute paths; we assume `--add-dir`). Its project is chosen at New run
   and fixed for the chat. Alternative: a worktree of it, merged after Done.
3. **Yes. The language takes the project prefix** `shop-web/frontend-engineer`
   (your sketch; one form of the performer, still 12 items), not the
   challenger's `in shop-web` per block (a 13th item, and it could put a
   backend agent in the frontend repository).
4. **Yes. A run is listed under its home project only**, with the other
   projects' badges on its row; never twice.
5. **Yes. Each repository's result is merged on its own** (git cannot do both
   at once), on branch `tako/<run-id>` in each, the id kept free across
   them; the run leaves the list only when every result is settled.

### 19.16 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| `events.jsonl` is the only truth; write first, then act | law | overview.md:69-96, runner.md §1 |
| Git cannot merge two repositories in one atomic step | law | probe 4 |
| Two agents editing one tree at once mix their diffs (R2, one working turn per tree) | law | runner.md §9 R2, api.md §11.2 |
| The language has 12 items; `in` per block is Deferred until a pipeline spans two repositories | law | building-blocks.md:85, :106-109 |
| Tako never edits agent or skill files; it writes only `.tako/` and `~/.tako/` | law | ADR-005, ADR-015 |
| `--add-dir B` loads B's agents and skills, not B's `CLAUDE.md` (also not with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`) | platform | probe 1 |
| A subagent always runs in the session's cwd; the Agent tool has no cwd | platform | probe 1 |
| Under `acceptEdits`, `--add-dir` grants writes | platform | probe 5, runner.md V14 |
| A session can be resumed from another cwd | platform | probe 2, worktree-probe row 5 |
| Which agent wins when the cwd and an `--add-dir` have one of the same name: the cwd's; an inline `--agents` one beats both (V21, verified) | platform | probe follow-up |
| Two append-prompt flags in one launch: unverified; one combined file avoids the question | platform | runner.md V16 |
| The performer is `<skill> \| <name>`; a name has no `/` | our code today, changed | Grammar.rakumod:37, :61 |
| An agent value in a default or `start` is a plain `name` | our code today, changed | Grammar.rakumod:22, :53 |
| Agents are read by Tako and passed inline; the agent's repository and the cwd are separate arguments | our code today | Claude.rakumod:30-55, Runner.rakumod:608-611 |
| One main tree per runner, one tree the stages change | our code today, changed | Runner.rakumod:27, :74-76 |
| The fold keeps one `worktree`: the first `worktree-created` | our code today, changed | Runner.rakumod:79-80, State.rakumod:201-218 |
| The home worktree is made at start | our code today | Runner.rakumod:210-225 |
| The worktree helpers already take the project | our code today | Worktree.rakumod:14-20 |
| The busy check reads only the project's own runs | our code today, changed | Server.rakumod:929-939 |
| An orphan is a worktree or `tako/*` branch with no run folder in that project | our code today, changed | Worktree.rakumod:59 |
| E13 `name` is the folder name, any case | our code today | Projects.rakumod:121 |
| Contracts are read per repository from `.tako/agents.tako` | our code today | Parse.rakumod:64-67 |
| Inputs are files handed over as text under `## <ref>` | our code today | Runner.rakumod:647, 662 |

## 20. Claude usage: E33 `usage`, E35

**Amended 2026-11-30 by §31** (ADR-031): E35 reads `claude -p "/usage"` at no
token cost, the haiku call below is only its fallback, and 20.1 row 1 no
longer holds.

Decided by the maintainer 2026-11-28, with a refresh button; facts from the
[usage probe](decisions/notes/usage-probe.md).

**Source.** Every `claude -p` stream carries at least one
`rate_limit_event` whose `rate_limit_info.unifiedWindows` holds
`five_hour` and `seven_day`, each with `utilization` (0 to 1), `resetsAt`
(Unix seconds) and `status`. Wherever Tako reads stream lines (a stage's
call, a chat's process), each such line is written to
`~/.tako/usage.json`, a temp file then rename (Usage.rakumod). It is
account state, not run state: no event, nothing in `events.jsonl`. The
numbers are account-wide, so they are only as fresh as Tako's last call
(`seen_at`); use in a terminal or VS Code shows at Tako's next call.

**E33** gains a top-level `usage`, read from that file with a stat-checked
memo (Attention.rakumod `usage`: read again only when its size or modified
time differs):

```json
GET /api/all-runs
200 {"projects": [...],
     "usage": {"five_hour": {"used": 0.43, "resets_at": "2026-11-28T12:50:00+01:00"},
               "seven_day": {"used": 0.76, "resets_at": "2026-11-28T22:00:00+01:00"},
               "seen_at": "2026-11-28T10:41:00+01:00"}}
```

| Field | Rule |
|---|---|
| `usage` | `null` when `~/.tako/usage.json` is missing or cannot be read |
| `five_hour`, `seven_day` | `{used, resets_at}`; `null` when the reading lacks that window |
| `used` | `utilization` as sent: 0 to 1, two decimals |
| `resets_at` | `resetsAt` as ISO 8601 with the local offset; `null` when absent |
| `seen_at` | When Tako read the line, ISO 8601 with the local offset |

**E35 `POST /api/usage/refresh`**, the refresh button. No body. Runs one
call with Tako's command (`--claude`, `TAKO_CLAUDE`) and environment:
`claude -p "Reply OK." --output-format stream-json --verbose --model haiku
--tools "" --no-session-persistence --setting-sources project,local
--strict-mcp-config`, in `~/.tako/tmp/usage` (its stream file is deleted
after). It costs about $0.002 per click and counts toward the 5-hour window
itself.

```json
POST /api/usage/refresh
200 {"usage": {"five_hour": {...}, "seven_day": {...}, "seen_at": "..."}}
409 {"error": "A usage refresh is already running. Wait for it to finish."}
500 {"error": "Claude Code not found (\"claude\"). Install it, or start Tako with --claude."}
500 {"error": "Claude Code answered without usage numbers (<first stderr line, or exit N>)."}
```

A failed refresh leaves `usage.json` as it was. Other methods: 405.

### 20.1 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The numbers exist only as the answer to a model call and are account-wide | law | usage probe, finding 2 |
| Every `-p` stream carries `unifiedWindows` (43 of 43 streams) | platform | usage probe, finding 1 |
| No machine-readable usage command outside a session; the statusline JSON runs only in the TUI | platform | usage probe, finding 3 |
| `--tools ""`, `--no-session-persistence`, `--strict-mcp-config` exist | platform | `claude --help`, 2.1.332 |
| The refresh call goes through `invoke`, the same reader as a stage | our code today | Claude.rakumod `invoke` |

## 21. Builder v2: move, repeat, plain words

**Accepted 2026-11-28** ([ADR-022](decisions/ADR-022-builder-v2.md)); the
maintainer's answers are in 21.11. **Built 2026-11-28 (9cec8bd)**; what the
build added is in 21.12.
The maintainer's feedback (2026-11-28): building by hand is clunky; moving,
reordering and deleting cards takes too many steps; loops and parallels
cannot be made on the canvas; "gate" means nothing to a new user. He
approved the shape: quick actions on a card, drag to reorder, multi-select
to group, loops on the canvas, "approval" in the UI. **Parallels stay off
the canvas** (21.11): today a `parallel` runs its blocks one after another
and its stages are read-only (R2), so it would add no speed. A parallel
written in Text still draws, moves, unwraps and is removed; drops near it
land right.

**No new endpoint, no new language item.** E28 (§13.2) gets five ops and
three widened ones; undo uses E30 (§16.1). Still 12 items, C1–C12. The
`.tako` file stays the only source; nothing else is stored.

### 21.1 Naming loops and parallels in ops

Fixes the v1 limit of ADR-014 ("a drop before a leading loop lands inside it").

| Rule | |
|---|---|
| Ids | An op may name a loop or parallel by its graph id, `loop:N` or `parallel:N` (§4: numbered per kind from 1 in source order, nested ones included). Ids inside a `use` stay refused |
| Which text | Ops apply in order. Each op names ids as they are in the text the ops before it left. `wrap-loop`, `unwrap`, `move` and `remove` can renumber loops and parallels; named blocks keep their names |
| Where | `after`/`before` a container: at the container's own level, outside it (`before`: above its own comments; `after`: below its `}` line). `after`/`before` a block inside a container: inside, as today |
| Messages | A refusal still names a container in the user's words, never by id: `the loop "until qa is pass" (line 4)`, `the parallel on line 7` |
| Selection | The UI finds a new container in the answer as the parent of the first block it wrapped; ids are never predicted |

Accepted ids per op: `after`, `before` (every placing op), `move.block`,
`blocks` of `wrap-loop`, `unwrap.block`, `set-loop.block`, `remove.block`. Every
other field refuses them as today (`set-agent`, `set-text`, `rename`,
`connect`, `disconnect`, `duplicate`).

### 21.2 The ops

| Op | Fields | Does |
|---|---|---|
| `move` | `block`, `after` or `before`? | Moves a block, or a whole loop or parallel, with its comments, to the place named. Neither field: the end of the pipeline. Re-indented to its new level (syntax.md §9) |
| `duplicate` | `block`, `name` | A copy of a stage, gate, `run` or `use`, right after it in the same container: same agent, inputs, text, `optional`, `interactive`, `when`. Nothing gets its result. Its comments are not copied |
| `wrap-loop` | `blocks` (1 or more), `until`, `max` | Puts the blocks in a new `loop until …, max N { }`. `until` is `{"block", "not"?, "value"}` (the graph's test shape, §4); `max` a whole number from 1. Both required: the UI fills them in (21.4) |
| `set-loop` | `block` (`loop:N`), `until`?, `max`? | Changes a loop's test or limit; at least one. Only the header's test and number are re-written; its comments stay |
| `unwrap` | `block` (`loop:N` or `parallel:N`) | Removes the container; its blocks stay where they are, in order, one level out. A loop's feedback inputs (a `?` to a later block of that loop) are removed: without a next round they mean nothing |

**Widened:**

| Op | Change |
|---|---|
| `add-stage`, `add-gate` | `after`/`before` may name a container (21.1) |
| `connect` | `feedback`? (`true`/`false`, default `false`). `true`: writes `FROM?` and moves nothing. Both ends must be in one loop and `from` later than `to`; else `400` |
| `remove` | A container: removed with every block in it; every input naming one of them goes, as for one block. The last block of a container: the container goes too (was `400`: an empty container does not parse) |

**`wrap-loop` placement.** The `blocks` must be children of one container (or
all at the top level). The new container stands where the first of them
(in file order) stood; the others move up to it, in file order, with their
comments. The first block's comments stay above it, inside. The header gets
the first block's indentation; the blocks go one level deeper.

**`?` after a move or wrap.** Where C3 now needs a `?` (a source moved into
an optional container), the server adds it to the takers, re-printing them.
It never removes one: a spare `?` on an earlier block is valid.

### 21.3 Refusals: never carry, never guess

**`move`, `wrap-loop` and `unwrap` refuse; they never move a block the user did not name.**
The v1 rule "the taker moves down" (§13.3) stays for `connect` and the add
ops, which have no position. A `move` has one: the user chose it.

The server applies the op, parses, and runs the order checks. **Refused
(`400`, nothing written) when the result has a C2, C4, C7, C8 or C9 problem
the text before did not have.** The message names the pair:

| Check | Example op | Error |
|---|---|---|
| C2 (earlier) | `move qa before build` | `Op 1: "qa" gets "build", so it must stay after "build".` |
| C2 (later) | `move qa after approve` | `Op 1: "approve" gets "qa", so "qa" must stay before "approve".` |
| C2 (gather) | `wrap-loop [build, review]`, `docs` between, `review` gets `docs` | `Op 1: "review" gets "docs", which stands between — move "docs" first.` |
| C4 | `move build` out of its loop, `build <- qa?` | `Op 1: "build" gets "qa?" as feedback in the loop — it must stay in the loop with "qa".` |
| C7 | `move qa` out of `loop until qa is pass` | `Op 1: the loop "until qa is pass" (line 4) tests "qa" — it must stay inside the loop.` |
| C8 | `move qa` into the parallel holding `build`, `qa <- build.diff` | `Op 1: "qa" gets "build" — they cannot run side by side in a parallel.` |
| C9 | `move talk` into a parallel, `talk` interactive | `Op 1: "talk" is a chat — a chat cannot run in a parallel.` |

**Other refusals:**

| When | Error |
|---|---|
| `wrap-loop` blocks not at one level | `Op 1: "qa" and "fix" are not at one level — pick blocks of the same loop, parallel or the pipeline itself.` |
| `wrap-loop`/`set-loop` `until.block` not in the loop | `Op 1: the loop must test a block inside it — "approve" is not.` (C7) |
| `max` not a whole number from 1 | `Op 1: "max" must be a whole number from 1.` |
| `until.value` not a name | `Op 1: "value" must be a verdict, like "pass".` |
| `duplicate` a container | `Op 1: the loop "until qa is pass" (line 4) — duplicate the blocks inside it.` |
| `set-loop` on a parallel, `unwrap` on a block | `Op 1: "qa" is a stage — only a loop or parallel can be unwrapped.` |
| `connect` `feedback` outside one loop | `Op 1: feedback needs "qa" and "build" in one loop, "qa" after "build".` |
| A block moved into itself (a container after its own child) | `Op 1: the loop "until qa is pass" (line 4) cannot move into itself.` |
| Moving the only block out of a parallel (built) | `Op 1: "a" is the only block in the parallel on line 2 — unwrap the parallel instead.` Out of a loop that tests it: C7, as above |
| `wrap-loop` names a block twice (built) | `Op 1: "qa" is named twice.` |

A wrong verdict value (C6) is a problem, not a refusal: an agent without
declared verdicts takes any value (ADR-010), and problems never block a
save (§13.2).

### 21.4 One example per op

All on this file (`review-fix`, version `sha256:5d02…`):

```
pipeline review-fix(task: text, context: text = "") {
  stage build: raku-engineer <- task, context
  stage qa: backend-qa <- build.diff, task
  stage review: /code-review <- build.diff
  gate approve <- build.diff, qa
}
```

```json
POST /api/projects/-Users-you-dev-Tako/templates/review-fix/edit
{"version": "sha256:5d02…",
 "ops": [{"op": "wrap-loop", "blocks": ["build", "qa"], "until": {"block": "qa", "value": "pass"}, "max": 3},
         {"op": "connect", "from": "qa", "to": "build", "feedback": true}]}
200 {…, "text": "…\n  loop until qa is pass, max 3 {\n    stage build: raku-engineer <- task, context, qa?\n    stage qa: backend-qa <- build.diff, task\n  }\n  stage review: /code-review <- build.diff\n  gate approve <- build.diff, qa\n}\n", …}
```

`set-loop`, `unwrap` and `add-stage` before a loop act on the loop above;
`remove` a container on a parallel written in Text around `qa` and `review`.

| Op | Body (`ops` item) | Result in the file |
|---|---|---|
| `move` | `{"op": "move", "block": "review", "before": "qa"}` | `review` on the line above `qa` |
| `duplicate` | `{"op": "duplicate", "block": "qa", "name": "qa-2"}` | `stage qa-2: backend-qa <- build.diff, task` below `qa` |
| `set-loop` | `{"op": "set-loop", "block": "loop:1", "max": 5}` | `loop until qa is pass, max 5 {` |
| `unwrap` | `{"op": "unwrap", "block": "loop:1"}` | `build` and `qa` back at the top level; `qa?` removed from `build` |
| `add-stage` before a loop | `{"op": "add-stage", "name": "plan", "agent": "claude", "inputs": ["task"], "before": "loop:1"}` | `plan` above the loop, outside it |
| `remove` a container | `{"op": "remove", "block": "parallel:1"}` | the parallel, `qa` and `review` gone; `qa` gone from `approve`'s inputs |

### 21.5 Comments

ADR-014's rule, extended; nothing else changes (§13.5).

| Op | The comments |
|---|---|
| `move` | The block's own (the lines directly above it, one at its line end) go with it |
| `wrap-loop` | Each block keeps its own, inside the loop. The header is a new line with none |
| `unwrap` | The container's own lines above stay where they are, now above its first block. A comment at the end of the header or the `}` line moves to its own line at that place. Comments inside go out with the blocks |
| `remove` a container | Its own and every comment inside go with it |
| `duplicate` | Not copied |
| `set-loop` | The header's comments stay (only the test and the number are spliced) |

### 21.6 What the UI shows

| Piece | How |
|---|---|
| Quick actions | A small bar over the selected card: Move earlier, Move later, Duplicate, Change agent, Repeat until…, Delete. Over a loop or parallel: Move earlier, Move later, Unwrap (keep steps) (`unwrap`: its blocks stay), Delete (a loop asks "Delete the loop and its N steps?"); a loop's test and limit are in its panel |
| Keys (focus on the canvas, not in a text field) | Delete/Backspace: `remove` (as today). Cmd/Ctrl+D: `duplicate`. Alt+Left/Up: move earlier, Alt+Right/Down: move later. Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z: undo, redo (21.7) |
| Move earlier/later | One step among its siblings: `before` the sibling before it, `after` the one after (a container is passed over whole, never entered). At the first place in a container, earlier steps out: `before` the container. At the top-level edge: off |
| Drag | A card or box is dragged to reorder; a drop line shows where it lands (`dropPlace`, the card and its insides left out); the drop is one `move`. The card snaps back until the answer redraws the canvas (§13.7) |
| Multi-select | Shift-click adds a card. With 2+ cards at one level the bar shows: Repeat until…, Delete. Not at one level: those are off, "Pick cards at one level" |
| A parallel from Text | Drawn as today; its box offers Move earlier, Move later, Remove parallel, Delete. A card dragged into it is a `move`, refused by C8 or C9 where they apply. No gesture makes a new one |
| Repeat until… | A small form: "Repeat until [qa ▾] [is ▾] [pass ▾], at most [3] times", then `wrap-loop`, plus `connect feedback` from the tested block to the loop's first stage (checkbox "Hand qa's result to build in the next round", on). Several cards not side by side: the form repeats everything from the first to the last |
| The form's first values | The tested block: the last stage, gate or `run` of the selection. Its value: a gate `approved`, a `run` `ok`, a stage the first of its agent's declared verdicts (E25 `verdicts`), else `pass`. `max` 3. The value list offers the declared verdicts; for an agent with none, any name |
| Loop panel | The box's panel shows the same three fields; a change is `set-loop` |
| Zoom | Buttons + − and Fit at the canvas corner. Fit uses `fitFor` (never below READABLE) |
| Names | `duplicate`: the name made free from the original's without a trailing `-N` (`qa-2` duplicates to `qa-3`), as `freeName` |
| Approval | The button is "Add approval step", tooltip "The run pauses here until you approve. You see the results of the steps before it." (built, `Builder.tsx:36`) A card says "approval · approve" (as "chat · work"); its panel says "Approval". The Text panel, the file and the server's messages keep `gate` |

### 21.7 Undo

Git stays the history; the builder adds undo for gestures in a row.

| Rule | |
|---|---|
| Stack | In the tab's memory only: each applied E28 call pushes `{text before, version after}`. Nothing else reads it; the file stays the only source (as the box between saves, §16.8) |
| Undo | Only when the file's version is still the top's `version after`: E30 with that version and `text before`. E30 writes it byte for byte, comments included. On `200` the entry goes to the redo stack |
| Cleared | By any other write: an E30 save from Text, a `409`, a reload, closing the builder |
| `409` on undo | The file changed elsewhere: nothing written, stacks cleared, "Cannot undo — the file changed." |
| Fixture server | Its E30 returns the graph for a text it wrote itself, so in fixture mode the canvas follows an undo (built). Other typed text keeps the last graph, as §16.7 |

### 21.8 Fixture server (`web/src/fixtureTemplates.ts`)

`apply()` (`:240`) gets the five ops and the widened three on its graph,
with the refusals of 21.3 for C2, C8 and "not at one level". It
re-prints from the graph (§16.7), so comments are the live server's job.

### 21.9 Tests that pin it

- Every op on every file: the result re-parses to "the graph with the op
  applied"; untouched blocks keep their bytes (§13.5).
- `move` there and back, and `wrap-loop` then `unwrap` with no feedback, give
  the same bytes.
- Each row of 21.3 refuses and writes nothing.
- A drop before a loop that starts the pipeline lands outside it.

### 21.10 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The `.tako` file is the only source; no draft, no layout, no server-side undo history | law | ADR-014, api.md §13 intro |
| The language does not change: 12 items, C1–C12 | law | overview.md "Decided", building-blocks.md §3 |
| Blocks in `parallel` cannot edit files: their stages start without Edit, Write, NotebookEdit | law (R2, ADR-002) | runner.md:244, :340; Runner.rakumod:765 |
| Blocks in two branches of one parallel do not reference each other; a branch is one direct child | law (C8) | syntax.md:238; Check.rakumod:231-233 |
| No interactive stage in a parallel | law (C9) | syntax.md:239; Check.rakumod:364-376 |
| A loop tests a block inside it | law (C7) | syntax.md:237; Check.rakumod:353-360 |
| A `?` to a later block only inside one loop | law (C4) | syntax.md:234; Check.rakumod:262-272 |
| `loop` needs `until` and `max`; containers hold one block or more; no `when` on them | law (grammar) | syntax.md:175-176, :95, :217 |
| A text's continuation lines lose their common indentation, so re-indenting a whole block keeps its value; they are never re-indented | law | syntax.md:41-45, :303 |
| Loop and parallel ids are by position, per kind, in source order | our code today (the graph) | api.md:290; Graph.rakumod:50 |
| Writes name a version; never overwritten silently | law | api.md §13.2, §16.1; Server.rakumod:739, :791-823 |
| `parallel` runs its blocks one after another today; why it stays off the canvas | our code today | runner.md:376 |
| Ops refuse loop and parallel ids | our code today, changed (21.1) | Builder.rakumod:247-258 |
| `remove` refuses to empty a container | our code today, changed | Builder.rakumod:341-346 |
| The taker moves down, for references; feedback is a `?` to a later block in one loop | our code today, kept | Builder.rakumod:470-538 |
| A block's comments: the lines directly above, one at its line end | our code today, kept | Builder.rakumod:121-140 |
| The writer never writes text that does not parse | our code today, kept | Builder.rakumod:235 |
| The Builder does not call the checks today; 21.3 needs C2, C4, C7, C8, C9 (no contracts needed) | our code today, changed | Builder.rakumod:9-14 |
| `connect` adds `?` only for optional or `when` sources | our code today, changed (`feedback`) | Builder.rakumod:285-289 |
| Cards cannot be dragged; Shift and multi-select are off | our code today, changed | BuilderCanvas.tsx:330, :335-336 |
| A drop next to a loop names the loop's neighbour or its edge child | our code today, changed | builderRules.ts:303-335 |
| Loops and parallels are not editable blocks in the UI | our code today, changed | builderRules.ts:55-59 |
| "Add gate" button; the new gate is named `approve` | our code today, changed (label only) | Builder.tsx:276-279, :316 |
| One title function for builder and run canvas ("gate approve") | our code today | labels.ts:44-57 |
| One edit queue, one version | our code today, kept | Builder.tsx:155-159 |
| `EditOp` lists today's eight ops | our code today, changed | contract.ts:377-387 |
| React Flow moves a selected draggable node with the arrow keys unless `disableKeyboardA11y` | platform (@xyflow/react 13.0.3) | index.d.ts:1066-1071 |
| `multiSelectionKeyCode` sets the multi-select key | platform (@xyflow/react 13.0.3) | index.d.ts:806 |
| Cmd+D is the browser's bookmark key; a page's `keydown` `preventDefault` stops it | platform, unverified per browser | — |
| Alt+Left is Back in Chrome and Firefox on Windows and Linux | platform | browser shortcuts |

### 21.11 Decided (maintainer, 2026-11-28)

1. **Yes.** A `move` that breaks an input is refused with the pair named;
   nothing is carried.
2. **Yes.** Loop test and limit are set in the "Repeat until…" form and the
   loop panel, through `set-loop`.
3. **Yes.** "Repeat until…" also hands the tested block's result to the
   loop's first stage for the next round (`connect feedback`), box on.
4. **Yes.** Cmd/Ctrl+Z undoes gestures in a row through E30, in-tab memory
   only.
5. **Yes.** "Approval" everywhere in the UI, the run canvas too.
6. **Parallel off the canvas.** No `wrap-parallel`, no "Run in parallel
   with…". `unwrap`, `remove`, `move` and `after`/`before` still work on a
   parallel written in Text. Real parallel running is parked in
   [ideas.md](ideas.md) as its own slice.

### 21.12 As built (9cec8bd, 2026-11-28)

| # | Rule | |
|---|---|---|
| 1 | `unwrap` refuses, naming the pair, when the result would break the order | A loop inside a parallel whose blocks would land in two branches that feed each other: C8. Same messages as 21.3 |
| 2 | Unwrapping an inner loop keeps a `?` an outer loop still feeds back | Only a `?` that no loop around the result makes feedback is removed (21.2 `unwrap`) |
| 3 | Moving the only block out of a container is refused | A loop that tests it: C7. A parallel: `"a" is the only block in the parallel on line 2 — unwrap the parallel instead.` (Builder.rakumod:735) |
| 4 | An input without `?` that would point to a later block in the same loop is refused as C2 | Never turned into feedback; feedback is only `connect` with `feedback: true` |
| 5 | Known gap: a chat brought into a parallel through a `use` | The op's check misses it (C9 through `use`); `tako check` and E11 still report it, so the run is blocked, not the save |
| 6 | `wrap-loop` refuses a block named twice | `"qa" is named twice.` (Builder.rakumod:783) |

## 22. Import a Claude Code session from the UI: E36, E37

Approved by the maintainer 2026-11-28 ([ideas.md](ideas.md)). The New run
menu's "Import a Claude Code session…" lists the project's sessions and
imports one with a click. Both endpoints reuse `tako sessions` and
`tako import` (Session.rakumod); what an import writes is section 8.

**E36 `GET /api/projects/{p}/sessions`**, `?all=1` for every session.

```json
GET /api/projects/tako-3f2a/sessions
200 {"total": 73,
     "sessions": [
       {"id": "1a2b3c4d-0000-4000-8000-000000000001", "short": "1a2b3c4d",
        "started": "2026-11-20T10:00:00+01:00", "updated": "2026-11-20T10:15:00+01:00",
        "message": "Fix the reminder mail that is sent twice.", "calls": 5,
        "imported": ["2026-11-20-fix-the-reminder-mail-imported"]},
       {"id": "3c4d5e6f-0000-4000-8000-000000000003", "short": "3c4d5e6f",
        "started": "2026-11-19T16:02:11+01:00", "updated": "2026-11-19T16:40:00+01:00",
        "message": "What does the runner do on a rate limit?", "calls": 0, "imported": []}]}
```

| Field | Rule |
|---|---|
| Which | The files `tako sessions` reads: the repository's folder in `~/.claude/projects/`, and its worktrees' (8.2) |
| Order | Newest first by `updated` (the file's last write), as `tako sessions` |
| Cap | The newest 50; `?all=1` gives all. `total` counts all, so the UI can offer "Show all N" |
| `id`, `short` | The session id (file name); its first 8 characters |
| `started` | The first line with a time, local; `null` without one |
| `updated` | The file's last write, local |
| `message` | The first user message, first line; more than 120 characters: the first 119 and `…` |
| `calls` | Agent calls (`Agent`/`Task`). `0`: E37 answers `409`, so the UI can grey it out |
| `imported` | The ids of this project's runs whose `run-started.imported.session` is this id (8.1), sorted; `[]` when none. Read from the first line of each run's `events.jsonl` |

Cheap: one pass per listed file, and once the first message and time are
known only lines that hold a `tool_use` of `Agent` or `Task` are parsed
(about 0.25 s for an 11 MB file).

**E37 `POST /api/projects/{p}/sessions/{id}/import`**, body `{}` or
`{"name": "NAME"}`. The same as `tako import <id> [--name NAME]`, all or
nothing; `id` is a full id from E36, never a path or a prefix.

```json
POST /api/projects/tako-3f2a/sessions/1a2b3c4d-0000-4000-8000-000000000001/import
{}
200 {"template": "fix-the-reminder-mail",
     "imported": "2026-11-20-fix-the-reminder-mail-imported",
     "ready": "2026-11-28-fix-the-reminder-mail",
     "calls": 5, "parallels": 1, "missing": 0}
```

| Field | Meaning |
|---|---|
| `template` | The template's name; the file is `.tako/<template>.tako` (E27) |
| `imported` | The finished run's id (E2) |
| `ready` | The ready run's id, which starts the template (E4) |
| `calls`, `parallels`, `missing` | As `tako import` prints them: agent calls, parallel groups, calls without a result (shown as failed) |

| Status | When | `error` |
|---|---|---|
| 400 | `name` is not a text, not a name, or `agents` | `"Bad_Name" is not a name — use lower-case letters, digits and single hyphens, starting with a letter.` |
| 404 | Unknown project | `There is no project nope.` |
| 404 | No session with that exact id for the project | `There is no Claude Code session 1a2b for tako.` |
| 409 | No agent calls, or no time stamps | `Session 3c4d5e6f has no agent calls; there is nothing to import.` |
| 409 | The name is a template already (any source, as E26) | `There is already a template "fix-the-reminder-mail" (repository). Nothing written; choose another name.` |
| 409 | A path it would write exists | `Nothing written: .tako/runs/2026-11-28-fix already exists. Choose another name.` |

A refusal writes nothing. The UI opens the `imported` run, or the `ready`
one; both reach E1 and E33 by their next read. Other methods: 405.

### 22.1 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| Sessions are files in `~/.claude/projects/<encoded path>/`; the format is Claude Code's, not a contract | platform (Claude Code 2.1.332) | 8.2 |
| An agent call's count needs the whole file read | law (calls can be anywhere in it) | Session.rakumod `session-summary` |
| An import is marked only by `run-started.imported` | our code today | Session.rakumod `import-plan` |
| E37 refuses a name any template has; `tako import` checks only the paths | our code today | Server.rakumod `!import`, bin/tako `import` |

## 23. Usage estimate and budget: E38, `budget`

**Status: accepted 2026-11-28** ([ADR-023](decisions/ADR-023-usage-estimate-and-budget.md)).
The maintainer's ask and shape (2026-11-28): New run shows a rough
estimate ("≈ 8–14% of your 5-hour window"); an optional budget pauses the
run between stages; rough is fine; with no history it says it is a guess.
Nothing here changes the language.

### 23.1 The estimate model (E38 computes it, nothing stores it)

A **sample** is one finished execution of a stage in any run's log: the
`performer` of its `block-started`, the `cost` of its `block-finished`,
plus the `cost` of its chat turn waits (State.rakumod:177, :192). Runs
in History count. Imported runs (cost `null`) and executions with no
`block-finished` do not.

| Part | Rule |
|---|---|
| Stage cost, one execution | Samples of its performer in this project; fewer than 3: in all projects; fewer than 3: every stage sample of every performer (`from: "guess"`); fewer than 3 of those: $0.50 low, $2.00 high (`guess`). `low` = median, `high` = 80th percentile (nearest rank) |
| Performer | As the run would resolve it: a name, or an `agent` parameter's value from the body, else its default. Unresolved: `guess`. `project/agent` (§19.9) looks in that project |
| `run` block, gate | $0 |
| Chat stage | Like any stage, from its past executions; flagged `chat: true` (it costs what you talk) |
| Loop rounds | Runs of the same template (`run-started.pipeline`) that reached that loop: rounds = 1 + its `loop-round`s. 3 or more runs: `low` median, `high` 80th percentile; else `low` 1, `high` 2. Never above `max`. A stage in a loop counts once per round; nested loops multiply |
| `optional` switched off | $0 |
| Block with `when` | `low` $0, `high` its cost |
| Total | `low` = sum of lows, `high` = sum of highs |

**Dollars to window %.** One number, `per_dollar`: how much of the 5-hour
window one dollar of Tako's calls uses. Learned from `~/.tako/usage.jsonl`
(23.2), a fold over it:

1. Group the reading lines by `five_hour.resets_at`: one group per window.
2. Per window: `delta` = last reading's `used` − first's; `cost` = the
   cost lines after the first reading and up to the last.
3. Keep windows with `cost` ≥ $1.00 and `delta` ≥ 0.03 (`used` has two
   decimals, so smaller steps are noise).
4. `per_dollar` = median of `delta / cost` over the newest 10 kept windows.
   No kept window: `null`, and the UI says "window % unknown yet".

Use outside Tako (a terminal, VS Code) in the same window raises `delta`,
so the estimate errs high, the safe side.

**Fresh and cheap.** E38 folds every project's `events.jsonl` (E13's
list, hidden projects included) and `usage.jsonl` through memos proved
current by size and modified time, as E33's (Attention.rakumod:6-14).
The first call reads every log once; later calls read only changed logs.
Nothing is written to disk.

### 23.2 `~/.tako/usage.jsonl`: the usage history

Account state, like `usage.json` (§20), never run state: no run's log
holds it. Append-only, one JSON object per line, never rewritten.

```
{"at":"2026-11-28T10:41:07+01:00","five_hour":{"used":0.43,"resets_at":"2026-11-28T12:50:00+01:00"},"seven_day":{"used":0.76,"resets_at":"2026-11-28T22:00:00+01:00"}}
{"at":"2026-11-28T10:45:19+01:00","cost":0.84}
```

| Line | Written when | By |
|---|---|---|
| Reading (`five_hour`, `seven_day`) | A stream line carries `unifiedWindows`: same moment, same shape as `usage.json` | `record-usage` (Usage.rakumod:40), which already writes `usage.json` |
| Cost (`cost`) | A Tako call ends with its own cost: a stage execution, a chat turn, an E35 refresh | Where the call's result line is read (Claude.rakumod:406, :747); the call's own cost as `exec-totals` computes it (Claude.rakumod:318) |

`usage.json` stays: it is the newest reading, for E33. A failed append is
noted, never thrown (as Usage.rakumod:48). Delete the file and the model
starts again from "unknown".

### 23.3 E38 `POST /api/projects/{p}/estimate`

The body is E11's (`template`, `parameters`, `skipped`); only agent
parameters and `skipped` change the answer. It writes nothing and runs no
checks, so a blank task is fine. Blocks: those E11 step 3 would freeze
(the template and every pipeline it `use`s), read in memory.

```json
POST /api/projects/-Users-you-dev-shop/estimate
{"template": "bugfix", "parameters": {"builder": "backend-engineer"}, "skipped": ["explain"]}
200 {"cost": {"low": 1.28, "high": 4.10},
     "five_hour": {"low": 0.03, "high": 0.13},
     "per_dollar": 0.031,
     "basis": "partly-guess",
     "stages": [
       {"block": "fix", "performer": "backend-engineer", "low": 0.62, "high": 1.10, "from": "project", "chat": false},
       {"block": "review", "performer": "/code-review", "low": 0.21, "high": 0.35, "from": "all", "chat": false},
       {"block": "test", "performer": "qa-engineer", "low": 0.45, "high": 1.20, "from": "guess", "chat": false}],
     "loops": [{"block": "loop:1", "low": 1, "high": 2, "max": 3, "runs": 5}]}
400 {"error": "There is no template \"bugfx\" in shop."}
404 {"error": "There is no project -Users-you-dev-shp."}
```

| Field | Rule |
|---|---|
| `cost` | Dollars, the whole run, two decimals |
| `five_hour` | The run's share of the 5-hour window, 0 to 1: `cost × per_dollar`, `low` rounded down, `high` up, two decimals. `null` when `per_dollar` is `null` |
| `per_dollar` | 23.1; `null` = unknown yet |
| `basis` | `history` (no stage is `guess`), `guess` (every costed stage is), else `partly-guess` |
| `stages` | Stages that cost (not `run`, not gates, not switched off), in file order. `low`, `high` per execution; `from`: `project`, `all` or `guess` |
| `loops` | Each loop: rounds `low`, `high`, its `max`, and `runs` of history behind them (0: the defaults) |

Today's window level is E33's `usage` (§20); the UI adds it, E38 does not
repeat it. Other methods: 405.

### 23.4 The budget

A run may carry one budget, set at start. Both keys are optional; at least
one is given; the run pauses at whichever is reached first.

| Key | Meaning | Reached when |
|---|---|---|
| `five_hour` | A level of the 5-hour window, 0 < x ≤ 1: "pause at 70%" | The freshest reading's `five_hour.used` ≥ x, and its `resets_at` is still ahead |
| `cost` | Dollars for this run | The run's cost (the fold's total, State.rakumod:300) ≥ x |

**Where it lives.** E11 and E4 take `"budget": {"five_hour": 0.7}` (or
`{"cost": 5.0}`, or both). `run-started` carries it as given; absent: no
budget. Bad shape (unknown key, out of range, empty object): `400`
`budget: five_hour is a share of the window between 0 and 1, e.g. 0.7.`

**The check.** Before the runner writes a stage's `block-started`, in
`step` (Runner.rakumod:643), never in the pure planner
(Plan.rakumod:25). Gates, `run` blocks, retries, answers and chat turns
are not checked. "The freshest reading" is `usage.json`; when its
`seen_at` is older than 10 minutes and the run has a `five_hour` budget,
the runner first makes one E35 call (#4). A failed refresh uses the old
reading. One stage can carry the window past the budget: a stream's reading
comes during its call, so it lags by up to one stage.

**Reached.** The runner writes `run-paused`, then starts nothing:

```json
{"seq":31,"time":"2026-11-28T11:58:40+01:00","type":"run-paused","reason":"budget",
 "budget":{"five_hour":0.7},"reached":{"five_hour":0.72,"seen_at":"2026-11-28T11:58:12+01:00"},
 "next":"test","resumes_at":"2026-11-28T12:51:00+01:00"}
```

| Field | Rule |
|---|---|
| `reason` | `budget`. Absent on a pause from E6 |
| `budget` | The budget in force |
| `reached` | The value(s) that reached it: `five_hour` with `seen_at`, or `cost` |
| `next` | The stage that did not start |
| `resumes_at` | For a `five_hour` pause: the reading's `resets_at` plus one minute (#2). `null` for `cost` (it never resets) |

The run is `paused` (runner.md §4): no new state, no block waits.

**Resume.** E7 takes an optional `budget`, the new budget, or `null` for
none. `run-resumed` carries it; the budget in force is `run-started`'s,
replaced by every later `run-resumed` that has `budget`.

```json
POST /api/runs/bugfix-tkt-1234/resume
{"budget": {"five_hour": 0.85}}
200 {"seq": 32}
409 {"error": "This run paused at its budget (5-hour window 72%, budget 70%). Raise the budget, or resume without one."}
409 {"error": "The 5-hour window is at 72% already; a budget of 70% would pause again at once."}
```

On a budget pause, E7 without `budget` is `409` (it would pause again at
the next stage); `{"budget": null}` goes on without one. A pause from E6
resumes with `{}` as today.

**After the reset (#2).** At `resumes_at` the server writes `run-resumed`
with `"reason": "window reset"` (budget unchanged), then starts the next
block. A Stop or a Resume before then cancels it. After a restart, the
recovery (Server.rakumod:151) arms it again, or resumes at once when the
time has passed. The next check finds a reading whose `resets_at` is past;
the refresh (#4) replaces it.

**E1 and E33 rows** gain `pause`: `null` unless the run is `paused`; then
`{"reason": "budget", "reached": {…}, "budget": {…}, "resumes_at": …}`
from the last `run-paused`, or `{"reason": "you"}` after E6.
**Needs you** (§15.1) gains: `state` is `paused` and `pause.reason` is
`budget` (State.rakumod:340 today excludes every pause).

| Facts | Words |
|---|---|
| `paused`, `pause.reason` `budget`, `resumes_at` set | waiting for you · budget reached · resumes 12:51 |
| `paused`, `pause.reason` `budget`, `resumes_at` `null` | waiting for you · budget reached ($5.12 of $5.00) |

### 23.5 What the UI shows

**New run** (NewRunPanel.tsx), under the Start button, one line, asked
again 300 ms after the template, an agent field or a checkbox changes:

| Case | Line |
|---|---|
| `five_hour` known | ≈ 3–13% of your 5-hour window (now 43%) · about $1.28–4.10 |
| `per_dollar` `null` | about $1.28–4.10 · window % unknown yet |
| `basis` `partly-guess` | … · partly a guess: no past runs of qa-engineer |
| `basis` `guess` | A guess, no past runs to go by: about $1.00–4.00 |
| A budget is set and now + `high` ≥ it | … · may pause at your budget |
| A chat stage | … · plus what you talk |

**Budget** (folded under "Budget (optional)"): "Pause between stages at
[ ]% of the 5-hour window" and "or at $[ ] for this run". Empty: no budget.

**The paused-for-budget card**, where waits open (the panel):

> **Paused: budget reached.** The 5-hour window is at 72%; this run's
> budget is 70%. The next stage, *test*, has not started. It resumes on
> its own at 12:51, when the window resets.
> [Raise to [85]% and resume] [Resume without budget] [Stop]

For `cost`: "This run has cost $5.12; its budget is $5.00. It will not
resume on its own." [Raise to $[8.00] and resume] [Resume without budget] [Stop].
The raise field starts 15 points (or $3) above what was reached.

**Fixture server.** `web/fixtures/budget-paused/` (to be recorded): a
`bugfix` run whose log ends with the `run-paused` above; E38 answers from
`web/src/fixtureTemplates.ts`: one with `five_hour`, one with
`per_dollar: null`, one `guess`.

### 23.6 Out

The `seven_day` window as a budget (reopened 2026-11-30: §32 paces it); changing a budget while the run runs;
a per-stage breakdown in the UI; checks before chat turns, retries and
answers; backfilling `usage.jsonl` from old stream files.

### 23.7 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The window numbers exist only as the answer to a model call, account-wide; outside use shows at Tako's next call | law | usage probe, finding 2 |
| `utilization` has two decimals: 1% steps | platform | usage probe, finding 1 |
| One or two `rate_limit_event`s per stream, during the call, not after it | platform | usage probe, finding 1 |
| How the window weighs dollars across models is not published; one `per_dollar` mixes them | platform | none (unknown) |
| `usage.json` keeps only the newest reading; nothing keeps the history | our code today | Usage.rakumod:40-51 |
| Every stage execution's cost is on its `block-finished`; retries inside the execution included; chat turns on `turn` waits | our code today | Runner.rakumod:983-984, Claude.rakumod:318-329, State.rakumod:177, :192 |
| An imported run's cost is `null` | our code today | §8, E1 |
| The planner is pure; a pause is checked there | our code today | Plan.rakumod:23-25 |
| A pause lets running blocks finish; resume needs `paused` | our code today | Runner.rakumod:589-597 |
| A paused run never needs you | our code today | State.rakumod:340-342 |
| A usage-limit wait already sleeps to the reset and goes on by itself | our code today | Runner.rakumod:864-880 |
| The recovery takes up paused runs | our code today | Server.rakumod:151 |

### 23.8 Decided (maintainer, 2026-11-28: all four defaults)

| # | Question | Decided |
|---|---|---|
| 1 | `five_hour` budget: a level of the window ("pause once the window reads 70%") or this run's share ("this run may use 30%")? | **Level.** It is what the account reports, needs no model to check, and stays meaningful across a reset; the estimate shows the share next to "now 43%" |
| 2 | After the 5-hour reset: resume by itself, or wait for you? | **By itself** at `resets_at` + 1 min, as a usage-limit wait does today. A `cost` budget never resumes by itself |
| 3 | Learn dollars-to-% from an append-only `~/.tako/usage.jsonl` folded on read, or a `usage-model.json` rewritten in place? | **`usage.jsonl`.** The same shape as the event log: append, fold, nothing to lock; the model is a number computed from it |
| 4 | Before a `five_hour` check on a reading older than 10 min, spend one haiku call (≈ $0.002) to refresh it? | **Yes.** After a long gate or a reset the reading is stale; a stale check pauses wrongly or not at all |

## 24. Model and effort per chat and per stage

**Accepted 2026-11-29** ([ADR-024](decisions/ADR-024-model-and-effort.md)).
The maintainer's words (2026-11-28): "I need to see the selected effort
level for the session and be able to change it same for the selected
model". He answered 24.9 the same day with "Yes, plus per-stage override".
The platform facts are in [the probe](decisions/notes/model-effort-probe.md).
No new endpoint, event type, block state or language item.

### 24.1 Where the choice lives

For each launch, the first row that gives a value wins.

| Order | Model | Effort |
|---|---|---|
| 1. A chat's next turn (E5 `answer`, E16) | The body's `model` | The body's `effort` |
| 2. A chat's later turns | The chat's current one | The chat's current one |
| 3. This run's choice for the block (`run-started` `stages`) | Its `model` | Its `effort` (`null`: none, even if the agent file has one) |
| 4. The agent file | `model:` | `effort:` |
| 5. Otherwise | The `model` of `~/.claude/settings.json`, else `sonnet` (Claude.rakumod:65-73) | None: no `--effort`, Claude Code picks |

- **The chat's current choice** is the `model_requested` and
  `effort_requested` of its last turn-starting event (`block-started`, or
  `block-continued` with reason `answer` or `chat`), as `mode` is (§10.1).
  A choice holds until changed. E16 starts from the stage's last
  `block-started`.
- **This run's choice** applies to every execution of the block: retries,
  `afresh`, every loop round. For a chat stage it sets the first turn.
- **A multi-repo stage** (`shop-web/qa`, §19) works the same. Its agent
  file is read from that project's main tree, as today
  (Runner.rakumod:907-915).
- **Tako always passes `--model`.** An unset model ran on an uncached
  default at twice the cost (Claude.rakumod:62-64). Tako passes `--effort`
  only when an effort is chosen.
- **Not here:** a run-wide default, a framework default, Tako writing
  agent files.

### 24.2 Request fields

**Per turn: E5 and E16** take two optional fields.

| Field | Values | Absent | `null` |
|---|---|---|---|
| `model` | An alias (`opus`, `sonnet`, `haiku`) or a full id: 1 to 100 characters of letters, digits, `.`, `_`, `-`, `:`, `[`, `]`, the first a letter | Keep the current one | `400` |
| `effort` | `low`, `medium`, `high`, `xhigh`, `max` | Keep the current one | Back to none: no `--effort` |

```json
POST /api/runs/2026-11-26-solo-why-does-login-fail/answer
{"waiting": 9, "choice": "answer", "text": "Now think hard about the race.", "model": "opus", "effort": "max"}
200 {"seq": 10}
400 {"error": "effort: one of low, medium, high, xhigh, max, or null for Claude Code's default."}
400 {"error": "model and effort go with a message: choice answer on a turn wait, or E16."}
```

- **E5:** only with `choice: "answer"` on a `turn` wait. Any other choice
  or wait: `400`.
- **E16:** as E5 `answer`.

**Per run: E11 and E4** take `stages`, keyed by block id (§4, `fix/review`
inside a `use`). Each value holds `model` and/or `effort`, with the same
values and the same `null` rules as above. A field left out means "from
the agent file". Just Claude uses the same field for its one stage
(`work`). There is no other New run field for this.

```json
POST /api/projects/-Users-you-dev-shop/runs
{"template": "bugfix", "parameters": {"ticket": "TKT-1310: totals off by a cent", "builder": "backend-engineer"},
 "stages": {"fix": {"model": "opus", "effort": "high"}, "review": {"effort": null}}}
200 {"id": "2026-11-29-bugfix-tkt-1310-totals-off", "seq": 1}
400 {"error": "stages: \"deploy\" is not a stage of bugfix (it is a run block)."}
400 {"error": "stages: fix: effort: one of low, medium, high, xhigh, max, or null for Claude Code's default."}
```

- **Refused (`400`):** a key that is not a stage block of the frozen
  pipeline, a gate, a `run`, a loop, a parallel, or an unknown key in a
  value. An empty value `{}` is also refused. A switched-off stage is
  allowed; it never runs.
- **Checked in E11 step 3, or in E4's checks, before anything is written.**
  `stages` never goes into `run.tako`. The text holds the pipeline; a
  run's choices live in its log, as `framework` and `budget` do.
- **Frozen.** `run-started` carries `stages` as given, absent when none.
  It cannot be changed after the start. A chat changes its own choice
  per turn (above).
- **The server checks the form, Claude Code checks the name.** The server
  never keeps a list of models. An unknown name fails at no cost (probe,
  finding 1), see 24.4. A bad effort only warns in Claude Code and runs
  anyway, so the server refuses it.

**The defaults New run shows** come from E38, which the panel already asks
after every template, agent or checkbox change. Each row of E38's `stages`
gains `model` and `effort`: what rows 4 and 5 of 24.1 give for that
performer (`effort` `null` when none). That way there is no second call
to keep in sync with the agent parameters.

```json
"stages": [{"block": "fix", "performer": "backend-engineer", "model": "sonnet", "effort": "high",
            "low": 0.62, "high": 1.10, "from": "project", "chat": false}]
```

E25 agent rows gain `effort` next to `model` (the frontmatter, `null` if
none).

### 24.3 Events

| Event | New fields |
|---|---|
| `run-started` | `stages`: this run's choices per block, as given in E11 or E4 (24.2); absent when none |
| `block-started` (stage or chat) | `model_requested`: the value passed to `--model`, always set. `effort_requested`: the value passed to `--effort`, or `null` |
| `block-continued`, reason `answer` or `chat` | `model_requested`, `effort_requested`, the values of this turn's launch |
| `block-finished` (stage), `block-waiting` reason `turn` (chat) | `model`: what Claude really ran, or `null` when the stream named none |

- **Write first.** The requested values are known before the launch, so
  they go on the event written before it. The real model exists only in
  the stream, so it goes on the event written after the call.
- **Where `model` comes from:** the `message.model` of the call's last
  `assistant` line whose `parent_tool_use_id` is `null` (the main
  thread, not a subagent). An alias comes back as a full id (`sonnet` is
  `claude-sonnet-5-5`).
- **The real effort is never known.** The stream does not report it
  (probe, finding 3). The UI says "asked".
- **Not on:** `block-continued` of a stage (retry, question answer,
  turn-limit, missing verdict, session-lost): it relaunches with the
  execution's values. Tool answers: no relaunch.
- **Runs from before** and imported runs have none of these fields: the UI
  shows no model or effort.

```json
{"seq":2,"type":"block-started","block":"work","exec":1,"performer":"claude","session":"3f2a…","turn":1,"mode":"manual","model_requested":"haiku","effort_requested":"low","tree":"a1b2…","stream":0}
{"seq":3,"type":"block-waiting","block":"work","exec":1,"reason":"turn","turn":1,"cost":0.004,"model":"claude-haiku-5-5","choices":["answer","accept"]}
{"seq":4,"type":"human-answered","block":"work","exec":1,"waiting":3,"choice":"answer","text":"Now think hard about the race.","model":"opus","effort":"max"}
{"seq":5,"type":"block-continued","block":"work","exec":1,"reason":"answer","turn":2,"mode":"manual","model_requested":"opus","effort_requested":"max","message":"Now think hard about the race.","stream":38}
{"seq":6,"type":"block-waiting","block":"work","exec":1,"reason":"turn","turn":2,"cost":0.071,"model":"claude-opus-5-5","choices":["answer","accept"]}
```

`human-answered` carries `model` and `effort` as sent (absent when not
sent), as it carries `mode`.

### 24.4 How the runner applies it

1. **Which values.** At each `block-started` the runner resolves 24.1
   from the log: `run-started` `stages`, then the agent file, then the
   fallback. A recovery or a loop round gets the same answer, because the
   choice is in the log and not in memory.
2. **Flags.** `--model` as today; `--effort <level>` when
   `effort_requested` is set, on every launch of the execution, `--resume`
   included. The main agent's inline JSON carries no `model`
   (Claude.rakumod:42): `--model` is the only source. The probe did not
   test which one wins; this makes it moot. Other projects' inline agents
   keep theirs (subagents).
3. **A live chat process.** A chat keeps one process across turns
   (Runner.rakumod:1631-1647). When the turn's `model_requested` or
   `effort_requested` differs from that process's, Tako closes it and
   resumes the session with the new flags (the probe verified `--model`
   on `--resume`), as it already does when `set_permission_mode` fails.
   No unprobed control request.
4. **After an idle close or a restart**, the resume uses the chat's
   current choice from the fold, not the agent file.
5. **An unknown model** is `block-failed` with class `cannot-start`
   (ask the human at once, no retries) when the result line's `errors` or
   `result` text contains `unrecognized_model`. Today it would read as
   `service` and be retried three times (Claude.rakumod:297). `detail`:
   `Claude Code does not know the model "opsu". Pick another model.` In a
   chat, the turn wait follows with that `text`; the next message may
   carry another `model`.
6. **Cost.** A model switch makes Claude read the whole conversation into
   a new cache: that turn costs more (probe: $0.064 against $0.003). An
   effort change alone restarts the process but keeps the model's cache.

### 24.5 The fold

Per block, from its current execution (State.rakumod:148, :162, next to
`mode`):

| Field | From |
|---|---|
| `model_requested`, `effort_requested` | The last `block-started` or turn-starting `block-continued` |
| `model` | The last `block-finished` or `turn` wait of that execution; cleared by the next turn-starting event |

E2 needs no new field: it carries the events. E1 and E33 rows do not
change.

### 24.6 What the UI shows

**The chat view header**, next to the mode switch:

> Model: **sonnet** ▾ · Effort: **high** ▾

- Values: the fold's `model_requested` and `effort_requested`; `null`
  effort reads "default". Hover on the model: the real `model` of the last
  turn (`claude-sonnet-5-5`). Hover on the effort: "as asked; Claude Code
  does not report the effort it used."
- Model picker (as built, models.ts:60-67; the same list in New run and
  Start): Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable 5.2 by full id
  (`claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`,
  `claude-fable-5-2`), then "Latest Opus", "Latest Sonnet", "Latest Haiku"
  (the aliases), then "Other…" (a text field). Effort picker: default,
  low, medium, high, xhigh, max.
- A change applies to the next message (E5 `answer`, or E16) and holds
  after it. Enabled on "your turn" and before E16; disabled while Claude
  works or a tool waits.
- A model different from the current one shows under the input:
  "Switching model costs more this turn: Claude reads the whole
  conversation again."
- An unknown model: the turn's failure text in the chat, the picker open.

**Stage cards** add one quiet line: `sonnet · high` (requested) while
running, the real model's short name after (`opus 5.5 · high`). No effort
chosen: the model alone. **Stage details**, per execution: "Model:
claude-opus-5-5 (asked: opus) · Effort: high (asked)".

**New run and E4's Start panel** (as built, 2026-11-29, 24.9 #1): one
general row, then the per-stage list behind a button.

> Model · Effort  [from agent files ▾]  [from agent files ▾]   Per stage…

- **The general row** fills every stage's entry in `stages`: a model
  chosen there goes to every stage, an effort likewise. "from agent
  files" leaves that field out. No new API field: it is the same
  `stages` of 24.2.
- **"Per stage…"** opens one row per stage of E38's `stages`, in file
  order, closed by default:

  > fix · backend-engineer  [from agent file (sonnet · high) ▾]  [from agent file ▾]

- **A per-stage choice overrides the general one field by field**: a
  stage with its own model keeps the general effort, and the other way
  round.
- Per-stage pickers: "from agent file (sonnet)", then the model list
  above; effort "from agent file (high)" (or "(default)"), none, low,
  medium, high, xhigh, max. "None" sends `null`.
- Only stages whose result differs from the agent file go into `stages`.
  The closed list shows "2 stages changed" when there are any.
- Just Claude has one stage (`work`): the general row is all it shows.
- A row whose stage gets switched off stays and is greyed out.

**The run header** always shows a compact "model · effort" (RunModel.tsx):
"Opus 5.5 · high" when every stage shares one choice, "from agent files"
when none was made, "mixed" when stages differ (each stage's words in the
tooltip). A chat shows its current choice.

**Stage details** of a run with `stages` say "Model: opus (this run) ·
Effort: high (agent file)", so it is clear where each value came from.

**Fixtures** (recorded from the server with the fake Claude:
`TAKO_RECORD_FIXTURES=1` on `t/42-model-effort.rakutest`):
`web/fixtures/solo-model-switch/`, the five events of 24.3 in a `solo`
run; `web/fixtures/bugfix-stage-models/`, a `bugfix` run with the `stages`
of 24.2 in its `run-started`, recorded while `review` works.

### 24.7 Out

A run-wide default as its own API field (the general row fills `stages`, 24.6); a default per framework; changing a
stage's choice after the start; `stages` in `run.tako`; Tako writing
`model:` or `effort:` into agent files; the E38 estimate weighing the
chosen model; a list of models from Claude Code; `set_model` over stdin;
reading `effortLevel` from the user's settings.

### 24.8 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| A prompt cache belongs to one model; a switch pays for the context again | law | probe, finding 1 |
| `--model` on `--resume` switches cleanly; aliases resolve to full ids | platform | probe, finding 1 |
| An unknown model fails at no cost with `unrecognized_model` | platform | probe, finding 1 |
| The stream names the model (`system/init`, `assistant.message.model`, `model_usage_since_last_result`) | platform | probe, finding 1 |
| Effort is set per launch by `--effort` (or the env var); values `low` … `max`; a bad value only warns | platform | probe, finding 2 |
| The stream never names the effort | platform | probe, finding 3 |
| `effort` in inline agent JSON and `effortLevel` in `--settings` showed no effect | platform | probe, finding 2 |
| Every stage and chat launch gets `--model` from agent file, user `model`, `sonnet` | our code today | Claude.rakumod:65-73, :201, :491; Runner.rakumod:36, :915 |
| The agent file parser reads only `description`, `model`, `color`, `tools` | our code today | Claude.rakumod:150 |
| The main agent's inline JSON copies the file's `model` | our code today | Claude.rakumod:42 |
| A chat keeps one process across turns; a mode change goes over stdin, else close and resume | our code today | Runner.rakumod:1631-1647 |
| An error result Tako does not know is `service`, retried three times | our code today | Claude.rakumod:297 |
| The chat's `mode` is folded from turn-starting events | our code today | State.rakumod:148, :162 |
| No `effort` anywhere in `lib/` | our code today | `grep -n effort lib/Tako/*.rakumod` |
| A run's start options that are not pipeline text (`framework`, `budget`) are frozen in `run-started`, never in `run.tako` | our code today | §12.3, §23.4 |
| New run already asks E38 after every template, agent or checkbox change, and E38's rows name each stage's performer | our code today | §23.3, §23.5 |
| A multi-repo stage's agent file is read from its project's main tree | our code today | Runner.rakumod:907-915 |

### 24.9 Decided (maintainer, 2026-11-29: "Yes, plus per-stage override")

| # | Question | Decided |
|---|---|---|
| 1 | Per stage in a pipeline: the agent file only, or also a per-stage choice in New run, or a run-wide default? | **Agent file by default, plus a per-stage choice in New run and E4** (`stages`, frozen in `run-started`, 24.2). The choice stays out of the `.tako` text, as `framework` and `budget` do. **"No run-wide default" is superseded (2026-11-29):** the maintainer asked for a general selection with per-stage hidden. New run and Start have one general row that fills every stage's `stages` entry; per-stage choices override it field by field (24.6). No new API field |
| 2 | Read `effort:` from agent files at all? Claude Code itself may not honour it there (not probed) | **Yes.** The field name matches Claude Code's own `effort` |
| 3 | A chat's change: hold until changed, or for one turn only? | **Hold until changed**, as the mode does |
| 4 | A live chat process on a change: close and resume (probed), or try `set_model` over stdin first (unprobed, nothing for effort)? | **Close and resume.** One way for both fields |

## 25. Subagents as cards in a chat and a stage

**Accepted 2026-11-29** ([ADR-025](decisions/ADR-025-subagent-cards.md)). The maintainer
answered 25.11 the same day: #1, #2 and #4 as the defaults; #3 changed,
subagents also show on the canvas (25.7).
The maintainer's habit in Just Claude: "use the repo agents". The platform
facts are in [the probe](decisions/notes/subagent-linear-probe.md), Probe A.
No new endpoint, event type, block state or language item. E12 gains four
message kinds and `?only=subagents`. The `tool` wait gains two fields.

### 25.1 What Tako keeps

- **Nothing new is stored.** Tako already writes every line Claude Code
  prints to `blocks/<id>.<exec>.stream.jsonl` (Claude.rakumod:483-484,
  :799-800). Subagent lines and `task_*` lines are already there.
- **A subagent is not a block.** Its status changes no block or run state,
  so it gets no event (runner.md §2: one event per thing that happened to
  a block). Its card is a view of the stream file through E12, as the live
  text is (§9.4).
- **The one fact that is run state is already an event.** A permission
  request inside a subagent is a `tool` wait (§10.1). It gains `subagent`
  and `subagent_type` (25.4).
- **`--forward-subagent-text`** on every chat and stage launch, `--resume`
  included (25.11 #2). Without it a card shows tool lines and the summary,
  but never the subagent's own words (probe, finding 2).

### 25.2 E12 gains four message kinds

Each message comes from one stream line, with no state carried between
lines: every line names its subagent. `subagent` is the `agent_id`, which
equals `task_id` of the `task_*` lines.

| Stream line | E12 message |
|---|---|
| A main-thread `assistant` line with an `Agent` or `Task` `tool_use` | As today. That tool part gains `call`: the `tool_use` id |
| `system`, `task_started` | `{"subagent", "started": {"call": tool_use_id, "agent": subagent_type, "job": description, "prompt": first 2,000 characters, then "…"}}` |
| An `assistant` line with `parent_tool_use_id` (the subagent's own) | `{"subagent", "parts"}`. Parts as in §9.4: tool parts always, text parts only with the flag |
| `system`, `task_progress` | `{"subagent", "progress": {"doing": description, "tokens": usage.total_tokens, "tools": usage.tool_uses, "ms": usage.duration_ms}}` |
| `system`, `task_notification` | `{"subagent", "ended": {"status", "summary", "tokens", "tools", "ms"}}` |
| `task_updated`, the subagent's `user` lines (tool results), the hand-back `tool_result` | Nothing |

- **Today** the subagent's tool lines show as if the main agent made them:
  `live-message` ignores `parent_tool_use_id` (Projects.rakumod:383-399).
  With `subagent` on them, the UI puts them in the card instead.
- `turn` is added as today (Server.rakumod:321-345).

```
id: 41
data: {"parts":[{"tool":"Agent","about":"echoer — Echo alpha","call":"toolu_01QK…"}],"turn":2}

id: 42
data: {"subagent":"a8d6af5b1de151cd8","started":{"call":"toolu_01QK…","agent":"echoer","job":"Echo alpha","prompt":"alpha"},"turn":2}

id: 44
data: {"subagent":"a8d6af5b1de151cd8","parts":[{"tool":"Bash","about":"echo alpha"}],"turn":2}

id: 46
data: {"subagent":"a8d6af5b1de151cd8","progress":{"doing":"Running Echo the given word","tokens":26413,"tools":1,"ms":1251},"turn":2}

id: 51
data: {"subagent":"a8d6af5b1de151cd8","ended":{"status":"completed","summary":"ALPHA","tokens":33125,"tools":1,"ms":2685},"turn":2}
```

### 25.3 The card (the UI folds E12)

One card per `subagent`. It sits where the main thread's `Agent` part
with the same `call` appears, in its turn. Two cards from one message
stack in call order. Interleaved lines never mix: each carries its key.

> **echoer** · Echo alpha · running · Running Echo the given word
> ▸ 3 tool calls
> I wrote `alpha.txt` containing the word "alpha" …
> Summary: ALPHA · 33k tokens · 1 tool use · 2.7 s

| From | Status |
|---|---|
| The `Agent` part, no `started` yet | starting |
| `started` | running; the line shows `progress.doing` |
| `ended`, `status` `completed` | done |
| `ended`, any other `status` | failed · the status as sent |
| An open `tool` wait with this `subagent` (25.4) | asks you (amber: needs you) |
| No `ended`, and the turn's `block-waiting` (`turn`) arrived, or E12 ended | stopped (display only, as §6 `run-stopped`) |

- **Tool calls** are collapsed to "N tool calls"; open, they are §9.4's
  tool lines. **Messages** are the text parts, whole, as Claude Code sends
  them (no drafts: subagents send no deltas, probe finding 2). **Summary**
  and the numbers come from `ended`; while running, the numbers come from
  the last `progress`.
- **No cost per card.** The stream gives none (probe, finding 3). The
  turn's `cost` (§10.1) includes the subagents. The card shows tokens.
- **Open on click:** the full `prompt`, so the user sees the job given.

### 25.4 A permission request inside a subagent

`block-waiting` reason `tool` gains two fields. Both are absent when the
main thread asks.

| Field | From |
|---|---|
| `subagent` | The `can_use_tool` request's `agent_id` |
| `subagent_type` | `subagent_type` of the `task_started` line whose `task_id` is that id, in the same stream file; absent if none is found |

```json
{"seq":14,"type":"block-waiting","block":"work","exec":1,"reason":"tool","request":"9370d1de-…","tool":"Write",
 "input":{"file_path":"/Users/you/dev/scratch/alpha.txt","content":"alpha\n"},"text":"alpha.txt",
 "tool_use_id":"toolu_01BtSLx3…","subagent":"abb9eba283307efdd","subagent_type":"echoer","choices":["allow","always","deny"]}
```

- **Write first holds.** Tako writes each stream line to the file before
  it reads it (Claude.rakumod:799-800), so the `task_started` line is on
  disk when the request arrives.
- **One wait per block, as today.** A second request (the other subagent)
  stays in the process's queue. It becomes the next `tool` wait once the
  first is answered (Runner.rakumod:1821-1823, :2071). That subagent waits
  meanwhile; nothing is lost (25.11 #4).
- **`always` answers** cover subagent requests as they cover the main
  thread's: tool name, and for `Bash` the exact command.
- **Shown twice, answered once.** The card shows Allow / Always / Deny.
  The chat's approval line shows the same wait as "echoer asks: Write
  alpha.txt". Both send E5 with the same `waiting`. The later click gets
  `409` and both close when the event arrives.
- **E1 and E33 `waits`** gain `subagent_type` (`null` otherwise). Words:
  "waiting for you · allow Write · work (echoer)".
- **Recovery** (runner.md §6) names it: "Tako restarted while echoer asked
  to use Write. That request was not run."

### 25.5 Stages

- The same E12 messages and the same card, in the stage panel's live
  text. `--forward-subagent-text` goes on `cli-args` too.
- An unattended stage has no permission prompts (`--permission-prompts
  none`, Claude.rakumod:233). A subagent's refused call is R3's
  `permission` wait, as today. No `subagent` field there.
- **Verified (V23, 2026-11-29):** a `-p` stage stream carries the same
  `task_*` lines and the same tagged subagent lines as a chat, fresh and
  on `--resume`. Stages get cards as chats do.

### 25.6 What the builder must change

- **Condition: `outcome-of` skips every line that carries a
  `parent_tool_use_id`** (Claude.rakumod:269-279), for `text`, for the
  reset at a `tool_use` and for everything else it reads there.
  - **This fixes a bug that exists today, without the flag:** a
    subagent's `tool_use` clears reply text the main thread wrote before
    it, so a stage's `output.md` and the chat recap can lose the main
    reply.
  - **With the flag,** the subagent's text would also land in front of
    the stage's reply.
- **Forwarded text (V24, verified 2026-11-29):** plain `type:
  "assistant"` lines whose text is the subagent's, tagged
  `parent_tool_use_id`, `agent_id`, `subagent_type`, `task_description`.
  It works on `-p`, on `--resume` and in chats. 25.2's row for subagent
  `assistant` lines covers them; no other rule is needed.
- `live-message` (Projects.rakumod:383) gives the new kinds; the `tool`
  wait (Runner.rakumod:1881-1913) adds the two fields.

### 25.7 The canvas: child cards under a stage

Decided by the maintainer 2026-11-29 (25.11 #3): subagents also show on
the pipeline canvas. They come from the same E12 messages, never from
events, and they are drawn inside the stage's node: not graph nodes, no
edges, no change to the pipeline's text or to its layout order.

> ┌ fix · backend-engineer · running ┐
> │ …                                │
> └──────────────────────────────────┘
> &nbsp;&nbsp;├ echoer · asks you
> &nbsp;&nbsp;├ explorer · running
> &nbsp;&nbsp;├ qa-engineer · done
> &nbsp;&nbsp;└ +2 more

| Rule | |
|---|---|
| Where | A strip under the stage card, inside its node, indented, joined to it by a thin line. One line per child: the agent's name (`subagent_type`) and its status sign and word (style.md "Status language"). The job (`description`) is the line's tooltip |
| Status | 25.3's fold, the same function. "asks you" is amber, as every needs-you; nothing else gets a colour |
| Which execution | The stage's current execution (the fold's `exec`). Earlier loop rounds and `afresh` executions show none |
| The cap | At most 3 lines, then "+N more". The 3: any child that asks you first, then running ones, then the latest finished, each group in start order |
| Height | Every line has one fixed height, so the strip adds 0 to 4 lines to the leaf's height (layout.ts:43-52 computes a leaf's height from its content). The canvas reflows when a strip grows; at most four times per stage |
| Click | A line, or "+N more", selects the stage and opens its view (the chat view or the stage panel) scrolled to that subagent's card, or to the first card for "+N more". The card is marked for 2 seconds |
| Chat stages | The same rule over the whole execution, every turn. The chat view keeps every card; the canvas shows 3 |

**Where the data comes from.** E12 gains one query parameter,
`only=subagents`: it sends only the `started` and `ended` messages (25.2),
with the same `id`s and the same end rule. No new endpoint, no second
fold: the canvas and the card use one fold function over E12 messages.

| Stage state on the canvas | What the active tab reads |
|---|---|
| Running (its current execution has a `block-started` or turn `block-continued` and no end) | E12 `?only=subagents` held open while it runs, from `after=0`. A stage whose panel is open reads the full E12 instead and the canvas uses those messages: one stream per stage, never two |
| Finished, waiting, stopped (has a stream file) | E12 `?only=subagents` once, read to its end with `fetch`, when the run tab opens. One request at a time, in block order, so they never hold more than one connection |
| Pending, skipped, `run`, gate, imported | Nothing: no stream file |

- **Live for a running stage only.** A finished stage's children come from
  its stream file and do not change. A stage continued as a chat (E16) is
  running again and streams again.
- **Connections.** Only the active tab reads (§18.6). Runs execute their
  stages one at a time today (`parallel` runs in order, runner.md §11), so
  a tab holds E3 and at most one live E12. Under the 6-per-host limit
  (§18.13).
- **Stopped children.** A child with no `ended` in an execution that no
  longer runs shows "stopped", as in the card.
- **Waits from E3.** "asks you" comes from the open `tool` wait's
  `subagent` (25.4), which E3 delivers, not E12.

### 25.8 Fixtures

Recorded from the server with the fake Claude replaying the probe's lines:
`web/fixtures/solo-subagents/`, a `solo` chat where two subagents
interleave, one asks to `Write` (the 25.4 event), both end, with
forwarded text. `blocks/work.1.live.jsonl` holds the E12 messages.
`web/fixtures/bugfix-subagents/`, a `bugfix` run recorded while `fix`
works with five subagents (3 lines plus "+2 more") and `explain` is done
with one, for the canvas strip.

### 25.9 Out

Cost per subagent; nested cards (a subagent at `spawn_depth` 2 gets its
own card at the top); `SendMessage` continuations; background subagents
(the env var keeps them in the turn, §10.1); stopping one subagent alone;
subagent tool results; cards in imported runs (no stream file); children
as graph nodes with edges; children of earlier executions on the canvas.

### 25.10 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| `events.jsonl` holds what happened to blocks and the run, one line each, not one per agent message | law | runner.md:14-16, :55-56 |
| A leaf card's height comes from its content; the layout follows file order | our code today | web/src/layout.ts:43-52 |
| Only the active tab streams; at most 6 HTTP/1.1 connections per host | platform / our code today | §18.6, §18.13 |
| The canvas and the `.tako` text are two views of one pipeline: children are drawn inside a stage's node, never as blocks | law | overview.md:27-29 |
| Subagent lines carry `parent_tool_use_id`, `agent_id`, `subagent_type`; `task_started` links `task_id` to the `Agent` call's `tool_use_id` | platform | probe, findings 1-2 |
| A subagent's text appears only with `--forward-subagent-text`, as whole messages; no deltas | platform | probe, finding 2 |
| Usage per subagent, no cost | platform | probe, finding 3 |
| Two subagents interleave in one stream | platform | probe, finding 4 |
| A `-p` stage stream carries the same subagent lines; forwarded text is plain `assistant` lines tagged `agent_id`, on `-p`, `--resume` and in chats | platform | runner.md V23, V24 |
| A subagent's `can_use_tool` carries `agent_id`, not `parent_tool_use_id` | platform | probe, finding 5 |
| Every stdout line is written to the stream file before it is read | our code today | Claude.rakumod:483-484, :799-800 |
| E12 maps one stream line to one message and ignores `parent_tool_use_id` | our code today | Projects.rakumod:383-415 |
| `outcome-of` reads subagent lines too: a subagent's `tool_use` clears the main thread's reply text today | our code today | Claude.rakumod:269-279 |
| A `tool` wait stops the chat's drive; the answer resumes it and the next request is read | our code today | Runner.rakumod:1821-1823, :2071 |
| Subagents run inside the turn (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`) | our code today | Claude.rakumod:253-255 |

### 25.11 Decided (maintainer, 2026-11-29)

| # | Question | Decided |
|---|---|---|
| 1 | Where does a card's data live? | **A view of the stream file through E12.** Not new events (`subagent-started`, `subagent-finished`): the stream already holds them, and a subagent changes no block state |
| 2 | Pass `--forward-subagent-text`? | **Yes, on chats and stages**, so cards show the subagent's messages. Needs the `outcome-of` fix (25.6) |
| 3 | §10.6 planned child cards on the canvas. Keep them? | **Yes, changed from the default.** Small child cards under their stage (name, live status; a click opens the stage's view at that card), from E12, not events: 25.7 |
| 4 | Two subagents ask at once | **One wait at a time, queued** (today's code). Not two open waits on one block, which would need a new fold rule |

## 26. Start a run from a Linear ticket, and pin the ticket

**Accepted 2026-11-29** ([ADR-026](decisions/ADR-026-linear-ticket.md)). The maintainer
answered 26.12 the same day: all four defaults.
Decided by the maintainer: the id and link come from a pasted URL or id;
an optional personal Linear API key is stored on this machine; with a
key, the chip shows "ABC-123 · title · state", without one "ABC-123 ↗";
agents read the full ticket through the user's claude.ai Linear connector.
Facts: [the probe](decisions/notes/subagent-linear-probe.md), Probe B.
Three new endpoints (E39 to E41), one new event type (`run-ticket`), no
language item.

### 26.1 The ticket and how it is read

`ticket` is `{"id", "url", "title", "state"}`:

| Field | Rule |
|---|---|
| `id` | `<letter><letters or digits>*-<digits>`, upper-cased, at most 20 characters (`ABC-123`, `ENG2-7`) |
| `url` | The pasted URL without query and fragment, when it was a URL. With a key, Linear's `url`. Else `null`: a bare id names no workspace |
| `title`, `state` | From Linear (`title`, `state.name`), only with a key. Else absent |

**Parsing a ref** (a pasted URL or id), measured in Raku (probe, finding 8):
`^ ['https://']? 'linear.app/' <-[/]>+ '/issue/' (<alpha><alnum>* '-' \d+)`,
or the bare id. Anything else is refused: `400 {"error": "Not a Linear
ticket. Paste its URL or an id like ABC-123."}`. A project URL
(`…/project/foo-1a2b3c`) is refused too.

### 26.2 The key: `~/.tako/linear.json`

- **The file:** `{"key": "lin_api_…", "saved": "<time>"}`. Mode 0600, set
  before a byte is written (as Claude.rakumod:644). Written to a temp file
  and renamed.
- **Sent only to `https://api.linear.app/graphql`**, as `Authorization:
  <key>` (no `Bearer`, probe finding 7). Through `curl`, the key and the
  query in a config read from stdin (`curl --config - --proto =https
  --max-time 5`), never on the command line, where `ps` shows it
  (26.12 #4). No `curl`: E39 and E40 say "curl not found; the ticket's
  title and state need it."
- **Never:** in an event, a stream file, a response body, an error text, a
  log line, a Claude Code process's arguments or environment. The browser
  only learns whether there is a key.
- **The ticket's title is run data** like any task text: it sits in the
  run's log (`.tako/runs/`, git-ignored, R6). It leaves the machine only
  in the task Claude Code sends, as every task does.

### 26.3 E39 `GET /api/linear`

```json
GET /api/linear
200 {"key": true}

GET /api/linear?ticket=https%3A%2F%2Flinear.app%2Facme%2Fissue%2FABC-123%2Fadd-discount-field
200 {"key": true, "ticket": {"id": "ABC-123", "url": "https://linear.app/acme/issue/ABC-123/add-discount-field",
     "title": "Add a discount field to the cart", "state": "In Progress"}, "checked": "2026-11-29T10:02:11+01:00", "error": null}
200 {"key": false, "ticket": {"id": "ABC-123", "url": "https://linear.app/acme/issue/ABC-123/add-discount-field"}, "checked": null, "error": null}
200 {"key": true, "ticket": {"id": "ABC-123", "url": null}, "checked": null, "error": "Linear could not be reached (timeout after 5 s)."}
400 {"error": "Not a Linear ticket. Paste its URL or an id like ABC-123."}
```

- **One call** with a key: `{ issue(id: "ABC-123") { identifier title url
  state { name } } }`. The field names are taken from Linear's public
  schema: `issue(id:)` takes a UUID or an identifier (V25). A real call
  with a personal key is still unverified.
- **A moved ticket.** Its `identifier` changes when it moves to another
  team (V25). E39 shows the `identifier` Linear returns. The run's frozen
  `id` stays as it was pinned; E41 can pin the new one.
- **A memo per id**, in the server's memory, for 5 minutes. A failed call
  keeps the last memo and fills `error`. Lost on restart: it is Linear's
  data, not run state.
- **Errors in plain words:** "Linear refused the key. Add a new one.";
  "Linear has no ticket ABC-123 this key can see."

### 26.4 E40 `POST /api/linear/key`

```json
POST /api/linear/key  {"key": "lin_api_…"}
200 {"key": true, "name": "<the key owner's name in Linear>"}
400 {"error": "Linear did not accept this key."}
502 {"error": "Linear could not be reached; the key was not saved."}

POST /api/linear/key  {"key": null}
200 {"key": false}
```

Checks the key with `{ viewer { name } }` first and saves it only if
Linear accepts it. `null` deletes the file. Both clear the memo.

### 26.5 E11 and E4 take `ticket`; `run-started` freezes it

`ticket` (optional): a ref as in 26.1. Parsed in E11 step 1 and E4's
checks (`400` as 26.1). The server freezes the ticket from the parse plus
E39's memo; **E11 never calls Linear** itself. `run-started` carries
`ticket`, absent when none. It never goes into `run.tako`, as `framework`,
`budget` and `stages` (§24.2) do not.

```json
POST /api/projects/-Users-you-dev-shop/runs
{"template": "solo", "ticket": "https://linear.app/acme/issue/ABC-123/add-discount-field",
 "parameters": {"task": "Linear ABC-123: Add a discount field to the cart. Read the ticket with the Linear tools (https://linear.app/acme/issue/ABC-123/add-discount-field), then plan the change."}}
200 {"id": "2026-11-29-solo-abc-123-add-a-discount", "seq": 1}
```

```json
{"seq":1,"type":"run-started","pipeline":"solo","conductor":"tako","parameters":{"task":"Linear ABC-123: …","context":""},
 "ticket":{"id":"ABC-123","url":"https://linear.app/acme/issue/ABC-123/add-discount-field","title":"Add a discount field to the cart","state":"In Progress"}}
```

- **The run's name:** with `ticket`, the id's slug is the ticket id,
  lower-cased, then the first words of the title (else of the task), at
  most 4 words in all (§9.3).
- **The task text is the UI's**, editable before Start (26.8). The server
  builds no prompt.

### 26.6 E41 `POST /api/runs/{id}/ticket` and `run-ticket`

Pins, changes or unpins the ticket of a started run. Writes one
`run-ticket` event through the run's runner, as E31 does (§17.4).

```json
POST /api/projects/-Users-you-dev-shop/runs/2026-11-29-solo-why-does-login-fail/ticket  {"ticket": "ABC-124"}
200 {"seq": 17}
POST …/ticket  {"ticket": null}
200 {"seq": 18}
409 {"error": "Run 2026-11-29-bugfix-tkt-1288 has not started. Pick the ticket in the Start panel."}
```

```json
{"seq":17,"type":"run-ticket","ticket":{"id":"ABC-124","url":null,"title":"Login fails after reset","state":"Todo"}}
{"seq":18,"type":"run-ticket","ticket":null}
```

- Any started run, finished, stopped and archived ones included. A
  `ready` run: `409` (E4 takes `ticket`).
- `run-ticket` changes no block or run state, as `run-archived` does not.
  An open run whose stream is closed opens E3 again with `after`, as after
  E31.

### 26.7 The fold, E1, E33

- **The run's ticket:** the last `run-ticket`'s `ticket` (`null` unpins),
  else `run-started.ticket`, else none.
- **E1 and E33 rows** gain `ticket` (`null` when none). Its `title` and
  `state` come from E39's memo when the server has one for that id, else
  from the log. E33 never calls Linear.
- E2 needs nothing new: it carries the events.

### 26.8 What the UI shows

**New run** gains "From a Linear ticket…" above Task. It opens one field,
"Linear URL or id".

- On paste or blur: E39 with the ref. The chip appears under the field.
- It fills Task when Task is empty; otherwise it puts the line at the top:
  `Linear ABC-123: <title>. Read the ticket with the Linear tools (<url>), then plan the change.`
  (no title: `Linear ABC-123. …`; no url: no brackets). A whole sentence, so
  Start right after a paste sends a usable task (UX, 2026-11-29); text already
  typed moves to the next line.
- E11 gets `ticket`. Every template can take it.
- Under the field, when E39 says `key: false`: "Add a Linear API key to
  see titles".

**The chip:** with a title, "ABC-123 · Add a discount field to the cart ·
In Progress"; without, "ABC-123 ↗"; without `url`, "ABC-123", no link.
The link opens in a new tab (`rel="noopener noreferrer"`), and only for a
`https://linear.app/` URL.

| Where | Shows |
|---|---|
| Left list row | `ABC-123` as plain text, no link (as built) |
| Tab | `ABC-123` as plain text before the run's name, no link (as built) |
| Run header | The full chip, the only link to Linear, and a menu: Change ticket… (a field, E41), Remove ticket (E41 `null`), and without a key "Add a Linear API key to see titles" |

**Refresh:** E39 when a run tab with a ticket opens, and on paste in New
run. The 5-minute memo keeps it cheap.

**The key form** opens from "Add a Linear API key to see titles" in New
run and from the header's menu (26.12 #1). One password field, Save (E40), and Remove when
a key exists. The text: "Stored only on this machine, in
~/.tako/linear.json. Sent only to Linear. Create one in Linear under
Settings → Security & access." No rail item.

**How agents read the ticket.** A chat asks to use a Linear tool as any
`tool` wait; Always covers it. An unattended stage is denied unless the
user's own allow rules name the tool (ADR-011, probe finding 6;
26.12 #3). The connector must show "connected" in `/mcp` (the
maintainer's check, probe finding 6).

### 26.9 Fixtures

`web/fixtures/solo-linear-ticket/`: the run of 26.5, then the two
`run-ticket` events of 26.6. The fixture server answers E39 from
`web/fixtures/linear.json` (`key: true`, one ticket) and E40 with
`{"key": true, "name": "You"}`.

### 26.10 Out

Tako reading the description; writing to Linear (comments, state);
OAuth; other trackers; ticket search; a ticket in the `.tako` text or the
`start` block; calls to Linear from E33's polling; a key per project; a
workspace remembered for bare ids.

### 26.11 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The ticket id is in the URL; the first path segment is the workspace | law | probe, finding 8 |
| A bare id names no workspace, so no link without a key | law | probe, finding 8 |
| Local-first: one process on 127.0.0.1; nothing leaves the machine except Claude Code's calls and, now, the key's calls to Linear | law | overview.md, method.md §6 |
| Linear's API is `https://api.linear.app/graphql`; a personal key goes in `Authorization` without `Bearer` | platform | probe, finding 7 |
| claude.ai connectors load under `claude -p` unless `--strict-mcp-config` | platform | probe, finding 6 |
| Stages run with `--permission-prompts none`: an MCP tool no allow rule names is refused | platform / our code today | Claude.rakumod:233; ADR-011 |
| Chats and stages pass no `--strict-mcp-config`; only E35 does | our code today | Claude.rakumod:224-244, :538-550; Usage.rakumod:138 |
| Tako's only dependency is JSON::Fast; Raku's core has no TLS client | our code today | META6.json `depends` |
| A secret file is made 0600 before a byte is written | our code today | Claude.rakumod:644 |
| A run's start options that are not pipeline text are frozen in `run-started` | our code today | §12.3, §23.4, §24.2 |
| A run event written after the start goes through the runner (`runner.lock`) | our code today | §17.4, runner.md §6 |
| No Settings item on the rail | decided | §18.12 #4 |

### 26.12 Decided (maintainer, 2026-11-29: all four defaults)

| # | Question | Decided |
|---|---|---|
| 1 | Where is the key entered? | **In New run's ticket field and the run header's ticket menu.** Not a ⚙ on the rail, which would undo §18.12 #4 |
| 2 | Pin or change the ticket after the start? | **Yes: E41 writes `run-ticket`**, on any started run |
| 3 | Unattended stages and the Linear tools | **No automatic permission.** Your own allow rule decides (ADR-011). Revisit once the connector is connected and its tool names are seen |
| 4 | How Tako calls Linear over HTTPS | **`curl`, key and query on stdin.** Not the `IO::Socket::Async::SSL` module, which needs OpenSSL as a native library |

## 27. Rename a run, rename a pipeline, Import sessions

**Accepted 2026-11-29** ([ADR-027](decisions/ADR-027-rename-runs-and-pipelines.md)). The maintainer
answered 27.6 the same day: all five defaults; Sessions as a rail item (a).
The maintainer's asks: give a run a name of his own; rename a pipeline;
"Import a Claude Code session…" as its own rail item; New run decluttered
([new-run-declutter.md](notes/new-run-declutter.md)). Two new endpoints
(E42, E43), one new event type (`run-renamed`), no language item. Facts:
[the constraint check](notes/rename-constraints.md).

### 27.1 A run's name: an event, not a folder

The run id (its folder name) never changes: the worktree path, the branch
`tako/<id>`, Claude Code's session folder, `--resume` and the saved tabs
all key on it (runner.md §12, §6; rename-constraints.md #4). The shown
name lives in the log.

| Type | Written | Fields |
|---|---|---|
| `run-renamed` | E42 | `name`: the new name, or `null` (back to the default) |

- **The fold:** `name` = the last `run-renamed`'s `name`, else `null`.
  The UI shows `name`, else `runName(id)` (RunName.tsx, the one place that
  turns an id into a label); the tooltip keeps the full id.
- **No state change**, as `run-ticket` (§26.6). It does **not** set `updated` (maintainer, 2026-11-29: a rename is not activity), so age and list order stay; the fold skips it for `updated` on both sides.
- **A `ready` run stays `ready`** (27.6 #1): `run-renamed` joins
  `run-archived` and `run-restored` in the "not a start" rule — State.rakumod:314,
  Runner.rakumod:319, Attention.rakumod:195, Projects.rakumod:254,
  fold.ts:234 (`movesRun`). One shared list per side, tested on a fixture;
  a miss would let recovery start a ready run.

```json
{"seq":12,"time":"2026-11-29T11:02:11+01:00","type":"run-renamed","name":"Discount field, second try"}
{"seq":13,"time":"2026-11-29T11:04:40+01:00","type":"run-renamed","name":null}
```

### 27.2 E42 `POST /api/runs/{id}/rename`

Writes one `run-renamed` through the run's runner, as E31 and E41 do
(`!with-runner`, `runner.lock`, Server.rakumod:1702). A live run's runner
appends it on its own `EventLog` lock, so it never interleaves with the
runner's events.

```json
POST /api/projects/-Users-you-dev-shop/runs/2026-11-29-solo-abc-123-add-a-discount/rename
{"name": "Discount field, second try"}
200 {"seq": 12}
POST …/rename  {"name": ""}
200 {"seq": 13}
POST …/rename  {"name": "Discount field, second try"}   (already its name)
200 {"seq": null}
400 {"error": "A run's name is one line of at most 80 characters."}
409 {"error": "Run 2026-11-29-bugfix-x is conducted by another Tako process. Rename it there, or when it has ended."}
```

| Rule | |
|---|---|
| `name` | A text or `null`. Trimmed. `null` or empty: back to the default (`name: null`) |
| Limits | 1 to 80 characters (Raku `.chars`, graphemes), no control characters (no line break, no tab): `400` |
| Unchanged | Equal to the fold's `name`: nothing written, `200 {"seq": null}` (as E14 "already listed") |
| Unique | Not required. The id stays the address |
| Which runs | Every run: `ready`, running, waiting, paused, finished, stopped, in History (by hand or auto), imported |
| `409` | Only when another process holds `runner.lock` (X::Tako::Conflict) |

The UI changes on the event, never on the response (§1). An open run whose
stream is closed opens E3 again with `after`, as after E31.

### 27.3 E1, E33, E2

- **E1 and E33 rows** (History's `?archived=1` too) gain `name` (`null`
  when none). E33 reads it from the run memo, which re-folds on the log's
  size change (§15.4), so a rename shows within one 5 s poll.
- **E2** needs nothing new: it carries the events.
- **Tab, row, header, History row** show the name.
- **Where to rename** (UX, [new-run-declutter.md](notes/new-run-declutter.md) #4):
  click the name in the run header (E42) or the builder header (E43);
  Enter saves, Esc cancels. Not from the tab (double click keeps it),
  no context menu.
- **What keeps the id:** E21's commit message (`Tako run <id>`), the
  branch, the worktree folder, E36's `imported` list, the URL.

### 27.4 E43 `POST /api/projects/{p}/templates/{name}/rename`

A pipeline's identity is its `pipeline NAME` line; the file is named after
it (E26 writes `.tako/<name>.tako`; E30 refuses text that drops the name,
§16). E43 changes both, so they stay one name (27.6 #3).

```json
POST /api/projects/-Users-you-dev-Tako/templates/review-fix/rename
{"version": "sha256:c90a…", "name": "build-and-check"}
200 {"name": "build-and-check", "file": ".tako/build-and-check.tako", "version": "sha256:5e21…",
     "still_named": {"runs": ["2026-11-29-review-fix-login"], "templates": ["feature-x"]}, "…": "as E27"}
409 {"error": "There is already a template \"bugfix\" (shipped). Pick another name."}
409 {"error": "The template \"bugfix\" is shipped with Tako. Copy it under the new name: New pipeline from it."}
409 {"error": "The file changed on disk; nothing was renamed.", "version": "…", "text": "…", "graph": {…}, "problems": […]}
```

In order, under the server's lock (as E28, E32):

1. `{name}` is in the lookup (E15) with `source: repository`, its file is
   not `agents.tako`, and it parses. Unknown: `404`. Home or shipped:
   `409`, and the way to a renamed copy is E26 with `from` and the new
   `name`. Does not parse: `409` "fix the text first".
2. The new `name`: a name (syntax.md §2), not `agents`, not a name E15
   lists in any source (as E26): `400` / `409`. Equal to `{name}`: `200`,
   nothing written.
3. Read and hash the file; not `version`: `409` with the file now (as E28).
4. Rewrite the declaration's name, and the purpose comment's leading
   `OLD:` (as E26 `from` does, Builder.rakumod:893-921). Every other byte
   stays. Parse and check.
5. Target `.tako/<new>.tako` exists (any file, broken ones too): `409`,
   nothing written. `rename(2)` would replace it silently
   (rename-constraints.md #5).
6. Write `.tako/tmp/<new>.tako`, hash the old file again (changed: `409`),
   rename tmp to `.tako/<new>.tako`, remove `.tako/<old>.tako`. A crash
   in between leaves both files, each a valid template; nothing is lost.
   A file whose stem is not `{name}` (a hand-written file with several
   pipelines) keeps its file name; only the line changes.

| What names the old name | After E43 |
|---|---|
| A started run | Untouched: `run.tako` holds a frozen copy (ADR-007). Its E1 `pipeline` keeps the old name, which is true |
| A `ready` run whose `start` names it | Shows C12 and E4 refuses it, as after Archive (§17.6) (27.6 #2). Listed in `still_named.runs` |
| `use OLD` in another `.tako/` template | Shows C11, as after Archive. Listed in `still_named.templates` |
| A shipped or home template of the old name | A "Make it mine" copy no longer shadows it: it is listed again |
| Other projects, `project/agent` prefixes (§19.9) | Nothing: a prefix names an agent, never a pipeline; `use` takes no prefix; the lookup is per project |
| The estimate (E38) | Matches past runs by `run-started.pipeline` (Estimate.rakumod:126): the new name starts with no history |
| Builder tabs | The UI re-keys its own tab to the answer's `name`; another browser's tab gets `404` and closes (§18.6) |

`still_named`: this project's `ready` runs and `.tako/` templates that
name the old name, read under the same lock. The UI says "Still named
review-fix: 1 ready run, feature-x."

### 27.5 Import sessions: a rail item, no contract change

UI only, on E13, E36 and E37 as they are (27.6 #4: the rail item).

- **Rail item "Sessions"**, fourth, after History. It amends ADR-019 and
  §18.5: "three items" becomes four; `View` gains `sessions`
  (workspace.ts:12, Rail.tsx).
- **One group per E13 project**, not E33: a project with sessions may have
  no `.tako/` yet. Order: `used`, newest session first.
- **Reads:** opening a group reads its E36 (one call per opened group, as
  History reads E1 `?archived=1`). Closed by default. No poll; a Refresh
  reads again.
- Rows and Import as ImportSessions.tsx today; E37 opens the imported run
  as a kept tab. New run loses its entry, so there is one way in.
- E36 reads every listed session file (about 0.25 s for 11 MB); opening
  many groups costs that per project, one request at a time.
- **New run declutter** ([new-run-declutter.md](notes/new-run-declutter.md),
  accepted as proposed) needs no contract change. It amends ADR-019 in one
  line: readiness and the framework default move from New run's body into
  its Options section (with Model · Effort, optional blocks, Also work
  in…, Budget); leftover worktrees go to the project's group in Runs.

### 27.6 Decided (maintainer, 2026-11-29: all five defaults)

1. **A `ready` run can be renamed**, so `run-renamed` joins the "not a
   start" list in five places: **Yes**, with one shared list per
   side and a fixture test (27.1).
2. **A pipeline rename leaves references as they are** (ready runs'
   `start`, `use` lines in other templates): they show a problem, listed in
   `still_named`, as after Archive: **Yes**. The other way rewrites
   files the user did not open.
3. **File name and pipeline name stay one name** (E43 renames both):
   **Yes**; the E30 rule stands.
4. **Import sessions is a rail item "Sessions"** over all projects,
   grouped like the side list (not the foot of each Pipelines group); it
   amends §18.5 and leaves New run. **Yes (a).**
5. **A run's name: one line, at most 80 characters, not unique, empty
   resets**: **Yes**.

### 27.7 Fixtures

`web/fixtures/history/` gains a `ready` run with `run-renamed` (still
`ready`, never recovered). `web/fixtures/solo-linear-ticket/` gains the two
events of 27.1. The fixture server answers E42 by appending to its
in-memory log, and E43 from `templates.json`.

### 27.8 Out

A name on E11 or E4 at creation; renaming the run folder, branch or
worktree; renaming a project or its handle; renaming home or shipped
templates in place; rewriting references (27.6 #2); search by name;
a `tako rename` command.

### 27.9 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| `events.jsonl` is append-only and the only truth | law | overview.md, runner.md §1 |
| One writer per run log, under `runner.lock`; a run event after the start goes through the runner | law | runner.md §6, §17.4, §26.6 |
| The run id is the folder name, fixed for life | platform | runner.md §12, V16, rename-constraints.md #4 |
| Started runs are frozen; a `ready` run follows its template by name | law | ADR-007 |
| A pipeline's identity is its `pipeline NAME` line | our code today | Runs.rakumod:84-100 |
| A template file is named after its pipeline | our code today | E26, E30 (§16) |
| Only `run-archived`, `run-restored` keep a run `ready` | our code today, changed | State.rakumod:314, Runner.rakumod:319, fold.ts:234 |
| `rename(2)` replaces an existing target; APFS ignores case, names are lower-case | platform | rename-constraints.md #5 |
| E36 is per project; Claude Code stores sessions per cwd | our code today / platform | §22 |
| Tako writes only `.tako/` and `~/.tako/` | law | overview.md |

## 28. Start a run from a Jira ticket: one ticket seam for Linear and Jira

**Accepted 2026-11-29** ([ADR-028](decisions/ADR-028-jira-ticket.md)). The
maintainer answered 28.10 the same day: all defaults except #4, several Jira
sites. The maintainer's ask: start a run from a Jira ticket, the same shape as Linear
(§26). Decided by him: Jira Cloud only (`<site>.atlassian.net`); self-hosted
Jira later. Facts: [the constraint check](notes/jira-constraints.md). Two new
endpoints (E44, E45), no new event type (`ticket` gains `tracker`), no
language item.

Two tiers, as Linear: **without a token**, a Jira URL gives id and link, no
network call; **with an optional token**, the chip shows title and state.
Tako never reads the description (§26.10 stands): agents read the ticket
with the Atlassian tools (`getJiraIssue`, Atlassian's MCP server).

### 28.1 One ticket, two trackers

`ticket` (§26.1) gains `tracker`: `{"tracker", "id", "url", "title"?, "state"?}`.

| Field | Rule |
|---|---|
| `tracker` | `"linear"` or `"jira"`. Written on every new ticket. Absent in a log: `"linear"` (logs before §28) |
| `id` | Linear as §26.1. Jira: `<letter><letters, digits or _>*-<digits>`, upper-cased, at most 20 characters (`SHOP-42`) |
| `url` | Jira: `https://<site>/browse/<id>`, built by Tako, never taken from Jira's answer. `<site>` is the pasted URL's host, else the one saved site (a bare id). A Jira ticket always has a link |
| `title`, `state` | Jira: `fields.summary`, `fields.status.name`, only with a token, only of the shape in 28.4 |

The fold, `run-ticket`, E41, E1 and E33 stay as §26.6 and §26.7 (the fold is
tracker-free today: State.rakumod:116-161, :290). E39 and E40 stay exactly
as they are. The memo (§26.3) is keyed by `tracker`, site and `id`:
`ABC-123` can exist in both trackers.

### 28.2 Which tracker a ref names

One rule, in the server (E44, E11, E4, E41); `web/src/` copies it only for
the recorded runs. A bare `ABC-123` names neither tracker nor site
(constraint check #5), so the saved credentials decide; a URL names both.

| The pasted text | Tracker |
|---|---|
| `[https://]linear.app/<ws>/issue/<id>…` | Linear (§26.1) |
| `https://<sub>.atlassian.net/browse/<id>` (then `/`, `?`, `#` or the end) | Jira |
| `https://<sub>.atlassian.net/<any path>?…selectedIssue=<id>…` (board, backlog, search) | Jira |
| A bare id, only Jira saved, one site | Jira, on that site |
| A bare id, only Jira saved, several sites | `400 {"error": "Several Jira sites are set up. Paste the ticket's URL."}` |
| A bare id, only a Linear key saved, or neither | Linear (as today) |
| A bare id, both saved | `400 {"error": "Both Linear and Jira are set up. Paste the ticket's URL."}` |
| Anything else (a project URL, `*.jira.com`, a self-hosted host) | `400 {"error": "Not a ticket. Paste a Linear or Jira URL, or an id like ABC-123."}` |

`<sub>`: `[a-z0-9][a-z0-9-]*`, lower-cased, at most 63 characters.

### 28.3 The optional token: `~/.tako/jira.json`

- **The file:** `{"sites": [{"site": "example.atlassian.net", "email":
  "you@example.com", "token": "…", "saved": "<time>"}, …]}`, one entry per
  site, at most one per host (28.10 #4). Made, renamed and
  removed as the Linear key (§26.2, Linear.rakumod:49-67): 0600 before a
  byte, a new temp file only, leftover `jira.json.*.tmp` removed on save
  and removal.
- **Law: a site's token goes only to that site**, `https://<site>/rest/api/3/…`.
  The pasted URL's host picks the entry by exact match; the host itself is
  never called unless it is a saved site (constraint check #3). A host with
  no saved site: id and link, `credentials: false`, no call.
- **Through `curl`, all of it on stdin**, as Linear: the same
  `curl-args` (Linear.rakumod:93: `-q --config - --proto =https --max-time 5`).
  The config holds `url`, `header = "Accept: application/json"` and
  `user = "<email>:<token>"`; curl builds the Basic header (measured, curl
  8.7.1; Raku needs no base64). GET, no `location`: a 3xx is not followed.
- **Never:** the token in an argument, an environment, an event, a stream
  file, a response, an error text, a log line or a Claude process. The
  browser learns each site, its email and `token: true`.
- **One shared module** (raku-engineer): the secret file, the curl call and
  the memo are about half of Linear.rakumod and tracker-free (constraint
  check #5). Linear and Jira are two small adapters on it.

### 28.4 Reading a Jira ticket (with a token)

One call per lookup: `GET https://<site>/rest/api/3/issue/<id>?fields=summary,status`.
Neither field is ADF. The token is checked on save with
`GET /rest/api/3/myself` (`displayName`).

| Jira's answer | Kept | Else |
|---|---|---|
| `key` | A Jira id. A moved ticket answers with its new key: shown, the frozen `id` stays (as §26.3) | The parsed id |
| `fields.summary` | A text, control characters removed, at most 255 characters | Absent |
| `fields.status.name` | A text, at most 60 characters | Absent |

An odd answer still shows "SHOP-42 ↗" (as 2fb8cac for Linear). Errors in
plain words: 401, 403 "Jira refused the email and token. Jira tokens
expire after at most a year; add a new one."; 404 "Jira has no ticket
SHOP-42 this token can see."; 429 "Jira is busy; try again in a minute.";
timeout, 5xx, no curl as §26.3.

### 28.5 E44 `GET /api/ticket`

```json
GET /api/ticket
200 {"linear": {"key": true}, "jira": [{"site": "example.atlassian.net", "email": "you@example.com", "token": true},
                                     {"site": "example-two.atlassian.net", "email": "you@example.com", "token": true}]}
200 {"linear": {"key": false}, "jira": []}

GET /api/ticket?ref=https%3A%2F%2Fexample.atlassian.net%2Fbrowse%2FSHOP-42
200 {"tracker": "jira", "credentials": true,
     "ticket": {"tracker": "jira", "id": "SHOP-42", "url": "https://example.atlassian.net/browse/SHOP-42",
                "title": "Add a discount field to the cart", "state": "In Progress"},
     "checked": "2026-11-29T10:02:11+01:00", "error": null}
200 {"tracker": "jira", "credentials": false,
     "ticket": {"tracker": "jira", "id": "SHOP-42", "url": "https://example.atlassian.net/browse/SHOP-42"},
     "checked": null, "error": null}
200 {"tracker": "linear", "credentials": true, "ticket": {"tracker": "linear", "id": "ABC-123", "…": "as E39"},
     "checked": "…", "error": null}
400 {"error": "Not a ticket. Paste a Linear or Jira URL, or an id like ABC-123."}
```

Without `ref`: which trackers and Jira sites are set up. With `ref`: 28.2,
then the memo or one call with the matching site's token (Linear: E39's).
`credentials` is about that site. E11 and E33 never call Jira.

### 28.6 E45 `POST /api/jira/key`

```json
POST /api/jira/key  {"site": "https://example.atlassian.net/jira/your-work", "email": "you@example.com", "token": "…"}
200 {"credentials": true, "site": "example.atlassian.net", "name": "<your display name in Jira>"}
400 {"error": "Not a Jira Cloud site. Use <name>.atlassian.net."}
400 {"error": "Jira did not accept this email and token."}
502 {"error": "Jira could not be reached; nothing was saved."}

POST /api/jira/key  {"site": "example.atlassian.net", "token": null}
200 {"credentials": false, "site": "example.atlassian.net"}
```

`site`: a host or a URL; its host is kept, lower-cased, `<sub>.atlassian.net`.
`email`: one line, an `@`, no `:` (curl splits `user` at the first one), at
most 254 characters. `token`: printable ASCII, no space, at most 500
characters. Saved only after `/myself` answers 200. Adds the site, or
replaces the entry with the same host; other sites stay. `token: null`
removes that site's entry; the last one removed deletes the file. Both
clear that site's memo.

### 28.7 E11, E4, E41

`ticket` stays a ref string, read by 28.2 (its `400`s). The frozen ticket
carries `tracker`. §26.5 and §26.6 stand, the run name's slug too.

```json
{"seq":1,"type":"run-started","pipeline":"solo","conductor":"tako",
 "parameters":{"task":"Jira SHOP-42: Add a discount field to the cart. Read the ticket with the Atlassian tools (https://example.atlassian.net/browse/SHOP-42), then plan the change.","context":""},
 "ticket":{"tracker":"jira","id":"SHOP-42","url":"https://example.atlassian.net/browse/SHOP-42","title":"Add a discount field to the cart","state":"In Progress"}}
```

### 28.8 What the UI shows

**New run:** "From a Linear ticket…" becomes **"From a ticket…"**, still a
quiet link on the Task line ([new-run-declutter.md](notes/new-run-declutter.md) #5).
One field, "Linear or Jira URL, or an id". On paste or blur: E44 with `ref`.

- **Task:** Linear's line as §26.8. Jira:
  `Jira SHOP-42: <title>. Read the ticket with the Atlassian tools (<url>), then plan the change.`
  (no title: `Jira SHOP-42. …`). Placed and replaced as §26.8.
- **The chip:** "SHOP-42 · title · state ↗" for both; without a token
  "SHOP-42 ↗". Tooltip "Open SHOP-42 in Jira". `ticketHref`
  (linear.ts:56-58) links `https://linear.app/` and
  `https://<sub>.atlassian.net/browse/` only. Rows, tabs, header as §26.8.
- **Hint under the field**, by E44's `tracker`: "Add a Jira token for
  example.atlassian.net to see titles", or Linear's (§26.8).
- **The Jira form** opens from that hint and from the run header's ticket
  menu (as §26.12 #1; no rail item). The site picker: one row per saved
  site (site · email · Remove, E45 `token: null`), then "Add a site": Site
  (filled from the pasted URL), Email, API token (a password field), Save
  (E45). The text: "Stored only on this machine, in
  ~/.tako/jira.json. Sent only to your site. Create a token at
  id.atlassian.com → Security → API tokens (one without scopes). It expires
  after at most a year."
- **Agents** read the ticket through the Atlassian MCP server or the
  claude.ai connector, the user's own setup. An unattended stage needs the
  user's own allow rule, as §26.12 #3.

### 28.9 Fixtures

`web/fixtures/solo-jira-ticket/`: the run of 28.7, then one `run-ticket`.
The fixture server answers E44 from `web/fixtures/ticket.json` (both
trackers; one Jira ticket with a title, one link only) and E45 with
`{"credentials": true, "site": "example.atlassian.net", "name": "You"}`.

### 28.10 Decided (maintainer, 2026-11-29: all defaults except #4)

| # | Question | Decided |
|---|---|---|
| 1 | Which tier? | **Both, the token optional, exactly like Linear.** If his org blocks classic tokens, links still work |
| 2 | One ticket seam or two? | **One:** `tracker` in `ticket`, one read (E44), credentials per tracker (E40, E45); E39 kept |
| 3 | A bare id | **The URL decides; a bare id goes to the one tracker and site set up; else paste the URL** |
| 4 | Jira sites | **Several sites, with a picker** in the Jira form; a URL picks its site by host (not the default, one site) |
| 5 | The description | **Not read by Tako** (§26.10 stands); agents use the Atlassian tools |

### 28.11 Out

Self-hosted Jira (Server, Data Center, personal access tokens); OAuth;
tokens with scopes (they need `api.atlassian.com/ex/jira/<cloud id>`);
the description, comments, attachments, custom fields; writing to Jira;
JQL search; `*.jira.com` and custom domains.

### 28.12 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| Jira Cloud only, `<site>.atlassian.net` | decided | maintainer, 2026-11-29 |
| A site's token goes only to that saved site, never to a pasted host | law | jira-constraints.md #3 |
| A bare id names neither tracker | law | jira-constraints.md #5 |
| Basic `email:token` works on Jira Cloud with a classic token; tokens expire after at most 365 days; only burst rate limits | platform | jira-constraints.md #2 |
| `summary` and `status.name` are plain text; only the description is ADF | platform | jira-constraints.md #1 |
| curl's `user =` on stdin builds the Basic header; Raku's core has no TLS and no base64 | platform, measured | jira-constraints.md #3; META6.json |
| The secret goes to curl on stdin, `-q` first, https only; a secret file is 0600 before a byte | our code today | Linear.rakumod:49-93, 2fb8cac |
| E39, E40 and logs without `tracker` keep working | decided | this ask |
| Local-first: nothing leaves the machine but Claude Code's calls and the tracker calls | law | overview.md |

## 29. Git panel for a project's main folder

**Accepted 2026-11-29** ([ADR-029](decisions/ADR-029-git-panel.md)). Research
idea #4 ([research-deep-dive.md](notes/research-deep-dive.md) "#4"). Decided
by the maintainer before the draft: the commit message is drafted only on a
button press, by one Haiku call with its cost shown; staging is per file,
never per hunk. He answered 29.12 the same day: defaults 1 to 4, auto-fetch
for #5, Stage and Commit allowed during a turn. Facts: [the constraint
check](notes/git-panel-constraints.md). Eight new project endpoints (E46 to
E53), no event, no language item.

### 29.1 Rules

| Rule | Value |
|---|---|
| Git is the truth for git | Every answer is computed from git on the call, never stored, never in a log (as E20). No event: these are project actions, not run actions. A POST answers with the fresh E46 body |
| Which folder | The project's main folder (E13 `path`). Worktrees stay in the result panel (§11). Each project of a multi-repo run has its own panel |
| Who edits it | Just Claude chats edit the main folder uncommitted (§11.1). The panel shows those changes like any other |
| What Tako runs | `status`, `diff`, `log`, `add`, `restore --staged`, `commit`, `fetch`, `merge --ff-only`, `push`. Nothing else |
| What Tako never runs | `push --force` or `--force-with-lease`, `reset`, `rebase`, `stash`, `checkout`, `clean`, `commit --amend`, `commit --no-verify`, branch or tag deletion. There is no endpoint for them |
| Paths | `path` and `paths` must be names E46 lists right now, byte for byte; else `400`. Passed after `--` with `GIT_LITERAL_PATHSPECS=1`: no globs, no `..`, nothing outside the project |
| Remotes | HTTPS through the user's credential helper (osxkeychain, `gh`), and SSH with a key in ssh-agent or without a passphrase. A login that needs a prompt fails fast (29.2) |
| Credentials | Never asked for, never stored, never logged |
| Local-first | §1 holds: 127.0.0.1, Host check, JSON POSTs. Only `fetch`, `pull`, `push` (to the user's remote) and E53 (to Claude) leave the machine |

### 29.2 Git with no terminal

A child of `tako serve` started from a terminal inherits that terminal.
Git, ssh, a curses pinentry and a hook doing `exec </dev/tty` then prompt on
it and hang; closing stdin does not stop them (constraint check F1).

**Detached.** Every git call of the panel runs with no controlling
terminal: a fork, `setsid`, then exec. macOS has no `setsid` command and
Raku's `run` cannot call it, so a small `perl -MPOSIX` wrapper does it.
Stdin is `/dev/null`. Any prompt then fails at once ("Device not
configured").

**Environment.** `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` and `GPG_TTY`
from Tako's own environment are removed.

| Variable | Set | Why |
|---|---|---|
| `GIT_OPTIONAL_LOCKS=0` | In `git-call` (Git.rakumod:9), for **every** git call Tako makes | A plain `git status` rewrites the index under `index.lock`; Claude's own git then fails (F3). Changes no result |
| `GIT_TERMINAL_PROMPT=0` | Panel calls | Git fails instead of asking for a user name or password |
| `GCM_INTERACTIVE=never` | Panel calls | Git Credential Manager fails instead of opening a prompt |
| `GIT_SSH_COMMAND="ssh -o BatchMode=yes"` | Panel calls, only when neither it nor `core.sshCommand` is set | ssh fails instead of asking for a passphrase. Keys in ssh-agent still work |
| `GIT_LITERAL_PATHSPECS=1` | Panel calls | Paths are names, never patterns |

**Hooks and signing run as configured.** A GUI pinentry (`pinentry-mac`,
1Password) works; a terminal one fails, and git's text says so. The message
always goes by `-F <file>`, so no editor opens. Hook output arrives on git's
stderr, so `output` holds stdout and stderr.

**Timeouts.** E46, E47: 10 s. E48: 30 s. E49: 300 s (hooks). E50 to E52:
120 s. Then SIGTERM, 5 s later SIGKILL.

**Git refused** (non-zero exit, timeout): `409` with git's text, cut to the
last 64 KiB. A refused login (`terminal prompts disabled`, `Device not
configured`, `Permission denied (publickey)`) adds the line "Push from a
terminal once, or load your key into ssh-agent (`ssh-add`)."

```json
409 {"error": "git commit failed (exit 1). The pre-commit hook said:", "exit": 1, "timed_out": false,
     "output": "husky - pre-commit hook exited with code 1\nsrc/app.ts:3:7 'x' is unused …"}
409 {"error": "git push could not log in to origin. Push from a terminal once, or load your key into ssh-agent (ssh-add).",
     "exit": 128, "timed_out": false,
     "output": "fatal: could not read Username for 'https://github.com': terminal prompts disabled"}
409 {"error": "Another git process holds .git/index.lock. Wait for it, or remove the file if no git is running."}
```

Tako never removes `index.lock` itself. A second git writer fails on it at
once, never waits (F3).

### 29.3 A Claude turn in the main folder

A turn's diff is two snapshots of the files, each built in a temporary
index (Git.rakumod:22-36). HEAD and the real index are not part of it, so a
commit during a turn leaves the turn's diff intact (measured, F2). What a
commit mid-turn can break is a file Claude is still writing. So:

| Call | During a turn in the main tree |
|---|---|
| E46 | Lists every file. A file whose modified time is at or after the turn's start (to the second) has `changing: true` |
| E48 stage | Allowed, except a `changing` file: `409` "Claude is changing src/cart.ts. Tick it when its turn ends." Unstaging is always allowed |
| E49 commit | Allowed. It commits the index, which holds only files staged before Claude touched them, or not `changing` |
| E51 pull, E21 merge | `409` with `run`, `run_project`, as §11.2: they rewrite working files |
| E47, E50, E52, E53 | Allowed: they do not touch the files or the index |

The turn's start is the `time` of the event that began the working turn of
the run holding the tree (§11.2, §19.5): its `block-started`, or its last
`block-continued` with reason `answer` or `chat`. At "your turn" nothing
holds the tree (§10.3) and no file is `changing`.

**Tako against Tako.** One panel action per project at a time, and never
during E21's merge in that project: an in-memory flag set under `$!lock`
(Server.rakumod:52), like E35's. The git call itself runs outside the lock.
A crash drops the flag; git's `index.lock` covers the rest.

| Call | `409` when |
|---|---|
| E48 to E52 | Another panel action or E21 runs in this project (`git_action` in the body) |
| E21 | A panel action runs in that main tree (`git_action`; amends §11.2) |
| E48, E49, E51, E52 | `busy_git` is set (§11.4), or HEAD is detached |

### 29.4 E46 `GET /api/projects/{p}/git`

One `git status --porcelain=v2 --branch -z --untracked-files=all` and one
`git log -z --format=%H%x00%h%x00%an%x00%aI%x00%s`. `?log=N` (1 to 50,
default 10).

```json
200 {"branch": "main", "head": "a7f93b2", "detached": false, "unborn": false,
     "upstream": "origin/main", "ahead": 1, "behind": 2, "fetched_at": "2026-11-29T09:12:40+01:00",
     "busy_git": null, "run": "2026-11-29-solo-fix-cart", "run_project": "-Users-you-dev-shop",
     "turn_started": "2026-11-29T09:20:03+01:00", "git_action": null,
     "files": [
       {"path": "src/app.ts", "index": "modified", "tree": "modified", "from": null, "conflicted": false, "changing": false},
       {"path": "src/cart.ts", "index": null, "tree": "untracked", "from": null, "conflicted": false, "changing": true},
       {"path": "docs/new.md", "index": "renamed", "tree": null, "from": "docs/old.md", "conflicted": false, "changing": false}],
     "truncated": false,
     "log": [{"commit": "a7f93b2e…", "short": "a7f93b2", "subject": "Fix the reminder mail", "author": "You",
              "time": "2026-11-29T08:40:00+01:00", "pushed": false}]}
404 {"error": "There is no project -Users-you-dev-shop."}
409 {"error": "/Users/you/dev/shop is not a git repository any more."}
```

| Field | Rule |
|---|---|
| `branch` | The checked-out branch; `null` when detached |
| `upstream`, `ahead`, `behind` | From `# branch.upstream` and `# branch.ab`; `null` without an upstream. Counted against the last fetch, never fetched here |
| `fetched_at` | Modified time of `.git/FETCH_HEAD`; `null` if never fetched |
| `busy_git` | As §11.4 (Worktree.rakumod `busy-git`) |
| `run`, `run_project` | The run whose block works in the main tree, as E20; else `null` |
| `turn_started` | The start of that run's working turn (29.3); `null` with `run` |
| `git_action` | The panel action or merge running in this project (`stage`, `commit`, `fetch`, `pull`, `push`, `merge`), else `null` |
| `index` | What is staged: `added`, `modified`, `deleted`, `renamed`, `typechange`, or `null` |
| `tree` | What is not staged: `modified`, `deleted`, `typechange`, `untracked`, or `null`. Both set: partly staged |
| `conflicted` | An unmerged entry (only while `busy_git` is set) |
| `changing` | The file's modified time is at or after `turn_started` (29.3); `false` without a turn. A deleted file: `false` |
| `truncated` | `true` when more than 2000 files changed; `files` holds the first 2000 |
| `log[].pushed` | `false` for commits in `git rev-list @{u}..HEAD`; `true` otherwise; `null` without an upstream |

### 29.5 E47 `GET /api/projects/{p}/git/diff?path=&staged=`

One file's diff, `text/plain; charset=utf-8`, as E10. `staged=1`: `git diff
--cached -M -- <path>`. Else `git diff -M -- <path>`; an untracked file
gives `git diff --no-index -- /dev/null <path>`.

```
GET /api/projects/-Users-you-dev-shop/git/diff?path=src%2Fapp.ts&staged=1
200  diff --git a/src/app.ts b/src/app.ts …
400  {"error": "src/nope.ts is not among the changed files. Refresh the list."}
409  {"error": "The diff of assets/big.json is larger than 2 MiB. Open it in your editor."}
```

### 29.6 E48 `POST /api/projects/{p}/git/stage`

Whole files only, in git's real index (29.12 #1): VS Code, the terminal and
Tako see one staged set. `staged: true`: `git add -A -- <paths>` (new,
changed and deleted files alike). `staged: false`: `git restore --staged --
<paths>`; on an unborn branch `git rm -q --cached -- <paths>`. The working
files are never touched.

```json
POST {"paths": ["src/app.ts", "src/cart.ts"], "staged": true}
200  {…the E46 body…}
409  {"error": "Claude is changing src/cart.ts. Tick it when its turn ends.", "changing": ["src/cart.ts"],
      "run": "2026-11-29-solo-fix-cart", "run_project": "-Users-you-dev-shop"}
```

A `changing` path refuses the whole call; nothing is staged.

### 29.7 E49 `POST /api/projects/{p}/git/commit`

Commits what is staged: `git commit -F <file>`, the message in a 0600 file
in `~/.tako/tmp/git/`, deleted after. Hooks and signing run (29.2); there is
no way to skip a hook (29.12 #3). The author is the user's git config. A
first commit on an unborn branch is allowed.

```json
POST {"message": "Fix the reminder mail sent twice\n\nThe job ran on both nodes."}
200  {…the E46 body…}
400  {"error": "Write a commit message first."}
409  {"error": "Nothing is staged. Tick the files to commit."}
409  {"error": "git commit failed (exit 1). The pre-commit hook said:", "exit": 1, "timed_out": false, "output": "…"}
```

`message`: 1 to 65536 characters after trimming. `409` also for each row of
29.3 "Tako against Tako".

### 29.8 E50 fetch, E51 pull, E52 push

Body `{}`. Each answers the fresh E46 body or a 29.2 `409`.

| # | Path | Runs | Refused (`409`) when |
|---|---|---|---|
| E50 | `POST …/git/fetch` | `git fetch --no-recurse-submodules <remote>` of the upstream (no upstream: every remote) | Git refuses |
| E51 | `POST …/git/pull` | E50, then `git merge --ff-only @{u}` | A turn works in the main tree (29.3); no upstream; the branches have diverged (`ahead` and `behind` both > 0 after the fetch); git refuses (a changed file would be overwritten) |
| E52 | `POST …/git/push` | `git push --porcelain --no-follow-tags <remote> HEAD:refs/heads/<upstream branch>`. No upstream and exactly one remote: `git push -u --porcelain --no-follow-tags <remote> HEAD:refs/heads/<branch>` (29.12 #4) | No upstream and not exactly one remote (the body names the command); nothing to push; the remote refuses (non-fast-forward: "Pull first") |

```json
409 {"error": "Your branch and origin/main have both moved (1 ahead, 2 behind). Tako pulls only fast-forward. Ask Claude to rebase or merge it.",
     "diverged": true}
```

Pull never rebases and never makes a merge commit. A diverged branch shows
"Ask Claude" (29.10).

### 29.9 E53 `POST /api/projects/{p}/git/draft`

A commit message for what is staged, from one Claude call. Writes nothing in
the repository.

1. Input: `git diff --cached --stat`, then `git diff --cached -M`, cut to
   40,000 characters (whole files dropped from the end; the stat is always
   whole), then the subjects of the last 10 commits for their style.
2. The call, E35's isolation (Usage.rakumod `refresh-args`) with the input
   on stdin: `claude -p --output-format stream-json --verbose --model haiku
   --tools "" --no-session-persistence --setting-sources project,local
   --strict-mcp-config`, cwd `~/.tako/tmp/draft` (outside the repository).
   The prompt: "Write a git commit message for this staged diff. Subject at
   most 72 characters, imperative mood; a blank line and a short body only
   when the change needs it. Match the style of the recent subjects. Reply
   with the message only."
3. The cost (`total_cost_usd` of the `result` line) goes to
   `~/.tako/usage.jsonl` (`record-cost`, as E35). The stream file is deleted.

```json
POST {}
200 {"message": "Fix the reminder mail sent twice\n\nRun the job on one node only.", "cost": 0.0041, "cut": false}
409 {"error": "Nothing is staged. Tick the files first."}
409 {"error": "A draft is already being written for shop."}
500 {"error": "Claude Code not found (\"claude\"). Install it, or start Tako with --claude."}
500 {"error": "Claude Code gave no message (<first stderr line, or exit N>)."}
```

`cut`: `true` when the diff was cut. One draft per project at a time. No
progress for 60 s ends the call. The staged diff goes to Anthropic, as every
Claude Code call does; only on the button press.

### 29.10 What the UI shows

- **Where.** The project's group header in the left list gets **Changes**.
  It opens a tab (tab kind `git`, ADR-019), one per project:
  "Changes · shop".
- **Header.** Branch, `↑1 ↓2` against the upstream, "fetched 3 min ago",
  Fetch, Pull, Push. No upstream: "No upstream".
- **Auto-fetch** (29.12 #5). For each project with an open Changes tab, the
  UI sends E50 every 5 minutes while the page is visible. A failed fetch
  shows one quiet line under the header ("Fetch failed at 09:12: <git's
  first line>"), never a dialog, and is tried again only at the next
  5-minute tick. A `409` with `git_action` skips that tick silently.
- **Files.** One list. The checkbox is `index` (ticked: staged; a dash:
  partly staged, a tick stages the whole file). State in words: modified,
  new, deleted, renamed from …, conflict. A click shows E47's diff with
  `DiffText`; a partly staged file shows "Staged" and "Not staged".
- **Claude is working** (`run` set). A warning line: "Claude is working in
  this folder (chat <name>). Files it is changing wait for its turn to end.
  Pull waits too." with a link to the run. Each `changing` file shows
  "Claude is changing this" and its checkbox is off until "your turn".
- **Commit box.** The message, **Draft message** ("Haiku, about 1 cent"),
  Commit. After a draft: "drafted for $0.004"; "diff cut to 40 KB" when
  `cut`. A draft fills an empty box; over typed text it asks "Replace your
  message?". Commit is off with nothing staged or an empty message.
- **Last commits.** 10 rows: short id, subject, author, time; ↑ on unpushed.
- **Git said no.** `output` in a monospace box under the action, never in a
  toast. **Ask Claude** starts Just Claude (E11, `solo`) in the main folder
  with "This git command failed in this folder: <command>. Output: <output>.
  Find out why and tell me how to fix it. Do not commit, push or change
  history without asking me." A diverged pull uses "Bring <branch> up to
  date with <upstream>. Never force-push. Show me the plan before you
  change history."
- **Refresh.** E46 on open, on window focus, after each POST (its answer),
  and every 5 s while the tab is active and the page is visible.

### 29.11 Fixtures

`web/fixtures/git/`: `status.json` (the 29.4 body without `run`: one partly
staged file, one rename, one untracked), `status-turn.json` (the 29.4 body
as shown, one `changing` file), `diff/` (one file per path, staged and
not), `draft.json` (the 29.9 `200`), `push-refused.json` (the login `409`
of 29.2). The fixture server answers E46 to E53 from them. No
`events.jsonl`: these endpoints write none.

### 29.12 Decided (maintainer, 2026-11-29: defaults 1 to 4, #5 changed)

| # | Question | Decided |
|---|---|---|
| 1 | What does a tick do? | **Stages the file in git's real index** (E48) |
| 2 | Where does the panel live? | **"Changes" on each project's group header, opening a tab** per project |
| 3 | A hook fails. May the user skip it? | **No.** Hooks always run; "Ask Claude" helps fix the cause |
| 4 | Push of a branch with no upstream | **`git push -u` when the repository has exactly one remote**; else `409` naming the command |
| 5 | Fetch | **The button, and a background fetch every 5 minutes while the page is visible**; a failure is one quiet line, never retried faster (not the default, button only) |
| — | Stage and Commit during a Claude turn | **Allowed; files changed since the turn began wait for "your turn"** (29.3). Pull and merge keep the `409`. Decided from the constraint check F2 |

### 29.13 Out

Hunk staging; discarding changes in a file; switching or creating branches;
stash; amend; rebase; force push; merge commits; resolving conflicts in
Tako; tags; submodule contents; a changed-file count in the left list; a
PR (research idea #5, which can reuse E53); the run worktrees (§11).

**Known limit, not in scope.** E21's merge commit is made with `git
commit-tree` (Worktree.rakumod:370), which signs nothing and runs no hooks
(F4). A remote that requires signed commits refuses a push of a branch that
holds one. Fix later: `commit-tree -S` when `commit.gpgSign` is true.

### 29.14 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| Git is the truth for git; no second store of git state, no events for project actions | law | overview.md "The event log"; E20 precedent |
| Only Pull and E21 rewrite working files, so only they wait for a turn | law | ADR-012, api.md §11.2; constraint check F2 |
| A turn's diff ignores HEAD and the real index | our code today, measured | Git.rakumod:22-36, Runner.rakumod:502; F2 |
| Tako writes the user's repository only on a click (as E21) | law | ADR-012 |
| Staging per file, never per hunk; the draft only on a button press, Haiku, cost shown | decided | maintainer, research-deep-dive.md #4 |
| Pull fast-forward only; no force push, reset, rebase or stash | decided | maintainer, 2026-11-29 |
| The controlling terminal, not stdin, is what prompts; detaching makes every prompt fail fast; macOS has no `setsid` command | platform, measured | F1 |
| A plain `git status` takes `index.lock`; `GIT_OPTIONAL_LOCKS=0` stops it | platform, measured | F3; git-status(1) "BACKGROUND REFRESH" |
| A second git writer fails on `index.lock` at once | platform, measured | F3 |
| osxkeychain with no terminal: at worst a GUI dialog, never a tty prompt | platform, unverified | F1 |
| `git-call` inherits stdin, has no timeout and no `GIT_OPTIONAL_LOCKS` | our code today | Git.rakumod:8-13 |
| `invoke` closes stdin at start, so the diff cannot go on stdin yet | our code today | Claude.rakumod:477-503 |
| `$!lock` serialises every command; a 300 s commit must not hold it | our code today | Server.rakumod:52 |
| E35's flags exist and isolate a one-shot call | platform | api.md §20.1 |

## 30. Run again from a stage, earlier outputs kept

**Accepted 2026-11-29** ([ADR-030](decisions/ADR-030-run-again-from-a-stage.md)). The maintainer
answered 30.6 the same day: all five defaults. Research idea #8 ([research-deep-dive.md](notes/research-deep-dive.md) "#8").
The maintainer decided on 2026-11-29: (a) the same run plus one new event,
not a copy; (b) allowed on stopped runs too. One endpoint (E54), one event
(`run-rewound`), no language item. Facts: [constraint check](notes/rerun-constraints.md).

On a finished or stopped pipeline run, the user picks a stage and presses
"Run again from here", with an optional note. Earlier blocks keep their
results. The stage and everything after it run again as new executions
(`spec.2`), in the run's worktree put back to how it was before that stage.

### 30.1 The event `run-rewound`

| Type | Written | Fields |
|---|---|---|
| `run-rewound` | E54, after its checks, **before** the worktree is put back | `from`: the stage's id. `blocks`: the ids set back to `pending`, in source order (30.2). `tree`: the tree the worktree is put back to (30.3). `text`: the note; absent when none |

The server computes `blocks` from the graph; the folds only apply the list.
So E33's memo, which folds without a graph, agrees with E1.

**The fold, both sides.** One rule, mirrored in State.rakumod and fold.ts:

1. Each block in `blocks` gets exactly what `loop-round` gives a block
   inside its loop: `pending`; wait, answer, failures, verdict shown and
   limit wait cleared. A loop in the list starts its rounds again: `round`
   and its own `finished` cleared (30.6 #4).
2. **Kept:** `exec` (the next execution is `exec + 1`, runner.md §2) and
   `cost` (every execution still counts: block totals, the run total, a
   budget's `cost`, the next `run-finished` totals). A non-loop block keeps
   `finished`, so a `?` input hands on its last result, as in a loop round.
3. **The run opens again:** `final` (finished or stopped) and `paused`
   cleared. The run is `running` until the runner's next event says more.
4. **The worktree:** `run-rewound` counts as a block event, so the
   worktree is `open` until a new `worktree-committed` (§11.3).

**"Has the run ended"** becomes one rule per language: the last of
`run-finished`, `run-stopped`, `run-rewound` decides, and a `block-continued`
after `run-finished` reopens (E16). Every helper uses it (30.7).

`run-rewound` is not added to the "not a start" list (State.rakumod:54,
`not-a-start.json`): E54 refuses a `ready` run, so the list is unchanged.

### 30.2 Which blocks go back to `pending`

`blocks` = the containers around the stage, the stage itself, and every
block after it in source order (depth first, the order of `graph.json` and
of the planner's walk). Blocks switched off at the start stay `skipped` and
are left out. Blocks skipped by `when` or by the human are included.

| Where the stage is | Set back | Kept |
|---|---|---|
| Top level | The stage and every later block, nested ones too | Everything before it |
| Inside a loop | The loop, the stage, its later siblings, everything after the loop | The siblings before it, with their result from the last round. The loop starts again at round 1 with its full `max` |
| Inside a parallel | The parallel, the stage, its later siblings, everything after the parallel | The siblings before it (walked in order in this slice, Plan.rakumod:20) |
| Inside a `use` | The `use`, the stage, its later blocks, everything after the `use` | As at top level |
| Nested (a loop in a `use`) | Each container on the way up, by the rows above | |

Example, `bugfix` (§7): from `review` in round 2 gives
`["loop:1", "review", "qa", "approve"]`. `fix` keeps round 2's result,
`explain` stays switched off.

### 30.3 Which tree, and putting it back

**The tree** is the `tree` of the stage's first `block-started` since it
last went back to `pending` (the run's start, a `loop-round` of a loop
around it, or a `run-rewound` naming it). Not its latest one: an `afresh`
after a failure snapshots the failed attempt's leftovers.

**Pinned** (30.6 #3): before each stage's `block-started` in a worktree,
the runner writes `refs/tako/<id>/<block>.<exec>` pointing at that tree
(`update-ref`; `--` for the `/` of a `use`, as in file names). A ref
survives `git gc`; a tree no ref names is pruned after about 2 weeks, also
by a gc in the main repository (measured). The refs go with the clean-up
of E21 and E22, before `worktree-removed`.

**Leftover pins** (decided 2026-11-30). `refs/tako/<id>/` whose run folder
is gone, with the §19.12 rule (a run of that id in any listed project that
names this one is not gone). They are Tako's own refs and useless without
the run's log, so the rule differs from worktrees and branches:

| Case | What happens |
|---|---|
| No worktree folder and no `tako/<id>` branch of that id is left | Removed at `tako serve` start, after the orphan scan: `git for-each-ref --format='delete %(refname)' refs/tako/<id>/` into `git update-ref --stdin`; one log line names the ids |
| A worktree folder or `tako/<id>` branch of that id is left | Listed in E13 `orphans.pins`, kept; the next start removes them once the user has removed those |

A failed delete is noted, never thrown; the next start tries again.

**Putting it back** (runner.md §12; measured, constraint check #3):

1. The tree's folder exists, as before every stage (made again from
   `tako/<id>` when gone).
2. `NOW` = the snapshot of the worktree (a temporary index copied from the
   real one, `add -A`, `write-tree`, linked paths excluded).
3. `GIT_INDEX_FILE=$T git read-tree -m -u NOW <tree>` on that same
   temporary index. Tracked files become the tree; ignored files
   (`.env`, `node_modules`, build output) stay. The real index is not
   touched.
4. The setup again (runner.md §12, "Setup"): it copies only what is
   missing, so a file a later stage took out of `.gitignore` comes back.

The branch stays at the old end commit until the run's next end. No
process of the run works until step 4 is done.

**Failed after the event** (a pruned blob, a full disk): the runner writes
`run-stopped` with `reason: "rewind failed"` and `detail` (git's message).
The run's end is committed as after any stop. Nothing ran on the wrong tree.

**Recovery** (runner.md §6): a `run-rewound` with no `block-started` and no
`run-stopped` after it is put back again, steps 1 to 4, then the run goes on.

### 30.4 The note

The note goes to the stage as the **last input**, a section
`## Your note for this run again` under `# Inputs` (Runner.rakumod:1058; a
chat's first message the same, :1716). Not a task suffix: the task is the
frozen contract of `run.tako` and the agent, the same for every execution;
the note is data for this execution, which is what inputs are. An `afresh`
rebuilds the inputs, so it keeps the note.

- Only the stage named in `from` gets it, until its next `block-finished`.
  Later stages see its new output, which answers the note.
- The runner reads it from the log (the last `run-rewound` whose `from` is
  the block, with no `block-finished` of it since). No fold field.
- **Session** (30.6 #2): a fresh one, as every new execution today
  (Runner.rakumod:930).

### 30.5 E54 `POST /api/runs/{id}/rerun`

Body: `block` (a stage id, as in §4), `text` (optional, the note), `force`
(optional, as E22). Runs through `!with-runner` as E31 and E41 do, so it
holds `runner.lock`: the runner that stopped the run is gone. Writes
`run-rewound`, puts the tree back, then kicks the run as E7 does. The
response names the event's `seq`; the UI follows the stream (§1).

```json
POST /api/projects/-Users-you-dev-shop/runs/2026-11-29-bugfix-tkt-1310/rerun
{"block": "review", "text": "Check the retry queue too, not only ReminderJob."}
200 {"seq": 31}
409 {"error": "You changed files in the worktree after the run ended: README.md. They are lost if you run again. Merge to keep them, or run again anyway.",
     "dirty_worktree": ["README.md"]}
```

```json
{"seq":31,"time":"2026-11-29T15:02:11+01:00","type":"run-rewound","from":"review","blocks":["loop:1","review","qa","approve"],"tree":"8c41e0d2…","text":"Check the retry queue too, not only ReminderJob."}
{"seq":32,"time":"2026-11-29T15:02:14+01:00","type":"block-started","block":"review","exec":3,"performer":"/code-review","session":"d07a…","round":1,"tree":"8c41e0d2…"}
```

Checks, in this order. Each refusal writes nothing. The two that clear by themselves (`runner.lock` held, and a stop not yet `committed`) add `"code": "busy"` next to `error`, so the UI keeps Run again enabled for a retry.

| Answer | When |
|---|---|
| `400` | The body is not this shape; `block` is not a stage of the run's graph |
| `409` | The run is not `finished` or `stopped` ("Run is waiting. Stop it first, then run again from a stage."; 30.6 #1) |
| `409` | Another process holds `runner.lock` (a `tako run` in a terminal) |
| `409` | The run has no worktree: Just Claude (`solo`) or a run from before 2026-11-26. "Run again needs the run's own worktree; this run worked in your main folder." |
| `409` | An imported run: "An imported session has no worktree snapshots to go back to." |
| `409` | The run works in several repositories (`run-started.projects`): not in this slice |
| `409` | The worktree is merged or discarded ("The worktree of this run is gone: it was merged."), or not yet `committed` (a stop still ending) |
| `409` | The user put the run in History ("Restore it from History first."; 30.6 #5). An auto-archived run passes and comes back to the list by the fold |
| `409` | The stage never started here, or its `block-started` has no `tree` |
| `409` | `git rev-list --objects --quiet <tree>` fails (the tree or a blob of it is gone): "The snapshot from before review is gone (git removed it). Start a new run instead." |
| `409` | A block outside `blocks` is not `done` or `skipped` (a chat opened by E16 and stopped mid-turn) |
| `409` | A gate before the stage was rejected and no loop around it tests it: the run would stop again at once (R1). "The gate approve was rejected. Run again from a stage before it." |
| `409` + `dirty_worktree` | `git -C <worktree> status --porcelain` (linked paths excluded) is not empty and `force` is not `true`. With `force`, those hand edits are lost |

**Interplay, no special case:**

| With | Then |
|---|---|
| Budget (§23) | The budget in force stays. Cost counts every execution, so a `cost` budget can be reached at once: `run-paused` (`budget`) before the stage, as at any stage. A stale window-reset timer writes nothing (Runner.rakumod:698) |
| Gates | A gate in `blocks` asks again. One before the stage keeps its approval |
| Ticket (§26), name (§27), framework (§12.3), `stages` (§24) | Unchanged. The rerun uses the frozen `framework.md` and `run-started.stages` |
| E16 chat on a finished stage | Its stage is before or in `blocks`; a chat still open refuses (above) |
| Live stream (§3) | The client opens E3 again with `after` after E54, as after E16. E3 no longer answers `204` for a rewound run |
| `run-finished` | Written again at the end, totals over every execution |

### 30.6 Decided (maintainer, 2026-11-29: all five defaults)

| # | Question | Decided |
|---|---|---|
| 1 | Allow E54 on a `waiting` run (its open waits in `blocks` dropped)? | **No.** Stop, then Run again: one rule, nothing of the run can act |
| 2 | The rerun's session: fresh with the note, or a fork of the old one (`--resume A --fork-session --session-id B`, measured)? | **Fresh.** A fork remembers edits the rewind took away; a continued session already trusted a stale look at files (runner.md §7, verified) |
| 3 | Pin every stage's tree with `refs/tako/<id>/<block>.<exec>`? | **Yes.** Without it, a rerun after about 2 weeks, or after any gc in the main repository, gets a 409 |
| 4 | A loop in `blocks` starts again at round 1, or keeps its round count? | **Round 1, full `max`.** One rule for every loop in the list; the fold needs no graph |
| 5 | A run the user archived: 409, or E54 restores it too? | **409, restore first.** History's rule stays as it is (§17.1) |

### 30.7 Where the code changes

| Place | Change |
|---|---|
| State.rakumod:244 | The `loop-round` reset becomes one helper, used by `run-rewound` too; `final`, `paused` cleared; `run-rewound` counts for `%last-block` |
| fold.ts:174, :99 | The same: shared reset, `ending` and `paused` cleared |
| Runner.rakumod:225-228 | `!emit`: "stopped" is the last `run-stopped` after the last `run-rewound` |
| Runner.rakumod:1567 | `recover-worktree` takes the last `run-stopped`, not the first |
| Runner.rakumod:930, :1058, :1716 | The ref before `block-started`; the note as the last input |
| Server.rakumod:383, :1286 | `run-over` uses the one rule; E3 reconnects after a rewind |
| worktree.ts:27, archive.ts:9, subagents.ts:58, data.ts:265, status.ts:109 | The one "has the run ended" rule (`runEnded`) |
| history.ts:99 | Names a rerun execution ("run again 1") next to loop rounds |
| Git.rakumod | `restore(repo, tree, exclude)`: steps 2 and 3 of 30.3 |
| Worktree.rakumod:56, :316 | Orphan scan: E13 `orphans.pins`, and at start the removal of leftover pins (30.3) |

**runner.md** (done 2026-11-29): §2 numbering, §3 the `run-rewound` row,
§4 the transitions and "stopped", §6 and §12 "Recovery" the redo row.

### 30.8 Fixtures

`web/fixtures/bugfix-rerun/`: `run.tako`, `graph.json`, `events.jsonl` and
`expected.json`. The log: `bugfix` in a worktree, two loop rounds, the gate
rejected, `run-stopped` (`gate rejected`), `worktree-committed`, then
`run-rewound` from `review` (seq 31 above), `review.3`, `qa.3` clean, the
gate waiting. `expected.json` holds, after seq 30, 31 and the last, the run
state, each block's state and `exec`, the run cost and the worktree state.
Both test suites (`t/` on State.rakumod, `web` on fold.ts, worktree.ts,
archive.ts) assert it. A miss fails CI on the side that drifted.

### 30.9 Out

A new run copied from the old one (decided against, (a)). Multi-repo runs.
Changing a stage's model or effort for the rerun. Run again from a gate, a
`run` block or a loop id. Running again inside a chat (api.md "Out").

### 30.10 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The log is the only truth; one event, then act | law | runner.md §1 |
| Events of an ended process never land after the run reopens; the lock is what keeps that | law | runner.md §6; constraint check row 2 |
| "Stopped is final" is our docs, not an ADR; it is amended here | docs | runner.md:158, api.md:248 |
| A tree no ref names is pruned after about 2 weeks, also by a gc in the main repository; a ref under `refs/tako/` pins it, `git notes` does not | platform, measured | constraint check #2 |
| `read-tree -m -u NOW T` on a copied index restores exactly and keeps ignored files; `git clean -fdx` deletes them | platform, measured | constraint check #3 |
| A new execution gets a fresh session | our code today | Runner.rakumod:930 |
| The folds do not check `exec` | our code today | State.rakumod:163-237, fold.ts |

## 31. Usage numbers for free, polled while the page is visible

**Accepted 2026-11-30** ([ADR-031](decisions/ADR-031-usage-polling-and-daily-budget.md)).
The maintainer's ask (ideas.md "Poll the usage numbers automatically"); the
source is verified ([usage-source-challenge.md](notes/usage-source-challenge.md)
"Verified 2026-11-29"). No event, no language item. It amends
§20: E35's call and §20.1 row 1 ("the numbers exist only as the answer to a
model call").

### 31.1 The source: `claude -p "/usage"`

E35 runs, with Tako's command and environment, in `~/.tako/tmp/usage`:

```
claude -p "/usage" --output-format stream-json --verbose
       --no-session-persistence --setting-sources project,local --strict-mcp-config
```

Its `assistant` line carries `usage_report.rate_limits.limits[]`. Verified:
exit 0, about 5 s, `total_cost_usd: 0`, 0 tokens, 0 API ms.

| `limits[].kind` | Becomes | Rule |
|---|---|---|
| `session` | `five_hour` | `used` = `percent` / 100, two decimals |
| `weekly_all` | `seven_day` | the same |
| `weekly_scoped` | `models[]` (only if §32.9 #5 says yes) | `{model: scope, used, resets_at}` |
| anything else | nothing | ignored |

`resets_at` is written as ISO 8601 with the local offset, whole seconds, the
same form as a stream reading (§20). The reading goes through `record-usage`
(Usage.rakumod:41): `usage.json` replaced, one reading line appended to
`usage.jsonl`. It costs nothing, so no cost line (Usage.rakumod:75 skips 0).

**Fallback.** No `usage_report` in the reply (an older Claude Code, a
`setup-token` login, the endpoint refusing): the manual button and the
runner's budget check make today's haiku call (§20, ≈ $0.002). A poll never
falls back: it would spend tokens and window every 5 minutes.

### 31.2 E35 `POST /api/usage/refresh` with `max_age`

No body: the button, as today (the fallback allowed). Body `{"max_age": 300}`:
a poll. The server decides, so several tabs never add calls.

```json
POST /api/usage/refresh
{"max_age": 300}
200 {"usage": {"five_hour": {...}, "seven_day": {...}, "seen_at": "2026-11-29T10:41:00+01:00", "pace": {...}},
     "refreshed": false, "why": "fresh"}
```

| Case | Answer |
|---|---|
| Poll, `usage.json`'s `seen_at` younger than `max_age` s (a stage or chat turn just gave a reading) | `200`, `refreshed: false`, `why: "fresh"`; no call |
| Poll, a refresh is running | `200`, `refreshed: false`, `why: "busy"`; never 409 |
| Poll, inside a back-off | `200`, `refreshed: false`, `why: "backoff"`, `retry_at` |
| Poll, the call gave no `usage_report` | `200`, `refreshed: false`, `why: "failed"`; back-off of 30 min starts |
| Call made, reading recorded | `200`, `refreshed: true` |
| Button, a refresh is running | `409` as today |
| Claude Code missing; button gets no numbers from either call | `500` as today |
| `max_age` not a whole number from 60 to 3600 | `400` `max_age: seconds between 60 and 3600, e.g. 300.` |

The back-off lives in the server's memory: a transient guard, not state.
After a restart the first poll may call once more. The button and the
runner's check ignore it (one call, asked for).

### 31.3 Who polls: the browser, while the page is visible (§32.9 #4)

The page asks E35 with `max_age: 300` every 5 minutes while
`document.visibilityState` is `visible`, and once when it shows again. It
is the same loop shape as E33's (App.tsx:347-368). No tab open, or hidden:
no polls. Runs still get readings from their own streams, and the budget
checks refresh a reading older than 10 min themselves (§23.4, §32.5), so no
limit depends on the page.

### 31.4 What the UI shows

UsageLine.tsx: the rows stay. The ↻ tooltip becomes "Fetches fresh numbers
from Claude Code's /usage (free)". A poll shows no spinner and no error; the
"as of" tooltip (usage.ts:47) reads "as of 10:41". With §32.9 #5 yes, a weekly
row per model below "week": "week · Opus 22%".

### 31.5 Fixtures

`web/fixtures/usage-report.jsonl`: one recorded `/usage` stream (no account
details) for the parser test in `t/`. The fixture server answers E35 with
`refreshed: false`, `why: "fresh"`, so the web suite never waits on a timer.

### 31.6 Out

Polling from the server; the status-line tee (challenge candidate 2); a
direct call to the plan-usage endpoint (needs a token Tako may not hold);
`extra_usage` (usage credits).

### 31.7 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| `-p "/usage"` returns `usage_report` at no token cost | platform, verified | usage-source-challenge.md "Verified" |
| `usage_report` is marked experimental: its shape may change | platform | Agent SDK reference, `SDKUsageReport` |
| The plan-usage endpoint's rate limit is shared with the user's own `/usage` and VS Code meter | platform | challenge finding 2 |
| When rate limited, `/usage` may show bars loaded up to 60 min ago; whether `usage_report` then says so is unverified | platform, unverified | costs docs |
| Every stage and chat turn already records a reading | our code today | Claude.rakumod:518, :867 |
| E33 is already polled from the browser only while visible | our code today | App.tsx:347-368 |


## 32. On pace for the week: a daily share of the weekly window

**Accepted 2026-11-30** ([ADR-031](decisions/ADR-031-usage-polling-and-daily-budget.md)).
The maintainer's ask (ideas.md "Daily share of the weekly usage"): about 20%
of the weekly window per day, across projects. Reshaped by the
[constraint check](notes/daily-budget-constraints.md): a pace against the
week's fixed start, not a delta since midnight. Builds on §31 (free
readings) and §23 (the budget pause). No language item, no new file of
history; the setting is account state, like `linear.json`.

### 32.1 Why a pace, not "today since midnight"

The weekly window is a fixed slot (Sat 22:00 → Sat 22:00 local, measured
over two windows) and starts at `used` 0. So `resets_at − 7 days` is an exact
baseline with no reading at midnight. A midnight delta needs a reading at
00:00 that rarely exists: today's first reading was 11:18 at 11%, so "today"
was somewhere from 11 to 22 points (check, finding 2). The pace needs only
the newest reading. Unused days carry over inside the week (#2).

### 32.2 The setting: `~/.tako/daily-budget.json`

`{"days": ["mon","tue","wed","thu","fri"], "mode": "warn", "saved": "2026-11-29T09:02:00+01:00"}`.
Temp file, then rename. Missing or unreadable: the default (#1, #3).

| Key | Rule |
|---|---|
| `days` | Working days, at least one, from `mon` … `sun`. The share per day is 100% ÷ their count (5 days: 20%) |
| `mode` | `warn` (the line only), `pause` (32.5), `off` (no line) |

### 32.3 The pace: one pure function

`pace(reading, days, now)` in Usage.rakumod. Nothing stored, nothing folded.

1. `end` = `seven_day.resets_at`; `start` = `end` − 7 days (real instants).
   No `resets_at`, or `end` already past (a stale reading): `pace` is `null`.
2. `work` = the hours of working days inside [`start`, `end`), by local
   calendar day. Mon–Fri: 5 × 24 h; the Saturday and Sunday parts count 0.
3. `allowed` = the working hours inside [`start`, the end of today) ÷
   `work`, two decimals, at most 1. Monday night 0.20, Tuesday night 0.40;
   on a day off it stays where the last working day left it.
4. `used` = `seven_day.used`. Ahead when `used` > 0 and `used` ≥ `allowed` (a week at 0% is never ahead, also before the first working day when `allowed` is 0; PO 2026-11-30).

A new week is a new `resets_at`, so the reset day needs no special case. If
Anthropic ever moves the anchor, the rule follows `resets_at`, never a
weekday.

### 32.4 E33 gains `pace` and `daily_budget`; E55 sets it

```json
GET /api/all-runs
200 {"projects": [...],
     "usage": {"five_hour": {...}, "seven_day": {"used": 0.22, "resets_at": "2026-12-05T22:00:00+01:00"},
               "seen_at": "2026-11-30T15:02:00+01:00",
               "pace": {"allowed": 0.20, "per_day": 0.20, "next": "2026-12-01T00:00:00+01:00"}},
     "daily_budget": {"days": ["mon","tue","wed","thu","fri"], "mode": "warn"}}
```

`pace.next`: when `allowed` next rises (the next working day's 00:00, or
`end` when no working day is left this week). `daily_budget`: always
present, the file or the default. E35's answer carries `pace` too.

```json
POST /api/usage/daily-budget
{"days": ["mon","tue","wed","thu","fri","sat"], "mode": "pause"}
200 {"daily_budget": {"days": [...], "mode": "pause"}}
400 {"error": "days: pick at least one of mon, tue, wed, thu, fri, sat, sun."}
400 {"error": "mode: one of warn, pause, off."}
```

E55, both keys required. It takes effect at the next check and resumes
nothing by itself. Other methods: 405.

### 32.5 The hard limit (`mode: pause`, an option; #3)

**Before each stage.** In `!budget-pause` (Runner.rakumod:772), after
`cost` and `five_hour`, on the same fresh reading (Runner.rakumod:828: one
E35 call when older than 10 min, now free). Ahead (32.3 step 4): the runner
writes `run-paused`, then starts nothing. Gates, `run` blocks, retries,
answers and chat turns are not checked (§23.4's rule). Skipped for a run
with `daily_budget: false` in force (32.6).

```json
{"seq":44,"time":"2026-11-30T16:20:03+01:00","type":"run-paused","reason":"daily-budget",
 "reached":{"used":0.21,"allowed":0.20,"seen_at":"2026-11-30T16:19:40+01:00"},
 "next":"test","resumes_at":"2026-12-01T00:01:00+01:00"}
```

`resumes_at` = `pace.next` + 1 min. When the run's `five_hour` budget is
reached too, the later of the two, in one `run-paused` (check gap 1: no
resume-then-pause churn). At `resumes_at` the server's reset timer
(Server.rakumod:2205, already generic) writes `run-resumed` with
`"reason": "new day"`, then drives the run; its next check decides again.

**New runs.** E11 and E4 answer `409` while ahead, unless the body has
`"daily_budget": false` (the run is then exempt, `run-started` carries it).
Just Claude (`solo`, a chat) is never refused.

```json
409 {"error": "The week is at 21%; today's pace allows 20%. Start anyway, or wait until tomorrow 00:00.", "code": "daily_budget"}
```

**Words** (E1/E33 `pause`, needs you §15.1, status.ts:42): it needs you, like
a budget pause. "waiting for you · daily budget reached · resumes Tue 00:01".

**Both limits at once** (decided 2026-11-30): when a run's 5-hour budget and
the daily budget are reached at the same stage boundary, Tako writes one
`run-paused` with reason `budget` and `resumes_at` = the later of the two
times, so the run resumes once, when both allow it.

### 32.6 Go on anyway

E7 on a `daily-budget` pause: `{}` is `409` while still ahead in `pause`
mode, else it resumes (the setting changed). `{"daily_budget": false}`:
`run-resumed` carries it and the run skips the daily check to its end. The
fold: the last `daily_budget` of `run-started` and `run-resumed`; absent:
checked.

```json
POST /api/runs/bugfix-tkt-1234/resume
{"daily_budget": false}
200 {"seq": 45}
```

### 32.7 What the UI shows

**The usage line** (UsageLine.tsx, usage.ts `usageRows`) gains one row
when `mode` is not `off` and `pace` is not `null`. The bar is `used` ÷
`allowed`.

| Facts | Row |
|---|---|
| Behind pace | pace 22% of 40% by tonight |
| Ahead, `warn` | pace 42% of 40% by tonight · ahead (amber) |
| Ahead, `pause` | pace 42% of 40% · new stages wait until Tue (amber) |
| Tooltip | Mon–Fri, 20% a day; unused days carry over. Use outside Tako shows at the next reading |

One line, never a dialog or a toast. **Clicking the row** folds out, under
it: weekday toggles [Mon]…[Sun] · (•) Warn only ( ) Pause stages and new
runs ( ) Off · [Save] → E55. New run shows the same 409 text under Start,
with [Start anyway].

**The paused card** (where §23.5's card opens):

> **Paused: daily budget reached.** The week is at 21%; today's pace allows
> 20%. The next stage, *test*, has not started. It resumes on its own
> Tue 00:01. [Go on anyway] [Stop]

### 32.8 Fixtures, out

`web/fixtures/daily-budget-paused/` (to be recorded): a `bugfix` run ending
in the `run-paused` above. The fixture server's E33 carries `pace` and
`daily_budget`; E55 answers from memory. `t/` tests `pace` on a Mon–Fri
week, a 7-day week, a reading on the day off and a stale `resets_at`.

**Out:** "today since midnight" (32.1); a share other than 100% ÷ days;
checks before chat turns; per-model weekly pace; a midnight `/usage` read.

### 32.9 Decided (maintainer, 2026-11-30: all five defaults; §31 and §32)

| # | Question | Decided |
|---|---|---|
| 1 | Which days count: Mon–Fri (20% a day) or all 7 (14.3%)? | **Mon–Fri, changeable** in the fold-out. Weekend use then eats into the week's slack, never a "weekend day" |
| 2 | Pace with carry-over, or strict days ("today since midnight")? | **Pace.** Exact from the window start; strict days need a reading at 00:00 that rarely exists |
| 3 | The hard limit in v1? | **Warning only by default**; `pause` as an option: stages wait, new runs are refused unless "anyway", chats never |
| 4 | Who polls: the browser while visible, or a server timer? | **Browser while visible.** Only it knows visibility; fewest reads on the endpoint his VS Code meter shares; budget checks refresh themselves |
| 5 | A weekly row per model (`weekly_scoped`)? | **No.** Stage readings carry none, so the rows would lag; add later if wanted |

### 32.10 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The weekly window is fixed (Sat 22:00 local) and starts at 0; whether the anchor can move is unverified | platform, measured | check finding 1 |
| Readings are whole points: ±1 point is ±5% of a 20-point day | platform | check finding 3 |
| Use outside Tako shows only at the next reading | law | check finding 4 |
| A limit acts only between stages; a running stage overshoots about 1 point per 15–25 min, k runs k stages | our code today | check finding 4, Runner.rakumod:803 |
| §23.6 put "the `seven_day` window as a budget" out; reopened here on its merits | decided 2026-11-28 | api.md §23.6 |
| Raku's `$*TZ` is a fixed offset read at start: across a daylight-saving change, local days are an hour off until restart | platform | Raku docs, `$*TZ` |
| The reset timer fires on any `run-paused` with `resumes_at` | our code today | Server.rakumod:2205, Runner.rakumod:706 |

## 33. Your own order: drag tabs, runs, pipelines and projects

**Accepted 2026-11-30** (maintainer: all five defaults in 33.7) ([ADR-032](decisions/ADR-032-own-order-in-the-browser.md)).
The maintainer's ask (ideas.md "Reorder by drag and drop", 2026-11-30): drag
tabs to any place, and drag runs and pipelines in the left list into his own
priority order. UI only: no endpoint, no event, nothing on the server's disk.
The order is a choice, like the open tabs (§18.7), never a state.

### 33.1 Where it lives: `tako.workspace` gains `order` (#1)

```json
{"v": 1, "view": "runs", "active": 0, "tabs": [...], "open": {...},
 "order": {"groups": ["-Users-you-dev-blog", "-Users-you-dev-Tako"],
           "runs": {"-Users-you-dev-Tako": ["2026-11-27-feature-run-status", "2026-11-26-bugfix-tkt-1234"]},
           "pipelines": {"-Users-you-dev-Tako": ["review-fix", "feature"]}}}
```

- Ids and names only, keyed by E13 project id. Still `v: 1`: an older
  `web/` ignores `order`; a missing or unreadable `order` is `{}`.
- A group, a project's runs or its pipelines without an entry keep today's
  automatic order (§15.2, §18.4). The first drop stores the whole list as
  shown; "Sort by activity" (#4) removes the entry.
- Tabs need nothing new: `tabs` is already in order.
- Recorded runs keep `tako.fixtures.workspace`, so all of this works with
  no runner (§18.10).

### 33.2 How the own order meets the rules

| Rule | With an own order |
|---|---|
| Needs you first (§15.1, ADR-016) | Kept (#2). Rows that need you stay on top, in the own order among themselves; when one stops needing you it returns to its own place |
| `ready` before the rest (§15.2) | Gone in that group: the own order decides |
| New in the list (a new run, a restored run, a new pipeline, a newly added project) | At the top of the own order (below the needs-you rows), in E33's or E15's order |
| Gone from E33 or E15 (archived, removed, deleted) | Not shown; dropped from `order` on the next save. Only for projects present in the answer: an unreadable project keeps its entry |
| A project E13 no longer lists | Its entries go, as its tabs close (§18.6) |
| Activity (`updated`), rename (ADR-027) | Never move a row in an own order. A pipeline rename (E43) swaps the name in place, as `renameTab` does |
| Group order (§18.4) | Groups that need you first, then the own `groups` order (#3). One project order for Runs, Pipelines and History; Sessions keeps its recency order (§27.5) |
| Drop limits | A row drops only inside its own group and its own part (needs-you or the rest); a group head only among groups. Elsewhere the drop line does not show |

### 33.3 Tabs

- Drag a tab left or right to any place. The moved tab becomes kept
  (pinned), as in VS Code; `active` follows the tab it named.
- One pure function `moveTab(ws, from, to)` in workspace.ts; rows use one
  `moveIn(list, id, to)` in sideList.ts.

### 33.4 The gesture: pointer events, no new dependency

| Part | Rule |
|---|---|
| Start | Primary button held and moved 4 px. Less is a click: single click, double click and middle click work as today |
| While dragging | A 2 px drop line where it would land; the list scrolls when the pointer nears its top or bottom edge, the tab strip at its left or right edge |
| Drop | `pointerup` stores the move. Escape or `pointercancel` puts it back |
| Poll | The 5 s E33 poll goes on; the drag holds ids, never indexes, so rows that shift underneath do not move the wrong thing |
| How | `pointerdown` / `pointermove` / `pointerup` with `setPointerCapture`, one small hook for tabs, rows and group heads. Not HTML5 `draggable`: jsdom has no `DataTransfer` to test it with, and its ghost image and drop effects differ per browser. No library (dnd-kit and the like): one list, one axis, one hook do not justify a dependency |

### 33.5 Keyboard (#5)

| Focus on | Keys | Does |
|---|---|---|
| A run or pipeline row, a group head | Alt+Shift+↑ / ↓ | Moves it one place inside its drop limits (33.2) |
| A tab | Alt+Shift+← / → | Moves it one place |

Only while the focus is on the row, head or tab button, never in a text
field or CodeMirror (where Alt+Shift+arrows select words). The focus stays
on the moved item. An `aria-live="polite"` line says "Moved to 2 of 5".

### 33.6 Fixtures, tests

No new fixture: the recorded `all-runs.json` is enough. `web/` tests the
pure functions (`moveTab`, `moveIn`, the order of 33.2 with needs-you,
new and gone ids) and `parseWorkspace` with and without `order`; a
component test drags with `fireEvent.pointerDown/Move/Up` and moves with
Alt+Shift+arrows.

### 33.7 Decided (maintainer, 2026-11-30: all five defaults)

| # | Question | Decided |
|---|---|---|
| 1 | Where does the order live: this browser (`tako.workspace`) or `~/.tako/list-order.json` behind a new endpoint? | **This browser.** Tabs and open groups already live there (ADR-019); no endpoint; works on recorded runs. Moving it to `~/.tako` later is one file and one GET/POST |
| 2 | Do needs-you rows still float above your order? | **Yes.** "Comes first" is how a wait shows without colour (§15.1); your order resumes when the wait ends |
| 3 | Can projects (groups) be dragged too? | **Yes**, one order for Runs, Pipelines and History |
| 4 | A way back to the automatic order? | **Yes:** in the group's ⋯ menu, "Sort by activity" (its rows) and "Default project order" (all groups) |
| 5 | Keyboard: Alt+Shift+arrows only, or also "Move up / Move down" menu items? | **Keys only**, with the spoken line. Rows have no menu today; a menu per row is more than the ask |

### 33.8 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The saved workspace holds addresses and choices, never a state | decided 2026-11-27 | api.md §18.7, ADR-019 |
| Needs-you rows come first; that is their colour-free mark | decided 2026-11-27 | api.md §15.1, ADR-016 |
| A rename does not move a run | decided 2026-11-29 | ADR-027 |
| `parseWorkspace` ignores unknown keys, so `order` needs no `v: 2` | our code today | web/src/workspace.ts:115-133 |
| jsdom has no `DataTransfer` and no layout; drop maths must be pure | platform | jsdom |
| Alt+Shift+arrows select words in text fields on a Mac | platform | macOS text system |

## 34. Draw what happened, and a run an AI session conducts

**Accepted 2026-11-30** ([ADR-033](decisions/ADR-033-conductor-session-and-flow.md)).
The maintainer took all five defaults in 34.13, with #3 replaced by the
challenger's exact mapping, and allowed extra agents
([constraint check](notes/conductor-constraints.md)). The asks are his
(ideas.md "Draw what happened" and "Conductor session", 2026-11-30). In
Just Claude the AI often runs `/build-prompt`, calls the repo's agents and
conducts them; today the canvas shows at most three of them under the chat
(§25.7). Part A draws the real flow of a chat's agent calls. Part B lets a
session conduct a pipeline and uses Part A's fold to show each stage's
state, marked inferred.

No new endpoint, event type, block state or language item. E12's
`started` gains `parent` and `depth` (34.3). E4 and E11 take `conductor`,
and for a conducted run `model` and `effort` (34.4). `run-started` gains `conductor_prompt`. E12 reads from a byte
offset (34.9).

### 34.1 The flow (the web folds E12, #1)

One pure function, `flowOf(cards)`, over the cards `subagentsOf` already
folds (subagents.ts). The chat view, the strip and the flow share that one
fold. Nothing is stored.

| Rule | |
|---|---|
| Node | One per subagent `started` in the execution, every turn |
| Node id | The call's `tool_use_id` (`started.call`); without one, its `agent_id`. Both are Claude Code's ids, in an append-only stream file, so a reload gives the same ids |
| Order and place | By E12 `id` (the stream line number), never by clock. Walk the calls of one parent in order of their first `id`. A call joins the current column if a call there has no `ended`, or an `ended` with a later `id` than this call's first. Otherwise it opens the next column |
| Stable live | A call's column is fixed the moment it starts and never changes. Columns only grow to the right and downward; when a call gains nested calls it grows taller and the calls below it in the same column shift down (decided 2026-11-30: no reserved height) |
| Inside a column | Call order, top to bottom |
| Edges | One edge from each column to the next, drawn as the canvas draws a `parallel` today |
| Rounds | The nth call of the same agent in this execution says "round n" (n ≥ 2). No loop box: the stream does not say why it repeated |
| Turns | A column never spans two turns (subagents end inside the turn, §10.1). The first column of a turn carries "turn N" above it. A turn with no calls draws nothing |
| Nested | A call with `parent` (34.3) is drawn inside its parent's node, by the same rules. Claude Code 2.1.332 nests to depth 3 by default; every level is drawn |
| Node content | Agent name, status sign and word (§25.3), tokens and time once ended. The job (`description`) is the tooltip |
| Click | As §25.7: opens the chat (or stage view) scrolled to that call's card, marked for 2 seconds |
| Live | §25.7's reading rules, unchanged: one E12 per running stage, read once when it no longer runs |
| Not drawn | The main thread's own tool calls and text |

### 34.2 Where the flow is drawn (#2)

| Run | Default |
|---|---|
| One chat (`solo`, Just Claude) | The chat's node holds the flow, open. The node grows to fit it |
| A stage of a pipeline (chat or not) | The three-line strip stays (§25.7). "Show flow" on the stage card opens the flow inside the node. Open or closed is a per-tab choice in the browser, like open groups (§18.7) |
| A run Claude conducts | The "What happened" side of the run's switch (34.6) |
| Imported, or no stream file | No flow: an imported run already has its calls as blocks (§8) |

- **Never graph nodes.** The flow is not in `graph.json`, not in the
  `.tako` text and has no edit handles. It is a picture of a stream, as a
  status is. The canvas and the text stay two views of one pipeline.
- **The builder must change:** a leaf's size comes from its content
  (layout.ts:43-52), but its width is fixed at `BLOCK_W`. A stage with an
  open flow needs width and height from its content.

### 34.3 `started` gains `parent` and `depth`

`task_started` carries `parent_task_id` (the `task_id` of the subagent that
launched it; absent when the main thread did) and `spawn_depth` (1 at the
top). `subagent-status` drops both today (Projects.rakumod:433-438).
Both pass through, from the same line, so §25.2's rule holds: one line,
one message, no state carried.

| Field | From | Absent |
|---|---|---|
| `parent` | `parent_task_id` | The main thread made the call |
| `depth` | `spawn_depth` | The line has none (older Claude Code): read as 1 |

```
id: 77
data: {"subagent":"a51c0e…","started":{"call":"toolu_01Zx…","agent":"explorer","job":"Find the SSE code","prompt":"…","parent":"a8d6af5b1de151cd8","depth":2},"turn":2}
```

`?only=subagents` still sends only `started` and `ended`.

### 34.4 A conducted run starts (E4, E11)

E4 and E11 take `conductor`: `"tako"` or `"session"`. Absent: the run
file's `start` setting, else `tako`. E4's 400 "not built yet" goes. The
start panel gets one switch: "Tako conducts · Claude conducts (status
inferred)".

**Run-level `model` and `effort`** (E4, E11; conducted runs only; follows
ADR-024's general row). Values and `null` rules as §24.2. They apply to the
conductor session (`--model`, `--effort`), and are each stage agent's
default: its inline `model` (34.5) unless its agent file names one.
`effort` the same way: Claude Code checks an inline agent's `effort` (a bad
value exits 1), so Tako sends only a known level. Whether a subagent runs
at it is not visible in the stream ([probe](notes/conductor-probe.md)). `run-started` freezes both, as
`stages`. With `conductor: "tako"` they are `400`: use `stages`.

In order, after E4's or E11's checks:

1. Write `conductor.md` (34.5) into the run folder, next to the frozen `run.tako`.
2. `run-started` with `conductor: "session"` and `conductor_prompt: {file, hash}`.
3. `block-skipped` for each switched-off block, as in every run (exact: the user decided).
4. `worktree-created`, as for every pipeline run (§11.1).
5. `block-started` for the block `conductor`. Then the process starts with one stage agent per stage in its `--agents` (34.5), and gets `conductor.md` as its first message.

From step 5 it is a chat (§10): turns, tool waits, Stop, Done. `conductor`
is a keyword (syntax.md:38), so no stage can have that id.

```json
{"seq":1,"type":"run-started","pipeline":"bugfix","conductor":"session","conductor_prompt":{"file":"conductor.md","hash":"sha256:4be1…"},"parameters":{"ticket":"TKT-1234: reminder mail sent twice","context":"","builder":"backend-engineer","tester":"qa-engineer"},"skipped":["explain"]}
{"seq":2,"type":"block-skipped","block":"explain","reason":"switched off"}
{"seq":3,"type":"worktree-created","path":"/Users/you/.tako/worktrees/-Users-you-dev-shop/2026-11-30-bugfix-tkt-1234","branch":"tako/2026-11-30-bugfix-tkt-1234","base":"5e0c41d9…","head":"5e0c41d9…","setup":[{"path":".claude","how":"copy"}]}
{"seq":4,"type":"block-started","block":"conductor","exec":1,"performer":"claude","session":"7c1e…","turn":1,"mode":"manual","stream":0,"prompt_file":"conductor.md"}
{"seq":9,"type":"block-waiting","block":"conductor","exec":1,"reason":"tool","request":"5d1e…","tool":"AskUserQuestion","input":{"questions":[{"question":"approve: Approve the fix? QA says clean after round 2.","header":"Gate","multiSelect":false,"options":[{"label":"Approve"},{"label":"Reject"}]}]},"text":"approve: Approve the fix? …","choices":["allow","deny"]}
```

| Refused (`400`) | Text |
|---|---|
| The pipeline is one chat (`solo`) | "Just Claude is already one session; there is nothing to conduct." |
| A non-optional `interactive stage` | "interactive stage NAME needs Tako as conductor. In a conducted run you talk to the conductor instead." Optional ones are switched off when Claude conducts |
| Two stages give one stage-agent name (34.5) | "Stages a/b and a-b both become agent stage-a-b; rename one." |
| `stages` (per-stage model, §24.2) | "Claude conducts one session: pick one model and effort for the run." |
| `budget` (§23, #5) | "A budget needs Tako as conductor; the session's cost shows live." |
| `tako run` with `conductor session` | Stays refused (exit 1): "Claude conducts from the UI only (`tako serve`)." |

### 34.5 The orchestrator prompt and the stage agents

**Stage agents (#3).** Every non-skipped stage gets its own inline agent,
named `stage-<id>` (a `/` in a used pipeline's id becomes `-`), through the
existing `with-agents` path (Claude.rakumod:657-666). Its prompt and
`tools` are the stage's agent's, inlined as for a stage today (ADR-005); a
skill stage's prompt runs the skill. Two stages with one agent get two
names. Inline beats a same-named folder agent (runner.md V21). The `Agent`
call's `subagent_type`, and so `started.agent`, is that name, verbatim: the
stage is known exactly, not guessed.

**`conductor.md`.** Tako writes it from the frozen graph, by code, not by
a model: the same `run.tako` gives the same bytes. The shape is
`/build-prompt`'s five tags (framework/skills/build-prompt Step 4). `<role>`
is that skill's "Condensed orchestrator role", shipped as a Tako resource.
Tako never reads skills from `~/.claude`.

| Tag | From |
|---|---|
| `<context>` | The parameter values, verbatim, as facts; the ticket (§26) |
| `<explanation>` | Pipeline name, run id, the worktree path, the blocks switched off |
| `<instructions>` | One phase per block, in pipeline order, by the table below; `use` inlined |
| `<boundaries>` | The skill's standard set, plus: each stage goes to its `stage-<id>` agent; other agents are allowed when useful; never commit or merge (Tako does after Done); when all is done, tell the user to press Done |

| Block | Instruction written |
|---|---|
| `stage X: agent <- a, b.diff` | "Delegate stage X to agent `stage-X`. Hand over in full: a's result, the `git diff` of what b changed. Task: <task text, else the agent's own>" |
| A stage a loop or `when` tests | "Ask it to end its reply with `VERDICT: <one of the values>`" |
| `loop until S is V, max N` | "Repeat these phases until S's verdict is V, at most N rounds; then stop and tell the user" |
| `parallel` | "Delegate these in one message. They must not edit files" (R2) |
| `gate G <- inputs "text"` | "STOP. Show the inputs. Call AskUserQuestion: header `Gate`, a question that begins `G: ` (the text, else "Approve?"), options Approve and Reject. Anything but Approve is a reject; its text is the reason" |
| `run X: "cmd"` | "Run `cmd` with Bash. A non-zero exit means X failed" |
| `when S is V` | "Only if S's verdict is V" |

### 34.6 Inferred stage states (the web folds)

The canvas shows the pipeline's graph. It reads the full E12 of `conductor`
(the run's only stream; the chat panel reads the same), and the events.

| Block | Matched by | Shows |
|---|---|---|
| stage | Top-level calls whose `agent` is `stage-X` (#3, exact). Only for a run without stage agents (older sessions): calls of its own agent, each given to the first stage in pipeline order with that agent and no call yet | `pending`, then the last call's §25.3 status. Two or more calls are rounds |
| gate | A `tool` wait for `AskUserQuestion` whose question begins `G: ` (#4) | "waits for you", with Approve and Reject on the gate card: E5 `allow` with `answers`. Then approved or rejected from `human-answered.answers` |
| `run` | A main-thread `Bash` part whose `about` begins with the command | "ran". No pass or fail: E12 sends no tool results |
| loop | Its stages | Round = the most calls of any stage inside |
| skipped | `block-skipped` | Exact, as today |

- **Claude decides the order.** Told "one after another", the conductor
  still sent review and qa in one message, 4 runs of 4 (V27). Which stage
  a call is for is exact; when and how often it runs is Claude's.
- **Marked.** So every state from the stream is drawn dashed and says
  "inferred" in the card's status line. The words for the UI and the
  README: "Claude decides the order. Stage states are inferred from its
  agent calls." A gate's wait is real (an event);
  that it is gate G comes from the question's text.
- **Agents not in the pipeline are allowed.** The conductor may call any
  agent. Each such call is a node marked "not in the pipeline" on the
  "What happened" side; the Pipeline side counts them in the run header.
  One switch, "Pipeline · What happened", on every conducted run.
- **The run's status** is the `conductor` chat's (§10.6), with "Claude
  conducts" in the header. E1 and E33 rows as for a chat run.

### 34.7 What is an event, what is folded

| Events (truth) | Folded from the stream (display only) |
|---|---|
| `run-started` (`conductor`, `conductor_prompt`), `block-skipped`, `worktree-*` | Every non-skipped pipeline block's state |
| Every chat event of `conductor`: turns, tool waits (gate questions too), answers, Stop, Done | Rounds, calls not in the pipeline, the flow |
| `block-finished` of `conductor`, `run-finished` or `run-stopped`, merge, discard | |

No event names a pipeline stage that Tako did not start. `events.jsonl`
keeps one writer, and resume acts only on what it says (34.12). Inferred
states written as events would give the log a second author and make
resume act on guesses.

### 34.8 The rest of a run, when Claude conducts

| Feature | Conducted run |
|---|---|
| Worktree, result panel, E19 to E22 merge and discard | As every pipeline run (§11). Merge after Done |
| Framework (§12) | Frozen and appended, as for any chat |
| Model and effort (§24) | Run-level `model` and `effort` (34.4) for the session, the stage agents' default; `stages` refused; per turn as any chat (E5, E16) |
| Budget (§23) | Refused (#5). The turn's cost shows live |
| Ticket (§26) | As any run; its text is in `<context>` |
| E6 pause | `409` "Claude conducts this run: answer it, or press Stop." No block is left to hold back |
| E8 stop, restart recovery | As a chat: the process ends; after a restart it resumes by session id (§10.1) |
| E5 retry, afresh, skip | None: no stage waits |
| E16 | On `conductor` after Done, as for any finished stage; after a merge in a new round (§42.7) |
| E54 run again from a stage | `409` "Claude conducted this run; start a new run." An inferred state is no place to restart from |
| Usage | Exact per run (the turns' costs); per call only tokens (`ended`) |

### 34.9 Long sessions: E12 reads from a byte offset

Part of this slice. Today `live-pull` reads and splits the whole stream
file each time it grows, then skips the lines already sent
(Server.rakumod:348-369). That is 0.27 s per read at 50,000 lines (50 MB),
for every new line: quadratic over a long chat or conducted run.

- `live-pull` keeps the byte offset after the last whole line it read,
  seeks there, and reads only what was appended. A part line waits for
  its newline (as `complete-lines` does).
- Ids stay line numbers: the count goes on from the lines read.
- A first read from `after` > 0 still counts lines from the start once.
- No server fold, no cache file: the stream file stays the only source.

### 34.10 Probes before building

| # | Question | If refuted |
|---|---|---|
| V26 | One recorded stream with a nested call under `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`: does the depth-2 `task_started`, with `parent_task_id`, reach the top stream? | **Holds** (2026-11-30, [probe](notes/conductor-probe.md)) |
| V27 | A conducted `bugfix` on the fake repo: does the gate come as the `G: ` question with Approve and Reject? | **Holds**, 4 of 4; every call named its `stage-<id>` verbatim; the order was the model's (34.6) |

### 34.11 Fixtures

- `web/fixtures/solo-flow/`: a `solo` chat over two turns. Turn 1: one
  explorer. Turn 2: architect and challenger overlapping, then two rounds
  of react-engineer and frontend-qa, one nested call at depth 2.
  `blocks/work.1.live.jsonl` holds the E12 messages, both modes.
- `web/fixtures/bugfix-conducted/`: `run.tako` with `conductor session`,
  `conductor.md`, `events.jsonl`, `blocks/conductor.1.live.jsonl`:
  `stage-fix`, `stage-review`, `stage-qa` (blocking), round 2 clean, the
  gate question open, one call to an agent not in the pipeline.

### 34.12 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| One conductor per run, never mixed. The rule beneath it: `events.jsonl` has one writer, and resume acts only on what it says | decided 2026-11-18 | building-blocks.md §1, runner.md:14-16, ADR-009:45 |
| An AI-conducted run is one interactive stage, not a second runner | decided 2026-11-18 | building-blocks.md §1 |
| A subagent is not a block and gets no event | decided 2026-11-29 | ADR-025, §25.1 |
| E12 maps one stream line to one message, no state between lines | decided 2026-11-29 | §25.2 |
| The canvas and the `.tako` text are two views of one pipeline | law | overview.md:27-29 |
| `task_started.subagent_type` is the `Agent` call's, verbatim; inline agents beat same-named folder agents | platform | probe finding 1, runner.md V21 |
| `task_started` carries `parent_task_id` and `spawn_depth`; nesting cap 3 by default | platform (binary), unverified live | notes/conductor-constraints.md finding 1 |
| Subagents end inside the turn | our code today | Claude.rakumod:253-255, §10.1 |
| A leaf's width is fixed (`BLOCK_W`); its height comes from its content | our code today | web/src/layout.ts:43-52 |
| Tool results are not in E12 | decided 2026-11-26 | §9.4 |
| Every pipeline run other than one chat gets a worktree | decided 2026-11-26 | ADR-012, §11.1 |

### 34.13 Out

Turning a flow into a pipeline (`tako import` does that from a session
file, §8.3); loop boxes guessed from repeats; the main thread's tools on
the flow; cost per stage or call; a model per stage (a stage agent's
`model` key could carry it later); stopping one call; budget in a
conducted run; E54 on a conducted run; conducting from the command line;
limiting the session to the stage agents. **Later option, unverified:**
compile the `.tako` to Claude Code's `Workflow` tool, so the order is fixed
inside one session (notes/conductor-constraints.md finding 3).

### 34.14 Decided (maintainer, 2026-11-30)

| # | Question | Decided |
|---|---|---|
| 1 | Where is the flow folded: in the web over E12, or a new server endpoint? | **The web**, one fold with the cards and the strip; positions from stream line ids, so every reload draws the same |
| 2 | Where is it drawn? | **Just Claude: inside the chat's node, open. A pipeline stage: the strip stays, "Show flow" opens it** |
| 3 | How does a call find its stage? | **Changed from the default:** one inline agent per stage, `stage-<id>`; its name on the call is the stage, exactly. The description prefix is dropped. Agents outside the pipeline are allowed and drawn as such |
| 4 | How does a gate ask you? | **AskUserQuestion with the question starting `G: `**, answered on the gate card or in the chat (a real `tool` wait) |
| 5 | Budget in a conducted run? | **Refused at start; the cost shows live** |

## 35. Add projects: one button everywhere, folders by path, siblings in one click

**Accepted 2026-12-01** (maintainer: all five defaults in 35.8) ([ADR-034](decisions/ADR-034-add-projects.md)).
The maintainer's case (2026-12-01): a Just Claude run in `shop-api`, also
working in its sibling repos (§19, "Also work in"). Not every sibling was
listed, and "Add project…" was found only after a search: today it is the
last option of New run's project list (NewRunPanel.tsx:433) and the empty
state (App.tsx:1491). The ⋯ menu points to it (SideGroup.tsx:119); "Also
work in…" cannot add.

### 35.1 Facts

| Fact | Kind | Source |
|---|---|---|
| A browser cannot give a folder's absolute path. `showDirectoryPicker()` returns a handle without a path (and only in Chromium); `<input webkitdirectory>` gives relative names and reads every file | platform | MDN, File System API |
| The Runs view shows a project only once it has a run, History or leftovers | our code today | App.tsx:1499 |
| E14 adds one path, checks the `.git` folder, unhides, recovers runs | our code today | Projects.rakumod:346-371 |
| "Also work in…" offers E13 projects with a `handle`; it is hidden when there is none | our code today | NewRunPanel.tsx:599 |
| No endpoint lists folders | our docs today | §2 |

### 35.2 E56 `GET /api/folders`: the subfolders of one folder

One call serves both path completion and siblings. Reads one folder, one
level deep. Writes nothing, runs no git: one listing and one stat per entry.

| Query | Meaning |
|---|---|
| `path` | Required. Absolute, `~` or starting with `~/` |
| `prefix` | Optional. Only names starting with it, case-blind, applied before the cap |
| `repos` | Optional. `1`: only git repos |

- An entry is a subfolder (a link to a folder counts). Names starting with
  `.` are left out unless `prefix` starts with `.`.
- `git`: it has a `.git` **folder**, as §9.1 (a worktree does not count).
- `listed`: its E13 id when the real path is listed (from E33's memo, as
  E25), else `null`. A project hidden by E34 is `null`; E14 lists it again.
- Sorted by name, at most **200**; `more: true` when cut.

```json
GET /api/folders?path=~/dev&prefix=shop-&repos=1
200 {"path": "/Users/you/dev", "more": false, "folders": [
  {"name": "shop-api",     "path": "/Users/you/dev/shop-api",     "git": true, "listed": "-Users-you-dev-shop-api"},
  {"name": "shop-billing", "path": "/Users/you/dev/shop-billing", "git": true, "listed": null},
  {"name": "shop-web",     "path": "/Users/you/dev/shop-web",     "git": true, "listed": "-Users-you-dev-shop-web"}
]}
400 {"error": "No folder /Users/you/dev/shpo."}
400 {"error": "path must be absolute or start with ~/: dev"}
```

### 35.3 E14 takes several paths

`{"paths": [...]}` next to `{"path": ...}`; at most 50. Each is checked as
today. **All or nothing** (#5): one refused, nothing is written, every refusal
is named. Else one write of `~/.tako/projects.json`, then each new
project's runs are recovered.

```json
POST /api/projects  {"paths": ["/Users/you/dev/shop-billing", "/Users/you/dev/shop-search"]}
200 {"projects": [{"id": "-Users-you-dev-shop-billing", "name": "shop-billing", "source": "added", "…": "…"},
                  {"id": "-Users-you-dev-shop-search", "name": "shop-search", "source": "added", "…": "…"}]}
400 {"error": "/Users/you/dev/shop-docs is not a git repository (it has no .git folder)."}
```

Sending both `path` and `paths` is a `400`. A repository is a folder with a
`.git` folder; a worktree's `.git` file does not count, here and in E56.

### 35.4 The UI: one panel, three doors (#1)

One panel, **Add projects**, replaces the path field (AddProject.tsx). Three
doors open it:

| Door | Siblings shown of |
|---|---|
| **"+ Add project"** in the side head, next to New run, in every rail view and with no projects | The active tab's project, else none |
| New run's project list, last option "Add project…" (kept) | The chosen project |
| **"Also work in…"**: always shown for a `tree: main` template, last row "+ Add repo…" | The run's home project |

The panel:

- **Path field with completion.** Typing `~/dev/sh` calls E56 with
  `path=~/dev&prefix=sh`, 150 ms after the last key. Tab completes; `/`
  enters a folder. Git repos are marked. Enter on a repo adds it.
- **Next to `<project>`** (#2): E56 on its parent folder with `repos=1` and
  its name prefix: the name up to and including its first `-`, `_` or `.`
  (`shop-web` → `shop-`). No prefix: every repo in the parent. A switch
  "Only `shop-*`" shows the rest. Listed repos show ticked and greyed,
  "listed". **Add selected (N)** sends one E14 `paths`.
- Opened from "+ Add repo…" in "Also work in…": the unlisted repos with the
  project's prefix start ticked and **Add selected (N)** has focus, so one
  Enter adds the family (UX, 2026-12-01).
- Escape anywhere in the panel closes only the panel, never New run.
- Added from "Also work in…": E13 is read again; the new repos are ticked
  there. Elsewhere: "Added shop-billing, shop-search" and New run's list has them.

### 35.5 Limits and safety (#4)

- Local only, as every endpoint (§1: `127.0.0.1`, Host check, no CORS). A
  GET returns folder names and two marks, never a file.
- The UI starts only at `~` and the parent folders of listed projects.
  Anything else, the user types; the server lists any folder typed (#4).
- No recursion, only the given folder; 200 entries; 50 paths per E14.
- Added means E14's checks: it exists, it has a `.git` folder. Tako writes
  only `~/.tako/projects.json`. No event: the project list is not run state.

### 35.6 Fixtures

`web/fixtures/folders.json`: E56 answers keyed by query, for a `shop-*`
family in `/Users/you/dev`: `shop-api` and `shop-web` listed, `shop-billing`
and `shop-search` not, `shop-docs` without git. The fixture server answers
E14 `paths` by adding to its list in memory.

### 35.7 Out

Recursive search for repos; cloning; remembering parent folders; listing
projects without runs in the Runs view; adding a repo to a chat already
started (§19.15 #2).

### 35.8 Decided (maintainer, 2026-12-01)

| # | Question | Decided |
|---|---|---|
| 1 | Where is "Add project" always visible? | **The side head in every view, New run's project list, "Also work in…"**. Not in the git panel or Sessions |
| 2 | Siblings: filter by name prefix? | **Yes, by default, with a switch to show every repo in the parent** |
| 3 | One endpoint for completion and siblings, or two? | **One, E56** (`path`, `prefix`, `repos`); siblings are E56 on the parent |
| 4 | Fence the server to the home folder? | **No.** The UI starts only inside `~`; the server lists what is typed (repos in `/Volumes` or `/opt` stay addable) |
| 5 | Several paths in E14: all or nothing, or each on its own? | **All or nothing**, every refusal named; one write |

## 36. A desktop icon that starts Tako: `tako app`

**Accepted 2026-12-01** (maintainer: all five defaults in 36.9, plus a
"Quit Tako" app) ([ADR-035](decisions/ADR-035-desktop-app.md)).
**Amended by §38** ([ADR-037](decisions/ADR-037-stay-open-applet.md)): Tako.app becomes a stay-open applet; Quit Tako.app and `LSUIElement` go.
Constraints measured in [launcher-constraints.md](notes/launcher-constraints.md). The maintainer's ask (2026-12-01): "would be great
to have a desktop icon to start the tako serve". No endpoint changes: the
app is a client of the API. It recognises Tako by E13 and stops it by SIGINT.

### 36.1 Facts

| Fact | Kind | Source |
|---|---|---|
| An app started from Finder or the Dock gets `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, an empty `LANG`, cwd `/`, no tty: no `raku`, no `claude`, no `node` for hooks and MCP servers | platform, measured | [launcher-constraints.md](notes/launcher-constraints.md) F2 |
| `open Tako.app` from a terminal passes the whole shell environment: a test done that way hides a missing `PATH`. Test with `env -i open` | platform, measured | F2 |
| When a plain app's main process ends, macOS 27 sends SIGTERM to every process it started (`nohup`, `setsid`, double fork, `launchctl submit` and `bootstrap` alike). `LSUIElement true` exempts it; an ad-hoc signature does too | platform, measured | F1 |
| A bundle written locally has no quarantine: no Gatekeeper prompt, unsigned. A shell script runs as its executable on arm64. `cp` keeps xattrs, so a file copied from a downloaded checkout could carry quarantine | platform, measured | F3 |
| SIGINT reaches a `raku` started in the background by `sh`; curl's `GET /api/projects` passes the host check | platform and our code, measured | F5 |
| `tako serve` defaults to port 8256 and `--repo .`; it only warns when the repo is not git | our code today | bin/tako:228-237 |
| A taken port ends `tako serve` with exit 1: "port 8256 is in use — use --port N" | our code today | Server.rakumod:116-118 |
| `tako serve` stops cleanly on SIGINT only (closes chats, releases runners) | our code today | bin/tako:246, Server.rakumod:131 |
| The host check accepts `127.0.0.1:PORT` and `localhost:PORT` | our code today | Server.rakumod:470 |
| The browser keeps the workspace (tabs, own order) per origin: `127.0.0.1:8256`, `localhost:8256` and another port are three empty workspaces | our code today | web/src/workspace.ts:242-255 |
| Tako reads `PATH`, `TAKO_CLAUDE`, `TAKO_WEB`, `GIT_SSH`, `GIT_SSH_COMMAND`, `TMPDIR` from its environment | our code today | bin/, lib/ |
| `sips` (sips-316, macOS 27) renders `logo.svg` to 1024 px with transparent corners; `qlmanage` gives white corners; `iconutil` builds an `.icns` from PNGs. Since when `sips` reads SVG: unverified | platform, measured | F4 |
| `docs/images/logo.svg` is a full-bleed rounded square (64×64); `docs/images/tako.png` is 1600×1000, not square | our repo | docs/images |

### 36.2 Commands

| Command | Does |
|---|---|
| `tako app install [--port 8256] [--repo DIR]` | Writes `~/Applications/Tako.app` and `~/Applications/Quit Tako.app` (36.3), shows them in Finder, prints "Drag it to the Dock." Again: rewrites it (after moving the checkout, a new `PATH`, a new port) |
| `tako app open [--port 8256] [--repo DIR]` | What the app runs; also usable in a terminal. Starts Tako if needed, then opens the page (36.4) |
| `tako app stop [--port N] [--notify]` | Stops the Tako the app started (36.5), on `--port`, else the port recorded at install in `~/.tako/app.json`, else 8256. `--notify`: says it in a notification, not on stdout |
| `tako app uninstall` | Removes both apps. Stops nothing; leaves `~/.tako/` |

macOS only. Elsewhere each exits 1: "tako app is macOS only for now; run `tako serve`."
`--repo` defaults to none: the server starts in `~` (its "not a git
repository" warning goes to the log); every project comes from the list (§9.1).

### 36.3 The bundle: thin, generated, recognisable

```
~/Applications/Tako.app/Contents/
  Info.plist          CFBundleIdentifier local.tako.app, CFBundleExecutable Tako, CFBundleIconFile Tako,
                      LSUIElement true   <- keeps the server alive (36.1); never remove
  MacOS/Tako          the launcher, 3 lines (below)
  Resources/Tako.icns built at install from docs/images/app-icon.png (#2)
```

```sh
#!/bin/sh
export PATH='/opt/homebrew/bin:/Users/you/.nvm/versions/node/v22/bin:/usr/bin:/bin'   # the install shell's, #5
export LANG='en_US.UTF-8'
raku -I'/Users/you/tako/lib' '/Users/you/tako/bin/tako' app open --port 8256 || /usr/bin/osascript -e 'display alert "Tako could not start" message "Run tako app install in a terminal. Log: ~/.tako/serve.log"'
```

No `exec`: when `tako` itself cannot run (raku gone from the recorded PATH, the checkout moved, code that no longer compiles) the fallback alert still shows. Started from the app, `app open` and `app stop --notify` exit 0 once their own alert or notification has spoken, so the fallback never doubles an alert. Quit Tako's launcher has the same fallback ("Tako could not stop").

- **`LSUIElement true` is load-bearing.** Without it macOS kills the
  server when the 3-line launcher ends, silently. No Dock icon, no menu
  bar, no bounce: the browser opening is the only sign (about 1 s plus the
  server's start). An install test checks the key.
- **Every bundle file is written fresh** (spurt, `iconutil -o`), never
  `cp`ed from the checkout, so no quarantine is carried over.
- **Recorded at install:** the install shell's `PATH`, `LANG` and `LC_*`, the
  checkout (from bin/tako's own path), the port and `--repo`, plus `TAKO_CLAUDE`,
  `TAKO_WEB`, `GIT_SSH`, `GIT_SSH_COMMAND` when set. Nothing else from the
  environment: no secrets land in the bundle.
- **`raku` is found through the recorded `PATH`**, not by an absolute
  path, so `brew upgrade rakudo` does not break it.
- **Quit Tako.app** is the same bundle with `CFBundleIdentifier
  local.tako.quit`, the same icon and `LSUIElement true`; its launcher runs
  `tako app stop --notify`. Start shows no notification (1–3 s of silence
  is accepted).
- **All logic is in `tako app open`** (Raku, tested by prove6). After
  `git pull` the next start runs the new code; reinstall only after moving
  the checkout, changing `PATH` or the port, or a new icon.
- **Ownership:** install and uninstall touch a bundle only when its
  `CFBundleIdentifier` is `local.tako.app` or `local.tako.quit`; else exit 1:
  "~/Applications/Tako.app is not Tako's; move it away first." Outside
  `~/.tako/`, these two bundles are the only things Tako writes, and only
  on `tako app install`.

### 36.4 `tako app open`: start once, then only open

The page is always `http://127.0.0.1:PORT/` (never `localhost`: another
origin, another workspace).

| Probe: `GET /api/projects` on 127.0.0.1:PORT | Then |
|---|---|
| 200 with a JSON body that has `projects` | Tako runs (from the app or a terminal): open the page. Nothing starts |
| Nothing listens | Start `tako serve --port PORT` detached in `~` (or `--repo`), output appended to `~/.tako/serve.log`, its pid written to `~/.tako/serve.pid`. Probe every 0.25 s; on the first 200, open the page |
| Something else answers | Alert (#4): "Port 8256 is used by another program. In a terminal: `tako app install --port 8257`." Nothing starts, nothing opens |
| Started, but the process ended | Alert at once: "Tako did not start:" plus the log's last line; "Show log" opens `~/.tako/serve.log` |
| Started, no answer within 30 s | Alert: "Tako did not answer in 30 s. See ~/.tako/serve.log." The process is left running |

- **The server keeps running** after the browser or tab closes, until
  `tako app stop`, logout or restart. A second click finds it and only
  opens the page.
- **Log:** each start appends one line `--- <time> tako serve --port 8256
  (pid N, checkout /Users/you/tako)`. At start a log over 5 MB moves to
  `serve.log.1` (one kept).
- In a terminal, `tako app open` prints the same messages instead of alerts.

### 36.5 `tako app stop` (#3)

| Case | Does | Says |
|---|---|---|
| `serve.pid` names a live `tako serve` (checked with `ps -o command=`) | SIGINT, waits up to 10 s for it to end, removes `serve.pid` | "Tako stopped." |
| Still alive after 10 s | Leaves it | "Tako is still stopping (pid N)." Exit 1 |
| No `serve.pid`, or its pid is gone or is another program | Removes a stale `serve.pid`; sends nothing | "No Tako started by the app is running." A Tako on the port from a terminal: "Stop it in its terminal (Ctrl+C)." |

With `--notify` (Quit Tako.app) each message is one notification,
`osascript -e 'display notification …' with title "Tako"`.
Stopping is safe for runs: the runner writes first (runner.md §1); the
next start recovers them (§6).

### 36.6 The icon (#2)

`docs/images/app-icon.png`, 1024×1024, committed once: the logo drawn
inside Apple's 824 px icon grid on a transparent canvas (full bleed looks
too big in the Dock), made with `sips` from `logo.svg` (transparent
padding: check). Committed, so installs on macOS older than 27 do not
depend on `sips` reading SVG. At install: `sips -z` to 16, 32, 64, 128, 256, 512,
1024 into a temp `Tako.iconset`, then `iconutil -c icns`. Made again when
the logo changes, with the logo.

### 36.7 Out

- Linux `.desktop` file and Windows shortcut: later (ideas.md).
- Start at login, a Dock menu, a menu-bar item, a Quit button in the UI
  (a new endpoint; #3 b), a stop mark on Quit Tako's icon.
- Restarting a running server after `git pull`: `tako app stop`, then click.
- Code signing and notarisation: nothing is downloaded, so no quarantine.
  An ad-hoc `codesign -s -` is a second guard against F1; not needed today.

### 36.8 Build checklist (unverified, settle on the first real install)

- `env -i open ~/Applications/Tako.app; sleep 5; pgrep -fl 'tako serve'`:
  the server lives in `~/Applications` too (probes ran in a scratch folder).
- `tako app install` twice from Terminal: macOS's App Management check does
  not block rewriting the bundle.
- Every manual test launches with `env -i open`, never plain `open`.
- Quit Tako.app's `display notification` shows from an `LSUIElement` app
  (first run may ask to allow notifications for Script Editor or osascript).

### 36.9 Decided (maintainer, 2026-12-01: all bold defaults; #3 also c)

| # | Question | Options |
|---|---|---|
| 1 | Where does the app live? | **a. `~/Applications/Tako.app`**: Spotlight, Launchpad and Finder find it; a recorded exception to "Tako writes only `.tako/` and `~/.tako/`". b. `~/.tako/Tako.app`, shown in Finder to drag to the Dock; no exception, but Spotlight skips hidden folders |
| 2 | How is the `.icns` made? | **a. Commit a 1024 px PNG once (made with `sips`); `sips -z` + `iconutil` at install**: works on older macOS too. b. Render `logo.svg` with `sips` at install: no PNG in git, but SVG support before macOS 27 is unverified. c. Commit a prebuilt `.icns`: no tools at install, but a binary that silently goes stale. (`qlmanage` dropped: white corners) |
| 3 | How does one quit Tako? | **a. `tako app stop`**, **and c. "Quit Tako.app"** (maintainer), same icon, says it in a notification. b. Also a "Quit Tako" button in the UI with a new `POST /api/quit`: no terminal needed, but a new endpoint and UI. c. A second app, "Quit Tako.app" |
| 4 | The port is taken by another program | **a. Alert and stop**, naming `--port`: one fixed origin keeps the browser's workspace. b. Take the next free port: always starts, but each port is an empty workspace |
| 5 | How does the app get the shell's tools? | **a. Record the install shell's `PATH` and `LANG`** (and Tako's own variables): fixed, fast, no secrets; switching Raku or Node versions (rakubrew, nvm) needs `tako app install` again. b. Ask `zsh -lc` for `PATH` at each start: follows version switches and picks up variables like `ANTHROPIC_API_KEY`, but slower, runs rc files, and misses what only `.zshrc` sets |

## 37. Tako stops when its last page closes; a page says when Tako is stopped; Quit Tako in the rail

**Accepted 2026-12-02** (maintainer: all five defaults in 37.9) ([ADR-036](decisions/ADR-036-stop-when-idle-and-quit.md)). The maintainer's asks
(2026-12-02): #1 closing the last Tako page stops the server after 1 minute,
never while Claude works; #2 every page says plainly when Tako is gone and
recovers by itself; #3 a Quit Tako control in the UI. Amends §36.4 ("the
server keeps running"), §36.7 ("a Quit button: out") and §1's POST row. Limits measured in
[quit-constraints.md](notes/quit-constraints.md). Two endpoints, E57 and E58; no event, no store.

### 37.1 Facts

| Fact | Kind | Source |
|---|---|---|
| A page holds a stream only for the active, unfinished run; E33 and usage polls skip hidden tabs. A hidden home tab sends nothing | our code today | App.tsx:393, 418, 505-511; F1 |
| Hidden-tab timers run once a minute after 5 min hidden (Chrome); an open `EventSource` is not throttled | platform, documented, unverified here | F1 |
| The server sees a closed stream in < 0.2 s; a frozen client (SIGSTOP 20 s) stays connected | measured | F2 |
| HTTP/1.1: six connections per host per browser, over all tabs. A run view holds 1 + 2 per working block | platform; our code | F3; data.ts:445-520 |
| `navigator.locks`: one holder per name per origin over all tabs, released when its page goes. 127.0.0.1 is a secure context | platform, documented | MDN Web Locks |
| **CSRF today:** a cross-site form POST to E34 hide answered 200 and hid the project; one to `usage/refresh` ran `claude`. Both skip `json-body`. §1's "other sites cannot post" is wrong for them | measured | F4; Server.rakumod:709, 788-830 |
| Same-origin GETs send no `Origin`; every browser POST does; a request from another site does. The Vite proxy passes `Origin: http://127.0.0.1:5173` on | platform; our code | Fetch standard; vite.config.ts:10 |
| `tako serve` ends only on SIGINT: listener closed, chats closed, runners released | our code today | bin/tako:246; Server.rakumod:131-134 |
| "A run works" is `%!drivers{*}<active>`, in memory: a stage or chat turn is driven. `busy-ids` also counts waiting and paused runs | our code today | F5; Server.rakumod:54, 140-143 |
| Quit Tako.app stopped the server, but its notification did not show on the real Mac | maintainer, 2026-12-02 | §36.5 |
| A test left `tako serve --port 59282` running 12 h with `HOME=…/T/tako-home-95590-*`; its command matches t/52-app.rakutest:407 | measured 2026-12-02 | `ps -E` |

### 37.2 E58 `GET /api/presence`: a held stream says "a page is open"

An SSE stream that sends `retry: 1000`, then only the usual `: ping` every 15 s, and never ends by itself.
The server counts open presence streams apart from `$!streams`; that count is "pages open".

- **One per browser (37.9 #1):** the page holds `navigator.locks.request('tako-presence', …)` and opens E58 while it has it. Other tabs wait in line; when the holder goes, the next takes over in milliseconds. One of the six connections in all (`tako app open` opens a new tab per click). No `navigator.locks`: each tab opens its own.
- **Closed on `pagehide`** (stream closed, lock let go), **reopened on `pageshow`**: bfcache and Safari behave alike.
- **Not throttled:** a hidden tab runs no timer; the open socket is the signal.
- Refused like every request with a foreign `Origin` (37.4), so another site cannot keep Tako up.

```
GET /api/presence            -> 200 text/event-stream
retry: 1000

: ping
```

### 37.3 `tako serve --idle-stop SECONDS`: stop after the last page (#1)

`tako app open` passes `--idle-stop 60` (§36.4). A `tako serve` typed in a terminal has no flag and runs until Ctrl+C, as today.

- **Rule:** the server checks every SECONDS/12 (5 s). It stops at the 12th check in a row that finds no presence stream and nothing working. One page, or anything working, sets the count to 0. A server nobody opens stops 1 minute after its start.
- **Working:** a driver is active (`%!drivers{*}<active>`), a budget reset timer is armed (`%!resets`, 37.9 #3), or a git action or draft is in flight. Not `busy-ids`: a gate left waiting overnight would keep Tako up forever. A waiting or paused run comes back on the next start (runner.md §6).
- **Counted in checks, not in clock time:** a sleeping Mac runs no checks, so sleep is never idle time; after wake the browser has a full minute to reconnect. A reload, a lid, a flaky connection close E58 for seconds only.
- **Stopping** is the SIGINT path (bin/tako:246), nothing new: the server keeps a `stopped` promise and `serve`'s `react` also ends on it. A `Tako::Server` made in a test never exits. Before it ends the server removes `~/.tako/serve.pid` when that names its own pid, and writes one line to `~/.tako/serve.log`: `--- <time> Tako stopped: no page open for 1 minute.`

### 37.4 E57 `POST /api/quit` (#3), and the Origin check for every POST

**Every POST, in `!route`:** `403` when `Origin` is present and is not `http://127.0.0.1:PORT` or `http://localhost:PORT`. E34 hide and `usage/refresh` take `json-body` like the others. The Vite proxy sets `Origin` to its target. §1's POST row says so.

E57 stops this Tako, started from a terminal or the app. Body by `json-body`.

| Body | Answer |
|---|---|
| `{}`, nothing works | `202 {"stopping": true}`; then the server stops (37.3 path; log `Tako stopped from the page.`) |
| `{}`, something works | `409` with `working`: one row per driven block, `run_project`, `run`, `block`. Nothing stops |
| `{"force": true}` | `202`, works or not. Claude is ended at once; a stage resumes its session on the next start; a chat turn in progress is lost and says so (runner.md §6) |
| `"by": "dock"` beside either (Tako.app's Quit, §38.4) | The same answers; the log says `Tako stopped from the Dock.` Any other `by` (or `null`): `400` |

Force on a working stage (and every stop: SIGINT, E57): the runner writes nothing more, its `claude` is ended (SIGTERM, then SIGKILL), so the log ends at `block-started` as after a crash and the next start resumes the session (runner.md §6); git actions run to their end.

```
POST /api/quit  {}
409 {"error": "Claude is working in 1 run: shop · 2026-12-02-fix-login (review). Quit anyway?",
     "working": [{"run_project": "shop", "run": "2026-12-02-fix-login", "block": "review"}]}
POST /api/quit  {"force": true}
202 {"stopping": true}
```

### 37.5 "Tako is stopped" on every page (#2)

- **When:** E58 errors while CONNECTING, any API request fails with a network error (not an HTTP status, not a timeout; the E33 poll notices within 5 s), or E57 answered `202`.
- **What:** one line across the top of the page, in every view:
  "**Tako is stopped.** Open Tako.app, or run `tako serve` in a terminal. This page reconnects by itself."
  One wording for app and terminal users. The page keeps what it shows; an action fails into the same line. The run view's "Lost the live connection" line is hidden meanwhile.
- **Recovery:** E58 `onopen`, or the E33 poll's first answer (every 5 s while visible, at once when shown), removes the line. The page reads E33 and the open run again and reopens any stream the browser gave up on (`after` = the last `seq`, §3).
- **A reload while stopped** shows the browser's own "can't connect" page; Tako.app starts and opens Tako again.
- Quit Tako.app keeps its notification (§36.5); the page's line is the feedback relied on. (§38 removes Quit Tako.app: Dock Quit sends E57.)

### 37.6 Quit Tako in the rail

At the rail's foot (`Rail.tsx`), apart from the four views: a power icon, `title` and `aria-label` "Quit Tako", not a view (no `aria-pressed`). Only with a live server, never on fixtures.

1. Click: `POST /api/quit {}`. No confirm when nothing works (37.9 #5).
2. `409`: a small dialog with the error's text and the rows; "Quit anyway" sends `{"force": true}`, "Cancel" does nothing.
3. `202`: the page shows 37.5's line at once.

### 37.7 Build checklist

- **Find and fix the test that leaked `tako serve`** (37.1, last row; likely t/52-app.rakutest:403-414: no `LEAVE` kills the server when `app-stop` fails). Every test that starts a server kills it in a `LEAVE`. Kill the leftover pid 99418.
- Cross-site POSTs to E34 hide, `usage/refresh` and E57 (form and `text/plain`, foreign `Origin`) get 403; a test per route kind. Dev mode (Vite) still posts.
- `env -i open ~/Applications/Tako.app`, close the tab: the server ends within ~70 s with the log line; a reload instead: it stays.
- Chrome and Safari: a hidden Tako tab keeps E58 open for 15 min (Memory Saver, tab freezing); bfcache back and forth reopens it.
- Lid closed 5 min with a page open: the server lives, E58 reopens. With no page: still up 30 s after wake (missed checks do not burst).
- `EventSource` keeps retrying after "connection refused" for 10 min, or the page reopens it on recovery (37.5).

### 37.8 Out

- Bringing an open Tako tab to the front instead of a new tab on each `tako app open`.
- Telling the page who started the server (one wording serves both).
- A `BroadcastChannel` from the E58 holder to other tabs: they learn from their own E33 poll within 5 s.

### 37.9 Decided (maintainer, 2026-12-02: all bold defaults)

| # | Question | Options |
|---|---|---|
| 1 | How does the server know a page is open? (How many Tako tabs do you keep open?) | **a. One E58 stream per browser through `navigator.locks`**: one connection whatever the tabs; ~15 lines more in the page. b. One E58 per tab: simplest, fine with two tabs or fewer; three tabs on live runs starve every fetch. c. A heartbeat POST: flaps against 60 s in hidden tabs |
| 2 | Which server stops when idle? | **a. `tako serve --idle-stop 60`, passed by `tako app open`**: logic and tests in the server; a terminal server keeps Ctrl+C as its one control. b. Any server named in `serve.pid`: the server would read the launcher's file. c. Every `tako serve`: a terminal server would vanish under its user |
| 3 | A run paused at its budget, waiting for the reset: does it count as working? | **a. Yes**: Tako stays up until the run resumes (up to 5 h), as you'd expect from a run you started. b. No: it resumes only when Tako is next opened |
| 4 | Quit while Claude works? | **a. 409 naming the work; the UI asks "Quit anyway?", then `force`**: the stage resumes on the next start. b. Refuse: stop the runs first. c. Never ask |
| 5 | Confirm a quit when nothing works? | **a. No, as ⌘Q**: nothing is lost, one click restarts it. b. Always confirm |

## 38. Tako.app stays open while Tako runs: a Dock dot, Quit from the Dock, no Quit Tako.app

**Accepted 2026-12-02** (maintainer: all three defaults in 38.7) ([ADR-037](decisions/ADR-037-stay-open-applet.md)). Maintainer decision (2026-12-02): today's Tako.app is a launcher that exits, so the Dock never shows that Tako runs. Tako.app becomes a stay-open AppleScript applet generated at install (`osacompile -s`); no binary ships. Amends §36.2, §36.3, §36.5 and §37.5's last bullet; fits §37 (E57, E58, `--idle-stop`). No endpoint changes: the applet is a client of E13 and E57. Limits measured in [applet-constraints.md](notes/applet-constraints.md); what only a real install can show is in 38.6.

### 38.1 What changes, what stays

| §36 today | Now |
|---|---|
| A 3-line sh launcher that exits; `LSUIElement true` | An applet that stays open while its Tako runs: a normal Dock app, no `LSUIElement` |
| No sign while Tako starts | The icon bounces while Tako starts, then shows the dot |
| Quit Tako.app runs `tako app stop --notify` | Gone. Dock right-click → Quit (or ⌘Q) sends E57. `install` and `uninstall` delete an old `Quit Tako.app` (only when its id is `local.tako.quit`). `--notify` goes |

Kept: the recorded `PATH`, `LANG`, `LC_*` and Tako's variables, the port, `~/.tako/serve.log`, `~/.tako/serve.pid`, the "could not start" alert (the same sh fallback), the icon, the ownership check on `local.tako.app`, all start logic in `tako app open`. `tako app stop` stays for the terminal (SIGINT to `serve.pid`).

### 38.2 `tako app install`: compile, patch, sign

In this order (applet-constraints F1, F2):

1. Remove the old bundle (only `local.tako.app`). `osacompile` over an existing bundle ignores `-s` and keeps old edits.
2. Write the script of 38.4 (recorded values filled in) to a temp file; `osacompile -s -o ~/Applications/Tako.app`.
3. Delete `Contents/Resources/Assets.car` and the plist's `CFBundleIconName` (else the script icon wins); write `Tako.icns` over `Contents/Resources/applet.icns`; set `CFBundleIdentifier` `local.tako.app` (osacompile writes none) and `CFBundleName` `Tako`.
4. `codesign --force --sign - ~/Applications/Tako.app`, last. Step 3 breaks osacompile's ad-hoc seal, and with a broken seal macOS SIGTERMs the server when the applet quits. Load-bearing, like `LSUIElement` was: an install test checks `codesign -v`.

A running applet keeps its old copy until it quits.

### 38.3 `tako app open` tells the applet what it found

When its stdout is not a terminal, `tako app open` ends with one line on stdout. Alerts stay as in §36.4.

| Line | When | The applet |
|---|---|---|
| `owner <pid>` | `serve.pid` names a live `tako serve` and E13 answers: started now, or earlier by the applet or by `tako app open` in a terminal | Watches the pid (`kill -0`). Quit stops it through E57 |
| `opener` | E13 answers, but `serve.pid` names none: a `tako serve` typed in a terminal | Watches the port (E13 via `curl`). Quit closes only the applet (#1) |
| nothing | It failed and its alert said why | Quits |

`do shell script` waits until stdout and stderr close (F4): the server is started with `</dev/null >>serve.log 2>&1 &`, as `start-detached` does today. It runs with `PATH=/usr/bin:/bin:/usr/sbin:/sbin` and an empty `LANG`, so `openCmd` exports the recorded ones.

### 38.4 The generated applet

```applescript
-- Tako.app: generated by `tako app install` (api.md §38). Edits are lost on the next install.
property openCmd : "export PATH='/opt/homebrew/bin:/usr/bin:/bin'; export LANG='en_US.UTF-8'; raku -I'/Users/you/tako/lib' '/Users/you/tako/bin/tako' app open --port 8256 || /usr/bin/osascript -e 'display alert \"Tako could not start\" message \"Run tako app install in a terminal. Log: ~/.tako/serve.log\"'"
property base : "http://127.0.0.1:8256"
global probeCmd, servePid, misses, owner, leaving

on run
	openTako()
end run
on reopen -- a click while open: one more page, and a restart if Tako stopped meanwhile
	openTako()
end reopen

on openTako()
	set {misses, leaving} to {0, false}
	try -- a non-zero exit (its alert, if any, has shown): nothing, so the applet quits, no AppleScript error
		set found to do shell script openCmd
	on error
		set found to ""
	end try
	set owner to found starts with "owner "
	if owner then
		set servePid to word 2 of found
		set probeCmd to "kill -0 " & servePid
	else if found is "opener" then
		set probeCmd to "/usr/bin/curl -sf -m 2 -o /dev/null " & base & "/api/projects"
	else
		leave()
	end if
end openTako

on idle -- the server stopped (page Quit, idle stop, tako app stop, a crash): quit too
	try
		do shell script probeCmd
		set misses to 0
	on error
		set misses to misses + 1
		if owner or misses ≥ 2 then leave()
	end try
	return 5
end idle

on leave()
	set leaving to true
	quit
end leave

on quit -- Dock Quit, ⌘Q, logout and shutdown
	if owner and not leaving then
		set body to "{\"by\": \"dock\"}" -- the log says "Tako stopped from the Dock." (§37.4)
		repeat
			set answer to paragraphs of (do shell script "f=$(mktemp); /usr/bin/curl -s -m 5 -o \"$f\" -w '%{http_code}\\n' -X POST -H 'Content-Type: application/json' -d " & quoted form of body & " " & base & "/api/quit; /usr/bin/plutil -extract error raw -o - \"$f\" 2>/dev/null || echo 'Claude is working. Quit anyway?'; rm -f \"$f\"")
			if item 1 of answer is not "409" then exit repeat
			activate
			try
				display dialog (item 2 of answer) buttons {"Cancel", "Quit anyway"} default button "Cancel" cancel button "Cancel" with title "Tako" with icon caution giving up after 30
			on error number -128
				return -- Cancel: Tako and the applet stay
			end try
			set body to "{\"by\": \"dock\", \"force\": true}" -- "Quit anyway", or no answer in 30 s: a logout never hangs
		end repeat
		if item 1 of answer is not "202" then -- E57 unanswered (busy, 403, 500): SIGINT, the clean stop, only to a tako serve (a reused pid is never hit)
			do shell script "/bin/ps -o command= -p " & servePid & " | /usr/bin/grep -Eq 'tako[^[:space:]]*[[:space:]]+serve([^[:alnum:]_-]|$)' && /bin/kill -INT " & servePid & " || true"
		end if
		repeat 40 times -- up to 10 s for the clean stop (the SIGINT path, §37.3)
			try
				do shell script probeCmd
				delay 0.25
			on error
				exit repeat
			end try
		end repeat
	end if
	continue quit
end quit
```

`on quit` stops Tako itself: with a valid signature the server outlives the applet (F1), so quitting the applet alone would leave it running. `openCmd` is today's launcher line (`launcher-script`, sh-quoted, then AppleScript-escaped). `curl`, `plutil`, `mktemp` and `osascript` are absolute or in the minimal `PATH`. Every value in the script is recorded at install, so no secrets land in it (§36.3).

### 38.5 Edge cases

- **Tako already runs from a terminal:** a click gives `opener`. The dot means only "page opener". Dock Quit closes the applet; the terminal Tako runs on. Ctrl+C there: two missed checks, and the applet quits within 10 s.
- **The server was started by something else:** `tako app open` in a terminal writes `serve.pid`, so a later click is `owner` and Dock Quit stops that Tako. Stopped elsewhere (the rail's Quit, idle stop, `tako app stop`, a crash): the pid ends and the applet quits within 5 s.
- **Applet force-quit or crashed** while Tako runs: the server lives on (F1, measured). The next click finds it by `serve.pid`; idle stop still applies.
- **Mac restart or logout:** macOS asks the applet to quit, so E57 runs. Nothing works: Tako stops cleanly within 10 s. Claude works: "Quit anyway?" waits 30 s; Cancel cancels the logout; no answer forces the quit (the stage resumes on the next start; a chat turn in progress is lost, §37.4). After login, "Reopen windows" may relaunch Tako.app: it starts Tako and opens a page; with no page open, idle stop ends Tako after 1 min and the applet follows.
- **A click while Tako starts** (up to 30 s): the applet is busy in `do shell script`; the click waits, then opens one more page.

### 38.6 Build checklist

- Manual tests launch with `env -i open ~/Applications/Tako.app`, never plain `open` (§36.1).
- Measured 2026-12-02: the 38.4 script compiles with `osacompile -s` (`OSAAppletStayOpen true`, `Signature=adhoc`); `plutil -extract error raw` reads E57's JSON; the four handlers fire, Cancel and a bare `return` cancel a quit, a 5 s poll costs 4–9 ms, no permission prompt (applet-constraints F3–F6).
- Measured 2026-12-02 (raku-engineer, scratch applet with the 38.4 script, id `local.tako.probe`): `main.scpt` is unchanged and `codesign -v` passes after a run and a quit, so the globals are not written back; an opener quits 6 s after the server is gone, an owner 2 s after its pid ends; `quit app id` runs `on quit`.
- **First real install** (unverified so far): a Dock right-click → Quit reaches `on quit`; a logout with Claude working shows "Quit anyway?" and goes on after 30 s; after a restart, whether Tako.app relaunches; App Nap over hours; `osacompile` and `codesign` in `on quit` shows during a shutdown; `osacompile` and `codesign` raise no App Management prompt on a rewrite.
- t/52: the generated script and plist (id, no `LSUIElement`, `OSAAppletStayOpen`), the three stdout lines, an old Quit Tako.app removed by install and uninstall. `osacompile` runs only on macOS.

### 38.7 Decided (maintainer, 2026-12-02: all bold defaults)

| # | Question | Options |
|---|---|---|
| 1 | Dock Quit while Tako runs from a terminal | **a. Closes only the applet; the terminal Tako runs on**: the dot was only a page opener; Ctrl+C belongs to the terminal. b. Stops it too through E57, as the rail's Quit does. c. The applet quits right after opening the page: no dot for a terminal Tako, as today |
| 2 | Who sends E57 on Quit | **a. `curl` in the applet; `plutil` reads the 409's `error`**: no Raku start, the dot goes at once. b. A new `tako app quit` the applet runs: tested by prove6, ~0.5 s slower, one more command |
| 3 | How often the applet checks the server | **a. Every 5 s**: the dot lingers at most 5 s (10 s for a terminal Tako). b. Every 1 s: a quicker dot, five times the `kill -0` and `curl` calls |

## 39. Text snippets: a Snippets view, `#` in the message boxes, Claude Code commands beside them

**Accepted 2026-12-02** (maintainer approved the feature and answered the three questions of [snippets-constraints.md](notes/snippets-constraints.md)) ([ADR-038](decisions/ADR-038-text-snippets.md)). Reusable texts inserted instead of retyped. Seven endpoints, E59 to E65; no event, no language item, no store but the snippet files. Inserted text is logged as typed text, in `human-answered` or `block-continued` (`message`), so no run depends on a snippet file.

### 39.1 Files

| Scope | Folder | Tag |
|---|---|---|
| `mine` | `~/.tako/snippets/` | mine |
| `project` | `<project main folder>/.tako/snippets/`, committed (`.tako/.gitignore` keeps ignoring only `runs/`, `tmp/`) | project |

- **One `<name>.md` per snippet**, flat. The first line is the title (a leading `# ` dropped); the text is the rest, leading blank lines and trailing newlines dropped. A one-line file is title and text at once. Tako writes `# <title>`, a blank line, the text, a newline.
- **Project snippets: main folder only**, the path E13 gives; never a run's worktree (frozen at run start; a write there lands in the run's diff). Tako never commits them; they show in Changes (§29) like any file.
- **Name** = the file name without `.md`, checked by Server.rakumod:2475's rule (`^[a-zA-Z0-9._-]+$`, no leading dot), moved into one shared sub. Names differing only in case are one name (APFS). From a title: NFKD, marks dropped, lower-case, each run of other characters → `-`, `-` and `.` trimmed at the ends, cut to 60. Nothing left: `400`.
- **Skipped** (listed in `skipped`): a bad name, over 64 KB, not UTF-8; in `project`, a link that resolves outside the main folder (a committed link must not show a file from elsewhere). Dot-files, other extensions and folders are ignored silently.
- **Writes** under the server lock: the case-free name check, then a temp file in the same folder and a rename (`rename` overwrites without asking). A personal snippet that is a link is written through it (the link stays, so dotfiles keep it); a project write when `.tako/snippets` resolves outside the main folder: `409`. The first write makes the folder; in a project through Runner.rakumod:167-185's `.tako/` setup, so `.gitignore` exists.
- **Cap:** 64 KB (65,536 bytes) per file, title included; more: `413`.

### 39.2 Endpoints E59 to E64

| # | Method and path | Does |
|---|---|---|
| E59 | `GET /api/snippets?project=&q=` | Personal snippets and, with `project`, that project's; `q` searches |
| E60 | `GET /api/snippets/{scope}/{name}?project=` | One snippet, fresh, with its `version` |
| E61 | `POST /api/snippets/{scope}` | Create from `title` and `text`; Tako makes the name |
| E62 | `POST /api/snippets/{scope}/{name}` | Replace the text if `version` still matches |
| E63 | `POST /api/snippets/{scope}/{name}/rename` | A new title, and the name made from it |
| E64 | `POST /api/snippets/{scope}/{name}/delete` | Delete the file |

`scope` is `mine` or `project`. `project` (an E13 id; in the body for POSTs) is required with `project`, ignored with `mine`. No path crosses the API. Errors: `400` bad scope, title or text, or no `project`; `404` unknown project or snippet; `409` name taken or `version` stale; `413` over 64 KB. A snippet is `scope`, `name`, `title`, `text`, `version` (`sha256:` of the file, as E27).

**E59.** No `q`: all, by title (case-free), `project` first on a tie. With `q`: every word of `q` occurs in the title or the text, case-free; title starts with it first, then title contains it, then text only. `text` is whole: a drag needs it at once (39.4). `folders` feeds the empty state.

```
GET /api/snippets?project=-Users-you-dev-Tako&q=agents
200 {"snippets": [{"scope": "project", "name": "leverage-our-agents", "title": "Leverage our agents",
                   "text": "Use the agents in .claude/agents for this; …", "version": "sha256:1c9e…"},
                  {"scope": "mine", "name": "leverage-our-agents", …}],
     "folders": {"mine": "~/.tako/snippets", "project": "/Users/you/dev/Tako/.tako/snippets"},
     "skipped": [{"scope": "mine", "file": "My notes.md", "why": "File names take letters, digits, . _ - only."}]}
```

```
GET /api/snippets/mine/feedback-flow                                                         (E60)
200 {"scope": "mine", "name": "feedback-flow", "title": "Feedback flow", "text": "…", "version": "sha256:7a01…"}
POST /api/snippets/project  {"project": "-Users-you-dev-Tako", "title": "We have 3 repos",
                             "text": "Check shop-web, shop-api and shop-infra."}                (E61)
201 {"scope": "project", "name": "we-have-3-repos", "title": "We have 3 repos", "text": "…", "version": "sha256:02bd…"}
POST /api/snippets/mine/feedback-flow  {"text": "The feedback flow: …", "version": "sha256:7a01…"}   (E62)
200 {…, "version": "sha256:e4f2…"}
409 {"error": "Feedback flow changed on disk since you opened it.", "snippet": {…}}
POST /api/snippets/mine/feedback-flow/rename  {"title": "How feedback works"}                 (E63)
200 {"scope": "mine", "name": "how-feedback-works", "title": "How feedback works", …}
POST /api/snippets/mine/how-feedback-works/delete  {}                                         (E64)
200 {"deleted": "how-feedback-works"}
```

- **E61:** `409` when the made name exists in that scope, in any case.
- **E62:** the title stays. A stale `version` (changed on disk, say in an editor) gets `409` with the current snippet.
- **E63:** rewrites the first line, then renames the file (`:createonly`). The same name made again (only case or punctuation changed): only the line.
- **E64:** no undo; a committed project snippet stays in git history.

### 39.3 E65 `GET /api/commands?project=&run=`: what a chat there can run

Read-only. The tree is the run's (its worktree, else the main folder) when `run` is given, because Claude runs there; else the main folder. Only what loads under Tako's `--setting-sources project,local` (ADR-006) is listed:

| Read from | Kind | Inserted as | Listed |
|---|---|---|---|
| `<tree>/.claude/commands/**/*.md` | command | `/<file name>`; in a subfolder `/<folder>:<file name>` (`sub/deep.md` → `/sub:deep`, runner.md V28) | Always |
| `<tree>/.claude/skills/<dir>/SKILL.md` | skill | `/<name:>` from front matter, else `/<dir>` | Unless `user-invocable: false` |
| `~/.claude/skills/<dir>/SKILL.md` | skill | `/tako-user:<name>` (Tako's plugin, runner.md V6) | When `user_skills` is true: the run's `run-started` framework, else the project's (E23) |
| `~/.claude/commands/*.md` | command | — | Never: they do not load under `project,local` (runner.md V28, probed 2026-12-02) |

Project rows read nothing that resolves outside the tree (a committed link is left out), and a linked folder under `commands/` is not entered (a loop). A row: `name`, `kind`, `scope`, `description` (front matter `description:`, else the first non-empty body line; cut to 120), `hint` (`argument-hint:`, else `null`). By name; the same name in both scopes shows twice. Plugin commands and built-ins (`/compact`) are out.

```
GET /api/commands?project=-Users-you-dev-Tako&run=2026-11-27-solo-add-the-discount-field
200 {"commands": [{"name": "/review", "kind": "command", "scope": "project", "description": "Review the diff against main", "hint": "[path]"},
                  {"name": "/tako-user:walkthrough", "kind": "skill", "scope": "mine", "description": "Tour of a finished change", "hint": null}]}
```

### 39.4 The Snippets view

A fifth rail item, **Snippets**, after Sessions (Rail.tsx, `VIEWS` in workspace.ts). Its side column:

- **Head:** "Snippets" · a search field (E59 `q`, 150 ms after typing) · **New snippet**.
- **Project:** the active tab's; New run's chosen one while New run shows. None: personal only, and "Open a run or a pipeline to see its project's snippets."
- **Rows:** title, a `mine` or `project` tag, the text's first line muted. Hover or focus: Edit, Rename (NameEdit.tsx), Delete ("Delete <title>? This cannot be undone.").
- **Click** inserts the text at the cursor of the last 39.5 box used, and focuses it. None open: "Click in a message box first, or drag the snippet."
- **Drag** sets `text/plain` (the text) and `application/x-tako-snippet` (`{scope, name}`). The browser drops the text at the pointer, in any box, builder included; no attachment (no `Files`, AttachedFiles.tsx:97-108).
- **New snippet, Edit:** a form in place of the list: Title (new only), Text, Scope (new only; **Mine** by default, or Project · <name>), Save, Cancel. A `409` shows under it in the server's words.
- **Refresh:** E59 on opening the view, on window focus, after each POST.
- **Empty** (no snippets, no `q`): "No snippets yet. Select text in a chat and choose **Save as snippet**, use **New snippet**, or put a `.md` file in `~/.tako/snippets/` or `<project>/.tako/snippets/`. Its first line is the title." (paths from `folders`). A `q` with none: "No snippet has "<q>"." `skipped`: one muted line per file, "Skipped My notes.md: <why>".

**Save as snippet.** Text selected inside one chat message shows a small **Save as snippet** button by the selection. It opens the form as a dialog: Text = the selection, Title = its first line cut to 60.

### 39.5 `#` and `/` in a message box

One hook, `useSnippetPicker`, on three boxes: the chat message (ChatView.tsx:725), New run's Task and More information (NewRunPanel.tsx:531, :560). Not the builder (TaskBox; in CodeMirror `#` starts a comment, takoEditor.ts:42).

- **Opens** when the text before the cursor ends in `#` + a letter (`\p{L}`), that `#` starting the box or following white space. `# `, `#1`, `C#` stay plain.
- **Query:** the characters after `#` up to the cursor; a space closes the picker. Sent as E59 `q`.
- **Picker:** a listbox above or below the box, whichever side has more room, its height capped to fit; it opens only when a row matches (no "no match" line). The textarea keeps its textbox role with `aria-autocomplete="list"`, `aria-controls` and `aria-activedescendant`. **Snippets** (title, tag, first line; at most 8), then, in the chat box only and under its own heading, **Claude Code commands** (`/name` in monospace, description, kind, tag; E65 filtered by the query on the name; at most 5).
- **Keys:** ↑ ↓ move; Enter or Tab inserts (Enter never sends while open); Escape closes and keeps `#query`. A click inserts.
- **A snippet** replaces `#query`; the cursor goes after its text. **A command** removes `#query` and puts `/name ` at the start of the message, replacing a `/word` already there; the cursor goes after it. Both stay editable until Send.
- **`/` at the start of the chat box** opens the same picker with commands only (`/` alone lists them all; `/re` filters). Enter or Tab puts `/name ` in place, so arguments can follow; the next Enter sends, as in Claude Code. A `/` later in the message, `/Users/…` or `/` in New run opens nothing.
- **A click on a snippet** inserts at the cursor of the last box used; when none was used yet, into the open chat's box, else New run's Task.
- Commands only in the chat box: a New run Task becomes part of a stage's prompt, where a leading `/name` is not a command.

### 39.6 Fixtures

`web/fixtures/snippets/`: `list.json` (E59 for `-Users-you-dev-Tako`: three project and three personal snippets, `leverage-our-agents` in both, one `skipped`), `empty.json` (E59 with none), `commands.json` (E65: two project commands, one with `hint`, one project skill, one `tako-user:` skill). The fixture server answers E59 (same search rule) and E60 to E64 in memory, E65 from `commands.json`. No `events.jsonl`.

### 39.7 Build checklist

Both sides build against 39.2's examples and 39.6's fixtures, in parallel.

**raku-engineer**
- **Probe first** (a runner.md V row, haiku): a chat's init line `slash_commands` with a project command in a subfolder, a project skill, `~/.claude/commands/x.md`, a personal skill with `user_skills` on. It settles 39.3's subfolder names and the `~/.claude/commands` row. **Done 2026-12-02 (runner.md V28):** subfolder `sub/deep.md` is `sub:deep`; `~/.claude/commands` does not load; `user-invocable: false` is not offered.
- `Tako::Snippets`: folders by scope (main folder from the project list, never a worktree), parse, name from title, the shared name check, the cap, writes under the lock.
- E59 to E65 routes; POSTs take `json-body` and the §37.4 `Origin` check.
- Tests: a name differing only in case is `409`; `..`, `.x`, `a%2Fb` are `400` or `404` and touch nothing; 64 KB + 1 is `413`; a stale `version` is `409`; a run with a worktree: E61 `project` writes only in the main folder; no `events.jsonl` changes; E65 honours `user-invocable: false` and `user_skills`.

**react-engineer**
- `contract.ts` types, `data.ts` calls, `fixtureSnippets.ts`, 39.6's fixtures.
- `snippets.ts` (pure), table-tested: `#a` opens; `# `, `#1`, `C#`, `x#a` do not; Escape keeps `#query`; Enter inserts, never sends, while open; a command replaces a leading `/word`.
- The rail item and the Snippets view (39.4); `useSnippetPicker` on the three boxes (39.5); Save as snippet.
- A drag sets both types and adds no attachment (jsdom). **Manual, Chromium and Safari:** a drop on the chat box fires `onChange` and the text is sent. If not: an `onDrop` for the custom type inserts at the cursor.

### 39.8 Decided

- **Maintainer, 2026-12-02:** storage as 39.1; the same name in both scopes shows twice, tagged; `#` in the chat and New run boxes, not the builder; commands and skills in the picker as `/name`, apart from snippets; no placeholders in v1.
- **Architect, 2026-12-02 (veto here):** commands only in the chat box; new snippets default to Mine; the view follows the active tab's project; `~/.claude/commands` listed only if they load; editing in the side column, no snippet tab kind.

### 39.9 Out

Placeholders; snippet subfolders; `#` in the builder; plugin commands and built-ins in the picker; sharing a snippet across projects (copy the file); undo for Delete.

## 40. Rules: the co-author line and a commit guard, and a panel of what is in force

**Accepted 2026-12-02** (the maintainer decided the switches, the hook, the defaults and the per-project file, after [rules-constraints.md](notes/rules-constraints.md), measured on 2.1.332) ([ADR-039](decisions/ADR-039-rules.md)). Claude adds "Co-Authored-By: Claude …" because Claude Code's own prompt says so, and commits without showing the message. Two switches go into Tako's `--settings` on every process. A Rules panel lists every rule a run or chat is under, **Enforced** first, then **Advice only**. Two endpoints, E66 and E67. `run-started` gains `rules`. No new event, no language item.

### 40.1 The switches

| Switch | Default | Added to Tako's one `--settings` JSON | Given to |
|---|---|---|---|
| `no_coauthor` | on | `"attribution": {"commit": "", "pr": ""}` | Every stage and chat, and E53's draft call |
| `commit_guard` | on | Tako's PreToolUse hook on `Bash` (40.2) and `"disableAllHooks": false` | Every stage and chat |

- **Where they are set:** `<main folder>/.tako/rules.json` (the project's, committed; never a worktree, as §39.1), then `~/.tako/rules.json` (personal), then the default. Both files hold `{"no_coauthor": bool, "commit_guard": bool}`; a key may be missing. A file that does not parse is ignored, and E66 names it in `problem`. Only E67 writes them (temporary file, then rename, under the server lock). A write never replaces a file it cannot read: E67, E69's save and E70 answer `409` "<path> is not valid JSON; fix or delete it first." (§41).
- **Why Tako passes them:** every process runs with `--setting-sources project,local` (ADR-006), so an `attribution` in `~/.claude/settings.json` never applies in Tako.
- **`attribution` removes an instruction; it blocks nothing.** By default Claude Code puts the line in its Bash tool prompt and in a reminder (measured). Tako's `--settings` beats a project `.claude/settings.json` that sets its own line (measured). `includeCoAuthoredBy` is a deprecated fallback; Tako does not use it.
- **`disableAllHooks: false`** is always set: the `InstructionsLoaded` hook needs it (40.3), and a local `true` silently turned the guard off (measured). It also turns back on project hooks a local setting switched off; E66 shows that row as overridden.
- **The merge:** `permissions` and `hooks` are merged list by list with V14's `allow` rule and the project's values; no key overwrites another. Today's merge is shallow (Claude.rakumod:244, :637): fix it first.
- **Tako's own commits** carry no co-author line: the end and merge commits use `commit-tree` (Worktree.rakumod:329, :420), E49 commits the user's text.

### 40.2 The commit guard hook

One script shipped with Tako, `resources/hooks/tako-hook` (perl, which macOS has and the Git panel already uses). Tako runs it as `perl '<absolute path>' <mode>`, never the bare path: an installed copy can lose its exec bit or shebang, and the guard would then switch off without a word (raku-engineer, 2026-12-02):

```json
"hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "perl '/…/resources/hooks/tako-hook' commit-guard"}]}]}
```

- **Reads** the hook input on stdin and looks at `tool_input.command`.
- **Asks** when the text runs git with one of `commit`, `merge`, `pull`, `cherry-pick`, `revert`, `rebase`, `am`. These make or rewrite commits on a branch. Git may appear by path (`/usr/bin/git`), after `env` or `X=y`, with `-C dir` or `-c k=v` before the subcommand, after `&&`, `;` or `|`, or inside a `bash -c` or `sh -c` string. `commit-tree`, `stash` and `tag` are left alone: they move no branch.
- **The answer:** `{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "ask", "permissionDecisionReason": "Tako asks before every commit."}}`. Input it cannot read (not JSON, no `tool_input.command`) asks too: the guard never fails open. Anything else: exit 0, no output, so Claude Code's own rules decide.
- **In a chat** the ask arrives as the existing `tool` wait (§10.1) with the whole command, a heredoc message included; `-F <file>` shows only the path. An `always` answer is the exact command (§10.1), so it never covers the next commit.
- **In a stage** (`--permission-prompts none`) the ask is refused at once and the turn goes on (measured). The stage ends with a refused permission, as today without an allow rule (R3). Tako's end commit on `base` replaces a stage's commits anyway (runner.md §12).
- **Not seen:** the guard reads the command text, not what a program does. A commit inside a script file (`sh ./c.sh`), `make` or `python x.py` goes through. The guard is not a sandbox.
- **Over-cautious, known:** it asks on the words anywhere in the text, quotes included (`grep "git merge" notes.md`). In a chat that is one extra card; in a stage, a refusal.
- **Off:** no hook. Commits still ask unless a project rule allows git (rules-constraints finding 2); E66 says which.
- **perl missing:** the hook cannot run. At start Tako checks that perl is on PATH; if not, `rules` records `"perl": false` and E66's guard row reads "Tako cannot check commits", caveat "perl was not found, so the check cannot run", labelled advice, never enforced.

### 40.3 What loaded: the `InstructionsLoaded` hook

Every process of a run, whatever the switches, also gets:

```json
"InstructionsLoaded": [{"hooks": [{"type": "command", "command": "perl '/…/resources/hooks/tako-hook' instructions /Users/you/dev/shop/.tako/runs/<id>/instructions.jsonl"}]}]
```

The script appends one line per file Claude Code loads: `{"time", "session", "file_path", "memory_type", "load_reason"}`, taken from the hook input. The file sits in the run folder in the main tree, also for a worktree run. It is a process output, like a stream file: the API reads it, the run's state never depends on it. Sessions map to blocks through `block-started`. Nested files that load later arrive when they load. Why not scan: Claude Code skips some files a scan would list (measured), and `init` names none.

### 40.4 Frozen in `run-started`

At start (E11, E4, `tako run`), before `run-started`, Tako resolves the switches and reads the settings for the tree the run will work in. For a worktree run that is the main folder's files, which the worktree copies.

```json
"rules": {"no_coauthor": {"on": true, "from": "project"}, "commit_guard": {"on": true, "from": "default"},
  "files": {".claude/settings.json": "sha256:41c0…", ".claude/settings.local.json": "sha256:9e7a…",
            ".claude/agents/backend-engineer.md": "sha256:5f1e…"},
  "read": [
    {"force": "enforced", "kind": "permission", "effect": "deny", "text": "Bash(git push --force:*)", "where": null, "source": ".claude/settings.json"},
    {"force": "enforced", "kind": "permission", "effect": "allow", "text": "Bash(git:*)", "where": null, "source": ".claude/settings.local.json"},
    {"force": "enforced", "kind": "hook", "text": "PreToolUse Bash: ./scripts/guard.sh", "where": null, "source": ".claude/settings.json"},
    {"force": "enforced", "kind": "setting", "text": "attribution.commit: \"Co-Authored-By: Bot <bot@x>\"", "where": null, "source": ".claude/settings.json", "overridden_by": "Tako"},
    {"force": "enforced", "kind": "tools", "text": "Only Read, Grep, Edit, Bash", "where": ["fix"], "source": ".claude/agents/backend-engineer.md"},
    {"force": "advice", "kind": "agent", "text": "Agent backend-engineer", "where": ["fix"], "source": ".claude/agents/backend-engineer.md"}],
  "cut": false}
```

| Read from (Claude Code's `project,local` sources only) | Rows |
|---|---|
| `<tree>/.claude/settings.json`; `<main folder>/.claude/settings.local.json` (read from the main root, runner.md §12); the managed settings file if present (`/Library/Application Support/ClaudeCode/managed-settings.json`) | `permission` (`deny`, `ask`, `allow`) and `hook` (event, matcher, command cut to 300 characters): enforced. `setting` for each key Tako's `--settings` overrides (`attribution`, `disableAllHooks`), with `overridden_by: "Tako"` |
| The run's agents (performers in the frozen graph) | `tools` (their `tools:`) and R2's `--disallowedTools` for a `parallel`: enforced. `agent` (the prompt): advice |
| The log, at E66 time (not frozen): `run-started.parameters` and a chat's first `block-started.message` | `boundary`: each line of a closed `<boundaries>` section, advice (40.5) |

- `from`: `project`, `mine` or `default`, the file the value came from.
- `files`: the SHA-256 of each file read, by `source`; E66 marks a row `changed` from it. File bytes never go in the log.
- At most 200 rows, then `"cut": true`.
- `"perl": false` only when perl was not on PATH at start: the guard could not run (40.2). Absent: found.
- **Every process of the run uses the frozen switches**, never the live files: each stage, retry, `afresh`, `--resume`, E16 and recovery, as with the framework (§12.3). The `read` rows are a record; Claude Code reads the files itself.
- **Absent `rules`:** the run started before §40, or was imported. It runs without the switches or hooks, exactly as before.

### 40.5 E66 `GET /api/rules?project=&run=`: what is in force

Without `run`: the switches a new run in `project` would get now, and the configured rows of its main folder; no `instructions` rows (they exist only once Claude runs). Without `project` too: the personal switches only. With `run`: that run's frozen `rules`, rows from its own record, and the rows of `instructions.jsonl`. `404` unknown project or run.

```
GET /api/rules?project=-Users-you-dev-shop&run=2026-12-02-solo-fix-the-login
200 {"switches": {"no_coauthor": {"on": true, "from": "project"}, "commit_guard": {"on": true, "from": "default"}},
     "frozen": true, "stage_count": 1,
     "rules": [
       {"force": "enforced", "kind": "switch", "name": "commit_guard", "text": "Each commit or merge waits for your OK", "caveat": "A script that commits is not caught", "detail": "Tako's hook on git commit, merge, pull, cherry-pick, revert, rebase, am", "where": null, "source": "Tako", "changed": null},
       {"force": "enforced", "kind": "mode", "text": "Claude asks you before it edits a file or runs a command", "caveat": "Reading files, and commands your project allows, go ahead without asking", "detail": "Permission mode: manual", "where": ["work"], "source": "Tako", "changed": null},
       {"force": "enforced", "kind": "permission", "effect": "allow", "text": "Claude can run `git …` without asking", "caveat": "Commits still wait for your OK (Tako's commit check)", "detail": "allow Bash(git:*)", "where": null, "source": ".claude/settings.local.json", "changed": false},
       {"force": "enforced", "kind": "hook", "text": "A script checks before Claude runs a command", "caveat": "It can block the command", "detail": "PreToolUse Bash: ./scripts/guard.sh", "where": null, "source": ".claude/settings.json", "changed": true},
       {"force": "enforced", "kind": "setting", "text": "Your project's co-author line for commits is not used", "caveat": "Tako's co-author switch replaces it", "detail": "attribution.commit: \"Co-Authored-By: Bot <bot@x>\"", "where": null, "source": ".claude/settings.json", "changed": false},
       {"force": "advice", "kind": "switch", "name": "no_coauthor", "text": "Claude is no longer told to add itself as co-author", "caveat": "Nothing blocks the line: Claude could still write it", "detail": "attribution: {\"commit\": \"\", \"pr\": \"\"}", "where": null, "source": ".tako/rules.json", "changed": null},
       {"force": "advice", "kind": "instructions", "text": "Claude read the instructions in CLAUDE.md", "caveat": null, "detail": null, "where": ["work"], "source": "/Users/you/dev/shop/CLAUDE.md", "changed": null},
       {"force": "advice", "kind": "boundary", "text": "Never push to main", "caveat": null, "detail": null, "where": ["work"], "source": "Task text", "changed": null},
       {"force": "advice", "kind": "framework", "text": "Claude also gets the instructions of your framework \"full\"", "caveat": null, "detail": "Appended to Claude's system prompt", "where": null, "source": "~/.claude/CLAUDE.md", "changed": null}],
     "not_in_force": ["~/.claude/settings.json: Tako runs with project and local settings only."],
     "cut": false, "problem": null}
```

- **A row:** `force` (`enforced`, `advice`, or `off`: a switch that is off or cannot run; never counted as Enforced, shown under "Not in force"), `kind`, `text` (one line in plain words, made by the server: what it means for you), `caveat` (one line or `null`: the limit), `detail` (the exact setting, shown muted, or `null`), `where` (block ids, or `null` for all; always the full list), `source` (a path in the tree, `~/…` under HOME, an absolute path elsewhere, or `Tako`; a switch's is `.tako/rules.json`, `~/.tako/rules.json` or `Tako`), `changed` (`true` when the file's hash differs now; `null` without a hash or without `run`). A switch row adds `name`.
- **Order:** enforced first (switch `commit_guard`, mode, permission `deny` `ask` `allow`, hook, setting, tools), then advice (switch `no_coauthor`, instructions in load order, agent, boundary, framework), then `off` (the switches that are off). A switch row opens its group.
- **The switch lines:** `commit_guard` on is enforced; off, or on without perl (40.2), it is `force: "off"`. `no_coauthor` on is `advice`, off is `off`. Their words lead with the effect: the table below. The commit check's words depend on the run: a **chat** (every stage interactive, or AI-conducted), a **pipeline** (no interactive stage), or both (a mix, or no `run`).
- **Overrides:** a project setting Tako's `--settings` replaces is a `setting` row (`attribution`, `disableAllHooks: true`); its words say it is not used (table below).
- **Rows from the run's record:** `mode` per block, grouped by mode (a stage: `acceptEdits` with prompts off; a chat: its current mode from the fold); `framework` from `run-started`'s `framework` (§12.3); `instructions` from `instructions.jsonl` (`where`: the blocks of the sessions that loaded it; one row per file); `boundary` (below).
- **`boundary` rows** (decided by the maintainer 2026-12-02): a prompt made by /build-prompt carries a `<boundaries>…</boundaries>` section. When a run's task text (`run-started.parameters`: New run's Task and More information) or a chat's first message (its first `block-started.message`) holds one, E66 adds one row per line of it: `force: "advice"`, `kind: "boundary"`, `text` the line trimmed with a markdown bullet or number dropped, cut to 200 characters; `where` the blocks it was handed to (the stages whose `block-started.inputs` name that parameter, or the chat), `null` when none yet; `source` `"Task text"` or `"First message"`; `caveat` and `changed` `null`. A line in both is one row with both places. At most 40 rows. An unclosed tag gives none; angle brackets inside the text are kept. Read from `events.jsonl` only, never frozen: no new event.
- **`not_in_force`:** `~/.claude/settings.json` always; `~/.claude/CLAUDE.md` when the framework excludes it.
- **`frozen`:** `false` without `run`, and for a run without `rules` (then only the record rows show, and the panel says so).
- **Neither `project` nor `run`:** `200`; `switches` resolve personal, then default (no project level); `rules` holds only the two switch rows. The switch toggles read only `switches` from it.
- **`stage_count`:** the number of stages in the run's frozen graph (an AI-conducted run counts 1). `null` without `run`. See "Where" below.

#### Plain words

Each row says what it means for you: what Claude can or cannot do. The setting's name goes to `detail`. Enforced and Advice only, and every limit, stay exactly as before.

- **Made at read time.** `run-started.rules.read[].text` keeps the technical form: no log change. E66 makes `text` and `caveat` from it and puts it in `detail`. Old runs get plain words too. Server checks (`allows-git`, `changed`) read the technical form, never `text`.
- **Code in backticks** (`git …`, `prod/**`) is the user's own value; the UI shows it as code.
- **Switch `sandbox` and `must` rows:** §41.7.
- **Fixtures** (40.8, 41.9) take the new words, `detail` and `stage_count`.

| Kind · case | Today: `text` · `caveat` | New `text` | New `caveat` | `detail` |
|---|---|---|---|---|
| switch `commit_guard` on, a chat | "Commits ask first: yes" · "It sees the command, not what a script runs" | Each commit or merge waits for your OK | A script that commits is not caught | Tako's hook on git commit, merge, pull, cherry-pick, revert, rebase, am |
| switch `commit_guard` on, a pipeline | as above | Stages cannot commit or merge | A script that commits is not caught | as above |
| switch `commit_guard` on, both (a mix, or no `run`) | as above | Each commit or merge waits for your OK | In stages it is refused: no one is there to answer. A script that commits is not caught | as above |
| switch `commit_guard` off (`force: "off"`) | "Commits ask first: no" · "Commits still ask unless a rule allows git" | Commits get no extra check from Tako | They still wait for your OK, as any command does, unless a project rule allows git | commit_guard off |
| switch `commit_guard` off, a pipeline (`off`) | as above | Commits get no extra check from Tako | In stages they are refused unless a rule allows git | commit_guard off |
| switch `commit_guard` off, a rule allows git (`off`) | "Commits ask first: no" · "`.claude/settings.local.json` allows `Bash(git:*)`: commits go through" | Claude commits without asking | `<source>` allows git | commit_guard off; allow `<rule>` |
| switch `commit_guard` on, no perl (`off`) | "Commits ask first: no" · "perl not found: the guard cannot run" | as off: Commits get no extra check from Tako, or Claude commits without asking | perl was not found, so Tako's check cannot run. Then the off caveat | commit_guard on; perl missing (; allow `<rule>`) |
| switch `no_coauthor` on | "Co-author line: removed" · "Removed from Claude's instructions; Claude could still write one" | Claude is no longer told to add itself as co-author | Nothing blocks the line: Claude could still write it | `attribution: {"commit": "", "pr": ""}` |
| switch `no_coauthor` off (`off`) | "Co-author line: Claude adds it" · — | Claude adds itself as co-author to commits | — | Claude Code's default |
| mode, a stage | "Permission mode: acceptEdits, nobody answers prompts" · — | Stages edit files without asking | Anything that needs your OK is refused: no one is there to answer | Permission mode: acceptEdits, prompts off |
| mode, chat `manual` | "Permission mode: manual" · — | Claude asks you before it edits a file or runs a command | Reading files, and commands your project allows, go ahead without asking | Permission mode: manual |
| mode, chat `acceptEdits` | "Permission mode: acceptEdits" · — | Claude edits files without asking | Commands still ask you first, unless a rule allows them | Permission mode: acceptEdits |
| mode, chat `plan` | "Permission mode: plan" · — | Claude only reads and plans: it does not edit your code | Once you approve the plan, it asks as in manual | Permission mode: plan |
| permission `deny` `Bash(git push --force:*)` | "Bash(git push --force:*)" · — | Claude cannot run `git push --force …` | A script that runs it is not caught | deny Bash(git push --force:*) |
| permission `ask` `Bash(npm publish:*)` | "Bash(npm publish:*)" · — | Claude asks you before running `npm publish …` | In stages it is refused: no one is there to answer | ask Bash(npm publish:*) |
| permission `allow` `Bash(git:*)`, guard on | "Bash(git:*)" · "Tako's hook still asks before a commit" | Claude can run `git …` without asking | Commits still wait for your OK (Tako's commit check); in a pipeline: Stages still cannot commit or merge (Tako's commit check) | allow Bash(git:*) |
| permission `deny` `Edit(prod/**)` | "Edit(prod/**)" · — | Claude cannot edit `prod/**` | Sandbox off: a program Claude starts can still write there. On: — | deny Edit(prod/**) |
| permission `deny` `Read(.env)` | "Read(.env)" · — | Claude cannot read `.env` | Sandbox off: a program Claude starts can still read it. On: — | deny Read(.env) |
| permission `deny` `WebFetch(domain:x.com)` | "WebFetch(domain:x.com)" · — | Claude cannot fetch pages from `x.com` | A command (curl, a script) can still reach it | deny WebFetch(domain:x.com) |
| permission `allow` `mcp__github__create_issue` | "mcp__github__create_issue" · — | Claude can use `create_issue` (MCP server `github`) without asking | — | allow mcp__github__create_issue |
| hook `PreToolUse Bash` | "PreToolUse Bash: ./scripts/guard.sh" · — | A script checks before Claude runs a command | It can block the command | PreToolUse Bash: ./scripts/guard.sh |
| hook `PostToolUse Edit` | "PostToolUse Edit: ./fmt.sh" · — | A script runs after Claude edits a file | It runs after: it cannot undo the edit | PostToolUse Edit: ./fmt.sh |
| setting `attribution.commit` (`.pr`) | "attribution.commit: \"Co-Authored-By: Bot <bot@x>\"" · "Overridden by Tako: no co-author line" | Your project's co-author line for commits (pull requests) is not used | Tako's co-author switch replaces it | attribution.commit: "…" |
| setting `disableAllHooks` | "disableAllHooks: true" · "Overridden by Tako: hooks stay on" | Your setting that turns hooks off is not used | Tako keeps hooks on: its checks and your project's hooks run | disableAllHooks: true |
| tools, an agent's `tools:` | "Only Read, Grep, Edit, Bash" · — | Claude can only read files, search, edit files and run commands | — | tools: Read, Grep, Edit, Bash |
| tools, R2 in `parallel` | "No Edit, Write, NotebookEdit: inside parallel" · — | Parallel stages cannot use Claude's file-editing tools | A command they run can still write files | --disallowedTools Edit,Write,NotebookEdit |
| instructions | "CLAUDE.md" · — | Claude read the instructions in `CLAUDE.md` (the short path) | — | — (`source` has the full path) |
| agent | "Agent backend-engineer" · — | Claude works as the agent `backend-engineer` | — | — |
| framework | "Framework full: appended prompt" · — | Claude also gets the instructions of your framework "full" | — | Appended to Claude's system prompt |
| boundary | the line · — | the line, unchanged | — | — |
| boundary, made a must | the line · "Made a must" | the line, unchanged | Made a must: see Enforced | — |

**Permission rows, the general form.** `deny`: "Claude cannot <do>". `ask`: "Claude asks you before <doing>", caveat "In stages it is refused: no one is there to answer". `allow`: "Claude can <do> without asking".

| Rule | <do> |
|---|---|
| `Bash(P:*)`, `Bash(P *)` | run `P …` |
| `Bash(C)` | run `C` |
| `Bash`, `Bash(*)` | run any command |
| `Edit(G)`, `Write(G)` | edit `G` |
| `Edit`, `Write` | edit any file |
| `Read(G)` / `Read` | read `G` / read any file |
| `WebFetch(domain:H)` / `WebFetch` | fetch pages from `H` / fetch web pages |
| `WebSearch` | search the web |
| `mcp__S__T` / `mcp__S` | use `T` (MCP server `S`) / use the tools of MCP server `S` |
| any other `T(x)` / `T` | use `T` for `x` / use `T` |

- **Permission caveats:** a Bash `deny` or `ask`: "A script that runs it is not caught" (after the stage sentence for `ask`). An `Edit`/`Read` `deny`: the program limit, `null` with the sandbox on. A `WebFetch` `deny`: "A command (curl, a script) can still reach it", sandbox on or off (not measured with the sandbox). An `allow` that lets git through, guard on: "Commits still wait for your OK (Tako's commit check)", in a pipeline "Stages still cannot commit or merge (Tako's commit check)". Others: `null`.
- **Hook rows:** `PreToolUse`: "A script checks before Claude <acts>", caveat "It can block <it>". `PostToolUse`: "A script runs after Claude <acts>", caveat "It runs after: it cannot undo <it>". `UserPromptSubmit`: "A script reads each message before Claude does", caveat "It can block the message". Any other event: "A script runs at `<event>`", caveat `null`. <acts> by matcher: `Bash` runs a command; `Edit`, `Write`, `MultiEdit` edits a file; `Read` reads a file; `WebFetch` fetches a page; none or `*` uses any tool; else uses `<matcher>`.
- **Tool words** (tools rows): Read read files; Grep search; Glob find files; Edit, MultiEdit edit files; Write create files; Bash run commands; WebFetch fetch web pages; WebSearch search the web; NotebookEdit edit notebooks; Task, Agent start helper agents; `mcp__S__T` use `T` (MCP `S`); else the name.

#### Where: which stages a row applies to

- **The server keeps the full list** in `where`. It never cuts it.
- **The UI shows,** in this order:
  - nothing, when `stage_count` is `null` or 1 (a chat, or New run);
  - nothing, when `where` is `null` or names every stage (`where` length = `stage_count`): a rule that holds everywhere needs no place;
  - the names inline, for 1 to 3 stages ("in fix, review");
  - else "in N of M stages ▸" (M = `stage_count`); a click shows the names.

### 40.6 E67 `POST /api/rules`: set a switch

```
POST /api/rules  {"scope": "project", "project": "-Users-you-dev-shop", "no_coauthor": true}
200 {"switches": {"no_coauthor": {"on": true, "from": "project"}, "commit_guard": {"on": true, "from": "default"}}}
POST /api/rules  {"scope": "mine", "commit_guard": false}
200 {"switches": {"no_coauthor": {"on": true, "from": "default"}, "commit_guard": {"on": false, "from": "mine"}}}
400 {"error": "Rules take no_coauthor and commit_guard: true, false, or null to remove."}
409 {"error": "/Users/you/dev/shop/.tako/rules.json is not valid JSON; fix or delete it first."}
```

`scope` is `mine` or `project` (then `project`, an E13 id, is required). `null` removes the key from that file; the next level then applies. The answer gives the switches as they now resolve for `project` (personal only without it). New runs and E53 use them; a started run keeps its frozen switches. A project write goes to the main folder only and makes `.tako/` through Runner.rakumod:167-185. JSON body and the §37.4 `Origin` check.

### 40.7 What the UI shows

- **Rules** in each run's header, next to the framework name (a chat is a run). It opens a side panel from E66 with `run`.
- **Top line:** "Enforced: Claude Code applies it, whatever Claude does. Advice only: text Claude reads and may ignore."
- **Two groups, Enforced then Advice only.** Each row shows its plain label, `text`, the `caveat` under it, `where` as 40.5's "Where" says, and `detail` and `source` muted. It shows "changed since start" when `changed`. "Not in force" lines sit at the foot, muted.
- **Under the switches:** "This run keeps the rules it started with." Then "Change for new runs" with two toggles per switch, For me and For <project>. Each has a Reset for the project (E67 `null`).
- **New run's Options:** the two switches with where each comes from (E66 without `run`), and "All rules…" opening the same panel for the chosen project.
- **No `rules`:** "Not recorded: this run started before rules were recorded."

### 40.8 Fixtures

`web/fixtures/rules/`: `run.json` (40.5's example), `guard-off.json` (`commit_guard` off by `mine`, a project `allow Bash(git:*)` and the "commits go through" caveat), `new.json` (E66 without `run`), `none.json` (a run without `rules`). The fixture server answers E66 from them and E67 in memory. The UI reads rules only from E66, never from `events.jsonl` or `instructions.jsonl`.

### 40.9 Build checklist

**raku-engineer**
- **Fix the shallow `--settings` merge first** (Claude.rakumod:244, :637): `permissions` and `hooks` merge list by list.
- `resources/hooks/tako-hook` with two modes, `commit-guard` and `instructions <file>`. Table-test the guard on 15 of the 16 forms of rules-constraints finding 2 (all but `sh ./c.sh`, which goes through, 40.2) plus `merge`, `pull`, `cherry-pick`, `revert`, `rebase`, `am` (ask), and `git status`, `git log`, `git diff`, `git commit-tree`, `git stash` (no ask).
- **Probe** (runner.md V29, the fake-API rig of rules-constraints, $0): Tako's hooks next to a project's own PreToolUse hook (both run?); the guard against a project `allow Bash(git:*)` in a chat and a stage; `InstructionsLoaded` from a worktree writing to the main tree's run folder; a resumed session (does it fire again?).
- `Tako::Rules`: resolve the switches (project, mine, default), read the settings files and agents, the rows, the freeze; `rules` in `run-started` at E11, E4 and `tako run`; `attribution` in E53's call (live switches); E66, E67.
- Tests: no files give both on; a project key beats a personal one, and `null` removes it; E67 refuses other keys; a run keeps its switches after E67; every process's args carry both hooks and `disableAllHooks: false` when the switch is on, and the `InstructionsLoaded` hook always; V14's `allow` survives the merge; an edited settings file is `changed`; 201 rows give `cut`; no new event type.

**react-engineer**
- `contract.ts` types, `data.ts` calls, 40.8's fixtures; the Rules panel and New run's switches (40.7). Table-tested: Enforced before Advice only, every row labelled, caveats shown.

### 40.10 Decided

- **Maintainer, 2026-12-02:** the co-author switch (`attribution`, commit and PR) and the commit guard (Tako's hook, `disableAllHooks: false`), both on by default; per project in `<main folder>/.tako/rules.json` over personal `~/.tako/rules.json`; stages refuse the ask; `attribution` labelled as removed from Claude's instructions; Tako's overrides shown; instruction files from an `InstructionsLoaded` hook; every rule labelled Enforced or Advice only, Enforced first.
- **Architect, 2026-12-02 (veto here):** the guard asks on `commit`, `merge`, `pull`, `cherry-pick`, `revert`, `rebase`, `am`, not `commit-tree`, `stash`, `tag`; one shipped perl script for both hooks; `instructions.jsonl` in the run folder as a process output; frozen in `run-started`; the project file symmetric for both switches.
- **Conductor, after the maintainer found the rows unreadable, 2026-12-04 (veto here):** every row's `text` and `caveat` in plain words, the effect on Claude, never the setting's name; the exact setting in a new `detail`, muted; made at read time, so no log change; `where` stays the full list, and a new `stage_count` lets the UI show nothing for a row that holds in every stage, 1 to 3 names, or "in N of M stages ▸", and nothing in a chat (after UX: "in all stages" on most rows buried the few that hold only somewhere).
- **Conductor, after UX, 2026-12-04 (veto here):** the commit check speaks to the run (a pipeline: "Stages cannot commit or merge", and its git allow rule never says commits wait for you; a chat: no stage sentence); a switch that is off or cannot run is `force: "off"`, under "Not in force", its words leading with the effect; sandbox off reads "Commands Claude runs can write anywhere and reach any site" with no caveat; the manual caveat drops the untested read-only-commands claim; every enforced must and permission row says "cannot".

### 40.11 Out

More switches (push, PRs); editing a project's allow rules from the panel (Tako writes only `.tako/` and `~/.tako/`); `@imports` listed apart; the text of an instruction file in the panel; the guard inside scripts and build tools.

## 41. Make it a must: five templates, a confirm step, and a sandbox switch

**Accepted 2026-12-02** (the maintainer decided the sandbox switch, the scope, and five templates pre-picked by a Claude call, after [must-rules-constraints.md](notes/must-rules-constraints.md), measured on 2.1.332) ([ADR-040](decisions/ADR-040-make-it-a-must.md)). On an Advice only row of the Rules panel (§40), **Make it a must** turns the line into an enforced rule, if it fits one of five templates. Three endpoints, E68 to E70; E66 and E67 grow. Musts are frozen in `run-started.rules` (§40.4). No new event, no language item.

### 41.1 The templates

| `template` | `value` | Compiles to (always) | With `sandbox` on, also | Label without the sandbox |
|---|---|---|---|---|
| `no-command` | Command words, e.g. `git push` | `permissions.deny` `Bash(<value>:*)`, and the `must` hook answers `deny` (41.3) | Nothing more | Enforced, caveat "A script that runs it is not caught" |
| `ask-command` | Command words | `permissions.ask` `Bash(<value>:*)`, and the `must` hook answers `ask` | Nothing more | Enforced, caveat "In stages it is refused: no one is there to answer. A script that runs it is not caught" |
| `no-write` | A glob in the tree, e.g. `prod/**` | `permissions.deny` `Edit(<value>)` | Nothing more: the sandbox enforces the `Edit` deny itself (V30, V31) | "Blocks Claude's edits and shell writes. A program Claude starts (python3, a script) can still write there" |
| `no-read` | A glob in the tree | `permissions.deny` `Read(<value>)` | Nothing more: the sandbox enforces the `Read` deny itself (V31) | "Blocks Claude's reads and shell reads. A program Claude starts can still read there" |
| `no-host` | A host, e.g. `api.stripe.com` | `permissions.deny` `WebFetch(domain:<value>)`, and the `must` hook answers `deny` on the host in a Bash command | `sandbox.network.deniedDomains` `[<value>]` | "Blocks web fetches and commands that name the host. A program Claude starts can still connect" |

- **Values Tako accepts:** command words, at most 200 characters, no newline, no `:` or `*` (Tako adds `:*`), and none of `"` `'` `;` `|` `&` `(` `)` `$`, a backtick or a backslash: the hook compares plain words, so `git "push"` would read Enforced and match nothing ("Use plain command words: quotes and shell characters cannot be matched."). A must in a file that fails these checks is ignored and named in E66's `problem`. A glob relative to the tree, with no `..`, no leading `/` or `~`, and no `//`. A host name (letters, digits, `-`, `.`, an optional leading `*.`). Anything else is `400`.
- **Rules are made by the server only.** Neither the Claude call nor the UI ever sends rule text.
- **The relative globs** follow the measured form (`Edit(prod/**)` in `--settings`, relative to the process's cwd, the run's tree).
- **No sandbox path lists.** A relative `denyWrite` in `--settings` blocks nothing (runner.md V31), and the `Edit`/`Read` deny already reaches the sandbox. With the sandbox on, a `no-write` or `no-read` must is Enforced with no limit (`caveat: null`).
- **Stages and "ask before":** nobody answers a prompt in a stage, so an `ask-command` must is a refusal there (rules-constraints finding 3). The confirm step says so.

### 41.2 Where musts live, and the sandbox switch

Both `.tako/rules.json` files of §40.1 gain three keys:

```json
{"no_coauthor": true, "commit_guard": true, "sandbox": true,
 "sandbox_allow": {"write": ["~/.gradle"], "hosts": ["npm.pkg.github.com"]},
 "musts": [{"id": "m-7c2a", "template": "no-command", "value": "git push", "from": "Never push to main.",
            "made": "2026-12-02T16:40:11+01:00"}]}
```

- **`sandbox`:** resolved like the other switches (project, then mine, then the default **off**). When on, Tako adds this to its `--settings`, with `deniedDomains` from the host musts and the allow lists below:

```json
"sandbox": {"enabled": true, "failIfUnavailable": true, "allowUnsandboxedCommands": false, "autoAllowBashIfSandboxed": false,
  "filesystem": {"allowWrite": ["~/.npm", "~/.raku", "~/.cache", "~/.gradle"]},
  "network": {"deniedDomains": […], "allowedDomains": ["registry.npmjs.org", "npm.pkg.github.com"]}}
```

- **The sandbox only adds limits.** It never removes a prompt: `autoAllowBashIfSandboxed` is always `false`, set explicitly. A stage asks or is refused exactly as without the sandbox; shell commands still need a project allow rule (runner.md V30).
- `allowUnsandboxedCommands: false` closes `dangerouslyDisableSandbox` (measured). The keys are from 2.1.332's schema.
- **`failIfUnavailable: true`, always.** Where the sandbox cannot start, a stage fails instead of running unsandboxed (default `false` runs it with a warning, V31). So the sandbox row is never a lie.
- **Never `excludedCommands`.** An excluded command escapes the musts: an excluded `npm run` wrote into a `no-write` path (V30).
- **Built-in allow list**, always added with the sandbox on: `allowWrite` `~/.npm`, `~/.raku`, `~/.cache`; `allowedDomains` `registry.npmjs.org`. Without them `npm install` and a first `use Test` fail (V30). `~` is expanded by Claude Code.
- **`sandbox_allow`:** more entries, `{"write": […], "hosts": […]}`. The lists of the project file and the personal file both apply, as with `musts`; a duplicate counts once. Edited in the file only; no UI in this slice. E67, E69 and E70 keep the key as it is.
- **Checks on `sandbox_allow`:** a `write` entry is an absolute path or starts with `~/`; never `/` or `~` alone. A `hosts` entry is a host name (41.1's check). At most 50 entries per file. A key that fails is ignored (the built-in list still applies), and E66 names it in `problem`, as §40.1 does for a file that does not parse.
- **Still not allowed:** `git init` inside the tree always fails under the sandbox. Scratch repos go in `$TMPDIR` (V30).
- **`musts`:** the musts of the project file and the personal file both apply. The same `template` and `value` in both counts once. `id` is `m-` plus 4 hex characters, unique within its file. `from` is the line it was made from, cut to 200 characters, or `null`. **At most 50 musts per file:** a 51st save is `400` "A rules file holds at most 50 musts; remove one first."; a file with more uses the first 50 and names the rest in E66's `problem` (`--settings` and the hook's base64 argument stay far below Windows' 32K command line).
- **Frozen:** `run-started.rules` gains `"sandbox": {"on": true, "from": "project", "allow": {"write": ["~/.npm", "~/.raku", "~/.cache", "~/.gradle"], "hosts": ["registry.npmjs.org", "npm.pkg.github.com"]}}` (`allow` is the resolved lists, built-in first; absent when off) and `"musts": [{…, "scope": "project"}]`, the compiled rules included. Every process of the run uses them (§40.4). A must made during a run reaches the next run or chat only.
- **Writes:** E67 for `sandbox`, E69 and E70 for `musts`, all under the server lock (temporary file, then rename). A project file is in the main folder only, never a worktree (§40.1).

### 41.3 The `must` hook

The same script as §40.2 gets a third mode. Tako adds a second PreToolUse entry on `Bash` only when the run has a command or host must:

```json
{"matcher": "Bash", "hooks": [{"type": "command", "command": "perl '/…/resources/hooks/tako-hook' must eyJkZW55Ijpb…"}]}
```

- **The argument** is base64 of `{"deny": ["git push"], "ask": ["npm publish"], "hosts": ["api.stripe.com"]}`. It is built from the frozen musts, so no file and no shell quoting are needed.
- **Commands** match as in the commit guard (40.2): the words as a command, by path, after `env` or `X=y`, after `&&` `;` `|`, inside `bash -c` or `sh -c`. When the words start with `git`, global options (`-C dir`, `-c k=v`) may come between. Answer: `deny` with "Tako: a must forbids `<words>`.", or `ask`.
- **Hosts:** the host anywhere in the command text. Answer: `deny`.
- **Measured:** the hook stopped 12 of 13 push forms, also under `bypassPermissions`. `sh ./p.sh` got through: the hook sees text, not what a script does. It also over-blocks words in the text (`ls prod`, `echo api.stripe.com`).
- **Combined with the guard:** both hooks run, and `deny` beats `ask`. Unreadable input answers `deny`, so the hook never fails open.
- **Without perl:** a `no-command`, `ask-command` or `no-host` must row is `force: "advice"`, caveat "perl was not found, so Tako's check cannot run". A `no-write` or `no-read` must uses no hook and stays Enforced.

### 41.4 E68 `POST /api/rules/suggest`: pre-pick a template

```
POST /api/rules/suggest  {"project": "-Users-you-dev-shop", "text": "Never push to main."}
200 {"suggestion": {"template": "no-command", "value": "git push"}, "cost": 0.0011}
200 {"suggestion": {"template": "none"}, "why": "Cannot be enforced: not a tool call.", "cost": 0.0009}
200 {"suggestion": {"template": "commit-guard"}, "why": "The commit guard already does this.", "cost": 0.0010}
200 {"suggestion": {"template": "co-author"}, "why": "Remove co-author line takes it out of Claude's instructions; Ask before commits lets you read the message and refuse.", "cost": 0.0012}
200 {"suggestion": null, "why": "Claude gave no pick (exit 1). Pick a template yourself.", "cost": 0.0008}
```

- **`suggestion` tells the outcomes apart:**
  - `{"template": <one of the five>, "value": …}`: a pick. The dialog preselects it. No `why`.
  - `{"template": "none"}`: cannot be enforced. The dialog preselects **Cannot be enforced** and shows `why`.
  - `{"template": "commit-guard"}`: the guard already does it (see below).
  - `{"template": "co-author"}`: the line is about the Co-Authored-By line or AI attribution in commits. The `no_coauthor` switch is the answer, not the guard: asking before a commit does not stop the line being written. `why` says what each switch does.
  - `null`: the call failed or found nothing usable. The dialog preselects nothing; the user picks from the menu. `why` says so in plain words.

- **The call:** E53's isolation (`refresh-args`: haiku, `--tools ''`, `--no-session-persistence`, `project,local`), the `attribution` key, and cwd `~/.tako/tmp/suggest`. Tako adds `--json-schema` with `template` (the five names, `co-author`, `commit-guard` or `none`), `value` (a string) and `why`. The input is the line and the five templates with one example each, and no project files. The cost goes to `usage.jsonl`, as with E53.
- **Server checks:** a `value` that fails 41.1's check gives `suggestion: null` and "Pick a template yourself.". Claude's `none` gives `{"template": "none"}`, never `null`. `commit-guard` means the line is about commits or seeing the message first. The dialog then points at the guard, and offers to turn it on when it is off. No second rule.
- `text` is 1 to 500 characters, else `400`. When Claude Code is missing or the call fails: `200`, `suggestion: null`, and `why` in plain words. The menu still works.

### 41.5 E69 `POST /api/rules/musts`: preview or save a must

```
POST /api/rules/musts  {"scope": "project", "project": "-Users-you-dev-shop", "template": "no-write",
                        "value": "prod/**", "from": "Do not touch prod/.", "dry_run": true}
200 {"must": {"id": null, "template": "no-write", "value": "prod/**", "from": "Do not touch prod/.", "scope": "project"},
     "words": "Claude may not change files in prod/**, in chats and stages, from the next run or chat.",
     "rules": ["permissions.deny: Edit(prod/**)"],
     "stages": "Stages cannot write in prod/**. A stage whose work is there will fail its task without saying so.",
     "limit": "Without the sandbox, a program (python3, a script) can still write here. Turn on the sandbox for shop to close that.",
     "duplicate": false}
POST …  (same, "dry_run": false)
201 {"must": {"id": "m-91be", …}, "words": "…", "rules": […], "stages": "…", "limit": "…", "duplicate": false}
400 {"error": "A path is a glob in the project, like prod/** — not /etc or ../x."}
```

- **`dry_run: true`** saves nothing; the dialog calls it on every change of template, value or scope. **`false`** writes the must to the file of `scope`.
- **`words`, `stages`, `limit`** are made by the server from the template, so the UI shows the same sentences E66 later shows. `limit` is `null` when the sandbox covers it, or when there is nothing to say. `rules` is the exact rule list, the hook and sandbox lines included.
- **`limit` and scope:** with `scope: "project"` it ends "Turn on the sandbox for <project name> to close that.". With `scope: "mine"` it names no project: "Turn on the sandbox to close that.".
- **`duplicate: true`**, with `200` and nothing written, when the same `template` and `value` already exist in that file.
- `scope` and `project` work as in E67. JSON body and the §37.4 `Origin` check.
- **A rules file that does not parse:** a save is `409` "<path> is not valid JSON; fix or delete it first." and the file is never overwritten (E67 and E70 answer the same). A `dry_run` still answers `200`: it writes nothing.

### 41.6 E70 `POST /api/rules/musts/{id}/delete`: remove a must

```
POST /api/rules/musts/m-91be/delete  {"scope": "project", "project": "-Users-you-dev-shop"}
200 {"deleted": "m-91be"}
```

`404` when that file has no such id. Started runs keep it, the next run or chat no longer gets it. There is no undo; a committed project file keeps it in git history.

### 41.7 E66 and E67 grow

- **E66 `switches`** gains `"sandbox": {"on": false, "from": "default", "caveat_on": "<text>"}`. On, it is a row in the Enforced group; off, `force: "off"` (Not in force). Its words: the table below.
- **`caveat_on`** is always present, on or off. It is the caveat the row has when on (the table below, with the same "Also allowed" form). The UI shows it before the user turns the sandbox on, and holds no copy of the text.
- **E66 must rows:** `force: "enforced"` (`"advice"` for a hook-based must without perl, 41.3), `kind: "must"`, `id`, `template`, `scope`, `text` = the `words`' first sentence, `caveat` = 41.1's label limit or `null`, `detail` = E69's `rules` joined with "; ", `source` = the file, `from` = the line. Order: right after the `commit_guard` switch.
- **Boundary rows** whose text equals a must's `from` get `must: "<id>"` and the caveat "Made a must: see Enforced". They stay advice: the line itself is still text.
- **Frozen, not live:** for a run, boundary rows are matched against that run's frozen musts (`run-started.rules.musts`). A must made during the run marks nothing there; it shows on new runs only (§40.4). Without a run, the live musts.
- **Every advice row** gets `can_must: true`. The exceptions: switch rows (never), `framework` rows, must rows, and rows with `must`.
- **E67** takes `sandbox` (true, false or null) next to `no_coauthor` and `commit_guard`.

```
{"force": "enforced", "kind": "must", "id": "m-91be", "template": "no-write", "scope": "project",
 "text": "Claude cannot change files in `prod/**`",
 "caveat": "Blocks Claude's edits and shell writes. A program Claude starts (python3, a script) can still write there",
 "detail": "permissions.deny: Edit(prod/**)",
 "from": "Do not touch prod/.", "where": null, "source": ".tako/rules.json", "changed": null}
```

#### Plain words: sandbox and must rows

As §40.5's "Plain words": `text` says the effect, `caveat` the limit, `detail` the exact setting. A must's `text` stays E69's first sentence, which now says "cannot" (the value as code): E69's `words` change with it.

| Kind · case | Today: `text` · `caveat` | New `text` | New `caveat` | `detail` |
|---|---|---|---|---|
| switch `sandbox` on | "Sandbox: on" · "Network to unlisted hosts and writes outside the tree need approval; in stages they are refused. Installs from other registries need an entry in .tako/rules.json sandbox_allow" | Commands need your OK to write outside the project or reach unlisted sites | In stages they are refused: no one is there to answer. To allow a folder or site, add it to sandbox_allow in .tako/rules.json | Sandbox on; always allowed: ~/.npm, ~/.raku, ~/.cache, registry.npmjs.org |
| switch `sandbox` on, with `sandbox_allow` | as above, last sentence "Also allowed: ~/.gradle, npm.pkg.github.com" | as above | In stages they are refused: no one is there to answer. Also allowed: ~/.gradle, npm.pkg.github.com | as above |
| switch `sandbox` off (`off`) | "Sandbox: off" · — | Commands Claude runs can write anywhere and reach any site | — | Sandbox off |
| must `no-command` | "Claude may not run git push" · "It sees the command, not what a script runs" | Claude cannot run `git push` | A script that runs it is not caught | permissions.deny: Bash(git push:*); tako-hook must: deny git push |
| must `ask-command` | "Claude must ask before running npm publish" · "Stages: never, nobody can answer. It sees the command, not what a script runs" | Claude asks you before running `npm publish` | In stages it is refused: no one is there to answer. A script that runs it is not caught | permissions.ask: Bash(npm publish:*); tako-hook must: ask npm publish |
| must `no-write`, sandbox off | "Claude may not change files in prod/**" · "Enforced for file edits and shell writes; a program can still write" | Claude cannot change files in `prod/**` | Blocks Claude's edits and shell writes. A program Claude starts (python3, a script) can still write there | permissions.deny: Edit(prod/**) |
| must `no-read`, sandbox off | "Claude may not read files in prod/**" · "Enforced for file reads and shell reads; a program can still read" | Claude cannot read files in `prod/**` | Blocks Claude's reads and shell reads. A program Claude starts can still read there | permissions.deny: Read(prod/**) |
| must `no-host`, sandbox off | "Claude may not reach api.stripe.com" · "Enforced for web fetches and commands that name the host; a program can still connect" | Claude cannot reach `api.stripe.com` | Blocks web fetches and commands that name the host. A program Claude starts can still connect | permissions.deny: WebFetch(domain:api.stripe.com); tako-hook must: deny commands that name api.stripe.com |
| must `no-write`, `no-read`, `no-host`, sandbox on | unchanged · `null` | unchanged | — | E69's `rules`, sandbox lines included |
| must, hook-based, no perl (advice) | unchanged · "perl not found: the must hook cannot run" | unchanged | perl was not found, so Tako's check cannot run | as above |

### 41.8 What the UI shows

- **Make it a must** on every row with `can_must`. It opens a dialog:
  - The line, editable. For a boundary row it is prefilled with the line; for an instructions row it starts empty ("Type the one line to enforce").
  - E68 runs on open, and again after typing stops for 600 ms. Its pick preselects one of six choices: the five templates and **Cannot be enforced**. The cost shows muted.
  - A value field for command words, a path or a host.
  - The plain words, the exact rules, the `stages` line and the `limit` line, from E69 `dry_run`.
  - Scope: **This project** (preselected) or **All my projects**.
  - "From the next run or chat. This run keeps its rules." Then **Make it a must** (E69) and Cancel.
- **Cannot be enforced:** "Cannot be enforced: not a tool call. It stays advice." No save button. For `commit-guard`: "The commit guard already does this", with **Turn on** when the guard is off (E67).
- **A must row** renders its caveat on the same line as the label ("Enforced · Blocks Claude's edits and shell writes. A program Claude starts (python3, a script) can still write there"), never a bare "Enforced". It shows "from: <line>" muted, and **Remove** (E70, "Remove this must? New runs and chats will not get it.").
- **Sandbox** toggles next to the other switches (For me / For <project>). Turning it on shows `switches.sandbox.caveat_on` first.

### 41.9 Fixtures

`web/fixtures/rules/`:
- `musts.json`: E66 with a `no-command` must, a `no-write` must without the sandbox, the boundary row it came from, and the sandbox row off.
- `suggest.json`: E68 answers keyed by the line's first word, `"*"` for any other word. Each value is an E68 200 body:

```json
{"Never": {"suggestion": {"template": "no-command", "value": "git push"}, "cost": 0.0011},
 "Do":    {"suggestion": {"template": "commit-guard"}, "why": "The commit guard already does this.", "cost": 0.001},
 "No":    {"suggestion": {"template": "co-author"}, "why": "Remove co-author line takes it out of Claude's instructions; Ask before commits lets you read the message and refuse.", "cost": 0.0012},
 "*":     {"suggestion": {"template": "none"}, "why": "Cannot be enforced: not a tool call.", "cost": 0.0009}}
```
- `must-preview.json`: 41.5's `dry_run`.

The fixture server answers E68 from `suggest.json` by the line's first word, and E69 and E70 in memory.

### 41.10 Build checklist

**raku-engineer**
- **Probe first** (the fake-API rig of must-rules-constraints, $0). Done: a real stage under the sandbox (runner.md V30); 41.2 follows it. Done too (runner.md V31): Tako's `sandbox` block wins over a project's own (a project can only add denies); `deniedDomains` beats `allowedDomains`. Found: a relative `sandbox.filesystem.denyWrite` from `--settings` does nothing; the `Edit(...)` deny of the same must is what the sandbox enforces. So 41.1 has no sandbox path lists.
- `tako-hook must <base64>`. Table-test it on the 13 push forms of finding 1: 12 are `deny`, and `sh ./p.sh` goes through. Also test `ask` words, hosts, unreadable input (`deny`), and `git status` with a `git push` must (no answer).
- `Tako::Rules`: the value checks, the compile (41.1), `words`, `stages` and `limit`, both lists, `sandbox`, and the freeze in `run-started.rules`. Merge into `--settings` list by list (§40.9's merge).
- E68 (E53's call shape, `--json-schema`), E69 with `dry_run`, E70, and E66 and E67 as 41.7.
- Tests:
  - a `..` or absolute glob is `400`;
  - a must made during a run is not in that run's args, and does not mark that run's boundary rows in E66;
  - without perl, a `no-command` must is advice ("perl was not found, so Tako's check cannot run") and a `no-write` must stays Enforced;
  - E68: Claude's `none` gives `{"template": "none"}`, a failed call gives `null`;
  - a `no-write` must gives `Edit(...)` deny and never a `denyWrite` or `denyRead`, sandbox on or off;
  - a `no-host` must gives `deniedDomains` only with the sandbox on;
  - `allowUnsandboxedCommands` is `false` and `failIfUnavailable` is `true` whenever the sandbox is on;
  - `autoAllowBashIfSandboxed` is `false` whenever the sandbox is on;
  - no `excludedCommands`, ever;
  - the built-in allow list plus both files' `sandbox_allow` reach `--settings`, and `run-started.rules.sandbox.allow`;
  - an invalid `sandbox_allow` (`/`, `~`, a relative path, a bad host, 51 entries) is ignored and named in E66's `problem`;
  - a duplicate is not written;
  - a project must and a personal must both reach the args;
  - no new event type.

**react-engineer**
- `contract.ts` types, `data.ts` calls, 41.9's fixtures, the dialog and must rows (41.8). Table-tested: a must row never renders a bare "Enforced"; "Cannot be enforced" has no save; scope preselects the project; E68 `null` preselects nothing; the sandbox caveat comes from `caveat_on`.

### 41.11 Decided

- **Maintainer, 2026-12-02:**
  - a per-project `sandbox` switch, default off, symmetric with the personal file;
  - path and host musts labelled honestly without it;
  - the confirm dialog preselects this project, switchable to all my projects, from the next run or chat;
  - five templates plus a cheap pre-picking call, where "cannot be enforced" is an answer;
  - the user always confirms;
  - musts listed with their line, and removable;
  - "ask before" in a stage is "never", and the confirm says so.
- **Architect, 2026-12-02 (veto here):**
  - `musts` in the same `.tako/rules.json` files, and both lists apply;
  - a second PreToolUse entry, `tako-hook must`, takes the frozen list as base64;
  - E69 previews with `dry_run`, so the server makes every sentence;
  - E68 may answer `commit-guard` instead of making a second rule;
  - relative globs only.
- **Conductor, after V30, 2026-12-03 (veto here):** the sandbox never removes a prompt (`autoAllowBashIfSandboxed: false`); never `excludedCommands`; a built-in allow list plus `sandbox_allow` in the files, frozen in `run-started`.
- **Conductor, after the build and V31, 2026-12-03 (veto here):**
  - no sandbox `denyWrite`/`denyRead`: path musts compile to the permission deny only;
  - `failIfUnavailable: true` whenever the sandbox is on;
  - E66 marks a run's boundary rows against its frozen musts;
  - switch rows never get `can_must`;
  - `switches.sandbox.caveat_on` carries the sandbox caveat to the UI;
  - E68 `suggestion: {"template": "none"}` for cannot be enforced, `null` for a failed call;
  - without perl, only hook-based musts become advice;
  - a personal must's `limit` names no project.
- **Conductor, after the product check, 2026-12-03 (veto here):** E68 answers `{"template": "co-author"}` for a line about the co-author line or AI attribution, never `commit-guard`.
- **Conductor, after backend QA, 2026-12-03 (veto here):**
  - command words with quotes or shell characters are `400`, and ignored in a file: the hook could not match them;
  - at most 50 musts per rules file: a 51st save is `400`, a longer file uses the first 50 and names the rest;
  - a rules file that does not parse is never overwritten: E67, E69's save and E70 answer `409`.
- **Conductor, after the maintainer found the rows unreadable, 2026-12-04 (veto here):** sandbox and must rows in plain words (41.7's table), the same limits; a must row's `detail` is its exact rules; `caveat_on` follows the new sandbox caveat.

### 41.12 Out

- A sixth template.
- Musts from free rule text.
- A UI for `sandbox_allow`.
- A must for one task only.
- Editing a must: remove it and make it again.
- The sandbox on Linux.

## 42. Your own statuses for runs and chats, and chatting on after a merge

**Accepted 2026-12-03** ([ADR-041](decisions/ADR-041-own-statuses.md); choices in 42.13). The maintainer's ask: he keeps tabs open so he knows a run is not done yet (in review, merged to dev, in integration), and after feedback he comes back to make more changes. He wants his own statuses per project, set in one click, shown in the left list and on the tab, with a note, kept as history; a closed tab still listed; "Done" lets it go. One new event (`run-status`), three endpoints (E71 to E73), one file (`~/.tako/statuses.json`); History's rule 2 gains one condition; E16 works after a merge, in a new round. No language item, no new process. Facts: [the constraint check](notes/custom-status-constraints.md).

A chat ("Just Claude", template `solo`) is a run: same folder, same `events.jsonl`, same E1/E33 row, `worktree: null` (runner.md §2, §11.1). Everything below holds for both.

### 42.1 The status list: `~/.tako/statuses.json` (42.13 #1)

```json
{"default": [{"id": "in-review", "label": "In review"}, {"id": "merged-to-dev", "label": "Merged to dev"},
             {"id": "integration", "label": "Integration"}, {"id": "done", "label": "Done"}],
 "projects": {"-Users-you-dev-shop": [{"id": "in-review", "label": "In review"}, {"id": "s-4c1d", "label": "Staging"},
                                      {"id": "done", "label": "Done"}]}}
```

- **Personal, one file.** The runs that carry a status live in `.tako/runs/`, which git ignores (runner.md R6). A list in the repository would share labels for runs nobody else sees, and every edit would show in `git status`.
- **The list in force for a project:** `projects[<E13 id>]`, else `default`, else the built-in list above (no file: built-in). A project list starts as a copy of the default, ids kept, so its runs still match.
- **The last status ends the work.** No flag: the editor says so under the list.
- **Limits:** at most 12 statuses per list; a label is one line of 1 to 30 characters (graphemes), no control characters, unique in its list ignoring case; an `id` is `[a-z0-9-]{1,40}`, unique in its list. An empty list is allowed (the picker then offers only "Edit statuses…").
- **New ids** are `s-` plus 4 hex characters, made by the server (E73).
- **Written only by E73**, under the server lock, temporary file then rename. A file that does not parse is never overwritten: E73 answers `409` "<path> is not valid JSON; fix or delete it first." (as §40.1); E72 then serves the built-in list and names the file in `problem`.
- **A moved project folder** gets a new E13 id: its list falls back to the default. Its runs keep their labels (42.2).

### 42.2 The event `run-status` (42.13 #3)

| Type | Written | Fields |
|---|---|---|
| `run-status` | E71 | `status`: an id, or `null` (no status). `label`: the label at that moment, `null` with no status. `end`: `true` when it was the last status of the list at that moment. `note`: one line, or `null` |

```json
{"seq":14,"time":"2026-12-03T10:12:40+01:00","type":"run-status","status":"in-review","label":"In review","end":false,"note":"PR #42"}
{"seq":15,"time":"2026-12-04T16:30:02+01:00","type":"run-status","status":"in-review","label":"In review","end":false,"note":"PR #42, feedback from QA"}
{"seq":16,"time":"2026-12-05T09:01:55+01:00","type":"run-status","status":"done","label":"Done","end":true,"note":null}
```

- **`label` and `end` are frozen** so the log alone tells the state: the fold never reads the list. Renaming or reordering the list later changes no past event.
- **The fold:** `status` = the last `run-status`: `{"id", "label", "end", "note", "at"}` (`at` its time), or `null` when there is none or its `status` is `null`.
- **Not activity:** like `run-renamed`, it is skipped when `updated` is set (State.rakumod:355, fold.ts:280-283), so age and list order stay.
- **Not a start:** it joins `@NOT-A-START` (State.rakumod:62, fold.ts:269). A `ready` run with a status stays `ready`; recovery never takes it up.
- **No other state changes.** Running, waiting, needs-you and the §15.1 words stay as they are.

### 42.3 History's rule 2 gains one condition (42.13 #2)

§17.1 rule 2 becomes: nothing is left to do **and** the run's `status` is `null` or has `end: true`. Today a merged run and a Just Claude chat after Done go to History by themselves (§17.1, "Nothing left to do"); with a status that is not the last, they stay in the list.

| Run | Before | After |
|---|---|---|
| Chat after Done, status "In review" | History (auto) | Listed |
| Pipeline run merged, status "Integration" | History (auto) | Listed |
| Merged run, then status "Done" (`end`) | History (auto) | History (auto), `at` = the later of `updated` and `status.at` |
| Run with no status | as today | as today |
| Status set to `null` on a merged run | — | History (auto) again |
| Archived by hand (rule 1) | History | History: rule 1 still wins; a status changes nothing |

- **Derived, never written.** "Done" lets the run go with no second event and no second click. A run that still works or has a result to merge stays listed with its "Done" until merge, discard or the chat's own Done.
- **Live, as rule 2 is:** setting a status other than the last on a run in History by rule 2 (opened from History in a tab) brings it back to the list.
- **Both sides:** `nothing-left` (State.rakumod:437-460) and `foldArchived` (web/src/archive.ts:14-24). E31 is unchanged: Archive by hand takes any status.

### 42.4 E71 `POST /api/runs/{id}/status`

Writes one `run-status` through the run's runner, as `rename` does (Runner.rakumod:450-454): `self!lock`, then `$!log.append`, **not** `!emit`, which drops every non-worktree event after `run-stopped` (Runner.rakumod:245-249). So it works on finished, stopped and archived runs. The server takes `label` and `end` from the project's list in force at that moment.

```json
POST /api/projects/-Users-you-dev-shop/runs/2026-12-03-solo-fix-the-login/status
{"status": "in-review", "note": "PR #42"}
200 {"seq": 14}
POST …/status  {"status": null}
200 {"seq": 17}
POST …/status  {"status": "in-review", "note": "PR #42"}   (already so)
200 {"seq": null}
400 {"error": "There is no status \"s-9f00\" in shop's list. Open the list again."}
400 {"error": "A note is one line of at most 120 characters."}
409 {"error": "Run 2026-12-03-bugfix-x is conducted by another Tako process. Set its status there, or when it has ended."}
```

| Rule | |
|---|---|
| `status` | An id in the project's list in force, or `null`. Required |
| `note` | Text or `null`, trimmed; empty or absent is `null`; 1 to 120 characters, no control characters. With `status: null` it is ignored (`null`) |
| Unchanged | Same `status` and `note` as the fold: nothing written, `{"seq": null}` |
| Which runs | Every run: `ready`, running, waiting, paused, finished, stopped, imported, conducted, in History |
| `409` | Only when another process holds `runner.lock` |

**The runner is released after the write.** `!with-runner` caches a runner for any started run and keeps `runner.lock` held (Server.rakumod:2813-2820; ideas.md "E42/E31 keep a runner open"). A run that is `finished` or `stopped` and has no cached runner gets a runner for this call only, released after, as a `ready` run does today (Server.rakumod:2816-2819). This fixes E31, E41 and E42 too. Setting twenty statuses leaves no runner open.

The UI changes on the event, never on the response (§1); a closed stream opens E3 again with `after`, as after E42.

### 42.5 E72 `GET /api/statuses`, E73 `POST /api/statuses`

```json
GET /api/statuses
200 {"default": [{"id": "in-review", "label": "In review"}, "…"], "default_from": "built-in",
     "projects": {"-Users-you-dev-shop": [{"id": "in-review", "label": "In review"}, {"id": "s-4c1d", "label": "Staging"}, {"id": "done", "label": "Done"}]},
     "problem": null}

POST /api/statuses  {"scope": "project", "project": "-Users-you-dev-shop",
                     "statuses": [{"id": "in-review", "label": "In review"}, {"label": "Staging"}, {"id": "done", "label": "Done"}]}
200 (as E72)
POST /api/statuses  {"scope": "project", "project": "-Users-you-dev-shop", "statuses": null}
200 (as E72; shop uses the default again)
400 {"error": "A list holds at most 12 statuses."}
400 {"error": "Two statuses are called \"Done\"."}
409 {"error": "/Users/you/.tako/statuses.json is not valid JSON; fix or delete it first."}
```

- **E72:** both lists in one call. `default_from`: `mine` (the file has `default`) or `built-in`. `projects` holds only projects with their own list. The UI reads it on load, after each E73, and when a picker opens. No poll.
- **E73 replaces one whole list.** `scope` is `default` or `project` (then `project`, an E13 id, is required; unknown: `404`). An entry without `id` gets a new one; a given `id` keeps its runs matching. `statuses: null` removes that list (project: back to the default; default: back to built-in). The 42.1 limits, else `400`. JSON body and the §37.4 `Origin` check.
- **Removing a status** touches no run: a run that carries it keeps its frozen label (42.6).

### 42.6 E1, E33, E2: `status` and `resume`

- **`status`** on E1 and E33 rows (History's `?archived=1` too): the fold of 42.2, `null` when none. E33 reads it from the run memo, which re-folds on any append (§15.4), so a change shows within one 5 s poll. E2 carries the events; the status history is folded from them.
- **`resume`** on E1 and E33 rows and E2, only for a run whose `status` is not `null` and not `end`; else `null`:

```json
"resume": {"block": "work", "until": "2027-01-02", "days": 30, "from": "default", "gone": false}
```

| Field | Rule |
|---|---|
| `block` | The block a next message would resume: a chat on "your turn", else the block of the last `block-started` or `block-continued` that has a session. None (imported, no session): `resume` is `null` |
| `until` | The day the transcript's modified time plus `days` falls on. The transcript is `<session>.jsonl` in the folder Claude Code uses for that block's working tree (Session.rakumod:18-22): the worktree path, or the main folder |
| `days`, `from` | `cleanupPeriodDays` from `~/.claude/settings.json`, read as `user-model` reads `model` (Claude.rakumod:114-118): an integer ≥ 1, `from: "settings"`; else 30, `from: "default"` |
| `gone` | No transcript there, or its `until` is before today (Claude Code may delete it any time): `until` is `null` |

- **Why it matters:** Claude Code deletes a transcript after `cleanupPeriodDays` with no activity. Tako's own processes never run that cleanup (`--setting-sources project,local`); the user's other Claude Code sessions do ([constraint check](notes/custom-status-constraints.md) #1). Any turn moves the date.
- **Cost:** one stat per run with an open status on each E33 call, and one stat of the settings file. No read, no log change.
- **Tako never writes `~/.claude/settings.json`.** The README says the user can raise `cleanupPeriodDays` there (Claude Code's own help suggests 3650).
- **A lost session** is handled as today: the next message starts fresh with the recap of runner.md §5 (Runner.rakumod:2207-2240).
- **Words come from the UI** (as §15.1): the shown label is the list's current label for `status.id` in the run's project, else `status.label` (the status was removed), marked "not in the list any more".

### 42.7 Chatting on after a merge: a new round (42.13 #4)

E16 no longer refuses a merged worktree (Runner.rakumod:1947-1949 keeps only `discarded`). Stopped and discarded runs still get `409`, as do runs archived by hand (§17.2).

**After the first merge** the worktree folder and the branch `tako/<id>` are gone (§11.4 E21, runner.md §12 step 5). The merged commit is on the user's branch; the end commit stays in the log.

**E16 on a merged run, in order** (under `runner.lock`):

1. Checks as today, plus: the worktree is `merged` and `removed` (else `409` "Tako is still cleaning up the first round. Try again in a moment."); no folder at its path and no branch `tako/<id>` (else `409` naming it).
2. Move `<run>/result.diff` to `result.<n>.diff`, `n` = the round that ends (1, then 2, …). Nothing is deleted.
3. Write `worktree-created`: the **same `path` and `branch`** as round 1, `base` = a new snapshot of the user's tree now (runner.md §12 "Making it"), `head`, `setup`. The fold already resets that worktree's record on a second `worktree-created` (State.rakumod:325-331, worktree.ts:52-57): state `open`, `files` empty.
4. `git worktree add`, then the setup. A failure: the block waits with reason `failure` and offers **only `retry`**, which makes the tree again and resends the message (§11.3). Done is refused there, so an empty round is never committed.
5. `block-continued` and `--resume` with cwd = that path, as today. The same path means the conversation's file paths are valid again, and Claude Code finds the session in the same folder (`--resume` works from any cwd anyway, measured).

```json
{"seq":21,"time":"2026-12-03T09:40:00+01:00","type":"worktree-merged","into":"main","onto":"5e0c41d…","commit":"c1a2b3d…"}
{"seq":22,"time":"2026-12-03T09:40:01+01:00","type":"worktree-removed"}
{"seq":23,"time":"2026-12-03T09:41:10+01:00","type":"run-status","status":"in-review","label":"In review","end":false,"note":"PR #42"}
{"seq":24,"time":"2026-12-05T11:02:44+01:00","type":"worktree-created","path":"/Users/you/.tako/worktrees/-Users-you-dev-shop/2026-12-02-bugfix-login","branch":"tako/2026-12-02-bugfix-login","base":"9d8e7f6…","head":"c1a2b3d…","setup":[]}
{"seq":25,"time":"2026-12-05T11:02:47+01:00","type":"block-continued","block":"fix","exec":1,"reason":"chat","message":"QA says the error text is wrong on mobile."}
```

**The second round:**

- **Done** in the chat ends the round: `worktree-committed` with the files changed **since round 2's base**, then `result.diff` for base → end. "Waiting for you · result to merge" comes back by the needs-you rule.
- **The result panel** shows round 2 only: its files, E19's diff (the current `result.diff`), and above them one muted line per earlier round: "Round 1 · merged into main · 3 Dec" (from `worktree-merged`). E20, E21, E22 work on round 2 as on round 1: the same checks, `base` → `end`.
- **The merge commit** of round `n` > 1 says `<task's first line> (round n)\n\nTako run <id>`.
- **Discard** in round 2 throws away round 2 only; round 1 is already in the user's branch.
- **History:** while round 2 is open, rule 2 does not hold; after its merge or discard, rule 2 with 42.3's condition decides again.
- **Multi-repo (§19.10):** only the continued stage's tree gets a new round; other repositories stay merged.
- **Conducted runs (§34.8):** E16 on `conductor` works after a merge too, in the same way.
- **Just Claude** has no worktree: E16 after Done works today and is unchanged.

### 42.8 What the UI shows

| Where | Shows |
|---|---|
| A row in the left list | The status label first on the second line, in the text colour, then ` · ` and the §15.1 words: "In review · your turn · work". No pill, no colour of its own (style.md:61: only needs-you gets a pill). A removed status: the frozen label in italics. The note as the row's tooltip. When `resume.gone`, or `until` is 7 days away or less: " · resume until 2 Jan" or " · conversation gone", muted |
| Row action | On hover or focus, where Archive appears: **Status** (no status: **Set status**). One click opens the picker. The rest of the row still opens the tab |
| Filter (42.13 #3) | At the head of Runs: **Status: All ▾**. Choices: All, each label in force in any listed project (by label, ignoring case, so "Done" in two lists is one choice), and No status. One choice at a time. Filtered, the head reads "In review · Clear". Groups with no matching row hide; group heads keep their `! N`, and the rail's `! N` counts every run, so a wait is never hidden from view. Kept per browser in `tako.workspace` `filter` (a label or `"none"`); a label no list has any more falls back to All |
| Group head | A group with a run whose status is not `end` counts as `live` (sideList.ts:9-14, `hasLive`): it starts open |
| Tab | badge · name · sign · the label cut to 14 characters · ×. Tooltip: label and note |
| Run header | After the name: a button with the label ▾ (none: "Set status ▾"), then the note, muted. A click on either opens the picker. With `resume`: "Can resume until 2 Jan" (tooltip: "Claude Code deletes a conversation after 30 days without activity; raise cleanupPeriodDays in ~/.claude/settings.json to keep it longer"), or "Conversation gone: your next message starts a new session with a recap". With an `end` status on a run not yet in History: "Goes to History when nothing is left to do" plus "merge or discard its result" or "press Done in the chat" |
| The picker | A popover. Top: **Note** (one line, prefilled with the current note; Enter saves it with the current status). Then one button per status in list order, the current one checked; a click sends E71 with the note field and closes. **No status** at the end. Foot: **Edit statuses…**. Keyboard: opens on the current status, arrows move, Enter sets, Esc closes |
| Status history | In the header's picker, under the buttons: every `run-status` of the run, newest first: label (frozen) · note · day and time. From E2's events, no call. Not in the row's picker |
| Edit statuses… | The list in force, one row per status (label field, ×), drag or Alt+Shift+arrows to reorder (ADR-032's hook), **Add status**. Under it: "The last status ends the work: a run with it goes to History once nothing is left to do." Scope: **For <project>** (preselected when the project has its own list) or **Default for all projects**; **Use the default** removes the project list. Removing a status used by runs says "2 runs keep In review until you change them" (counted from E33's rows). Save sends E73 |
| Result panel after a merge | "Merged into main" and **Continue chatting** on the stage (E16); the chat box stays open. Round 2 as 42.7 |

- **Reopen and go on:** a click on the row opens the tab. A chat on "your turn" takes a message; a finished chat or a merged run offers Continue (E16).

### 42.9 Fixtures

To be recorded from the real server, as `web/fixtures/rules/`:

| Path | Content |
|---|---|
| `web/fixtures/statuses/statuses.json` | E72: built-in default, `shop` with its own list (`s-4c1d` Staging) |
| `web/fixtures/statuses/chat-done-in-review/` | A `solo` chat finished by Done, then `in-review` with a note: listed, `archived: null` |
| `web/fixtures/statuses/merged-integration/` | A `quick` run merged, then `integration`: listed |
| `web/fixtures/statuses/merged-then-done/` | Merged, then `done` (`end: true`): History auto, `at` = the status time |
| `web/fixtures/statuses/removed-status/` | A finished chat with `s-0ld1` "QA", in no list: listed, label in italics |
| `web/fixtures/statuses/cleared/` | A merged run, a status, then `status: null`: History auto again |
| `web/fixtures/statuses/ready-with-status/` | A `ready` run with `run-status` only: still `ready`, never recovered |
| `web/fixtures/statuses/round-two/` | 42.7's example to the end: round 2 open, then Done (`worktree-committed`, files of round 2 only), then merged again; `result.1.diff` and `result.diff` |
| `web/fixtures/statuses/round-two-changed/` | A `quick` run merged, then `in-review` ("PR #51"); in round 2 the chat changes `signup.txt` and adds `signup.css`; Done, then merged again ("(round 2)"); `result.1.diff` and `result.diff`. Listed |
| `web/fixtures/statuses/stopped-with-status/` | A stopped run with `run-status` after `run-stopped`: the status folds |
| `web/fixtures/all-runs.json`, `shop.runs.json`, `blog.runs.json` | Rows gain `status` and `resume`; in `blog`, one row "In review" with a note and `resume.until` 5 days away, one with `resume.gone` |

The fixture server answers E71 by appending to its in-memory log (as E42, fixtureSource.ts:710), E72 and E73 in memory (`fixtureStatuses.ts`, as fixtureRules.ts), and E16 on `round-two` by appending 42.7's events.

### 42.10 Build checklist and tests

**raku-engineer**
- `run-status` in State's fold (`status`), `@NOT-A-START`, skipped for `updated`; rule 2's condition in `nothing-left`; `Runner.status` as `rename`; E71; `!with-runner` releases a one-call runner for an ended run (E31, E41, E42, E71); `Tako::Statuses` for the file, E72, E73; `resume` on E1, E33, E2 (`cleanupPeriodDays` next to `user-model`); E16 after a merge (42.7) with `result.<n>.diff` and the round in the merge message.
- README: one paragraph, "Coming back weeks later": Claude Code keeps a conversation 30 days without activity; raise `cleanupPeriodDays` in `~/.claude/settings.json`; Tako never writes that file.
- Tests:
  - the last `run-status` wins, `null` clears; written after `run-stopped` and on a run archived by hand;
  - a `ready` run with a status stays `ready` and recovery skips it; `updated` unchanged by it;
  - rule 2 held back by a status that is not `end`, let through by `end`, `at` the later time; rule 1 beats a status;
  - E71 freezes `label` and `end` from the list at write time; refuses an unknown id and a long note (`400`); writes nothing when unchanged; `409` on a foreign `runner.lock`;
  - after E71, E31, E41 or E42 on a finished or stopped run, no runner stays cached and `runner.lock` is free;
  - E73 limits (13 statuses, a 31-character label, duplicate labels, duplicate ids), new ids, `null` resets, a broken file is `409` and untouched; no file gives the built-in list;
  - `resume`: `until` from the transcript's time plus 30, plus a set `cleanupPeriodDays`; `gone` without the file; `null` for no status, an `end` status, an imported run;
  - E16 after a merge: `worktree-created` with the same path and branch and a new base, then the folder, then `block-continued`; `result.1.diff` kept; round 2's `files` only its own; a second E21 merges and cleans up; the merge message says "(round 2)"; `409` when discarded, stopped, archived by hand, not yet removed, or `tako/<id>` exists;
  - E1 and E33 rows carry `status` and `resume`; the 42.9 fixtures folded; no `.tako` text changes.

**react-engineer**
- `contract.ts` (`RunStatusEvent`, row `status`, `resume`), `data.ts` (E71 to E73), `fold.ts` and `archive.ts` on the same fixtures; row, filter, tab, header, picker, editor, result panel rounds (42.8).
- Tests: the label joins the current list by id, else the frozen label in italics; one click sets with the note field; Enter on the note keeps the status; Esc closes; the history lists every `run-status` newest first; a status that is not `end` opens its group; the filter shows only matching rows, keeps `! N` on group heads and the rail, merges equal labels across lists, falls back to All for a gone label, and survives a reload; the editor refuses a 13th status; the header's resume line and its gone form; the row shows the resume hint only within 7 days or when gone; the header line for an `end` status not yet in History; the result panel lists earlier rounds and offers Continue after a merge; the row is never a pill.

### 42.11 Out

Statuses on pipeline templates; a board or sub-groups by status; several filter choices at once; a colour per status; statuses that move by themselves (on merge, on a PR's checks, `pr-link` in the transcript); a list in the repository or shared with a team; writing `cleanupPeriodDays` for the user; continuing a discarded or stopped run; reminders; setting several runs at once; a status on E11 or E4 at creation; a status in commit messages or branch names; serving earlier rounds' diffs (`result.<n>.diff` stays on disk only).

### 42.12 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| `events.jsonl` is append-only and the only truth; the fold reads no config | law | overview.md:84-96, runner.md §1 |
| A POST writes one event, then acts; the UI changes on the event | law | api.md:49-51 |
| One writer per run log, under `runner.lock` | law | runner.md §6, Runner.rakumod `self!lock` |
| Side events skip `!emit`, which drops events after `run-stopped` | our code today | Runner.rakumod:245-249, 432-454 |
| `!with-runner` keeps a runner open for any started run | our code today, changed | Server.rakumod:2813-2820, ideas.md |
| Tako writes only `.tako/` and `~/.tako/`; never `~/.claude/settings.json` | law | overview.md |
| The language is fixed at 12 items | law | building-blocks.md §3 |
| `.tako/runs/` is ignored by git | our code today | runner.md:358 (R6) |
| `@NOT-A-START` is one list per side | our code today | State.rakumod:62, fold.ts:269 |
| A rename is not activity | our code today | State.rakumod:355, fold.ts:280-283 |
| History rule 2, derived on both sides | our code today, changed | State.rakumod:437-460, archive.ts:14-24 |
| E16 refuses a merged worktree | our code today, changed | Runner.rakumod:1947-1949, api.md §10.4 |
| A second `worktree-created` resets that worktree's record in the fold | our code today | State.rakumod:325-331, worktree.ts:52-57 |
| Merge removes the worktree and deletes `tako/<id>` | our code today | runner.md §12 step 5 |
| `--resume <id>` finds a session from any cwd; a turn appends to the same file | platform, measured | custom-status-constraints.md #2, #1 |
| Claude Code deletes transcripts idle for `cleanupPeriodDays` (30); Tako's processes never run that cleanup | platform, measured | custom-status-constraints.md #1 |
| A lost session starts fresh with a recap | our code today | Runner.rakumod:2207-2240 |
| Only needs-you gets a pill | design | style.md:61 |
| A group starts open when it needs you, holds the active tab or is live | our code today, changed | sideList.ts:9-14 |
| The run memo re-folds on a change of the log's size | our code today | api.md §15.4 |

### 42.13 Decided (2026-12-03)

1. **The list lives in `~/.tako/statuses.json`**, a default plus per-project lists (maintainer).
2. **A status keeps a run or chat in the list, even after a merge; the last status ("Done") lets it go to History by itself**, derived (maintainer).
3. **The left list:** a label per row **plus a filter by status** at the top (maintainer).
4. **After a merge, the chat goes on in the same run**, in a new round in a new worktree at the same path, merged again (maintainer; the round's shape is the architect's, veto in 42.7).
5. **The event stores the status id plus the label and `end` as they were when set** (conductor).
6. **An `until` in the past is `gone: true`**, even while the transcript is still there: the UI shows the recap wording, never a date gone by (conductor, after frontend QA).
7. **A round-2 tree that cannot be made waits with `failure` and offers only `retry`**: starting afresh would throw away the session, skip or Done would end an empty round (conductor, after backend QA).

## 43. Spend per project and per agent: Tako's share of the week

**Accepted 2026-12-04** ([ADR-042](decisions/ADR-042-spend-per-agent-and-project.md)).
The maintainer's ask (ideas.md "Spend per agent and per project") and his
four decisions (43.12 #1 to #4). Facts: the
[constraint check](notes/spend-per-agent-constraints.md), probe at $0.
No new event, no new file, no language item: one endpoint, E74, and a
Spend view.

**It corrects two lines.** §25.3 "No cost per card. The stream gives none."
and §34.8 "per call only tokens" are wrong. Every subagent `assistant` line
carries its own `usage` and `model`, and the `result` line's `modelUsage`
prices each model (note, finding 1). Cards still show no cost (43.10).

### 43.1 Where the numbers come from

| Fact | Source |
|---|---|
| What an execution cost, and when | `block-finished.cost` and the `cost` of `block-waiting` `turn`, at the event's `time` (State.rakumod:278, :294) |
| Who did it | That execution's `block-started.performer` |
| Which project | The folder the run lives in. A multi-repo run counts for its home project (§19) |
| How that cost splits by agent | The execution's stream file `blocks/<id>.<exec>.stream.jsonl` (§25.1), 43.2 |
| The week's level | The readings in `usage.json` and `usage.jsonl` (§20, §23.2, §31) |
| Dollars to a share of the week | 43.3, from `usage.jsonl` |

- **The log decides the amount and the time.** The stream decides only how
  an event's cost is split. The parts always add up to the event's cost.
- **Runs in History count.** Runs are never deleted (ADR-018), so the
  history goes back to the first run.
- **Not counted** (`gaps` in E74): imported runs (cost `null`, §8); an
  execution with no costed event (failed, then stopped or skipped); Tako
  calls outside runs (E35's fallback, E53, E68), which `usage.jsonl` holds
  without a project.
- **Tako reads only the stream files it wrote.** Never a transcript in
  `~/.claude/projects`.

### 43.2 Splitting an execution by agent

One pure function, `spend-by-agent(@lines)` in Claude.rakumod, over a
stretch of stream lines. It returns dollars per agent; the main thread
counts for the execution's performer.

1. **Each message once.** Keep the first `assistant` line of each
   `message.id`. Later lines with the same id repeat its `usage` (one line
   per content block; note, finding 1).
2. **Whose line.** No `parent_tool_use_id`: the main thread. Otherwise the
   subagent named by its `agent_id`.
3. **A nested subagent counts for the top one.** Walk up: the agent's
   `task_started` gives its `tool_use_id`, and the line holding that
   `tool_use` belongs to its parent. Stop at the agent whose call is on a
   main-thread line; its `subagent_type` names the row. A broken chain: the
   line's own `subagent_type`. The agent you or the conductor called is the
   one you tune.
4. **Weight** of a message: `input + 1.25 × cache_creation + 0.1 × cache_read + 5 × output`,
   from its `message.usage`, with the output corrected (below).
5. **Price** per model: the stretch's `result.modelUsage[model].costUSD` ÷
   the same weight of its `inputTokens`, `cacheCreationInputTokens`,
   `cacheReadInputTokens`, `outputTokens`. A message costs its weight × the
   price of its model.
6. **Shares.** Each agent's dollars ÷ the stretch's sum. The event's cost
   is split by these shares.

**Output tokens.** An `assistant` line carries the usage of the message's
start: input and cache are exact, output is far too low (v27: the lines
give 143 output tokens, `modelUsage` 4713). Per call (one `result`), in
this order:

1. **The main thread:** `result.usage`, its exact tokens (v27: 2789
   output, matching the main lines' input and cache exactly). Used when
   the main thread ran one model in the call; else its lines.
2. **Each subagent's last message:** the output in its `tool_use_result.usage`
   (the `user` line answering its call, nested calls too). Only that last
   message: `totalTokens` and `usage` describe the final call, not the
   subagent's sum, so they are no total (measured on v26, v27).
3. **The rest:** each model's `outputTokens`
   (`model_usage_since_last_result`, else `modelUsage`) minus the output
   known by 1 and 2, shared evenly by that model's other messages. When
   the rest is not more than their lines say, the lines stay.

Checked and dropped: the last line of a message id (it repeats the first
line's `usage`). The output per row then adds up exactly to
`modelUsage` (v26, v27). Per agent it stays an estimate: the stream holds
no final output for a subagent's earlier messages. Input that no line
carries (v27: 2605 of 2635, Claude Code's own side calls) belongs to no
row; the shares leave it out.

**Unsplit.** No `result` with `modelUsage`, a message whose model is not in
it, or no message with `usage`: the whole cost goes to the performer, and
`gaps.unsplit` counts the execution. No price table.

**Which stretch belongs to which event.** A chat's stream holds many
turns, and each costed event covers the turns since the one before. Walk
the `result` lines with `exec-totals`' running cost (Claude.rakumod:419).
An event takes the stretch up to the `result` where that running cost
reaches the sum of the execution's costed events so far (to $0.000001).
This is exact, because `!unrecorded-cost` writes each event's cost that way
(Runner.rakumod:2493). No `result` matches (a short or missing file): the
event takes the shares of the whole execution.

**One rule for all.** A pipeline stage, a Just Claude chat and a conductor
session are split alike. In a plain stage nearly all of it goes to the
performer.

### 43.3 From dollars to the week

`share` = dollars × `per_dollar_week`. It is an estimate, never a
measurement: readings are account-wide whole points (§20).

- `per_dollar_week` = `per_dollar` × `k`. `per_dollar` is §23.1's, unchanged:
  the factor New run already uses, for the 5-hour window.
- `k` turns 5-hour points into weekly points. Group the readings by
  `five_hour.resets_at`, as `per_dollar` does. For each window whose first
  and last readings share one `seven_day.resets_at`: `Δ5` and `Δ7`, last
  `used` minus first. Keep windows with `Δ5` ≥ 0.10. `k` = Σ `Δ7` ÷ Σ `Δ5`
  over the newest 20 kept. `k` counts all use, in Tako and outside, so use
  outside Tako cannot bend it.
- `null` when `per_dollar` or `k` is `null`: the view shows dollars and
  "window % unknown yet".

**What the estimate gets wrong, and how the view says so.**

| Bias | Effect | Shown as |
|---|---|---|
| Use outside Tako in the same 5-hour window raises `per_dollar` (§23.1) | Tako's share reads high, outside reads low | the tooltip; `outside` is never shown below 0 (43.6) |
| One factor for every model; Opus and haiku may use the window differently per dollar (unverified, note finding 3) | a row that is mostly haiku, or mostly Opus, is off | the tooltip |
| Both spread the per-window values apart | the factor is shaky | `factor.spread`: the 80th ÷ the 20th percentile (nearest rank) of the windows behind `per_dollar`. Above 2, or fewer than 3 windows: the view says "rough" |

**The ranking does not depend on the factor.** Every row uses the same
one, so sorting by share is sorting by dollars. Projects' dollars are exact
relative to each other; how a stage's cost splits between its agent and its
subagents is partly estimated (43.2), so agent rows are close, not exact.

### 43.4 Ranges

| `range` | From | To |
|---|---|---|
| `week` (default) | The current weekly window's start: the newest reading's `seven_day.resets_at`, moved on by whole weeks while it lies in the past (the slot is fixed, §32.1), minus 7 days. No reading ever: now − 7 days | now |
| `today` | Local midnight | now |
| `30d` | now − 30 days | now |
| `all` | The first event | now |

An event counts when its `time` lies in [from, to). "Outside Tako" exists
for `week` only: only the week has a level to compare with (§32.1 says why
a day has none).

### 43.5 Fresh and cheap

`Tako::Spend`, a class like Tako::Estimate. Memos in memory, nothing on
disk, each proven current by size and modified time (Attention.rakumod:6-14).

- **Per run:** its costed events (time, block, exec, performer, cost), keyed
  by the path of `events.jsonl`. Projects: E13's list, hidden ones
  included, as E38.
- **Per execution:** the shares of its stretches, keyed by the stream file.
  A grown file (a live chat) is read again only from after its last
  `result` line.
- **Lazy:** a stream file is read only when one of its costed events falls
  in the asked range. This week reads this week's streams, not all of them.
- **The factor:** a memo of `usage.jsonl`, as E38's.
- A restart empties the memos. The first E74 then reads what its range needs, once.

### 43.6 E74 `GET /api/spend?range=`

```json
GET /api/spend?range=week
200 {"range": {"name": "week", "from": "2026-11-28T22:00:00+01:00", "to": "2026-12-04T15:02:00+01:00"},
     "factor": {"per_dollar_week": 0.0041, "windows": 9, "spread": 2.6},
     "tako": {"cost": 31.20, "share": 0.128},
     "window": {"used": 0.46, "seen_at": "2026-12-04T14:58:00+01:00"},
     "outside": {"share": 0.332},
     "projects": [
       {"project": "-Users-you-dev-shop", "name": "shop", "cost": 18.40, "share": 0.075, "runs": 7,
        "agents": [
          {"agent": "backend-engineer", "cost": 7.10, "share": 0.029, "uses": 5, "stage": 5.90, "subagent": 1.20},
          {"agent": "claude", "cost": 6.30, "share": 0.026, "uses": 3, "stage": 6.30, "subagent": 0},
          {"agent": "echoer", "cost": 0.40, "share": 0.002, "uses": 6, "stage": 0, "subagent": 0.40}]}],
     "gaps": {"imported": 2, "unsplit": 1}}
400 {"error": "range: one of week, today, 30d, all."}
```

| Field | Rule |
|---|---|
| `range` | The name and the instants used, ISO 8601 with the local offset; `all`'s `from` with its first event's own offset (Rakudo knows only now's, wrong across a daylight-saving change) |
| `factor` | `per_dollar_week` (43.3), `null` when unknown. `windows`: how many windows `per_dollar` rests on (0 to 10). `spread`: `null` under 2 windows |
| `cost` | Dollars at API list price, two decimals, everywhere |
| `share` | A share of one weekly window, three decimals; above 1 is possible over 30 days or all time. `null` when `per_dollar_week` is `null` |
| `tako` | The sum over all projects |
| `window` | `week` only: the newest reading's `seven_day.used` and `seen_at`, when its `resets_at` is this range's end. Otherwise `null` |
| `outside` | `window.used − tako.share`, three decimals. `null` when `window` or `tako.share` is `null`. `{"share": null, "why": "above"}` when Tako's estimate is above the reading: the view never claims Tako filled the week |
| `projects` | Projects with a cost in range, largest `cost` first, then name. `runs`: runs with a costed event in range |
| `agents` | Per project, largest `cost` first. One row per name. `stage`: dollars as the main thread of executions it performed. `subagent`: dollars as a subagent, nested ones included (43.2). `claude` is the main thread of Just Claude and of a conductor. `uses`: its executions plus its subagent calls (`task_started`) in range |
| `gaps` | `imported`: imported runs with an event in range. `unsplit`: executions in range not split (43.2) |

Other methods: 405.

### 43.7 What the UI shows

**Where.** A sixth rail item, **Spend**, after Snippets (Rail.tsx, the
`VIEWS` list). And in the usage line (UsageLine.tsx), the `week` row
becomes a button that opens Spend on This week. One click either way.

**The range switch** at the top: [This week] [Today] [30 days] [All time].
Each time the view opens it shows This week.

**The headline**, This week:

> Tako ≈ 13% of this week · outside Tako ≈ 33% · week at 46% (as of 14:58)
> [■■■ Tako][▨▨▨▨▨▨▨ outside Tako][ free ]
> $31.20 at API list price · an estimate: Tako's dollars × one factor learned from your readings

| Facts | Instead |
|---|---|
| Another range | "Tako ≈ 140% of a week in the last 30 days", no outside part |
| `share` `null` | "Tako $31.20 at API list price · window % unknown yet"; dollars become the main number on every row |
| `outside.why` `above` | "outside Tako: can't tell, Tako's estimate is above the week's reading" |
| `window` `null` | No outside part; "no reading this week yet" |
| Rough (43.3) | "· rough" after "an estimate"; tooltip "The windows behind the factor vary 2.6×: use outside Tako, or models that use the window differently" |

Tooltip on "outside Tako": "Use Tako did not make: Claude Code in a
terminal, VS Code, claude.ai. Tako sees only its own calls."

**The rows.** One per project, open, with its agents under it:

> **shop** ≈ 7.5% · $18.40 · 59% of Tako's
>   backend-engineer ≈ 2.9% · $7.10 · 5 uses · stage $5.90 · subagent $1.20
>   Claude (main thread) ≈ 2.6% · $6.30 · 3 uses
>   echoer ≈ 0.2% · $0.40 · 6 uses · subagent

- The share in plain type, dollars muted. Under 0.1%: "< 0.1%".
- "% of Tako's" is `cost` ÷ `tako.cost`, computed in the UI.
- `claude` reads "Claude (main thread)".
- A Just Claude chat's subagents are rows of their own: "use the repo
  agents" shows which repo agent cost what.
- **Sort:** [Spend] (default) or [Name], one switch for both levels. A
  project folds by clicking its name.
- **The gaps line** at the foot, when not 0: "Not counted: 2 imported runs
  (no cost recorded). 1 execution counted wholly for its agent, not split by
  subagent (an older stream)."
- Asked again on open, on a range switch, and every 60 s while the page is
  visible.

### 43.8 Fixtures

Recorded from the real server.

| Path | Content |
|---|---|
| `web/fixtures/spend/week.json` | 43.6's example: 3 projects; a pipeline run, a Just Claude chat with `echoer` and a nested subagent, a conducted run; `spread` 2.6 (rough); `gaps` |
| `web/fixtures/spend/today.json`, `30d.json`, `all.json` | The same projects; `window` and `outside` `null`; `all` with a share above 1 |
| `web/fixtures/spend/unknown.json` | `per_dollar_week` `null`: every `share` `null` |
| `web/fixtures/spend/above.json` | `outside` is `{"share": null, "why": "above"}` |
| `t/fixtures/spend/` | One project, runs whose `blocks/` hold: `v26-nested.jsonl` (nesting), `v27-bugfix.jsonl` (repeated ids), probe 2's stream (two models, sums to `total_cost_usd`), a two-turn chat, an old stream with no `modelUsage`; and a `usage.jsonl` |

The fixture server answers E74 from `web/fixtures/spend/` by `range`
(`fixtureSpend.ts`).

### 43.9 Build checklist and tests

**raku-engineer**
- `spend-by-agent` in Claude.rakumod; `week-factor` and the per-window
  values behind `per-dollar` in Usage.rakumod (`per-dollar` keeps its
  answer); `Tako::Spend`; E74 in Server.rakumod.
- Tests (`t/58-spend.rakutest`):
  - probe 2's stream: the agents' dollars add up to `total_cost_usd` within $0.000001; haiku and sonnet priced apart;
  - a repeated `message.id` counts once (v27: 3 repeats);
  - a nested subagent counts for its top agent (v26);
  - a two-turn chat: each `turn` wait gets its own stretch; the parts add up to each event's cost;
  - no `modelUsage`, or no stream file: all to the performer, `unsplit` 1;
  - ranges: a stale `resets_at` rolls forward by whole weeks; no reading gives now − 7 days; an event on the boundary;
  - `k` and `per_dollar_week` from a hand-made `usage.jsonl`; `null` with no window; `spread` `null` under 2;
  - `outside` below 0 gives `why: "above"`; other ranges give `null`;
  - runs in History are counted; imported runs only in `gaps`;
  - memo: a second E74 reads no file; a grown stream is read from after its last `result`; a stream out of range is not read;
  - `400` on a bad `range`.

**react-engineer**
- `contract.ts` (`Spend`), `data.ts` (E74), `fixtureSpend.ts`,
  `SpendView.tsx`, the rail item, the usage line's week button.
- Tests: one click from the rail and from the week row; This week on open;
  the four ranges; each case of 43.7's headline table; no share without
  "≈"; no outside number with `why: "above"`; `share` `null` makes dollars
  the main number; Spend and Name sorting at both levels; "< 0.1%";
  "Claude (main thread)"; the gaps line.

### 43.10 Out

Cost on a subagent card (§25.3) or on the canvas; fixing `exec-totals`'
token counts, which leave subagents out (note, finding 2); reading
`~/.claude` transcripts for use outside Tako; one factor per model; a
budget per agent or per project; charts over time; calls outside runs
(E35's fallback, E53, E68) as a row; the cost of executions that end with
no costed event; storing the split in events; export.

### 43.11 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The log is the only truth; amounts and times come from it | law | overview.md, runner.md §1 |
| Window readings are account-wide whole points; no call or agent has its own % | platform | §20, note finding 3 |
| Every subagent `assistant` line has `usage`, `model`, `message.id`, `agent_id`, `subagent_type` | platform, measured (2.1.332) | note finding 1 |
| One message with N content blocks gives N lines with the same `usage` | platform, measured | note finding 1 |
| `modelUsage[*].costUSD` adds up to `total_cost_usd`; `costBasis` is `"list"` | platform, measured | note findings 1, 3 |
| The cache-write weight 1.25 | platform, unverified | note finding 1 |
| One `per_dollar` fits every model | unverified | note finding 3, §23.7 |
| Use outside Tako raises `per_dollar` | our code today | §23.1 |
| `total_cost_usd` is a running total per session; each costed event takes the difference | our code today | Claude.rakumod:419, Runner.rakumod:2493 |
| Every execution's stream file is kept; runs are never deleted | our code today | §25.1, ADR-018 |
| An imported run's cost is `null` | our code today | §8 |
| An execution's cost is on `block-finished` and on `turn` waits | our code today | State.rakumod:278, :294 |
| Memos proven by size and modified time | our code today | Attention.rakumod:6-14, Estimate.rakumod |
| The weekly window is a fixed slot | platform, measured | §32.1 |
| Tako writes only `.tako/` and `~/.tako/` | law | overview.md |
| Tako reads no `~/.claude/projects` transcript for this | rule (maintainer, 2026-12-04) | this section |

### 43.12 Decided (2026-12-04)

1. **Unit:** the share of the weekly window, from cost × the factor Tako
   learns; dollars at list price muted; said plainly to be an estimate (maintainer).
2. **Range:** this week by default; today, 30 days and all time (maintainer).
3. **Subagents** split in this slice, from the stream files Tako keeps; each
   message once; nested ones walked up (maintainer).
4. **Outside Tako:** "Tako's share" plus "outside Tako" from the readings,
   never a claim to the whole window (maintainer).
5. **Architect's, veto here:** a nested subagent counts for its top agent; a
   multi-repo run for its home project; "outside Tako" for the week only;
   `k`, from the readings, turns the 5-hour factor into a weekly one.
6. **Output tokens** come from `result.usage` for the main thread and
   `tool_use_result.usage` for each subagent's last message, the rest of
   `modelUsage` shared evenly (43.2): the first lines undercount output 33×
   on v27 (conductor, after backend build).

## 44. Scheduled runs: a LaunchAgent runs `tako fire`

**Accepted 2026-12-04** ([ADR-043](decisions/ADR-043-scheduled-runs.md)).
The maintainer's ask (ideas.md #9, schedules first) and his four decisions
(44.16 #1 to #4). Facts: the [constraint check](notes/scheduled-runs-constraints.md),
with a launchd probe. One config file, one log file, five endpoints (E75 to
E79), one field on `run-started`, two commands. No language item: a
schedule is a saved E11 body plus a time, not part of the pipeline.

### 44.1 Where schedules live: `~/.tako/schedules.json` (44.16 #5)

One file for all projects, written as `rules.json` is (temp file, then
rename). It is config, not state: what happened is in the run logs and 44.5.

```json
{"version": 1,
 "schedules": [
   {"id": "shop-update-docs-0700", "project": "/Users/you/dev/shop", "pipeline": "update-docs",
    "parameters": {"task": "Bring docs/ in line with yesterday's code changes."},
    "skipped": [], "days": "weekdays", "time": "07:00",
    "budget": {"cost": 3.0}, "on": true, "created": "2026-12-04T16:10:00+01:00"}]}
```

| Field | Rule |
|---|---|
| `id` | `<project name>-<pipeline>-<hhmm>`, lower-case, other characters to `-`, `-2`, `-3` on a clash. Never changes, also when the schedule is edited, so its label stays |
| `project` | The main folder, absolute. The API speaks E13 ids |
| `pipeline`, `parameters`, `skipped` | As E11's `template`, `parameters`, `skipped`. The `task` parameter is the task text |
| `days` | `weekdays` (Mon to Fri) or `daily`. Nothing else |
| `time` | `HH:MM`, 24-hour, local time |
| `budget` | Required. §23.4's shape: `five_hour`, `cost`, or both |
| `on` | `false`: the LaunchAgent is removed, the entry stays |

**A bad file is a `409`, never replaced** (44.16 #7). E75 to E79 answer
`409 {"error": "<path>: <what is wrong>; fix or delete it first."}` when the
file does not parse, is no plain file, an entry is not an object
(`schedule 2 is not an object`), or an entry's `id` is not one the rule
above makes: only `a-z`, `0-9` and `-` (`the schedule id "../x" is not a
schedule id (a-z, 0-9 and -)`). Such an id never reaches a plist path.
Nothing writes the file until it is fixed by hand.

**Why not per project** (`<project>/.tako/schedules.json`): a project's
`.tako/` may be committed and shared, but a LaunchAgent belongs to one
user on one Mac. One file matches one folder of LaunchAgents, and the list
view shows every project's schedules at once.

### 44.2 The LaunchAgent

One per schedule that is on. Written by E76 and E77, removed by E77 and
E78, and by `tako schedule uninstall`.

| Rule | Value |
|---|---|
| Label | `local.tako.schedule.<id>`, as Tako.app is `local.tako.app` |
| File | `~/Library/LaunchAgents/<label>.plist`. Tako writes, loads and removes only files with this prefix |
| Program | `/usr/bin/env raku -I<checkout>/lib <checkout>/bin/tako fire <id> --port <port>`. `env` finds `raku` on the recorded `PATH`, so a Rakudo upgrade does not break it (ADR-035) |
| Environment | `EnvironmentVariables`: the server's own values of `PATH LANG LC_* TAKO_CLAUDE TAKO_WEB GIT_SSH GIT_SSH_COMMAND` (the list in `App.rakumod:17`, exported for reuse), only those set |
| Working folder | `~` (like `tako app open`); the project comes from the schedule |
| When | `StartCalendarInterval`: five dicts (`Weekday` 1 to 5, `Hour`, `Minute`) for `weekdays`, one (`Hour`, `Minute`) for `daily`. `RunAtLoad` `false` |
| Output | `StandardOutPath` and `StandardErrorPath`: `~/.tako/fire.log` |
| Process | `ProcessType` `Standard` (unspecified means throttled CPU and I/O). `AbandonProcessGroup` `true`: the server that `tako fire` starts is in its process group, and launchd would kill it when `tako fire` exits |
| Load | `launchctl bootout gui/<uid>/<label>` (an error for a job that is not loaded is ignored), then `launchctl bootstrap gui/<uid> <file>` |
| Never | root, `sudo`, `/Library/LaunchDaemons`, `pmset`, waking the Mac |

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>local.tako.schedule.shop-update-docs-0700</string>
  <key>ProgramArguments</key><array>
    <string>/usr/bin/env</string><string>raku</string><string>-I/Users/you/dev/Tako/lib</string>
    <string>/Users/you/dev/Tako/bin/tako</string><string>fire</string>
    <string>shop-update-docs-0700</string><string>--port</string><string>8256</string></array>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>/opt/homebrew/bin:/Users/you/.local/bin:/usr/bin:/bin</string>
    <key>LANG</key><string>en_US.UTF-8</string></dict>
  <key>WorkingDirectory</key><string>/Users/you</string>
  <key>StartCalendarInterval</key><array>
    <dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>7</integer><key>Minute</key><integer>0</integer></dict>
    <!-- Weekday 2 to 5 alike -->
  </array>
  <key>RunAtLoad</key><false/>
  <key>ProcessType</key><string>Standard</string>
  <key>AbandonProcessGroup</key><true/>
  <key>StandardOutPath</key><string>/Users/you/.tako/fire.log</string>
  <key>StandardErrorPath</key><string>/Users/you/.tako/fire.log</string>
</dict></plist>
```

**When it fires** (`man launchd.plist`): at the time if the Mac is awake;
otherwise at the first wake after it. Several missed times give one fire.
launchd starts no second copy of a job while one runs.

**A stale plist.** If the checkout moves or `PATH` changes, switching the
schedule off and on (E77) writes the plist again. Nothing repairs it by itself.

**`tako schedule uninstall`** (macOS): boots out and removes every
`local.tako.schedule.*` plist and sets every schedule `on: false`. It
leaves other plists alone. This is the clean-up when Tako goes.

### 44.3 `tako fire <id> [--port 8256]`

What the LaunchAgent runs. It meets the server only at the API (E1, E13, E79).

1. **Log.** If `~/.tako/fire.log` is over 5 MiB, rename it to `fire.log.1`.
   Each fire ends with one line there:
   `2026-12-05T07:00:12+01:00 shop-update-docs-0700 fired 2026-12-05-update-docs-bring-docs-in-line`
   (or `skipped open (<run>)`, `skipped daily-budget`, `failed: <text>`).
2. **Server.** `app-open` (App.rakumod:314) with `--idle-stop 60` and an
   `open-url` that opens nothing. It reuses a Tako that answers, whether a
   terminal one or the app's. If it gets nothing, or the port is taken by
   another program, `tako fire` appends a `failed` line to 44.5's log
   itself (the server cannot) and exits 1. No alert.
3. **Fire.** `POST /api/schedules/{id}/fire` (E79). On `skipped` or
   `failed`, it writes the log line and exits 0.
4. **Keep the Mac awake while the run works.** On `fired`, it starts
   `caffeinate -i -w <own pid>`. Every 30 s it reads the run's row from E1
   of the project. While the row has `state` `running` and no `waits`
   (§15.1), it holds on. Anything else releases it: a wait (a gate, a
   question, a refused permission, a chat's turn), a pause, the end. It
   also releases after three failed reads in a row. On release it stops
   caffeinate and exits 0. If `tako fire` is killed, `-w` ends caffeinate.
5. **The server stops by itself.** A server started with `--idle-stop`
   stops 60 s after nothing works and no page is open (§37.3). An armed
   budget reset counts as working, as today. A terminal Tako keeps running.

Only `tako fire` calls E79. The UI has no "Run now" in this slice.

### 44.4 When a fire is skipped

E79 checks these in order, under one lock per schedule:

| Case | Outcome |
|---|---|
| No such id | `404` (the line goes to `fire.log` only) |
| `on` is `false` (a plist left over) | `skipped`, `why: "off"` |
| **Last run still open** (44.16 #3): the newest run of this project whose `run-started.schedule.id` is this id, and its facts (§15.1) show `state` `running` or `paused`, or any wait (a chat's turn too), or `worktree.state` `open`, or `committed` with `files` not empty | `skipped`, `why: "open"`, `run`: that run |
| **Daily budget pauses new runs** (§32.5: mode `pause`, ahead of pace) | `skipped`, `why: "daily-budget"`, `error`: E11's text (44.16 #6) |
| E11's checks fail (template gone, does not parse, a blank task, folder gone) | `failed`, `error`: E11's `400` text |
| Otherwise | `fired`: E11 steps 1 to 5 with the schedule's body and budget, never `daily_budget: false` |

A run that is merged, discarded, or `committed` with no files is not open.
A run in History is never open. Two different schedules may run at once:
each run has its own worktree (ADR-012).

**Where the run starts** (44.16 #2): exactly as a run started by hand. It
works in a worktree whose base is the main folder as it is at that moment,
uncommitted and untracked changes included (ADR-012). Only templates whose
E15 `tree` is `worktree` can be scheduled. Optional interactive blocks
start switched off, as in `tako run`. The conductor is always Tako.

**Budget** (44.16 #4): the schedule's budget goes into `run-started` and is
checked before every stage (§23.4). The daily check also applies before
every stage (§32.5).

### 44.5 The history: the run's own log, plus a log of skips and failures

**A fired run is recorded only in its own log.** `run-started` gains `schedule`:

```json
{"seq":1,"time":"2026-12-05T07:00:09+01:00","type":"run-started","pipeline":"update-docs","parameters":{"task":"Bring docs/ in line with yesterday's code changes.","context":""},"skipped":[],"conductor":"tako","budget":{"cost":3.0},"schedule":{"id":"shop-update-docs-0700","when":"weekdays 07:00"}}
```

`when` is frozen, so a run still says how it started after its schedule is
edited or deleted. It uses the app's day words: `weekdays 07:00` for
`weekdays`, `every day 07:30` for `daily`. Only E79 writes `schedule`; E11 ignores it in a body.

**Skips and failures have no run**, so they go to
`~/.tako/schedule-log.jsonl`, append-only, one line each, written before
E79 answers:

```json
{"time":"2026-12-08T07:00:04+01:00","schedule":"shop-update-docs-0700","outcome":"skipped","why":"open","run":"2026-12-05-update-docs-bring-docs-in-line"}
{"time":"2026-12-09T09:12:30+01:00","schedule":"shop-update-docs-0700","outcome":"skipped","why":"daily-budget","error":"The week is at 21%; today's pace allows 20%. Start anyway, or wait until tomorrow 00:00."}
{"time":"2026-12-10T07:00:05+01:00","schedule":"shop-update-docs-0700","outcome":"failed","error":"There is no template \"update-docs\" in shop."}
```

A schedule's history is a fold of both sources, newest first. Its runs come
from the first line of each run's `events.jsonl` in its project, memoised
by size and modified time as E36's `imported` is. Its lines come from the
schedule log. The log never repeats what a run log says.

### 44.6 E75 `GET /api/schedules`

```json
GET /api/schedules
200 {"schedules": [
  {"id": "shop-update-docs-0700", "project": "-Users-you-dev-shop", "pipeline": "update-docs",
   "parameters": {"task": "Bring docs/ in line with yesterday's code changes."}, "skipped": [],
   "days": "weekdays", "time": "07:00", "budget": {"cost": 3.0}, "on": true, "installed": true,
   "next": "2026-12-08T07:00:00+01:00",
   "last": {"time": "2026-12-05T07:00:09+01:00", "outcome": "fired",
            "run": "2026-12-05-update-docs-bring-docs-in-line",
            "facts": {"state": "finished", "waits": [], "worktree": {"branch": "tako/2026-12-05-update-docs-bring-docs-in-line", "state": "committed", "files": ["docs/api.md"]}}},
   "history": [{"time": "2026-12-05T07:00:09+01:00", "outcome": "fired", "run": "2026-12-05-update-docs-bring-docs-in-line"}]}]}
```

| Field | Rule |
|---|---|
| order | By project name, then `time` |
| `installed` | The plist file exists. A live check, never stored. `on` with `installed` `false`: "not installed" |
| `next` | The next local instant after now that matches `days` and `time`; `null` when off. "Or the first wake after" is the UI's words |
| `last` | The newest history entry. For `fired`: `facts` (§15.1) of the run, so the UI words it with the same function as a run row. `null`: never fired |
| `history` | The newest 10 entries: `fired` with `run`, `skipped` with `why` (and `run` for `open`), `failed` with `error` |

### 44.7 E76 `POST /api/schedules`: create or replace

```json
POST /api/schedules
{"project": "-Users-you-dev-shop", "pipeline": "update-docs",
 "parameters": {"task": "Bring docs/ in line with yesterday's code changes."}, "skipped": [],
 "days": "weekdays", "time": "07:00", "budget": {"cost": 3.0}}
200 {"id": "shop-update-docs-0700", "installed": true}
200 {"id": "shop-update-docs-0700", "installed": false, "error": "launchctl bootstrap: 5: Input/output error"}
400 {"error": "A schedule needs a budget: a share of the 5-hour window, dollars, or both."}
400 {"error": "days: weekdays or daily."}
400 {"error": "time: HH:MM, 24-hour, like 07:00."}
400 {"error": "\"solo\" works in your main folder. A schedule starts only pipelines that work in their own worktree."}
400 {"error": "Run has problems: line 4, start \"update-docs\": \"doc-writer\" is no known agent — ..."}
400 {"error": "raku is not on the PATH Tako would record (/usr/bin:/bin:/usr/sbin:/sbin). Start Tako from Tako.app or from a terminal where raku runs."}
404 {"error": "There is no project -Users-you-dev-shp."}
```

- With `"id"` in the body, it replaces that schedule and keeps `on`.
  Without it, it creates one, `on: true`.
- It checks like E11 steps 1 and 3 and writes nothing in the project. A
  warning, not a `400`, when `claude` is not on the recorded `PATH`
  (`"warning"` in the `200`).
- **It refuses what Run refuses** (44.16 #7): a `400` with E11's words for
  a draft pipeline (`The template "x" has no blocks yet.`), one that does
  not parse, one the project's framework does not offer, a blank task, an
  agent or block problem; and the `solo` text above for a pipeline that
  works in the main folder. E79 checks all of it again at fire time
  (`failed`, the same words).
- In order: write `schedules.json`, then the plist, then `launchctl`.
  When `launchctl` fails, the schedule is saved and `installed` is `false`.

### 44.8 E77 `POST /api/schedules/{id}/switch`, E78 `POST /api/schedules/{id}/delete`

```json
POST /api/schedules/shop-update-docs-0700/switch
{"on": false}
200 {"on": false, "installed": false}
404 {"error": "There is no schedule shop-update-docs-0700."}

POST /api/schedules/shop-update-docs-0700/delete
{}
200 {"deleted": "shop-update-docs-0700"}
```

E77 `on: false`: write the file, then `bootout`, then remove the plist.
`on: true`: write the file, write the plist again, then `bootstrap`. E78:
`bootout`, remove the plist, remove the entry. The runs it started keep
`schedule`, and the schedule log keeps its lines.

### 44.9 E79 `POST /api/schedules/{id}/fire`

Body `{}`. The rules of 44.4. Always `200` once the id is known; the
outcome is in the body.

```json
POST /api/schedules/shop-update-docs-0700/fire
200 {"outcome": "fired", "run": "2026-12-05-update-docs-bring-docs-in-line", "project": "-Users-you-dev-shop", "seq": 1}
200 {"outcome": "skipped", "why": "open", "run": "2026-12-05-update-docs-bring-docs-in-line", "project": "-Users-you-dev-shop"}
200 {"outcome": "skipped", "why": "daily-budget", "error": "The week is at 21%; today's pace allows 20%. ..."}
200 {"outcome": "failed", "error": "There is no template \"update-docs\" in shop."}
404 {"error": "There is no schedule shop-update-docs-0700."}
```

### 44.10 E1 and E33 rows gain `schedule`

`schedule`: the run's `run-started.schedule` (`{"id", "when"}`), else `null`.

### 44.11 What the UI shows

**Schedule… on a pipeline row** (Pipelines view, next to Run). It is shown
only when the template's `tree` is `worktree` and it has no `problem`. It
opens New run's form: the task, the parameters, the optional blocks, and
the budget with E38's estimate. Under it:

> Days: [Weekdays] [Every day] · Time: [07:00]
> Budget (required): [ ] % of the 5-hour window [ ] $
>
> Starts from your folder as it is then, uncommitted changes included.
> At 07:00 if your Mac is awake, otherwise once when it next wakes. Tako
> keeps the Mac awake while the run works; closing the lid still puts it to sleep.
> Skipped while its last run is still open: running, waiting for you, or
> with a result to merge.
> [Save schedule]

Save stays disabled until a budget is set. When the daily budget's mode is
`pause`, one more line: "When your daily budget pauses new runs, that day's
run is skipped." A `200` with `installed: false` shows its `error` and
[Try again] (E77 on).

**Schedules**: a group at the top of the Pipelines view, for all projects.
One row per schedule:

> **update-docs** · shop · weekdays 07:00 · budget $3.00 · [● On]
> next: Mon 07:00 (or the first wake after)
> last: Fri 07:00 · done · result to merge · [Open run]

| `last` | Words |
|---|---|
| `fired` | The run's words (§15.1, status.ts), with [Open run]: one click to its tab |
| `skipped` `open` | skipped: last run still open · [Open run] |
| `skipped` `daily-budget` | skipped: daily budget reached |
| `skipped` `off` | skipped: schedule was off |
| `failed` | failed: `error` |
| `null` | not run yet |

- **On/off** is one click (E77), with no confirmation. When off: "off", no `next`.
- `on` and not `installed`: "not installed · [Install again]" (E77 on).
- **Edit** opens the same form, filled in (E76 with `id`). **Delete** asks
  "Delete this schedule? Runs it started stay." (E78).
- Clicking a row folds out `history`: one line per entry, in the same words.
- A pipeline row with a schedule that is on shows "scheduled · weekdays 07:00".

**A scheduled run in the run list and the run header**: a clock mark plus
the muted words "scheduled · weekdays 07:00". It is readable without colour.

### 44.12 Fixtures

| Path | Content |
|---|---|
| `web/fixtures/schedules/list.json` | E75 with four schedules: last `fired` with a result to merge; `skipped` `open`; `failed`; off. One `on` with `installed: false` |
| `web/fixtures/scheduled-run/events.jsonl`, `graph.json` | A recorded `update-docs` run whose `run-started` has `schedule`, ending with a result to merge |
| `t/fixtures/schedules/` | `schedules.json`, `schedule-log.jsonl`, the expected plists for `weekdays` and `daily`, a project with runs in each open and closed case of 44.4 |

The fixture server answers E75 from `list.json`, and E76 to E78 from memory
(`fixtureSchedules.ts`). E79 has no fixture: the UI never calls it.

### 44.13 Build checklist and tests

**raku-engineer**
- `Tako::Schedule`: the file, `next-fire`, the plist text, the skip rules,
  the history fold. Every outside program (`launchctl`, `caffeinate`) and
  every folder (`agents`, `home`) is passed in, as in Tako::App.
- E75 to E79 and `schedule` on E1 and E33 in Server.rakumod;
  `run-started.schedule` through the E11 path. `tako fire` and
  `tako schedule uninstall` in bin/tako (macOS only, as `tako app`).
- **Never the real LaunchAgents.** TakoTest already gives a scratch HOME.
  It also sets `TAKO_LAUNCHCTL` to a stub that appends its arguments to a
  file, and dies at load if a test would reach `/bin/launchctl`. Tako uses
  `TAKO_LAUNCHCTL` when it is set.
- Tests (`t/59-schedules.rakutest`):
  - the plist: label, program, only the recorded variables, five dicts for `weekdays` and one for `daily`, `RunAtLoad` false, `AbandonProcessGroup` true, `ProcessType` Standard; `plutil -lint` in `xt/` on macOS only;
  - E76: each `400`; `solo` refused; the file is written before the plist and before `launchctl`; replace keeps the id; the stub gets `bootout`, then `bootstrap gui/<uid> <file>`; a failing stub gives `installed: false`;
  - E77 off and on, E78: the plist goes and comes back; the entry stays on off and goes on delete; runs keep `schedule`;
  - E79: `fired` writes `run-started.schedule` and the budget, and no `daily_budget: false`; `skipped` `open` for running, paused, a gate, a chat's turn, `open` worktree, `committed` with files, stopped with files; not skipped for merged, discarded, `committed` with no files, or a run in History; `daily-budget` in `pause` mode ahead, fired in `warn`; `off`; `failed` for a missing template; every skip and failure is one log line, written before the answer;
  - `next-fire`: Friday 08:00 weekdays gives Monday 07:00; daily before and after the time; across 2026-03-29 and 2026-10-25;
  - `tako fire` against a fake server: caffeinate starts with `-i -w <pid>` only on `fired`; it is stopped at the first row with a wait, a pause or an end, or after three failed reads; no server gives a `failed` line and exit 1; `fire.log` rolls at 5 MiB;
  - `tako schedule uninstall` removes only `local.tako.schedule.*` in the scratch folder and leaves a foreign plist.
- **Checked by hand on macOS**, once, in a scratch schedule:
  - it fires 2 minutes ahead;
  - with the lid closed over the time, it fires once at wake;
  - the server outlives `tako fire`;
  - `pmset -g assertions` shows caffeinate while the run works and not after;
  - whether a Power Nap dark wake fires it;
  - with the Mac off over the time, there is no catch-up.

**react-engineer**
- `contract.ts` (`Schedule`, `ScheduleEntry`, `schedule` on run rows),
  `data.ts` (E75 to E78), `fixtureSchedules.ts`, `SchedulePanel.tsx`, the
  Schedules group in the Pipelines view, the clock mark on run rows and the header.
- Tests:
  - Schedule… appears only for `worktree` templates with no problem;
  - Save is disabled with no budget, and the three wording lines are always shown;
  - the daily-budget line appears only in `pause` mode;
  - each row of 44.11's `last` table, with Open run one click to the tab;
  - on/off is one click; "not installed" shows Install again; Delete confirms;
  - the history folds out;
  - a scheduled run shows its mark in the list and the header.

### 44.14 Out

Git-event triggers; Linux (systemd timers) and Windows (Task Scheduler);
waking the Mac (`pmset`, root) and 07:00 sharp; catching up a fire missed
while the Mac was off; other day patterns (custom days, intervals, monthly);
Run now; notifications when a scheduled run needs you; Claude-conducted and
Just Claude schedules; per-stage model and effort; a base on `HEAD`; caffeinate
for runs started by hand (the parked idea stays parked); repairing a stale
plist by itself; a schedule in `.tako` text.

### 44.15 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The Mac idle-sleeps after 1 minute; launchd fires at the next wake, several missed times as one | platform, measured + man page | note finding 2 |
| Waking the Mac needs root (`pmset`) | platform | `man pmset:35` |
| `caffeinate -i` stops idle sleep only, not a closed lid | platform | `man caffeinate` |
| A launchd job starts with a bare `PATH` and `cwd` `/` | platform, measured | note finding 3 |
| A plist outside `~/Library/LaunchAgents` lasts until logout | platform | note finding 1 |
| launchd kills a job's process group when it exits, unless `AbandonProcessGroup` | platform, **verified** (runner.md V32: without it the child died within 4 s; with it the child lived on) | `man launchd.plist`; V32 |
| An app-started Tako stops 60 s after its last page, unless something works | decided | ADR-036 |
| A run's base includes uncommitted work | decided | ADR-012 |
| New runs get `409` while the daily budget pauses | decided | §32.5 |
| A refused tool ends a stage waiting; it does not hang | our code today | Runner.rakumod:1284-1290 |
| The log is the only truth; write first, then act | law | overview.md, runner.md §1 |
| Tako writes only `.tako/`, `~/.tako/` and its own app and plists | law, with the exceptions of ADR-035 and this section | overview.md |

### 44.16 Decided (2026-12-04)

1. **Timing:** the time if the Mac is awake, else once at the first wake
   after. No root, no `pmset`. `caffeinate -i` while the scheduled run works (maintainer).
2. **Base:** the working folder as it is then, uncommitted changes
   included, as a run started by hand; the UI says so (maintainer).
3. **Overlap:** skip while the schedule's last run is open (running,
   waiting for him, or with an unmerged result), and show why (maintainer).
4. **Budget:** required per schedule; the daily budget's pause applies too (maintainer).
5. **Architect's, veto here:** one `~/.tako/schedules.json` for all
   projects, not per project; only `weekdays` or `daily`; the server
   applies the skip rules (E79), and `tako fire` is a thin client; fired
   runs are recorded only in their own log, and the schedule log holds
   only skips and failures; a paused run counts as open; only worktree
   pipelines conducted by Tako.
6. **Architect's, veto here:** when the daily budget pauses new runs, the
   fire is **skipped**, not started paused. This is E11's rule for every
   new run. A run started paused would resume at 00:01 without caffeinate
   and would block the next fire as open.
7. **Conductor, after QA (2026-12-04):** a bad `schedules.json` entry (not
   an object, or an `id` outside `a-z`, `0-9`, `-`) gets the house answer of
   a broken file, a `409` "<path>: <what is wrong>; fix or delete it first."
   from E75 to E79, never a `500`, and the file is never replaced. E76
   refuses whatever Run (E11) would refuse for that pipeline, with Run's words.

## 45. Claude accounts: which login runs each run, chat and stage

**Accepted 2026-12-06** ([ADR-044](decisions/ADR-044-claude-account-per-run.md)).
The maintainer's decisions are 45.15 #1 to #7. The facts come from the
[constraint check](notes/accounts-constraints.md), with $0 probes. This
section adds one config file, a usage folder per extra account, six
endpoints (E80 to E85), and an `account` field on existing events and
bodies. No language item: a pipeline's account is saved in `~/.tako`, never
in its `.tako` file, and a run's account is a start option, like model and
effort (§24).

### 45.1 The registry: `~/.tako/accounts.json`

Config, not state. It is written as `schedules.json` is (temp file, then
rename), and only by E81 and E82.

```json
{"version": 1,
 "accounts": [
   {"id": "default", "name": "Work", "dir": null,
    "email": "you@corp.example", "org": "Corp", "plan": "team", "logged_in": true,
    "checked": "2026-12-06T09:10:00+01:00"},
   {"id": "private", "name": "Private", "dir": "/Users/you/.tako/accounts/private",
    "email": "you@example.com", "org": null, "plan": "max", "logged_in": true,
    "checked": "2026-12-06T09:12:00+01:00"}]}
```

| Field | Rule |
|---|---|
| `id` | Fixed. It goes into logs and paths. `a-z`, `0-9`, `-`, 1 to 24 characters, starting with a letter. Made from the name at E81: lower-case, other characters become `-`, then `-2`, `-3` on a clash |
| `default` | The one account with `dir: null`: Claude Code's own login (VS Code's). Always present and never removed. **It runs with `CLAUDE_CONFIG_DIR` unset** (45.14). It is also the fallback of 45.2 |
| `name` | Shown in the UI. 1 to 40 characters, can be changed (E81). `default` starts as "Default" |
| `dir` | Absolute. Tako makes `~/.tako/accounts/<id>/` (mode 0700) and nothing inside it. Claude Code fills it at login |
| `email`, `org`, `plan`, `logged_in` | From the last E82: `email`, `orgName`, `subscriptionType`, `loggedIn` of `claude auth status --json`. `null` before the first check |
| `checked` | When E82 last ran for this account |

- **Missing file:** E80 answers one account, `default`, never checked. Every
  run behaves as today.
- **A bad file** (does not parse, an entry is not an object, a bad `id`, a
  second `dir: null`, or a `dir` that is not absolute): E80 to E84 answer
  `409` "<path>: <what is wrong>; fix or delete it first." The file is
  never overwritten (§44.1's rule).
- **Tako never reads credentials**: no Keychain item, no
  `.credentials.json`, no token in the environment. `CLAUDE_CODE_OAUTH_TOKEN`
  and `CLAUDE_SECURESTORAGE_CONFIG_DIR` are not used (45.14).
- **`managed`** (in answers, not in the file): `plan` is `team` or
  `enterprise`. The organization's managed settings may apply to every
  process on that account (45.9).

### 45.2 Which account a launch uses

The first row that gives a value wins.

| Order | Source |
|---|---|
| 1. A chat's next turn | E5 `answer` or E16 `account` |
| 2. A chat's later turns | The `account` of its last turn-starting event |
| 3. This run's choice for the block | `run-started.stages[<block>].account` |
| 4. The run | `run-started.account.id` |

`run-started.account` is resolved once, at start (E11, E4, E79), from:
the body's `account` (a change at New run or Start) → the pipeline's saved
account (E84) → the project's own (E83) → `default`. `from` records which
of them gave it: `run`, `pipeline`, `project` or `default`. A schedule's
body has no `account`: its runs use the pipeline's saved account, like
every other run of that pipeline.

An unreadable `~/.tako/projects.json` is never "no saved account": E11 (New
run, a chat too), E4 (Start) and `tako run` refuse with `409` "<path> is
not valid JSON; fix or delete it first", nothing written, and E79 answers
`failed` with that error, logged on the schedule's row (E75's `account` is
then null). None of them falls to `default`.

```json
{"seq":1,"type":"run-started","pipeline":"release","parameters":{…},"conductor":"tako",
 "account":{"id":"default","from":"pipeline"},
 "stages":{"review":{"account":"default"}}}
```

- **Always written**, also with one account. A run with no `account` (from
  before, or imported) ran on `default`.
- **Frozen.** Recovery, retries, `afresh`, loop rounds, run again (§30) and
  E16 all use it. Changing the pipeline's or the project's account never
  moves a started run.
- **`stages[<block>].account`** is the E11 and E4 `stages` value of §24.2,
  with one more key. It follows the same refusals. One more refusal: in a
  run conducted by Claude (§34), every stage runs in one session, so
  `400` "A run conducted by Claude runs in one session, so on one account."
- **A multi-repo stage** (§19) uses the run's account unless `stages` names one.
- **A frozen id missing from the registry:** `block-failed`, class
  `cannot-start`, with "The account private is no longer set up in
  ~/.tako/accounts.json."
- **Tako's own small calls** use the project's account (E83, else
  `default`): E53's commit draft and E68. So no private
  project's text reaches the work account unasked.

### 45.3 The environment: `claude-env`

`claude-env` (Claude.rakumod:292) takes the account. It is used for stages
and E35 (:818) and for chats (:1137).

| Account | Environment |
|---|---|
| `default` | `CLAUDE_CONFIG_DIR` **removed**, even when the shell that started Tako set it |
| any other | `CLAUDE_CONFIG_DIR=<dir>` |

Everything else stays the same. `--setting-sources project,local`
(ADR-006), Tako's plugin linking `~/.claude/skills` (Claude.rakumod:143-153)
and `--mcp-config` from `~/.claude.json` (:941) are the same for every
account. So skills, MCP servers and Tako's rules are shared (45.15 #6).

### 45.4 Events

| Event | New field |
|---|---|
| `run-started` | `account`: `{id, from}` (45.2). `stages[<block>].account` when given |
| `block-started` (stage or chat) | `account`: the id this launch uses. Always set |
| `block-continued`, reason `answer` or `chat` | `account`. When it differs from the chat's previous turn, also `account_from` (the old id) and `transcript: "copy"` (45.8) |
| `human-answered` | `account` as sent, absent when not sent (as `model`) |
| `run-paused`, reason `budget` | `account`: whose reading reached the budget (45.6) |

Write first: the account is known before the launch, so it goes on the
event written before it. No new event type.

### 45.5 Usage per account

Each reading is filed under the account Tako started the process with.
The stream and `/usage` never name one (45.14).

| What | `default` | Another account `<id>` |
|---|---|---|
| Newest reading, history (readings and costs) | `~/.tako/usage.json`, `usage.jsonl`, as today | `~/.tako/usage/<id>/usage.json`, `usage.jsonl` |
| `record-usage` from a stream's `rate_limit_event` (Claude.rakumod:1161, Usage.rakumod) | the process's account | the same |
| One read at a time (`%usage-reads`, Claude.rakumod:694-697) | keyed by account, not by home | the same |
| E35's back-off | per account | per account |
| Dollars-to-% factor (§23.1) | from that account's `usage.jsonl` | the same |

No migration. Past readings were all made with `default`, so they stay
valid where they are.

**E35** takes `account` (absent: `default`) and answers for that account.
It runs `/usage` with that account's environment.

```json
POST /api/usage/refresh
{"max_age": 300, "account": "private"}
200 {"account": "private", "usage": {"five_hour": {...}, "seven_day": {...}, "seen_at": "...", "pace": {...}}, "refreshed": true}
400 {"error": "There is no account \"privat\"."}
```

**E33** keeps `usage`, `pace` and `daily_budget` for `default`, so older
pages still work. It gains `accounts`: one entry per account, in registry
order.

```json
"accounts": [
  {"id": "default", "name": "Work", "plan": "team", "managed": true, "logged_in": true,
   "usage": {...}, "pace": {...}, "daily_budget": {"days": ["mon","tue","wed","thu","fri"], "mode": "pause"}},
  {"id": "private", "name": "Private", "plan": "max", "managed": false, "logged_in": true,
   "usage": {...}, "pace": {...}, "daily_budget": {"days": ["sat","sun"], "mode": "warn"}}]
```

E1 and E33 run rows gain `account`: the account in use. That is the
`account` of the newest `block-started` or turn-starting `block-continued`,
else `run-started.account.id`, else `default`.

### 45.6 Budgets, the estimate, spend and schedules, per account

| Consumer | Rule |
|---|---|
| **Run budget `five_hour`** (§23.4) | Checked before each stage against **that stage's account's** freshest reading. If the reading is older than 10 minutes, Tako first refreshes it with that account (Runner.rakumod:992-1000). `run-paused` names `account`. `resumes_at` is that account's reset. `cost` budgets are unchanged: dollars of this run |
| **Daily budget** (§32) | `~/.tako/daily-budget.json` keeps its top-level keys for `default`. It gains `accounts: {"<id>": {days, mode}}` for the others. An account with no entry gets the default setting (Mon to Fri, `warn`). Each account's pace comes from its own reading. E55 takes `account`. E11's `409` checks the run's account. The check before each stage uses the stage's account |
| **Estimate** E38 | The body takes `account` and `stages`, as E11 does. Each stage row gains `account`. `five_hour` and `per_dollar` are for the run's account, stages on it only. `other_accounts: [{account, cost, five_hour, per_dollar}]` covers stages on another account |
| **Spend** E74 | `?range=&account=` (absent: `default`). Only executions whose `block-started.account` is that account, chat turns by their turn-starting event's. That account's factor and reading give `share`, `window` and `outside`. The answer gains `account` |
| **Schedules** (§44) | No field of their own. E79 resolves 45.2 at fire time: the pipeline's saved account, then the project's, then `default`. E75 rows show that account. The daily-budget skip uses it |
| **Rate-limit pause** of a stage (Claude.rakumod:323-327) | Unchanged. It is per process, so per account already |

**Never moved by itself** (45.15 #3). When one account's window is full,
Tako pauses or warns as today. It never starts the work on another account.

### 45.7 Endpoints E80 to E84

**E80 `GET /api/accounts`.** The registry, plus `managed` and `login` (the
command to run in a terminal). The folder is quoted:
`CLAUDE_CONFIG_DIR='<dir>' claude auth login` (a `'` in it becomes `'\''`),
and on Windows the PowerShell form `$env:CLAUDE_CONFIG_DIR='<dir>'; claude auth login`
(a `'` doubled). `default`'s is `claude auth login`.

```json
GET /api/accounts
200 {"accounts": [
  {"id": "default", "name": "Work", "dir": null, "email": "you@corp.example", "org": "Corp", "plan": "team",
   "logged_in": true, "managed": true, "checked": "2026-12-06T09:10:00+01:00", "login": "claude auth login"},
  {"id": "private", "name": "Private", "dir": "/Users/you/.tako/accounts/private", "email": null, "org": null, "plan": null,
   "logged_in": false, "managed": false, "checked": null,
   "login": "CLAUDE_CONFIG_DIR='/Users/you/.tako/accounts/private' claude auth login"}]}
```

**E81 `POST /api/accounts`: add, or rename.** Without `id`, it adds an
account: it makes the folder (0700), then writes the file. With `id`, it
only changes `name`.

```json
POST /api/accounts
{"name": "Private"}
200 {"account": {"id": "private", "name": "Private", "dir": "/Users/you/.tako/accounts/private", "logged_in": false, "checked": null,
     "login": "CLAUDE_CONFIG_DIR='/Users/you/.tako/accounts/private' claude auth login"}}
POST /api/accounts
{"id": "default", "name": "Work"}
200 {"account": {"id": "default", "name": "Work", ...}}
400 {"error": "name: 1 to 40 characters."}
404 {"error": "There is no account \"privat\"."}
```

A folder that already exists is reused: the check then shows whether it
holds a login. Tako never runs `claude auth login` itself, because the
login needs a browser and a person.

**E82 `POST /api/accounts/check`.** Runs `claude auth status --json` for one
account (`{"id": "private"}`) or for all of them (`{}`). Each call uses that
account's environment, runs in `~/.tako/tmp/usage`, and times out after
15 s. It stores `email`, `org`, `plan`, `logged_in` and `checked`, then
answers as E80. When a call fails or `loggedIn` is false, the account gets
`logged_in: false` and keeps its last email and plan. If the reported
`configDirectory` is not the entry's `dir` (or `~/.claude` for `default`),
the account gets `problem` in the answer: "Claude Code reads
/x instead of /y for this account." The file never stores a problem.
The UI calls E82 when the Accounts panel opens and when "Check" is pressed.

**E83 `POST /api/projects/{p}/account`.** Sets the project's own account,
as E23 sets its framework. `null` clears it. It is written to
`~/.tako/projects.json` under `accounts`, keyed by the real path. E13 rows
gain `account`: the stored id, or `null`.

```json
POST /api/projects/-Users-you-dev-blog/account
{"account": "private"}
200 {"project": {"id": "-Users-you-dev-blog", "name": "blog", ..., "account": "private"}}
400 {"error": "There is no account \"privat\"."}
```

**E84 `POST /api/projects/{p}/pipelines/{name}/account`.** Saves the
pipeline's account, for example `release` always on `default`. `null`
clears it. `name` is any pipeline E15 lists for the project, shipped ones
included. E15 template rows gain `account`: the saved id, or `null`.

```json
POST /api/projects/-Users-you-dev-shop/pipelines/release/account
{"account": "default"}
200 {"pipeline": "release", "account": "default"}
400 {"error": "There is no account \"privat\"."}
404 {"error": "There is no pipeline \"relase\" in shop."}
```

- **Store:** `~/.tako/projects.json`, next to `frameworks` and `accounts`,
  keyed by the project's real path, then the pipeline's name. It is written
  under the server lock (temp file, then rename). The store is personal,
  because account ids exist only on this machine.

  ```json
  {"projects": ["/Users/you/dev/blog"],
   "accounts": {"/Users/you/dev/blog": "private"},
   "pipeline_accounts": {"/Users/you/dev/shop": {"release": "default", "update-docs": "private"}}}
  ```

- **Rename** (E43) copies the entry to the new name and keeps it under the
  old one, so a ready run that still names the old pipeline resolves to the
  same account, never silently to the project's, `default` or the work seat.
  A `projects.json` that does not parse refuses the rename first: `409`
  "<path> is not valid JSON; fix or delete it first".
  **Archive** (§17) keeps the entry, so a restored pipeline has it again.
  An entry whose pipeline is gone does no harm and is never read.

**E85 `POST /api/accounts/{id}/remove`.** Removes the entry from
`~/.tako/accounts.json` under the lock, then answers as E80. The account's
folder (its login) is never deleted, and its usage files stay. Projects
and pipelines that saved the id keep it: their runs then fail
`cannot-start` "The account <id> is no longer set up in
~/.tako/accounts.json." (45.2) until an account of that id is added again
or another is saved.

```json
POST /api/accounts/private/remove
{}
200 {"removed": "private", "accounts": [{"id": "default", ...}]}
400 {"error": "default is Claude Code's own login; it cannot be removed."}
404 {"error": "There is no account \"privat\"."}
409 {"error": "<path>: <what is wrong>; fix or delete it first."}
```

- **Built-in pipelines** (shipped, e.g. `bugfix`, `quick`, `solo`): E84
  saves their account per project exactly as for a project's own, and a
  run of them resolves it (`from: "pipeline"`).

**Existing bodies:** E11 and E4 take `account` (a change at Start, for
this run only) and `stages[<block>].account`.
E5 (`choice: "answer"` on a chat's `turn` wait only, as `model` in §24.2)
and E16 take `account`. E38, E55, E74 and E35 take it as listed
above. An unknown id is a `400` everywhere. An account that is not logged
in is not refused: the launch fails as in 45.10.

### 45.8 A chat switches account

1. E5 `answer` (or E16) carries `"account": "private"`. The chat's current
   account is `default`.
2. **Write first:** `human-answered`, then `block-continued` with
   `account: "private"`, `account_from: "default"`, `transcript: "copy"`.
3. Close the live process (Runner.rakumod:2187-2193, as for a model change).
4. **Copy.** Find `<session>.jsonl` under the old account's `projects/*/`.
   The old account's folder is `dir`, or `~/.claude` for `default`. Copy it
   into the same-named folder under the new account's `projects/`, plus the
   `<session>/` folder beside it when there is one. Each file goes to a temp
   name, then is renamed. This replaces a stale copy from an earlier switch.
   The source stays.
5. **Resume** with `--resume <session>` in the new environment. The
   conversation goes on whole (measured with the fake API).
6. **The copy fails** (no source, write error): Tako starts fresh with the
   recap of `!session-fallback` (Runner.rakumod:2327-2355). It writes
   `block-continued`, reason `session-lost`, with `detail`: "copying the
   conversation to private failed: <error>; started fresh with a recap". If
   the copy works but the resume says "No conversation found", today's
   fallback takes over as it is.

A stage's own retries and question answers resume in the account of its
`block-started`, so they never copy. A new stage under another account is a
new session and needs no copy.

### 45.9 The work seat's managed settings (45.15 #4)

**E66** gains `account`: `{id, name, plan, org, managed}` for the run's
account (with `run`), else the project's resolved account. Each `managed`
account the run uses adds one row:

```json
{"force": "enforced", "kind": "managed", "text": "Corp's managed settings may apply to runs on Work (Team). Tako cannot list them.", "where": null, "source": "account default"}
```

`where` lists the stages when only some of them run on that account. The
machine-wide managed file row (§40.4) stays, and it applies to every account.

### 45.10 Not logged in

A process on an account with no login fails before its first call. When
the result's text says it is not logged in (Claude Code's "Not logged in"
or "Please run /login"; the exact words are checked with the fake, 45.13),
the block fails with `block-failed`, class `cannot-start`, and does not
retry. The `detail` is "Private is not logged in. Run in a terminal:
CLAUDE_CONFIG_DIR='/Users/you/.tako/accounts/private' claude auth login" (E80's
`login`, so the PowerShell form on Windows). In
a chat, the turn wait follows with that text.

### 45.11 What the UI shows

**One account: only the chip and the rail icon show** (2026-12-08). The
Account chip, the rail icon and the Accounts panel always show. Every other
item below appears only once the registry has two or more accounts. One
exception: while `accounts.json` does not read (E80 `409`), no chip shows;
the rail icon opens the Accounts panel, which shows E80's words.

- **Accounts panel**: from the Account chip's menu, the rail icon, the
  usage line's ⋯ → Accounts…, and the project's settings.
  It lists each account as `name · email · plan`, with "not logged in" when
  that is so. Below that: [Rename] and [Add account…]. Add asks for a name,
  then shows the `login` command with [Copy], and
  "Run this once in a terminal, then press Check." [Check] calls E82.
- **Account chip** (always, even with one account): every run tab and chat
  header shows "Account: <label> ▾". Its menu lists the accounts, then
  "Add account…" and "Manage accounts…" (both open the Accounts panel).
  With two or more: a chat run switches here (45.8), and the chat has no
  picker of its own; a run not yet started sets its Start account; a
  started run shows its account, or each stage's under "mixed", read-only.
  An account since removed shows as "private (missing)".
  New run and Start show the same chip (maintainer 2026-12-08); a pick
  sets this run's account; the chip is the only place for it. With two or
  more accounts their menu adds "Save Work for <pipeline>" (E84) and "Set
  Work for <project>" (E83) after the accounts; each saves the account the
  chip shows at once. One already saved there reads "Saved for <pipeline>"
  ("Saved for <project>"), greyed out.
- **Rail icon**: "Claude accounts" in the rail foot, next to the bell (§47).
  It opens the Accounts panel.
- **Account picker**: `[Private · Max ▾]`. Accounts that are not logged in
  are greyed out with "not logged in". It appears in these places:
  - **the pipeline row** in the Pipelines view, two lines (2026-12-09):
    a name line (the full name, never cut, then its saved account, muted
    `· Work`) and an action line (▶ Run · Schedule… · Account… (E84) ·
    Archive). New run's and Start's chip ("Save Work for <pipeline>")
    save it too;
  - New run and Start: no "Account" row under Options (their chip picks
    the run's account); "Per stage…" gains an account column (§24.6
    rules, field by field);
  - a pipeline stage's chat, next to the model (a chat run's is its
    Account chip);
  - the project's settings, next to the framework (E83).

  The Schedule… form shows the pipeline's account as text, with "Change
  it on the pipeline row".
- **A switch in a chat** shows under the input: "Tako copies this
  conversation to Private. The first turn there costs more (no shared cache)."
- **Rows and headers**: the run row adds a muted `· Private` (E1 `account`).
  The run header's Account chip shows "Account: Private" when every stage
  uses one account, "mixed" otherwise (each stage's account in the tooltip). Stage details
  show "Account: Private (pipeline)", naming 45.2's `from`.
- **Run header, two rows** (2026-12-09). Row 1: project · run name, the
  state pill, Pause / Stop. Row 2: the setting chips in full (Set status,
  Rules, Ticket, Account, model), then folder and pipeline as quiet text,
  and the "! … · your turn" wait chip. No chip is cut or folded away.
- **Usage box** (bottom left): one full block per account, the one in use
  by the active tab first and marked. Each block: the name, the 5h and
  week bars, the daily budget (pace row and setting), and the Spend link;
  with no reading yet, "no reading yet" and ↻. An account not logged in is
  one line, "<name> · not logged in" and "Log in…" (opens the Accounts
  panel), no ↻ (2026-12-09). With one account it looks as before. The page polls E35 for each logged-in account (§31.3:
  `max_age: 300`).
- **Spend**: an account switch at the top (E74 `account`).
- **Rules panel**: the `managed` row of 45.9.
- **Never silently on the work seat** (45.15 #4). New run and Start always
  name the account on their chip ("Account: Work ▾"). The Schedule… form
  says so when the resolved account is `managed` and comes from `default`:
  "Runs on Work (Corp, Team): neither this pipeline nor this project has an
  account of its own. Corp's settings apply." The line informs; it does
  not block.

### 45.12 Fixtures

| Path | Content |
|---|---|
| `web/fixtures/accounts/list.json` | E80: `default` (Team, managed, logged in), `private` (Max, logged in), `spare` (never checked, not logged in) |
| `web/fixtures/templates-with-accounts.json` | E15 with `release` saved on `default`, `update-docs` on `private`, the rest `null` |
| `web/fixtures/all-runs-two-accounts.json` | E33 with `accounts` for two accounts and rows with `account` |
| `web/fixtures/account-switch/events.jsonl`, `graph.json` | A recorded `solo` chat that switches from `default` to `private` at turn 3 (45.4 fields), then a fourth turn |
| `web/fixtures/account-switch-lost/events.jsonl` | The same, with the copy failing: the `session-lost` event and its detail |
| `web/fixtures/mixed-accounts/events.jsonl`, `graph.json` | A `bugfix` run with `account` from `project` and `stages.review.account`, recorded while `review` works |
| `t/fixtures/accounts/` | `accounts.json` (good, and each bad case of 45.1), two scratch config dirs with `projects/<slug>/<session>.jsonl`, `auth status --json` replies (logged in, logged out, wrong `configDirectory`) |

Recorded from the server with the fake Claude (`TAKO_RECORD_FIXTURES=1`).
The fixture server answers E80 from `list.json`, and E81 to E84 from memory.

### 45.13 Build checklist and tests

**raku-engineer**
- `Tako::Accounts`: the file, ids, `resolve` (45.2), `env-for`, the check
  (parsing `auth status --json`), and the transcript copy. The home folder
  and the `claude` command are passed in.
- `claude-env(:$account)` and every caller; `record-usage`, `usage-refresh`,
  `read-usage`, the factor and the pace take the account.
  `transcript-dir` and `cleanup-days` (Statuses.rakumod:153, Claude.rakumod:127)
  read the account's folder, so §42.6 "Can resume until" is right for runs
  on other accounts.
- Server: E80 to E84, `account` on E15 rows, E43 carrying the entry, the
  fields of 45.5 to 45.9; Runner: 45.2, 45.4, 45.8, 45.10.
- The fake claude learns `auth status --json` (from `CLAUDE_CONFIG_DIR`) and
  records `CLAUDE_CONFIG_DIR` for each call. TakoTest's scratch HOME keeps
  every test away from the real Keychain.
- Tests (`t/60-accounts.rakutest`):
  - `claude-env`: `default` removes `CLAUDE_CONFIG_DIR` even when the base
    has it; another account sets it;
  - resolution: each row of 45.2 and each `from` (`run` beats `pipeline`
    beats `project` beats `default`); frozen through recovery, run again
    and E16; changing E84 or E83 after start moves nothing; a conducted run
    refuses `stages.account`; a missing id is `cannot-start`;
  - E84: saves, clears with `null`, `404` for an unknown pipeline, `400`
    for an unknown account; E43 rename copies the entry (a broken
    `projects.json` is a `409`); archive and restore
    keep it; a schedule's fire uses the saved account (`from: "pipeline"`);
  - a stream on `private` writes only `~/.tako/usage/private/`, never
    `usage.json`; two accounts' refreshes run at once, the same account's
    once;
  - a `five_hour` budget and the daily pause check the stage's account;
    `run-paused` names it; E38, E74 and E79 per account;
  - switch: the events are on disk before the copy; the copy replaces a
    stale target and keeps the source; a missing source gives `session-lost`
    with the detail and a recap; the resume runs with the new
    `CLAUDE_CONFIG_DIR`;
  - E81: folder 0700, id rules, `default-2`; E82: the three replies; each
    bad file is a `409`, never overwritten;
  - not logged in: `cannot-start`, no retry, the login command in `detail`;
  - no code path in `lib/` names `.credentials.json`, `security`,
    `CLAUDE_CODE_OAUTH_TOKEN` or `CLAUDE_SECURESTORAGE_CONFIG_DIR` (in `xt/`).
- **Checked by hand once, with both real accounts**:
  - E82 shows both emails and plans;
  - a chat switches work → private → work and its first turn on each
    side answers (thinking signatures, 45.14);
  - the work account's `plan` reads `team` or `enterprise`;
  - Claude Code's not-logged-in words match 45.10.

**react-engineer**
- `contract.ts` (`Account`, `account` on rows, events and bodies), `data.ts`
  (E80 to E84), `fixtureAccounts.ts`, `AccountsPanel.tsx`,
  `AccountPicker.tsx`, the usage line per account, and Spend's switch.
- Tests:
  - with one account, no picker, no row mark, the usage box unchanged;
  - with two, the picker in all four places; logged-out accounts are greyed;
  - the pipeline row shows its saved account and sets it from its menu
    (E84); New run preselects it with "(pipeline)", and a change there
    sends `account` without saving it; the Schedule… form shows it as text;
  - the switch warning; the header's "mixed";
  - the work-seat line only for `managed` from `default`;
  - Add shows the command with Copy and Check;
  - the usage box shows one full block per account, the active tab's
    marked, "no reading yet" with ↻ for an account without a reading;
  - the run header's two rows and the pipeline row's two lines (45.11).

### 45.14 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| One Keychain item per `CLAUDE_CONFIG_DIR`, so two logins live side by side | platform, measured | note finding 1 |
| `CLAUDE_CONFIG_DIR=~/.claude` is another login and `.claude.json`; `default` must leave it unset | platform, measured | note finding 1 |
| `claude auth status --json` names email, org, plan, folder; $0, no model call | platform, measured | note finding 1 |
| The stream and `/usage` never name the account | platform, measured | note finding 2 |
| A resume in another account finds the chat after one file copy | platform, measured with the fake API | note finding 4 |
| The other account accepts the old turns' thinking signatures | **unverified**; the recap is the fallback | note finding 4; hand check 45.13 |
| `subscriptionType` is `team` or `enterprise` for a seat | inferred (the probe saw `pro`, `max`) | hand check 45.13 |
| A prompt cache belongs to one organization; the first turn after a switch pays full input | law | note finding 4 |
| MCP OAuth tokens and managed settings follow the login | platform, inferred | note finding 3 |
| Skills reach every account through Tako's plugin | our design, measured | Claude.rakumod:143-153; runner.md V28 |
| `CLAUDE_CODE_OAUTH_TOKEN` (no usage scope, a year-long token) and `CLAUDE_SECURESTORAGE_CONFIG_DIR` (undocumented, wrong label) are rejected | decided | note finding 5 |
| The log is the only truth; write first, then act | law | overview.md, runner.md §1 |

### 45.15 Decided (2026-12-06)

1. **Accounts:** a default account; each project can set its own; a
   pipeline or a chat can override it (maintainer).
2. **Switching:** each stage can run under its own account; a chat can
   switch and keeps its whole conversation, because Tako copies the
   transcript (maintainer).
3. **Never moved by itself:** a full window pauses or warns as today (maintainer).
4. **The work account is a Team or Enterprise seat:** show that its
   managed settings apply; never put a project on it silently (maintainer).
5. **Usage and the window count per account**; the usage line shows each
   (maintainer).
6. **Skills and commands stay shared** for all accounts (maintainer).
7. **The account is saved per pipeline** (maintainer, 2026-12-06): each
   pipeline remembers its account; every run of it and its schedules use
   it unless changed at Start. Order: stage, then Start or chat, then the
   pipeline, then the project, then `default`. Stored in `~/.tako`, not in
   the `.tako` file. **Architect's, veto here:** the store is
   `~/.tako/projects.json` `pipeline_accounts` (E84), set only on the
   pipeline row; a schedule has no account of its own; ids are fixed and
   names can change; the fallback is always `default`, Claude Code's own
   login; `default` keeps today's usage files, with no migration.
8. **Architect's, veto here:** a daily budget per account, with the default
   setting where none is set; a switch replaces a stale copy in the target
   and leaves the source; Tako's small calls (E53 draft, E68) use the
   project's account; a run conducted by Claude has one account; the
   work-seat line informs and does not block.
9. **Conductor, after QA (2026-12-06):** E43 copies a pipeline's saved
   account to the new name and keeps the old entry, and refuses the rename
   (`409`) while `projects.json` does not parse; a chat switch whose round is
   retried still copies the transcript; the login command quotes the folder,
   and is the PowerShell form on Windows.
10. **Conductor, after the product check (2026-12-06):** an unreadable
   `projects.json` refuses starts and fails schedule fires (`409`, as E43),
   never `default`; the managed row says "may apply" until the hand check
   confirms the seat value (45.14).
11. **Conductor, after the UX check (2026-12-06):** E85 removes an account's
   entry (never `default`, never its folder or usage files; saved ids stay
   and their runs fail `cannot-start`); E84 treats built-in pipelines as a
   project's own.
12. **Maintainer, 2026-12-08 (accounts were too hidden behind ⋯):** every
   run tab and chat header always shows an "Account: <label> ▾" chip, even
   with one account; a "Claude accounts" icon in the rail foot, next to the bell,
   opens the Accounts panel; ⋯ → Accounts… stays. This amends 45.11's "One
   account: nothing changes": the chip and the rail icon show with one
   account; the other pickers still hide (45.11).
13. **Maintainer, 2026-12-09 (the UI got packed with a second account):**
   the run header is two rows (state and actions; then the chips in full,
   folder, pipeline, the wait chip); a pipeline row is a name line and an
   action line; the usage box shows a full block per account, the active
   tab's marked. Layout only: no endpoint or event changes (45.11).

### 45.16 Out

Deleting an account's folder or login; Tako moving work between accounts by
itself; an account in `.tako` text; saving a pipeline's account from
Start or the builder; a schedule's own account; a default other
than `default`; Xcode's login folder; session import, project discovery and
"last used" from another account's `projects/` (they read `~/.claude`
only); `tako run --account`; listing an organization's managed settings;
a per-project rule "never on account X"; `--fork-session` on a switch;
personal commands in Tako's plugin (ideas.md:28).

## 46. A schedule that needs you shows from anywhere

**Accepted 2026-12-06** ([ADR-045](decisions/ADR-045-schedule-needs-you.md)). The idea
(ideas.md:34): a schedule that failed or is not installed shows only in
the Pipelines view's Schedules list, read only while that view shows
(App.tsx:453-456). It joins the one "needs you" count. No new endpoint,
no new event, nothing new on disk: E33 gains one field, the UI one rule.

### 46.1 The rule: which schedules need you

Facts from the server, the rule in `status.ts` (`scheduleNeedsYou`), as §15.1.

| Schedule (E75's own fields) | Needs you |
|---|---|
| `on`, `installed` `false` (it will never fire) | **yes** |
| `on`, `last.outcome` `failed` (E79 refused it, or `tako fire` found no Tako) | **yes** |
| `on`, `last` `fired` | no: the run's own row counts if it needs you (§15.1) |
| `on`, `last` `skipped` `open` | no: the open run is already a row |
| `on`, `last` `skipped` `daily-budget`, `budget_pauses` `true` (that budget still pauses) | **yes** (46.6 #3) |
| `on`, `last` `skipped` `daily-budget`, `budget_pauses` `false` (that budget is now `warn` or `off`) | no (46.6 #6) |
| `on`, `last` `skipped` `off` (a plist left over) | no |
| `on`, `last` `null` (not run yet) | no |
| `on` `false` | never, whatever `last` says |
| `schedules.json` does not read (§44.1's `409`) | **yes, once**: no schedule can fire |

**Missed fires do not count:** nothing records them. launchd fires once at
the next wake and never after a Mac that was off (§44.2); `schedule-history`
folds only runs and log lines (Schedule.rakumod:280-285).

### 46.2 E33 gains `schedules` and `schedules_error`

```json
GET /api/all-runs
200 {"projects": [...], "usage": {...},
     "schedules": [
       {"id": "shop-update-docs-0700", "project": "-Users-you-dev-shop", "pipeline": "update-docs",
        "days": "weekdays", "time": "07:00", "on": true, "installed": true, "budget_pauses": false,
        "last": {"time": "2026-12-10T07:00:05+01:00", "outcome": "failed",
                 "error": "There is no template \"update-docs\" in shop."}}],
     "schedules_error": null}
```

- `schedules`: every schedule, E75's order. Fields as E75; `last` without
  `facts` (`time`, `outcome`, and `why`, `run`, `error` when set).
- `budget_pauses` (E33 and E75): `true` when the daily budget of the account the schedule's
  fires use (E79's: pipeline, project, `default`, §45.2) is in `pause` mode; `warn` and `off` give `false`.
- **One fold for `last`:** E75's (Server.rakumod:3446-3454) moves into one
  sub that E33 and E75 both call, so the two never disagree.
- `schedules_error`: E75's `409` text when `schedules.json` does not read,
  then `schedules: []`. E33 itself never fails for it. No file: `[]`, `null`.
- **Cheap at 5 s:** `schedules.json` and `schedule-log.jsonl` are read again
  only when their size, modified or changed time changes (as `usage`, §20), and so are
  `projects.json` and `daily-budget.json` for `budget_pauses`; one stat
  per plist; runs from the run memo (§15.4). No `next`, no `history`, no account.

### 46.3 What the UI shows

| Where | Shows |
|---|---|
| Rail, Runs item | `! N` counts runs **and** schedules that need you; the label stays "Runs, N waiting for you" |
| Top of the Runs list | One line per schedule that needs you, above the groups (words below) |
| Schedules list (Pipelines) | Such a row gets §15.1's marks: `!`, "waiting for you" in bold, the double left border |

| Case | The line (readable without colour: `!` and bold words) |
|---|---|
| failed | `! waiting for you · schedule update-docs · shop · failed Wed 07:00: There is no template "update-docs" in shop.` |
| skipped, daily budget | `! waiting for you · schedule update-docs · shop · skipped Wed 07:00: daily budget reached` |
| not installed | `! waiting for you · schedule update-docs · shop · not installed` |
| file | `! waiting for you · schedules: <schedules_error>` |

A schedule both not installed and failed says "not installed": Install again is the fix that comes first, and the
Schedules row puts the marks on its "not installed" line, not on "last:".
Install again on such a schedule does not clear it: the line turns into its
"failed …" words until a newer fire.

**A click** opens the Pipelines view, reads E75, scrolls to that schedule's
row and focuses it: the `focus` that a save uses today (ScheduleList.tsx:93-101).
The fix is there: Install again (E77 on), Edit (E76), Off, Delete. The file
line opens the view, which shows E75's `409` words.

**It clears** only when the facts change, at the next E33 tick (46.6 #1):
installed again, switched off, deleted, or a newer fire that neither failed
nor was skipped for the daily budget. A daily-budget skip also clears when that
budget is set to `warn` or `off` (`budget_pauses` `false`), and shows again if it goes
back to `pause` while that skip is still the last fire (46.6 #6). A fix by Edit stays
flagged until the next fire. Nothing is dismissed or stored.

### 46.4 Fixtures and tests

- `web/fixtures/all-runs-schedules.json`, recorded by
  `t/61-schedule-needs-you.rakutest` with `TAKO_RECORD_FIXTURES=1`:
  `failed`; `on` not installed; `failed` then `fired`; `skipped`
  `daily-budget` (its budget still `pause`); `skipped` `daily-budget` (its
  budget now `warn`); `skipped` `open`; off with `last` `failed`. Three need
  you. A second file, `web/fixtures/all-runs-schedules-error.json`, with
  `schedules_error` (a `schedules.json` that is not valid JSON).
- **Decided (2026-12-06):** a schedule that `schedules.json` reads but E33
  cannot show (an entry without `project`) gives `schedules: []` and
  `schedules_error` "The schedules cannot be read: <message>"; E33 still
  answers `200`.
- Raku checks the facts of each case and that E33's `last` equals E75's;
  TypeScript checks `scheduleNeedsYou` over the same file, then the rail
  count, the line's words, the click, and that Install again clears it.
- `fixtureServer().allRuns()` reads the schedules from `fixtureSchedules`'
  memory, so E77 in recorded mode clears the line.

### 46.5 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The logs are the only truth; no "seen" flag is stored | law | overview.md, runner.md §1 |
| The server sends facts, the UI words them | decided | §15.1 |
| The UI builds against recorded fixtures | law | overview.md:65-67 |
| launchd tells no one a job failed or was unloaded; `installed` is a live stat of the plist file, not of the loaded job | platform | §44.2; Server.rakumod:3458 |
| A LaunchAgent that cannot start `tako fire` (moved checkout, no `raku`) writes only to `fire.log`, never to the schedule log: it shows as nothing, not as failed | platform + our code | §44.2 "A stale plist"; Schedule.rakumod:322-346 |
| Without launchctl (Linux, Windows) the bootstrap fails and the plist is removed, so every `on` schedule there is "not installed" and counts | our code today | Schedule.rakumod:216-220 |
| `failed` lines come from E79 and from `tako fire` itself | our code today | Server.rakumod:3553; Schedule.rakumod:330-346 |
| E75 is read only in the Pipelines view; the rail counts only runs | our code today | App.tsx:453-456, 1401; Rail.tsx:63-69 |
| E33 is polled every 5 s while the page shows | decided | §18.2 |

### 46.6 Decided (2026-12-06)

1. **Clears by facts only** (maintainer): a newer fire that neither failed
   nor was skipped for the daily budget, Install again, Off, or Delete. No
   Dismiss, no new endpoint, nothing written.
2. **One count** (maintainer): the rail's `! N` on Runs, plus one line per
   schedule atop the Runs list.
3. **A daily-budget skip counts** (maintainer, against the architect's
   "no"): a skipped day is work that did not happen, so it is seen from anywhere.
4. **Architect's, veto here:** E33 carries every schedule's facts and the UI
   holds the one rule; E33 and E75 share one fold for `last`; a broken
   `schedules.json` counts once; missed fires and `open` or `off` skips do not count.
5. **A broken entry or unreadable file is a 409, never a 500:** "<path>: schedule N has no
   project|pipeline|time; …" or "<path> cannot be read; …" (Schedule.rakumod:28); E33 shows it as `schedules_error`.
6. **A daily-budget skip clears also when its budget is set to warn** (maintainer, 2026-12-06,
   after UX review): it needs you only while `budget_pauses`, so a Friday skip no longer
   sits all weekend once the mode is `warn`.

## 47. Tell me when something needs me: `(N) Tako` in the tab, a notification

**Accepted 2026-12-06** (maintainer: all three defaults in 47.7) ([ADR-046](decisions/ADR-046-notify-when-needed.md)).
**Probe failed 2026-12-08** (47.8: exit=0, no banner, as §37.1): with no page
open `tako fire` opens the page in the background instead (47.7 #1 b, built; probe 2 in 47.8
saw `open -g` from a LaunchAgent open a tab). The idea (ideas.md:46, research #10);
README "Scheduled runs" said "Nothing alerts you when a scheduled run waits".
Goal: the maintainer notices a wait or a failed schedule without watching
the tab, also for a 07:00 schedule with no page open. No new event, nothing
written: E13 gains one field, the page one rule, `tako fire` one call.

### 47.1 What "something new" is

The things the rail's `! N` counts (App.tsx:1410): runs that need you
(§15.1, `needsYou`) and schedules that need you (§46.1, `scheduleNeedsYou`),
plus a broken `schedules.json` once. Each gets a **key** built from facts:

| Item | Key |
|---|---|
| A run wait (`reason` not `turn`, run not `paused`) | `run <project> <run> <block> <reason>` |
| A run's result to merge; a run paused at a budget | `run <project> <run> merge`; `… budget` |
| A schedule that needs you | `schedule <id> <last.time>`; not installed: `schedule <id> not-installed` |
| `schedules_error` | `schedules-file` |

**New** = a key in this E33 answer that was not in the page's previous one.
The first answer after a page loads only sets the baseline: a reload never
notifies. Nothing is stored; a key that goes and comes back is new again.
**Except a page loaded with `new=1`** (only `tako fire` adds it, 47.4): its
first answer has no baseline, so every key in it is new and the other 47.3
rules apply (with the bell on, it banners for the wait that opened it). The
baseline waits for the `tako-presence` lock: answers before it is granted
leave every key new, so the first answer that holds it banners. The
page then drops `new` from the url (`history.replaceState`), so a reload
does not repeat it (2026-12-08).

### 47.2 The tab title (always on)

`document.title` is `(N) Tako` with N the rail's count, `Tako` at 0
(index.html:7 today). Every tab, every view, updated on each E33 answer.
**The favicon shows a dot** while N > 0, the plain icon at 0
(index.html:6, `favicon.svg`; 2026-12-08).

### 47.3 A page notifies (browser Notification API, opt-in)

| Rule | Value |
|---|---|
| Switch | A bell in the rail foot, above Quit. Off by default; per browser in `localStorage` (as the workspace). The first click calls `Notification.requestPermission()` (a click is needed by Safari and Firefox). `denied`: the bell says "Blocked in this browser's site settings". No `Notification`: no bell |
| Who | Only the tab that holds the `tako-presence` lock (presence.ts:60, 92), so one browser shows one banner. Without `navigator.locks` each tab may; `tag` = the key makes copies one |
| When | On an E33 answer with new keys, unless the page is visible **and** focused (`document.hasFocus()`). Quiet ticks still move the baseline, so nothing fires later on blur |
| How many | One per answer. One new key: its words. Several: `<N> need you · <first one's words>` |
| Words | Title `Tako`; body = project, then the item, then the reason (the row's or line's words of §15.1 / §46.3), runs and schedules alike: `shop · update-docs · waiting for you · gate approve`, `shop · schedule update-docs · waiting for you · not installed`. A broken file: `schedules · waiting for you · ~/.tako/schedules.json is not valid JSON; fix or delete it first.` (the home folder as `~`) |
| Click | `window.focus()`, then what a click on that row or §46.3 line does: the run's tab, or the schedule row in Pipelines. Several: the one the banner names. The banner closes |
| Hidden tabs | E33 now polls while hidden too (today it skips them, App.tsx:539), so title and banner work in the background. Usage stays visible-only |
| Schedule panel | While the bell is off, one hint line: "Turn on the bell (rail foot) to get a banner when it needs you." The hint is hidden when the bell is on, blocked, or not supported (2026-12-08) |

### 47.4 No page open: `tako fire` opens the page (macOS)

`tako fire` is the only Tako process alive for a 07:00 run with no page
(§44.3), and it already watches the run until its first wait. It opens
Tako's page in the browser in the background; that page then shows
`(N) Tako` in its tab, a dot on its icon, and with the bell on a banner for
it (`new=1`, 47.1, 47.3).

| Moment | Opens |
|---|---|
| E79 refused (404, 409) or gave no answer; or E79 `failed` | `http://127.0.0.1:<port>/?new=1`: the `! N` line atop Runs shows it (no link names a schedule row) |
| E79 `skipped` `daily-budget` | `http://127.0.0.1:<port>/?new=1` |
| `hold-awake` lets go and the last row needs you (State.rakumod:525 `needs-you`) | the run's tab: `http://127.0.0.1:<port>/?project=<id>&run=<run>&new=1` (url.ts `tabFromUrl`), values percent-encoded |
| No Tako answered (step 2): there is no page to open | nothing (` · page not opened: no Tako runs`) |
| `skipped` `open` or `off`; the run ended with nothing to merge; three failed reads | nothing |

- **Only when no page is open:** before opening, `tako fire` reads E13's
  new `pages` (the server's E58 count, Server.rakumod:175). `pages` > 0:
  that page tells you (47.3), or shows `(N)` if its bell is off. No answer
  counts as 0. One wait, one open.
- **fire.log:** a failure or a skip carries it on its one line
  (`failed: <error> · opened the page`); a wait gets a line of its own after
  `fired <run>`: `needs you (<run>) · opened the page`. With a page open
  nothing is added: no suffix, no `needs you` line.
- **Command:** `TAKO_NOTIFY` (words) when set, else `/usr/bin/open -g <url>`
  (`-g`: the browser is not brought forward). The url goes as argv, never
  through a shell. Its failure is ignored; the fire.log line ends
  ` · opened the page` or ` · page not opened: <stderr>`. A command still
  running after 10 s is killed (` · page not opened: open did not end
  within 10 s`), so it never holds `tako fire` up. Where `open` is missing
  (Linux, Windows: `tako fire` does not run there) the line says why; no crash.
- **Each open is a new tab**, and the open page keeps Tako running (ADR-036
  stops it only with no page open).
- **Tests never open a page:** TakoTest sets `TAKO_NOTIFY` to a stand-in that
  appends its arguments (the url) to a file, as it does for launchctl
  (TakoTest.rakumod:42-46), and refuses to run if it names `open`.
  `TAKO_NOTIFY` is not in the recorded env list (App.rakumod:18), so no
  plist carries a stand-in.
- **E13 gains `pages`:** `GET /api/projects` → `{"projects": [...], "pages": 1}`.
  The UI ignores it.
- **A run you started by hand** that waits with no page open alerts no one:
  only `tako fire` opens the page (README "Scheduled runs", ADR-046).

### 47.5 Build checklist and tests

- **Probe first, by hand on the real Mac** (47.8): `display notification`
  run by a LaunchAgent. **Done 2026-12-08: exit=0, no banner** (as §37.1),
  so the fallback (47.7 #1 b) is built: `tako fire` opens the page.
- Raku: each 47.4 row against the stand-in (the url per row, one open per
  wait); `pages` 1 gives none; E13's `pages`.
- TypeScript, with an injected `Notification`: the keys over
  `all-runs-schedules.json`, the baseline, quiet when focused, one per
  answer, only the lock holder, the click, the title, hidden polling.
- README "Scheduled runs": the "Nothing alerts you" bullet is replaced.

### 47.6 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The logs are the only truth; no "seen" or "notified" flag is stored | law | overview.md, runner.md §1 |
| The server sends facts, the UI words them | decided | §15.1 |
| The UI builds against recorded fixtures | law | overview.md:65-67 |
| `Notification` needs a secure context (127.0.0.1 is one) and works only while a page of the origin is open (no service worker here) | platform | Notifications API; §37.1 |
| Safari and Firefox grant permission only from a user gesture | platform, documented | MDN `requestPermission` |
| A notification with the same `tag` replaces the earlier one | platform, documented | Notifications API |
| Hidden-tab timers run at most once a minute after 5 min hidden (Chrome); a frozen or discarded tab runs nothing | platform, documented, unverified here | §37.1, §37.7 |
| `display notification` run by a LaunchAgent showed no banner (exit 0) | platform; measured 2026-12-02 (§37.1) and 2026-12-08 (47.8) | §37.1, 47.8 |
| `open -g <url>` opens the url in the default browser without bringing it forward | platform, documented (`man open`); measured from a LaunchAgent 2026-12-08 (47.8, probe 2) | 47.4, 47.8 |
| An app- or fire-started Tako stops 60 s after nothing works and no page is open | decided | ADR-036, §44.3 step 5 |
| `tako fire` watches the run every 30 s and exits at its first wait, pause or end | our code today | Schedule.rakumod:374-390 |
| E33 is polled every 5 s only while the page is visible | our code today, changed | App.tsx:533-554 |
| The rail's count: runs + schedules + a broken file | our code today | App.tsx:1408-1410; Rail.tsx:63, 69 |
| One presence holder per browser via `navigator.locks` | our code today | presence.ts:60, 92; data.ts:470 |

### 47.7 Decided (maintainer, 2026-12-06: all bold defaults)

| # | Question | Options |
|---|---|---|
| 1 | With no page open, how does the news reach you? | **a. A macOS notification from `tako fire` (47.4)**, gated by the probe (47.8); Script Editor's icon, a click opens Script Editor, the words say "Open Tako". **If the probe shows nothing, b instead**, built only then. **b. `tako fire` opens the run's page in the background (`open -g`): no permission, seen working from a LaunchAgent (47.8, probe 2); a new tab each time, and the page keeps Tako running. Built: the probe failed 2026-12-08.** c. Nothing: the title only, once you look |
| 2 | What notifies? | **a. Everything that raises `! N`** (waits, result to merge, budget pause, schedules): one rule, and a 07:00 run's finished result is news. b. Only waits and failed schedules: fewer banners, but a second rule beside `! N` |
| 3 | Can you switch `tako fire`'s notifications off? | **a. No Tako switch** (was: macOS Settings › Notifications › Script Editor; with b there is no banner to switch off). b. A `notify` field per schedule in `schedules.json` and the Schedule… form: one more field to write and test |

**Architect's, veto here:** keys from facts with a baseline per page, nothing
stored; title always on; the bell off by default, per browser; only the
presence holder notifies, one banner per answer, quiet when focused; E33
polls hidden tabs; `tako fire` opens the page only when E13's `pages` is 0;
`TAKO_NOTIFY` keeps tests silent.

### 47.8 The probe (the maintainer runs it by hand)

A temporary LaunchAgent in `/tmp`, loaded until logout or bootout; nothing
in `~/Library/LaunchAgents`. It runs the `osascript` line 47.4 first chose, under launchd.

```sh
d=$(mktemp -d /tmp/tako-probe.XXXX) && cat > "$d/local.tako.probe.notify.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>local.tako.probe.notify</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string>
    <string>/usr/bin/osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title (item 1 of argv)' -e 'end run' Tako 'Probe: update-docs in shop is waiting for you.'; echo "exit=\$?"</string></array>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Standard</string>
  <key>StandardOutPath</key><string>$d/out.log</string>
  <key>StandardErrorPath</key><string>$d/out.log</string>
</dict></plist>
EOF
launchctl bootstrap gui/$(id -u) "$d/local.tako.probe.notify.plist"; sleep 5; cat "$d/out.log"
```

Clean up: `launchctl bootout gui/$(id -u)/local.tako.probe.notify; rm -rf /tmp/tako-probe.*`

**Result 2026-12-08 (maintainer, real Mac):** `exit=0`, no banner, as in
§37.1. So 47.7 #1 b is built (47.4).

**Probe 2, 2026-12-08 (maintainer, real Mac):** a temporary LaunchAgent
(`gui/$UID`, `ProcessType` `Standard`) running `/usr/bin/open -g <local html>`
opened a browser tab in the background, `exit=0`. So 47.4's `open -g` works
when launchd starts it.

Report (first probe): (1) did a banner show, under which name and icon; (2) did macOS ask
to allow notifications; (3) the `out.log` lines; (4) what System Settings ›
Notifications lists for it (Script Editor? allowed?). With Focus off. If it
asked or was off: allow it, bootout, run again, and report both runs.

## 48. Priority and to-dos per run and per pipeline

**Accepted 2026-12-10** ([ADR-047](decisions/ADR-047-priority-and-todos.md); the maintainer's three decisions are 48.13 #1 to #3).
Facts: [the constraint check](notes/priority-todos-constraints.md). Runs keep both in their log: two new
events, `run-priority` and `run-todo`, written as `run-status` is (§42.4). Pipelines have no log, so they
keep both in one personal file, `~/.tako/pipelines.json`. Four endpoints, E86 to E89. No language item,
no new process, no change to History's rules.

### 48.1 Levels and colours (48.13 #1)

| Level | Word | Token | Light | Dark |
|---|---|---|---|---|
| `high` | High | `--prio-high` (violet) | `#7a3fc8` | `#b392f0` |
| `medium` | Medium | `--prio-medium` (teal) | `#0b7285` | `#4fb8c9` |
| `low` | Low | `--prio-low` (slate) | `#5c6676` | `#a3abb8` |
| `null` | nothing shown | | | |

- **Always the word**, in its colour. No sign of its own: every sign is taken by a state (style.md:47-55; `■` is stopped).
- **Never a pill** (style.md:61, needs-you only) and **never a left bar** (style.md:48, :52).
- **The three hues mean priority only.** style.md's table gains the three tokens and that sentence.
- **Contrast:** `ux-reviewer` checks 4.5:1 on `--surface` and `--surface-sunk` in both themes. It may change the lightness, never the hue family.

### 48.2 Runs: `run-priority` and `run-todo`

| Type | Written by | Fields |
|---|---|---|
| `run-priority` | E86; at start (48.3) | `priority`: `high`, `medium`, `low` or `null`. `from`: `"pipeline"` on the copy of 48.3, absent otherwise |
| `run-todo` | E87 | `op`: `add`, `edit`, `check`, `uncheck`, `move`, `delete`. `todo`: the id. `text`: with `add` and `edit`. `after`: with `move`, an id or `null` (to the top) |

```json
{"seq":2,"time":"2026-12-10T09:00:01+01:00","type":"run-priority","priority":"high","from":"pipeline"}
{"seq":9,"time":"2026-12-10T10:14:00+01:00","type":"run-todo","op":"add","todo":"t-3f9a1c","text":"Ask Ana about the error copy"}
{"seq":10,"time":"2026-12-10T10:14:20+01:00","type":"run-todo","op":"add","todo":"t-77b0e2","text":"Check mobile Safari"}
{"seq":11,"time":"2026-12-10T10:20:05+01:00","type":"run-todo","op":"move","todo":"t-77b0e2","after":null}
{"seq":12,"time":"2026-12-10T11:02:44+01:00","type":"run-todo","op":"check","todo":"t-3f9a1c"}
{"seq":13,"time":"2026-12-10T11:03:10+01:00","type":"run-priority","priority":"low"}
```

- **One event per change**, keyed by the to-do's id. Two tabs editing at once both land; nothing is overwritten.
- **The fold:** `priority` = the last `run-priority` (`{"level", "from", "at"}`, or `null`). `todos` = the list in order, each `{"id", "text", "done"}`. `add` appends at the end.
- **The fold skips an op on an unknown id**, and an `add` of an id already used: any id an earlier `add` used, a deleted one too (State.rakumod `todo-op`; `fold.ts` does the same). A `move` after an unknown id or itself is skipped too. A hand-edited log never breaks the run.
- **Not activity:** both are skipped when `updated` is set (State.rakumod:385, fold.ts), so age and list order stay.
- **Not a start:** both join `@NOT-A-START` (State.rakumod:62), `contract.ts:23` and fold.ts:134. A `ready` run with them stays `ready`; recovery never takes it up.
- **No other state changes.** Needs-you, History rules 1 and 2, and the §15.1 words stay as they are (48.13 #4).

### 48.3 A run starts with the pipeline's priority, copied once (48.13 #3)

- **When:** E11, E4 and E79 start a run. After `run-started`, before the first `block-started`, the runner writes `run-priority` with `from: "pipeline"`.
- **Only if:** the pipeline's entry (48.5) has a priority, and the run's log has no `run-priority` yet (a `ready` run set by hand keeps its own).
- **Frozen.** Changing the pipeline's priority later never moves a started run. Changing the run's never touches the pipeline.
- **To-dos are never copied.** The run starts with an empty list.
- **No copy** on E54 (run again: same log), E16, or E37 (import).
- **A broken `pipelines.json` never stops a start.** The run starts with no priority. Unlike the account (§45.2), a missing priority does no harm.

### 48.4 E86 `POST /api/runs/{id}/priority`, E87 `POST /api/runs/{id}/todos`

Both write one event through the run's runner, exactly as E71 (§42.4): `self!lock`, `$!log.append`, not `!emit`; a one-call runner for an ended run, released after. So they work on `ready`, running, waiting, finished, stopped, imported, conducted and archived runs. The UI changes on the event, never on the response (§1).

```json
POST /api/projects/-Users-you-dev-shop/runs/2026-12-10-quick-login-copy/priority
{"priority": "high"}
200 {"seq": 14}
POST …/priority  {"priority": null}
200 {"seq": 15}
POST …/priority  {"priority": null}   (already so)
200 {"seq": null}
400 {"error": "priority is high, medium, low, or null."}
409 {"error": "Run 2026-12-10-quick-login-copy is conducted by another Tako process. Change it there, or when it has ended."}
```

```json
POST /api/projects/-Users-you-dev-shop/runs/2026-12-10-quick-login-copy/todos
{"op": "add", "text": "Ask Ana about the error copy"}
200 {"seq": 9, "todo": "t-3f9a1c"}
POST …/todos  {"op": "edit", "todo": "t-3f9a1c", "text": "Ask Ana about the error copy on mobile"}
200 {"seq": 16, "todo": "t-3f9a1c"}
POST …/todos  {"op": "move", "todo": "t-77b0e2", "after": null}
200 {"seq": 11, "todo": "t-77b0e2"}
POST …/todos  {"op": "check", "todo": "t-3f9a1c"}   (already checked)
200 {"seq": null, "todo": "t-3f9a1c"}
400 {"error": "A to-do is one line of 1 to 200 characters."}
400 {"error": "A list holds at most 100 to-dos. Delete some done ones first."}
409 {"error": "That to-do is gone: it was deleted, perhaps in another tab."}
```

| Rule | |
|---|---|
| `op` | One of the six. Required |
| `text` | `add`, `edit`: trimmed, one line, 1 to 200 characters (graphemes), no control characters |
| `todo` | Every op but `add`: an id in the folded list, else `409` "That to-do is gone…" |
| `after` | `move`: an id in the list (not the moved one), or `null` for the top; a gone id is `409` |
| Ids | Made by the server at `add`: `t-` plus 6 hex characters. A run's list never reuses an id it used before (the log remembers deleted ones). A pipeline's list (E89) only avoids the ids it holds now: `pipelines.json` keeps no deleted ids, so a deleted id may be made again (1 in 16 million per `add`) |
| Limit | At most 100 to-dos, open and done together |
| Unchanged | `check` on a checked one, `uncheck` on an open one, `edit` to the same text, `move` to where it is, the same priority: nothing written, `seq` null |
| `409` | A gone to-do, or another process holds `runner.lock` (as E71) |

### 48.5 Pipelines: `~/.tako/pipelines.json`

```json
{"version": 1,
 "projects": {"-Users-you-dev-shop": {
   "release": {"priority": "high",
               "todos": [{"id": "t-0c41aa", "text": "Split the deploy stage", "done": false},
                         {"id": "t-91be07", "text": "Drop the old smoke test", "done": true}]}}}}
```

- **Personal, one file.** Not in the `.tako` file (a language change, frozen into every run, shared by git) and not in the project's `.tako/` folder (tracked by git, copied into worktrees). Constraint check, finding 2.
- **Keyed by E13 project id, then pipeline name.** Any name E15 lists, shipped ones too (as E84). No file: every pipeline has no priority and no to-dos.
- **Written only by E88, E89 and E43**, under the server lock, temp file then rename. One op at a time on the current file, so two tabs both land (48.4's ops and limits).
- **A file that does not parse** is never overwritten: E88 and E89 answer `409` "<path> is not valid JSON; fix or delete it first." E15 then shows `pipelines_problem` (48.6).
- **Rename (E43) moves the entry** to the new name and removes the old key, after the file rename. A broken file refuses the rename first, with the `409` above (as §45.7). Unlike `pipeline_accounts` (copied, Server.rakumod:2289): a later pipeline of the old name must not inherit stale to-dos. A ready run that names the old name only loses its priority copy.
- **Archive (E32) keeps the entry.** A restored pipeline has it again.
- **E43 never renames onto a kept entry.** When the new name still has an entry (an archived or hand-removed pipeline of that name), E43 answers `409` before anything is renamed, so that entry is neither overwritten nor handed over: "\"ship\" still has priority or to-dos from an archived pipeline; Tako cannot clear them while it is archived. Pick another name, or restore \"ship\", clear them and archive it again (or delete its entry in /Users/you/.tako/pipelines.json)." E88 and E89 take only listed pipelines, so no endpoint clears an archived name's entry.
- **Known and accepted:** a brand-new pipeline saved under an archived name (a new file, from the UI or by hand) starts with that entry's priority and to-dos. Clear them in the Pipelines list if it does not fit.
- **A moved project folder** gets a new E13 id. Its pipelines fall back to none, as statuses do (§42.1). The old entry stays, never read.

### 48.6 E88, E89 and E15

| # | Path | Body |
|---|---|---|
| E88 | `POST /api/projects/{p}/pipelines/{name}/priority` | `{"priority": "high"}`, as E86 |
| E89 | `POST /api/projects/{p}/pipelines/{name}/todos` | The ops of E87 |

```json
POST /api/projects/-Users-you-dev-shop/pipelines/release/todos
{"op": "add", "text": "Split the deploy stage"}
200 {"pipeline": "release", "todo": "t-0c41aa", "priority": "high",
     "todos": [{"id": "t-0c41aa", "text": "Split the deploy stage", "done": false}]}
404 {"error": "There is no pipeline \"relase\" in shop."}
409 {"error": "/Users/you/.tako/pipelines.json is not valid JSON; fix or delete it first."}
```

- **Both answer the pipeline's whole entry.** No log here, so the answer is the truth and the UI takes it, as after E73 and E84.
- **E15 template rows gain `priority` and `todos`** (the entry, or `null` and `[]`). E15 gains `pipelines_problem`: `null`, or the `409` text above.
- **A second tab** sees a change on its next E15 read. Its own ops still land, because each op applies to the current file.
- Limits, errors and unchanged ops as E87. Unchanged writes nothing and answers the entry as it is.

### 48.7 E1, E33, E2

- **Rows gain `priority`** (`"high"`, `"medium"`, `"low"` or `null`) **and `todos`** (`{"open": 2, "done": 3}`, `null` for an empty list). E1, E33, History's `?archived=1` too.
- From the run memo, which re-folds on any append (§15.4): a change shows within one 5 s poll.
- E2 carries the events. `fold.ts` folds the list (`foldTodos`) and the priority's `from`, on the same fixtures as State.

### 48.8 What the UI shows

| Where | Shows |
|---|---|
| Run row, second line | The priority word first, in its colour: "High · In review · your turn · work"; on a row that needs you, after the wait: "waiting for you · approval · approve · High". At the end, muted: " · 2 to-dos" (open ones only, none when 0). A click on "2 to-dos" opens the run with its To-dos panel; the rest of the row opens the run as before |
| Run header, row 2 | Two chips with the settings chips (next to Account): **Priority: High ▾** (none: "Priority ▾", muted), then **To-dos 2** (open ones; none open: "To-dos"). Copied: the priority's tooltip says "Copied from the pipeline release at start" |
| Priority picker | A popover: High, Medium, Low, None, the current one checked. Arrows move, Enter sets, Esc closes. One click sets (E86 or E88) and closes |
| To-dos panel | One click on **To-dos** opens it beside the run or the pipeline, as the Accounts panel opens beside a chat. Its title names whose list it is: "To-dos · release". A checkbox, the text and × per to-do, in list order; a done one stays in place, struck through and muted. A field at the foot: Enter adds. Click the text to edit: Enter saves, Esc cancels. Reorder by drag or Alt+Shift+↑/↓ (ADR-032's hook, "Moved to 2 of 5"). Foot: "2 open · 3 done". A pipeline's panel adds one muted line: "Runs of release start with their own empty list." With `pipelines_problem`: that text, and the list is read-only |
| Pipeline row | Name line: name, then the muted account; at its right two small chips, **High ▾** (the word in its colour; none: "Priority ▾") and **To-dos 2**. Action line, on one line: ▶ Run · Schedule… · Account… · Archive |
| Filter | Next to **Status: All ▾** at the head of Runs, and at the head of Pipelines: **Priority: All ▾**, with All, High, Medium, Low, No priority. One choice per view. Status and priority filters combine (both must match). Filtered, Clear sits on its own line under the selects. Groups with no match hide; group heads and the rail keep `! N`. Kept in `tako.workspace` `priority`: `{"runs": "high", "pipelines": null}` |
| Sort (48.13 #2) | Each group's ⋯ menu, next to "Sort by activity": **Sort by priority**, a check item for the whole left list (Runs and Pipelines). On: needs-you rows still first; then High, Medium, Low, none; within each, the own order (ADR-032) or the automatic one. A drop lands only within its own part and level. The Runs head says "Sorted by priority · Off". Kept in `tako.workspace` `sort: "priority"`. Off brings the drag order back untouched |

### 48.9 Fixtures

To be recorded from the real server, as §42.9:

| Path | Content |
|---|---|
| `web/fixtures/priority/run-from-pipeline/` | A `quick` run of a pipeline set to High: `run-started`, then `run-priority` `from: "pipeline"`, later set to Low by hand |
| `web/fixtures/priority/todos-all-ops/` | Three adds, an edit, check, uncheck, a move to the top, a delete, then a `check` of the deleted id (the fold skips it) |
| `web/fixtures/priority/ready-with-priority/` | A `ready` run with `run-priority` only: still `ready`, not recovered; after Start, no copy over it |
| `web/fixtures/priority/stopped-with-todos/` | `run-todo` after `run-stopped`: folds |
| `web/fixtures/priority/archived-with-priority/` | Archived by hand, then a priority: stays in History |
| `web/fixtures/priority/templates.shop.json` | E15 for `shop`: `release` High with two to-dos, `update-docs` none, `pipelines_problem: null` |
| `web/fixtures/priority/templates.broken.json` | E15 with `pipelines_problem` set; every row `priority: null`, `todos: []` |
| `web/fixtures/all-runs.json`, `shop.runs.json`, `blog.runs.json`, `not-a-start.json` | Rows gain `priority` and `todos`; one row each level; the two types join `not-a-start.json` |

The fixture server answers E86 and E87 by appending to its in-memory log (as E71, fixtureSource.ts:886), and E88 and E89 in memory (`fixturePipelines.ts`, as fixtureStatuses.ts).

### 48.10 Build checklist and tests

**raku-engineer**
- The two types in State's fold, `@NOT-A-START` and the `updated` skip; `Runner.priority`, `Runner.todo` as `Runner.status`; E86, E87 as E71; the copy at start (E11, E4, E79); `Tako::Pipelines` for the file, E88, E89; E15 fields; E43 moves the entry; E1 and E33 row fields.
- Tests: the last priority wins and `null` clears; every op folds, unknown ids skipped; written after `run-stopped` and on a run archived by hand; `ready` stays `ready`; `updated` unchanged; the copy happens once, only without an earlier `run-priority`, never for to-dos, never on E54; a broken file starts the run without one; limits, gone ids and unchanged ops (`400`, `409`, `seq` null); a foreign `runner.lock` is `409`; E43 moves the key, a broken file refuses it; E32 keeps it; two interleaved adds both land.

**react-engineer**
- `contract.ts` (two event types, row fields, E15 fields), `data.ts` (E86 to E89), `fold.ts` on the same fixtures; tokens in `index.css` and style.md; row, header chips, picker, To-dos panel, pipeline row, filter, sort (48.8).
- Tests: the word shows with its colour token and reads without colour; one click sets; the panel opens in one click from the header and the pipeline row; add, edit, check, delete, drag and keys; a gone to-do's `409` shows its text and re-folds; the filter combines with Status and keeps `! N`; sort keeps needs-you first, keeps the own order within a level, and Off restores it; the workspace keys survive a reload.

### 48.11 Out

Your own levels or colours; a priority on tabs; to-dos copied to runs; to-dos that keep a run out of History (48.13 #4); due dates, assignees, notes on a to-do; a to-do shared with a team or in the repository; the ticket's priority from Linear or Jira; a priority in the `.tako` language; "Clear done"; setting many runs at once; a priority or to-dos on History's pipeline rows; filters in History.

### 48.12 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| `events.jsonl` is append-only and the only truth for a run; the fold reads no config | law | overview.md:69-94, runner.md §1 |
| One writer per run log, under `runner.lock` | law | runner.md §6; Server.rakumod:3240-3247 |
| Side events skip `!emit` and reach ended runs; a one-call runner is released | our code today | Runner.rakumod:516-524; Server.rakumod:2143 |
| `@NOT-A-START` and the `updated` skip are one list per side | our code today, changed | State.rakumod:62, :385; contract.ts:23; fold.ts:134 |
| Pipelines have no log; a pipeline's identity is its name | our code today | ADR-027; E43 |
| `.tako/` except `runs/` is tracked by git and copied into worktrees | our code (R6) plus git | runner.md:359 |
| The language is fixed at 12 items | law | building-blocks.md §2-3 |
| Tako writes only `.tako/` and `~/.tako/` | law | overview.md |
| A moved project gets a new E13 id | our code today | api.md §42.1 |
| Amber, blue, red, green are reserved; only needs-you gets a pill; the left bar is taken | decided 2026-11-27 | style.md:3, :48, :52, :61 |
| Everything reads without colour | decided | style.md:43 |
| Needs-you rows come first, in any order | decided | ADR-016, ADR-032 |
| The workspace holds choices, never a state | decided | ADR-019, §18.7 |
| `pipeline_accounts` is copied on rename, kept on archive | our code today | §45.7; Server.rakumod:2289 |

### 48.13 Decided (maintainer, 2026-12-10)

1. **Fixed levels:** High, Medium, Low or none, each with its own colour outside amber, blue, red and green, always with the word.
2. **Lists:** colour and word, plus a filter; the drag order stays; "Sort by priority" is one opt-in menu choice; needs-you stays on top either way.
3. **A run copies the pipeline's priority once at start**, changeable after; to-dos are not copied.
4. **Open to-dos do not keep a run out of History** (the default, taken 2026-12-10): a status already does that; a run's to-dos go to History with it and come back on Restore.

**Architect's, veto here:** both stores (log for runs, `~/.tako/pipelines.json` for pipelines); one event per to-do change with server-made ids; E43 moves the entry instead of copying, and refuses (409) a name that still has an archived pipeline's entry; a broken file never stops a start; the three hues; one sort choice for the whole list; one priority filter per view.

## 49. Files: browse, search and read a run's tree or the main folder

**Accepted 2026-12-10** ([ADR-048](decisions/ADR-048-files-panel-read-only.md); the maintainer's three decisions are 49.13 #1 to #3).
Facts: [the constraint check](notes/files-panel-constraints.md). Research idea #2. Five GET endpoints, E90 to E94.
No event, no file written, no language item, no new process. Editing is the next slice.

### 49.1 Which tree (49.13 #1)

| Opened from | Tree | Highlighted | "Changed by" |
|---|---|---|---|
| A run with a worktree | Its worktree (`worktree-created.path`); `?project=<handle>` picks another project of a multi-repo run (as E19, §19) | Its change: `git diff --name-status -z --no-renames <base>` plus untracked files, `base` from the last `worktree-created` | Yes (49.6) |
| A run or chat in the main folder (`solo`, §11.1) | The project's main folder | Uncommitted changes, as E46 | Yes, per turn (49.6) |
| A pipeline row | The project's main folder | Uncommitted changes, as E46 | No |

**Roots.** Each endpoint has two roots: `{run}` = `/api/projects/{p}/runs/{id}` and `{proj}` = `/api/projects/{p}`. E94 has only `{run}`.

**A run with no tree** answers `409` on E90 to E93 with `gone`:

| `gone` | When | Text |
|---|---|---|
| `merged` | `worktree-merged` and `worktree-removed` | "This run's worktree is gone: it was merged into main on 3 Dec. Its changes are kept as diffs." |
| `discarded` | `worktree-discarded` | "…: it was discarded on 3 Dec. …" |
| `missing` | The folder is gone, the run not ended (runner.md §12 makes it again before the next block) | "This run's worktree folder is missing. Tako makes it again before the next stage." |
| `none` | A `ready` run, an imported run | "This run has no files yet." / "An imported run has no files in Tako." |

**What the panel shows then** (merged or discarded): no tree, no search, no file view. Only E94's list with "changed by", each file opening its stage's diff (E10) or the run's (E19), which are kept. One line: "Merged into main · see the files in the main folder", a link to the project's Files (`{proj}`). After `git gc` the end commit is gone too (constraint check, ledger 8), so Tako never offers to browse it.

### 49.2 Rules for every call

| Rule | Value |
|---|---|
| Read only | Git runs only `ls-files`, `grep`, `diff`, `status`. Every call has `GIT_OPTIONAL_LOCKS=0` (ADR-029), a 10 s timeout, and runs outside `$!lock` |
| Path form | `dir` and `path` are relative, `/` between names, no empty, `.` or `..` part, no NUL, at most 4,096 bytes. Else `400` "A path is relative, with / between names and no . or .. parts." |
| Listed only | A `path` must be a name `git ls-files --cached --others --exclude-standard` gives now (`GIT_LITERAL_PATHSPECS=1`). Else `404` "There is no file src/x.ts here, or git ignores it." So ignored files (`.env`, `dist/`) and `.git/` are never read |
| Inside the tree | `(root ~ path).resolve` must start with `root.resolve ~ '/'`. A link out (or a folder link on the way) is `403` "src/shared points outside this folder; Tako does not follow it." |
| Links | Git's mode 120000. Shown as `link` with its `target`, never followed or read |
| Linked folders | A worktree's `symlinkDirectories` links (runner.md §12) are entries of kind `link`, never listed inside, never searched |
| Same page only | A request whose `Sec-Fetch-Site` is `cross-site` or `same-site` is `403` (an `<img>` on another site must not show a repository's image). No header (curl) passes |
| Headers | `X-Content-Type-Options: nosniff` on every answer |
| No raw text | File content only as a JSON string (E91). Never `text/html` or `image/svg+xml` at Tako's origin. SVG and HTML are text |
| Git refused | `409` with git's text, as §29.2. Not a repository any more: `409` as E46 |
| Check-then-read race | Accepted (2026-12-10): Raku has no `O_NOFOLLOW`, so a file swapped for a link between the inside-tree check and the read is followed. Only an agent already running with your rights can win that race, and the bytes go only to your own page |

### 49.3 E90 `GET {run|proj}/files?dir=`

One folder, lazily. No `dir`: the top. From one `git ls-files -z --cached --others --exclude-standard` (27 ms for 1,712 files, ledger 6), cut to the folder's direct children; one `git ls-files -z --others --ignored --exclude-standard --directory` for the ignored ones; one `stat` per entry; the change set of 49.1.

```json
GET /api/projects/-Users-you-dev-shop/runs/2026-12-10-feature-cart/files?dir=src
200 {"root": "/Users/you/.tako/worktrees/-Users-you-dev-shop/2026-12-10-feature-cart",
     "tree": "worktree", "project": null, "dir": "src",
     "entries": [
       {"name": "app", "kind": "folder", "changed": 2},
       {"name": "cart.ts", "kind": "file", "size": 4180, "mtime": "2026-12-10T10:02:11+01:00", "change": "modified"},
       {"name": "coupon.ts", "kind": "file", "size": 912, "mtime": "2026-12-10T10:04:40+01:00", "change": "new"},
       {"name": "logo.png", "kind": "file", "size": 20311, "mtime": "2026-12-01T08:00:00+01:00", "change": null},
       {"name": "shared", "kind": "link", "target": "../../shared"},
       {"name": "generated", "kind": "folder", "ignored": true}],
     "changed_total": 4, "truncated": false}
409 {"error": "This run's worktree is gone: it was merged into main on 3 Dec. Its changes are kept as diffs.", "gone": "merged"}
```

| Field | Rule |
|---|---|
| `tree` | `worktree` or `main` |
| `root` | The tree's absolute path, for "Open in editor" (49.8) |
| `entries` | Folders first, then files and links, by name, case-insensitive. At most 5,000; then `truncated: true` |
| `change` | `modified`, `new` or `conflict` (main folder only); `null` unchanged. Deleted files have no entry; they are in E94 and E46 |
| `changed` | On a folder: changed files below it, deleted ones included; `0` none |
| `ignored` | Greyed, never opened, listed, or searched (`node_modules`, `dist/`). Only `name`, `kind` and `ignored: true`: a folder `{"name": "generated", "kind": "folder", "ignored": true}` (no `changed`), a file `{"name": ".env", "kind": "file", "ignored": true}` (no `size`, `mtime` or `change`: absent, never `null`), a link with its `target` |
| `changed_total` | The whole tree's changed files, deleted ones included |

### 49.4 E91 `GET {run|proj}/files/file?path=`, E92 `GET {run|proj}/files/image?path=`

```json
GET …/files/file?path=src/cart.ts
200 {"path": "src/cart.ts", "kind": "file", "size": 4180, "mtime": "2026-12-10T10:02:11+01:00",
     "change": "modified", "text": "export function cart(…", "lines": 142,
     "binary": false, "image": null, "too_large": false, "lossy": false}
200 {"path": "src/logo.png", "kind": "file", "size": 20311, "…": "…", "text": null, "binary": true, "image": "png"}
200 {"path": "vendor/data.bin", "…": "…", "text": null, "binary": true, "image": null}
200 {"path": "fixtures/huge.json", "size": 5242880, "…": "…", "text": null, "too_large": true}
200 {"path": "src/link-to-cart.ts", "kind": "link", "target": "cart.ts", "text": null}
403 {"error": "src/shared points outside this folder; Tako does not follow it."}
```

A link inside the tree answers its `target`, never read; a link out (`src/shared` → `../../shared`) is `403`, as 49.2 says.

| Field | Rule |
|---|---|
| `binary` | A NUL byte in the first 8,000 bytes (git's rule). Then `text` is `null` |
| `image` | `png`, `jpeg`, `gif` or `webp` by the file's first bytes, never its name; else `null`. SVG is text |
| `too_large` | Over 1 MiB (1,048,576 bytes): `text` is `null`. "Open in editor" still works |
| `lossy` | Not valid UTF-8: shown with U+FFFD for each bad byte |
| `lines` | Lines of `text` |

**E92** sends an `image` file's bytes, at most 10 MiB, with `Content-Type` from its first bytes, `Content-Security-Policy: sandbox`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`. Anything else is `400` "Tako shows only PNG, JPEG, GIF and WebP images." Over 10 MiB is `409` "Too large to show; open it in your editor."

### 49.5 E93 `GET {run|proj}/files/search?q=&case=`

`git grep -z -n -I --untracked --no-color --fixed-strings [-i] -e <q> -- . [':(exclude,literal)<link>'…]` (48 ms here, ledger 7). The text goes only after `-e`; pathspecs are Tako's own. Ignored files are never searched.

```json
GET …/files/search?q=applyCoupon
200 {"q": "applyCoupon", "case": false,
     "matches": [{"path": "src/cart.ts", "line": 88, "text": "  return applyCoupon(total, code);"},
                 {"path": "src/coupon.ts", "line": 3, "text": "export function applyCoupon(total: number, code: string) {"}],
     "files": 2, "truncated": null}
200 {"q": "the", "…": "…", "truncated": "limit"}
400 {"error": "Search for 1 to 200 characters on one line."}
```

| Rule | Value |
|---|---|
| `q` | 1 to 200 characters, one line, literal (no regex) |
| `case` | `1`: case-sensitive. Default: not (`-i`) |
| Caps | 500 matches (git is stopped after), each `text` cut to 300 characters with `…`. 10 s: `truncated: "time"` with what came |
| No poll | Sent on Enter, or 300 ms after typing stops |

### 49.6 E94 `GET {run}/files/changes?project=`: who changed what (49.13 #3)

A fold over what the run already keeps. No event, nothing stored; memoised per file by size and modified time, as the run memo (§15.4).

**Steps.**

1. **Executions.** Every execution with a diff: `blocks/<id>.<exec>.diff` (a stage), `blocks/<id>.<exec>.turn-N.diff` (a chat's turn), or `….<handle>.diff` for another project (§19). Skip executions that finished before a `run-rewound` naming their block (§30.3 put the tree back).
2. **Its files.** A stage: `block-finished.files`. A chat (interactive stage, Just Claude) uses its turns only, never its `block-finished.files`, so nothing counts twice. A turn: the turn diff's paths (`+++ b/<path>`, `--- a/<path>` when `+++` is `/dev/null`, `rename to <path>`; git's C-quoting undone).
3. **Its calls.** In `blocks/<id>.<exec>.stream.jsonl` (a turn: lines from its `block-continued.stream` up to the next turn's), every `assistant` line's `tool_use` named `Edit`, `Write`, `MultiEdit` (`input.file_path`) or `NotebookEdit` (`input.notebook_path`), made relative to the tree's root; paths outside the tree are dropped. The line's `parent_tool_use_id`: `null` is the main thread; else the subagent with that `agent_id`, named by the `subagent_type` of the `task_started` whose `task_id` is that id (§25.4).
4. **Each file of step 2** gets one `by` entry per execution or turn, with `kind`:

| `kind` | When | UI words |
|---|---|---|
| `stage` | A worktree, and the main thread made a call naming the file | "changed by build (raku-engineer)": the stage, its performer |
| `subagent` | A worktree, and only subagents made calls naming it | "changed by explore in build" (several: "explore, docs-writer in build") |
| `command` | A worktree, and no call names it (Bash: `sed -i`, a formatter, `npm install`, or you) | "changed in build, not by a Claude edit (a command or you)" |
| `turn` | The main folder, any file of the turn | "changed during Claude's turn 3"; with `agent` set: "changed during Claude's turn 3 (explore edited it)". Your own edits in that turn land here too (constraint check, ledger 1) |
| `after` | A worktree after its end commit, in `git status` there (E20 `hand_edits`) | "changed after the run ended" |
| `working` | Changed now (49.1), a block works, and a call of it names the file (main folder), or no diff names it yet (worktree) | "changing now in build". Its calls so far fill `agent` |
| `uncommitted` | The main folder: changed now, and no turn's or stage's diff of this run names it (your own work, or another run's) | "uncommitted, not from this run" |

5. **Conducted runs (ADR-033).** One block, `conductor`. A call's `stage` comes from its top subagent (walk up as §43.2 step 3): `stage-<id>` names the stage. `agent` is the direct subagent when it is not that stage's own. A `command` file has `stage: null`: "changed in the conductor's turn 2, not by a Claude edit (a command or you)".
6. **A file changed now with no entry at all.** A worktree (a failed execution's leftovers): one `by` `{"kind": "unknown"}`, "changed in this run; no stage's diff names it". The main folder: one `by` `{"kind": "uncommitted"}`, "uncommitted, not from this run": an uncommitted change no diff of the run names is not the run's, even while a turn works (a command's file in that turn moves to `turn` when the turn's diff names it).

```json
GET /api/projects/-Users-you-dev-shop/runs/2026-12-10-feature-cart/files/changes
200 {"tree": "worktree", "gone": null, "project": null,
     "files": [
       {"path": "src/cart.ts", "now": "modified",
        "by": [{"kind": "stage", "block": "build", "exec": 1, "turn": null, "stage": "build", "agent": "raku-engineer"},
               {"kind": "subagent", "block": "fix", "exec": 2, "turn": null, "stage": "fix", "agent": "explore"}]},
       {"path": "package-lock.json", "now": "modified",
        "by": [{"kind": "command", "block": "build", "exec": 1, "turn": null, "stage": "build", "agent": null}]},
       {"path": "src/old-cart.ts", "now": "deleted",
        "by": [{"kind": "stage", "block": "build", "exec": 1, "turn": null, "stage": "build", "agent": "raku-engineer"}]}]}
200 {"tree": "main", "gone": null, "project": null,
     "files": [{"path": "README.md", "now": "modified",
                "by": [{"kind": "turn", "block": "work", "exec": 1, "turn": 3, "stage": null, "agent": "explore"}]}]}
200 {"tree": "worktree", "gone": "merged", "…": "…"}
```

| Field | Rule |
|---|---|
| `files` | Every file any `by` names, plus the changed-now ones (49.1); sorted by path |
| `now` | `modified`, `new`, `deleted` against base (worktree) or HEAD (main folder), or `null` (changed back, or committed by you). Gone: from `worktree-committed.files` and `result.diff` |
| `by` | In log order. `exec` and `turn` let the UI open E10's diff, or the turn's |
| `agent` | `stage`: the block's performer; `subagent`, `turn`, `working`: the `subagent_type`s, joined by ", "; else `null` |

**What it cannot tell** (law, ledger 1-2): a command's files beyond "a command", and your own edits during a turn in the same tree.

### 49.7 Fresh: polling, never watching

- **E90** for the open folders and **E94** (or E46 for a pipeline): on open, on window focus, every 5 s while the tab is active and the page visible (as §29.10), and on E2's `block-finished`, `block-waiting` (`turn`) and `worktree-*` events.
- **The open file** is read again (E91) only when its E90 `size` or `mtime` changed.
- No recursive watch: `IO::Path.watch` is not recursive on macOS (ledger 6).

### 49.8 What the UI shows

| Where | Shows |
|---|---|
| Run header, row 2 | **Files** at the end, after To-dos. One click opens the tab |
| Pipeline row, action line | ▶ Run · Schedule… · Account… · **Files** · Archive. One click opens the project's tab |
| The tab | Kind `files` (ADR-019): "Files · <run name>" for a run, "Files · shop" for a project (every pipeline of shop opens the same one). A multi-repo run: a project picker at the top |
| Left: the tree | Lazy folders. A changed file: bold name and a letter, M or A, with the word as tooltip. A folder: "· 2" changed below. Greys only (style.md): no amber, blue, red or green. Ignored folders greyed, closed. Long names wrap, never cut. A link: "shared → ../../shared", an absolute target relative to the link's folder when inside the tree, else its last two names ("…/shop/node_modules"); a folder Tako linked in (`worktree-created.setup`, `how: link`): "node_modules (linked)". **Changed only** switch: the flat E94 list (E46 for a pipeline), deleted files struck through, each file's `by` lines under it; a run's Files opened the first time starts with it on when E94 lists a file |
| Top: search | One field, Cmd+Shift+F. Results grouped by file, "line 88" and the line from a few characters before the match ("…" when cut), the match in bold. A click opens the file at that line, the match marked |
| Right: the file | The builder's CodeMirror, read-only (`EditorState.readOnly`, `EditorView.editable` false): line numbers, Cmd+F (`@codemirror/search`), a language by extension, loaded on first use, `.tako` with `takoLanguage`, others plain. Binary, too large, link: one line instead, with "Open in editor". An image: E92 in an `<img>` |
| Above the file | Its path; its `by` lines in words (49.6), each a link to that diff (E10, or the turn's): the run opens at that block with that execution's or turn's diff open, scrolled to the file. `after`, `unknown`, `working` and `uncommitted` have no diff: plain text |
| Open in editor | A link, no endpoint: `vscode://file/<root>/<path>:<line>` (49.13 #4). While Claude works in that tree its tooltip says "Claude is working here; what you change now lands in its diff." |
| Tab shown again | Kept per tab for the session, as a run tab's view (§18.6): the project picked, Changed only, the open folders, the open file at its line and scroll, the search |
| Gone | 49.1's text and E94's list only |

New dependencies: `@codemirror/search` and the language packs (only `commands`, `language`, `lint`, `state`, `view` are in today).

### 49.9 Fixtures

To be recorded from the real server, `web/fixtures/files/`:

| Path | Content |
|---|---|
| `worktree-run/` | A `feature` run in a worktree: `build` writes `cart.ts` (main thread), deletes `old-cart.ts`, runs `npm install` (`package-lock.json`); `fix` uses `explore` to edit `cart.ts`. `events.jsonl`, stream and diff files |
| `worktree-run/tree.root.json`, `tree.src.json` | E90 with a change, a new file, a link, an ignored folder |
| `worktree-run/changes.json`, `changes.working.json`, `changes.after.json` | E94: `stage`, `subagent`, `command`; one mid-stage (`working`); one with hand edits (`after`) |
| `file.text.json`, `file.binary.json`, `file.image.json` + `logo.png`, `file.too-large.json`, `file.lossy.json`, `file.link.json` | E91, E92 |
| `search.json`, `search.limit.json` | E93 |
| `conducted-run/changes.json` | E94 for an ADR-033 run: `stage` from `stage-<id>`, a `command` with `stage: null` |
| `main-chat/changes.json`, `main-chat/tree.root.json` | A `solo` chat, two turns: `turn` entries, one with `agent` |
| `main-chat/changes.uncommitted.json` | The same chat with `scratch.txt` changed by hand: an `uncommitted` entry |
| `project.tree.root.json` | E90 `{proj}`; the Changed list uses `web/fixtures/git/status.json` |
| `gone-merged.json`, `outside.json`, `not-listed.json`, `unreadable.json` | The `409` with `gone`, the `403`, the `404`, the `409` for a file the system refuses |

### 49.10 Build checklist and tests

**raku-engineer**
- `Tako::Files`: the tree of 49.1, the path checks of 49.2, E90 to E93; `changed-by` (49.6) as one pure function over events, file lists, diff headers and stream lines. Routes for both roots. `Sec-Fetch-Site` and `nosniff`.
- Tests: `../`, an absolute path, NUL, a link out, a folder link out, an ignored file, `.git/config` are refused; a link inside shows its target; binary, too large, lossy, image by bytes (a `.png` holding HTML is not an image); E92 sends the CSP header, refuses an SVG; search stops at 500 and never reads ignored files; every `kind` from the fixtures, a rewound execution skipped, a conducted run's `stage`; a gone worktree is `409` with `gone` while E94 still answers.

**react-engineer**
- `contract.ts`, `data.ts` (E90 to E94), the `files` tab kind, the tree, search, the read-only viewer, the polling of 49.7, the words of 49.6.
- Tests: one click from the run header and the pipeline row; folders open lazily; Changed only; a search match opens at its line; a viewer with no way to type; binary, link, too large and image cases; a merged run shows the list only; the `by` lines read without colour.

### 49.11 Out

Editing and saving (the next slice: `version` as E62, refused while a turn works in that tree, as ADR-029); creating, renaming or deleting files; a per-file diff inside the panel (the `by` links open the existing diffs); blame and file history; browsing ignored folders; regex search; browsing a gone run's end commit; a terminal (research idea #3); a "changed by" for a pipeline's main folder.

### 49.13 Decided (maintainer, 2026-12-10)

1. **Which tree:** a run's Files shows its worktree, or the main folder for a main-folder run or chat. A pipeline's Files shows the project's main folder, uncommitted changes highlighted, no "changed by".
2. **Read-only in v1:** browse the tree, search with git grep, view a file in CodeMirror read-only, changed files highlighted, "Open in editor". Editing is the next slice.
3. **Changed by:** always the stage or chat turn; the subagent too when the stream names it (an Edit or Write call's `file_path` with `parent_tool_use_id`); a file in the diff with no such call is "changed by a command in <stage>"; in the main folder "changed during Claude's turn".
4. **"Open in editor" opens VS Code** (`vscode://file/…`, at the line), a link in the browser; no server action.

**Architect's, veto here:** GET only, no event, no stored state (E94 folds diffs and streams); polling, never a watch; content only as JSON text, images only by their bytes with CSP sandbox, SVG and HTML as text; `Sec-Fetch-Site` refused cross-site; the listed-name check plus resolve, links never followed; the caps (5,000 entries, 1 MiB text, 10 MiB image, 500 matches); a tab per run or project, not a side panel; the extra kinds `after`, `working`, `uncommitted` and `unknown` so no file is left unexplained.

### 49.14 Constraints I am treating as fixed

| Constraint | Class | Where |
|---|---|---|
| The log is the only truth; "changed by" is a fold, never a new event | law | overview.md, runner.md §1 |
| A snapshot diff cannot say who typed: your edits in a turn land in that turn | law | constraint check, ledger 1 |
| A command's writes have no file list in the stream | platform | ledger 2 |
| Stage and turn diffs, `block-finished.files` and stream files are kept forever | our code today | Runner.rakumod:1495-1513, :2594; ADR-018 |
| Stream `tool_use` Edit/Write carry `file_path`; subagent lines carry `parent_tool_use_id`, `agent_id` | platform, measured (2.1.332) | Projects.rakumod:585, :633; §25 |
| A conducted run's stage is the top subagent's `stage-<id>` | decided | ADR-033 |
| Ignored files never enter a snapshot or a worktree's diff | our code, decided | Git.rakumod:144-148; runner.md §12 |
| A worktree is removed at merge and discard; the end commit is pruned by `git gc` | our code, decided | ADR-012; runner.md §12; ledger 8 |
| `IO::Path.watch` is not recursive on macOS | platform, measured | ledger 6 |
| No ripgrep on Tako's PATH; `git grep --untracked` honours `.gitignore` | our environment, measured | ledger 7 |
| Host and Origin are checked; no CORS headers | our code today | Server.rakumod:607-615; §1 |
| A repository's HTML or SVG at Tako's origin runs with Tako's power | platform | ledger 5; Server.rakumod:120-125, :3422 |
| `GIT_OPTIONAL_LOCKS=0` on every git call; panel git outside `$!lock` | decided | ADR-029, §29.2 |
| Tako writes only `.tako/` and `~/.tako/` | law | overview.md |
| Greys only for a changed mark; amber, blue, red, green are taken | decided | style.md:3 |
| Tabs hold views, the workspace holds choices | decided | ADR-019 |
