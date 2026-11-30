# Framework probe (2026-11-26)

Claude Code 2.1.332, `--model haiku`, the maintainer's real HOME (login only). Input for the "selectable frameworks" slice: what Tako's Claude calls load today, and which flags select *Default*, *Pipelines* or *Full framework*. Real spend: about $0.017.

**The limit that isn't real:** ADR-006 says `--setting-sources project,local` leaves out `~/.claude/CLAUDE.md`. That holds only for repos **outside** `$HOME`. For any repo under `$HOME` (Tako itself, every other repo there), Claude Code walks up the parent folders looking for `CLAUDE.md` and `.claude/CLAUDE.md`, and finds `/Users/you/.claude/CLAUDE.md` as the `.claude/CLAUDE.md` of `/Users/you`. It then loads it as a **project** file. So every Tako stage and chat in a real repo gets the user's personal communication format today.

## Method

Two ways of looking, so no model call is needed for most answers:

1. **Request capture (free).** `ANTHROPIC_BASE_URL=http://127.0.0.1:18555` points Claude Code at a local Python server that saves each request body (no headers) and answers 400. The saved body is the exact system prompt, messages and tools Claude Code would send. Canary words are grepped in it; the user's file is detected by its first heading without printing it.
2. **Real haiku calls** to confirm what the model sees.

Repos used:
- The scratchpad repo did not work: Claude Code refuses CLAUDE.md files in a session scratchpad. Debug log: `[CLAUDE.md] not loading …/scratchpad/framework-probe/CLAUDE.md: it, or what it links to, is in a session's scratchpad, a folder laid out like one (claude/<project>/<session id>/scratchpad …). To load it, move it out of that folder.`
- So the probe repo moved to `/private/tmp/claude-501/tako-framework-probe/repo`:
  - `repo/CLAUDE.md` holds `PINEAPPLE-REPO-7`.
  - `repo/.claude/CLAUDE.md` holds `KIWI-DOT-9`.
  - `/private/tmp/claude-501/tako-framework-probe/.claude/CLAUDE.md` holds `OLIVE-ANC-5`. It plays the part of `~/.claude/CLAUDE.md` seen from a parent folder.
- `/Users/you/dev/Tako` was used read-only, as a real repo under `$HOME`.

Base command (capture): `ANTHROPIC_BASE_URL=http://127.0.0.1:18555 claude -p "Say OK." --model haiku --output-format stream-json --verbose --no-session-persistence <flags>`. "Tako flags" = `--setting-sources project,local --plugin-dir ~/.tako/plugins/tako-user` (`lib/Tako/Claude.rakumod:195-196`, `:421`).

## Q1–Q2: which CLAUDE.md files are loaded

The table lists the `Contents of <path>` blocks found in the captured request.

| cwd | flags | loaded |
|---|---|---|
| probe repo (outside $HOME) | Tako flags | `OLIVE-ANC-5` (parent `.claude/CLAUDE.md`), `repo/CLAUDE.md`, `repo/.claude/CLAUDE.md`. The user's file: **no** |
| probe repo | none (no `--setting-sources`) | `~/.claude/CLAUDE.md`, plus the same three |
| probe repo | `--setting-sources local` | nothing |
| probe repo | `--setting-sources user,local` | `~/.claude/CLAUDE.md` only |
| **Tako repo (under $HOME)** | **Tako flags** | `/Users/you/.claude/CLAUDE.md` **labelled "(project instructions, checked into the codebase)"**, `Tako/CLAUDE.md`, `~/.claude/projects/-Users-you-dev-Tako/memory/MEMORY.md` |
| Tako repo | Tako flags + `--settings '{"claudeMdExcludes":["/Users/you/.claude/CLAUDE.md"]}'` | `Tako/CLAUDE.md`, `MEMORY.md`. The user's file: **no** |
| Tako repo | Tako flags + `--settings '{"autoMemoryEnabled":false,"claudeMdExcludes":["/Users/you/.claude/CLAUDE.md"]}'` | `Tako/CLAUDE.md` only |

Real haiku confirmation, in the Tako repo, asked for the paths of its instruction files and YES/NO "does one say every report has three steps?":
- Tako flags → `/Users/you/.claude/CLAUDE.md, /Users/you/dev/Tako/CLAUDE.md; YES`.
- Tako flags + `claudeMdExcludes` → `/Users/you/dev/Tako/CLAUDE.md, …/memory/MEMORY.md; NO`.

Findings:
- The repo `CLAUDE.md` and `.claude/CLAUDE.md` load under Tako's flags (`project` source).
- `~/.claude/projects/<repo>/memory/MEMORY.md` (Claude's auto memory, written per user) also loads under Tako's flags. `autoMemoryEnabled: false` removes it.
- None of `~/.claude/CLAUDE.md` is an `@import`, and it does not mention the user's private notes folder. That folder reaches a session only as an extra directory from user settings, which Tako's flags already drop (ADR-006).

## Q3: user skills and user agents

From the `system/init` line:

| flags | user skills in `skills` / `slash_commands` | `agents` |
|---|---|---|
| Tako flags | `tako-user:build-prompt`, `tako-user:create-agents`, `tako-user:walkthrough` | built-ins only (probe repo); built-ins + the 11 `.claude/agents` (Tako repo) |
| `--setting-sources project,local`, no plugin | none | built-ins only |
| no flag | `build-prompt`, `create-agents`, `walkthrough` (no prefix) | built-ins only |
| Tako flags + `--plugin-dir <scratch plugin with agents/ and skills/>` | adds `tako-fw:fw-probe-skill` | adds `tako-fw:fw-probe-agent` |

- `~/.claude/agents` does not exist on this machine, so "are user agents dropped?" cannot be measured here. **Unverified.** To settle it, put one agent file there and compare the init `agents` with and without `--setting-sources project,local`.
- A plugin's `agents/` folder works, so a framework plugin can carry agents as well as skills.
- `skills/synced` (one folder holding one folder with a uuid name) does not show up as a skill.

## Q4: `--append-system-prompt` and `--append-system-prompt-file`

- `--append-system-prompt-file` is missing from `--help` but works. `--help` only mentions it in the `--bare` text.
- Both flags put the text at the end of the **system** prompt, not in the messages. Capture: `…\n\n# Framework file\n\nFramework canary word: MANGO-FW-3. End every reply with the line NEXT: done.\n", "cache_control": …`.
- **`-p` stream-json:** a real call with Tako flags + `--append-system-prompt-file framework.md` → `'MANGO-FW-3 PINEAPPLE-REPO-7 KIWI-DOT-9\nNEXT: done.'` ($0.0037).
- **Long-lived chat process:** Tako's `chat-args` shape (`--input-format stream-json … --permission-prompt-tool stdio --settings {plansDirectory} …`) + `--append-system-prompt-file`, two turns:
  - Turn 1 → `'Hi there friend!\n\nNEXT: done.'`
  - Turn 2 → `'Bye for now, friend!\n\nNEXT: done.'` ($0.0042)
  - The capture shows the text in the system prompt of both turns.
- **`--resume`:** the system prompt is **recorded once per conversation and replayed**. This is `--system-prompt-snapshot`, default `on` (see `--help`).

| resume run (capture) | system prompt holds |
|---|---|
| session started with `--append-system-prompt "…MANGO-FW-3."` | MANGO |
| `--resume <id>`, no append flag | MANGO (survives) |
| `--resume <id> --append-system-prompt "…PEACH-FW-4."` | MANGO only. The new text is **ignored** |
| `--resume <id> --system-prompt-snapshot off --append-system-prompt "…PEACH-FW-4."` | PEACH only |
| `--resume <id> --settings '{"claudeMdExcludes":["…/repo/CLAUDE.md"]}'` | repo CLAUDE.md still there (it is in the recorded messages) |

Real resume without a flag → `'MANGO-FW-3\nNEXT: done.'`. Real resume with the PEACH flag → `'MANGO-FW-3\nNEXT: done.'`.

Consequences:
- A framework chosen at session start sticks across `--resume` without passing it again.
- To change the framework inside a session, pass `--system-prompt-snapshot off` and the new text on every launch.
- CLAUDE.md content cannot be removed from a session after it was recorded.

## Q5: flags for each case

Base for all three: Tako's flags as today.

| case | add | measured |
|---|---|---|
| (a) Default, nothing of the user's | `--settings` JSON with `"claudeMdExcludes":["<HOME>/.claude/CLAUDE.md"]` (+ `"autoMemoryEnabled":false` if auto memory counts as the user's); **leave out** `--plugin-dir ~/.tako/plugins/tako-user` | yes: Tako repo shows only `Tako/CLAUDE.md`; without the plugin, no user skills |
| (b) Pipelines | nothing (templates are Tako-side), and the same flags as (a) or (c), depending on what "Pipelines" includes | n/a |
| (c) Full framework | keep `--plugin-dir ~/.tako/plugins/tako-user` (user skills) + `--append-system-prompt-file <framework file>`, **and** exclude `~/.claude/CLAUDE.md` as in (a) so it does not load twice in repos under $HOME | append + plugin: yes. Exclude: yes |

Notes for the design:
- `chat-args` already passes `--settings {plansDirectory}`. The exclude list has to merge into that same JSON (`lib/Tako/Claude.rakumod:420`). `agent-args`/`stage-args` pass no `--settings` today.
- `--bare` drops CLAUDE.md discovery, but it also drops OAuth: it needs `ANTHROPIC_API_KEY`. Not usable with a subscription login.
- `--safe-mode` drops project CLAUDE.md and agents too. Not usable for (a).
- Session files for the probe were written to `~/.claude/projects/-private-tmp-claude-501-tako-framework-probe-repo/` (new files, nothing existing changed).

## V16–V17: file outside the cwd, and `--agent` (2026-11-26, offline, $0)

Claude Code 2.1.332. No model call: `ANTHROPIC_BASE_URL` pointed at a local fake API that saves each request body and answers with scripted text (the `fakeapi.py` of the [worktree probe](worktree-probe.md)). Canary words were grepped in the saved system prompt and messages.

Setup, in the session scratchpad:
- `proj/`: a git repo; `proj/.tako/runs/r1/framework.md` holds `MANGO-FW-16`.
- `wt/`: `git worktree add` of `proj` on branch `tako/r1`. Every V16 run has cwd = `wt/`, so the file is outside the cwd.
- Inline agent: `--agents '{"reviewer":{"description":"Reviews code","prompt":"You are the reviewer. Agent canary: AGENT-PROMPT-17."}}' --agent reviewer`, the shape of `agent-args` (`lib/Tako/Claude.rakumod:45`).
- For the CLAUDE.md part, a repo outside the scratchpad (scratchpad CLAUDE.md files are refused, see Method): `tako-v17-probe/repo/CLAUDE.md` holds `PINE-REPO-17`, the parent's `.claude/CLAUDE.md` holds `OLIVE-PARENT-17` (stands in for `~/.claude/CLAUDE.md`), and the repo's auto memory `MEMORY.md` holds `MEMO-17`.

| run | cwd | flags (besides `--model haiku --output-format stream-json --verbose`) | system prompt holds | context messages hold |
|---|---|---|---|---|
| a1 | worktree | `-p`, `--setting-sources project,local`, append file in `proj/.tako/runs/r1/` | MANGO | – |
| a2 | worktree | same, append file in an unrelated folder outside the scratchpad | PAPAYA (that file's canary) | – |
| b1 | worktree | Tako's stage form: `--session-id`, `--json-schema`, `acceptEdits`, `--permission-prompts none`, `--plugin-dir`, `--settings` {excludes, memory off, V14 read rule}, append file, `--agents … --agent reviewer` | MANGO + AGENT (both requests of the call) | – |
| c0 | probe repo | `-p`, append file, `--agent reviewer`, no `--settings` | MANGO + AGENT | OLIVE, PINE, MEMO |
| c1 | probe repo | same + `--settings '{"autoMemoryEnabled":false,"claudeMdExcludes":["<parent>/.claude/CLAUDE.md"]}'` | MANGO + AGENT | PINE only |
| d1 | worktree | Tako's chat form (`--input-format stream-json`, `--session-id`, `--permission-prompt-tool stdio`, `--settings` {excludes, memory off, `plansDirectory`}, plugin), append file, `--agent reviewer`; two user lines | MANGO + AGENT, both turns | – |
| d2 | worktree | d1 with `--resume` instead of `--session-id`, one user line | MANGO + AGENT; the 7 earlier messages replayed | – |
| e2 | worktree | `--resume` of d1's session with `--append-system-prompt-file` to a file holding `PEACH-FW-16` | MANGO + AGENT, no PEACH (recorded prompt replayed, as in Q4) | – |
| e1 | worktree | `--resume` with the append path pointing at a missing file | exit 1, `Error: Append system prompt file not found: <path>`, no stream line | – |
| e3 | worktree | fresh `-p` with a missing append file | the same exit 1 and error | – |

Shape of the system prompt with `--agent` (b1): block 1 is the one-line SDK identity, block 2 is the agent's `prompt`, then Claude Code's tool notes, then `# Framework file … MANGO-FW-16` at the very end. The agent's prompt replaces Claude Code's default prompt; it does not replace the appended text.

Findings:
- **V16 verified.** An absolute path outside the cwd is read, from a worktree too. Unlike `plansDirectory` (V13), no "within project root" check applies.
- **V17 verified.** The appended text reaches the system prompt with `--agents … --agent NAME`, in a stage, in a chat and after `--resume`. `claudeMdExcludes` and `autoMemoryEnabled: false` work with `--agent` too.
- **New:** the file must exist at every launch, `--resume` included, although a resumed session does not use its text. A missing file fails before any stream line, so the runner would see only "process died". Tako keeps the frozen copy for the life of the run (it sits in the main tree's run folder, which outlives the worktree).
- Sessions the probe wrote (`~/.claude/projects/…-v16-v17-wt`, `…-v16-v17-proj/memory`, `…-tako-v17-probe-repo`) and Claude Code's temp folders for them were deleted afterwards.
