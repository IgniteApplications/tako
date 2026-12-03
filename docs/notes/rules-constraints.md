# Rules: constraints (constraint check, 2026-12-02)

What looked like a limit but isn't: **in Tako, every commit already asks first.** Tako starts Claude Code with
`--setting-sources project,local` (ADR-006), so the user's own allow rules never load. With no allow rule, all 16 ways
to commit that were probed needed approval: a stage denies the commit, a chat sends Tako the full command.
An `ask` switch adds nothing by default. It only matters when a project allows `git`, and that is exactly when it leaks.
The co-author line is real: it comes from Claude Code's own prompt. One setting removes it.

How it was measured: Claude Code 2.1.332 against a fake Messages API on `127.0.0.1`
(`ANTHROPIC_BASE_URL`, scripted `Bash` tool calls, $0). This tests the real permission engine and the real request body,
with no model judgement involved. The setup was a scratch HOME and a scratch repo under `/tmp`.

## Findings

1. **`attribution.commit: ""` in Tako's `--settings` removes the line where it starts.** *Verified.*
   By default, the request carries the line twice: in the Bash tool prompt ("End git commit messages with: Co-Authored-By: Claude Haiku 4.5 <noreply@anthropic.com>") and in a system-reminder. That reminder already says "the user's own instructions … such as a CLAUDE.md … take precedence". This is why the maintainer's CLAUDE.md rules keep losing.
   With `--settings '{"attribution":{"commit":""}}'` the commit line is gone. The reminder then says "do not add attribution lines this reminder leaves out".
   `--settings` beats a project `.claude/settings.json` that sets its own commit line (measured).
   `includeCoAuthoredBy: false` also works, but only as a fallback when `attribution` is absent. The binary sends `tengu_dead_probe_include_coauthored_by` telemetry when it is used, a sign it is due for removal. Use `attribution`. `attribution.pr` controls the "Generated with Claude Code" line separately.
   This changes the prompt. It does not enforce anything. Label it "removed from Claude's instructions".
2. **An `ask` rule on `Bash(git commit:*)` leaks exactly when it would matter.** *Verified.*
   With no allow rule (Tako's default), all 16 variants needed approval, including `bash -c`, `sh ./c.sh` and `git merge`.
   With allow `Bash(git:*)` plus ask `Bash(git commit:*)`, three commands committed without asking: `git -C <dir> commit`, `git -c k=v commit` and `git merge --no-ff -m …`. With allow `Bash`, two more did: `bash -c 'git commit …'` and `sh ./c.sh`.
   The ask rule caught `cd x && git commit`, `echo && …`, `; git commit`, a heredoc, `-F file`, `/usr/bin/git`, an `ENV=x` prefix, `env git` and `--amend`.
   A PreToolUse hook (a 6-line regex script) caught all 16. It still cannot see inside `make` or `python x.py`.
   `"disableAllHooks": true` in `.claude/settings.local.json` silently switched the hook off, and the commit went through. Tako's `--settings` with `"disableAllHooks": false` turned it back on (measured).
3. **In a stage, `ask` is denied at once and never hangs.** *Verified.*
   With `--permission-mode acceptEdits --permission-prompts none` (Claude.rakumod:233-234), the tool result is "Permission for this tool use was denied. It requires approval, and this session has no app…". The run continues.
   With no allow rule, a stage cannot commit at all. Tako's own merges use `commit-tree` (Worktree.rakumod:329, :420) and add no co-author line.
   In a chat (`--permission-prompt-tool stdio`, Claude.rakumod:636), the ask arrives as `can_use_tool` with the whole command, heredoc message included: `"git commit -a -F - <<'EOM'\nfix: chat probe\n\nbody line\nEOM"`. A deny stopped the commit. That request is the "see the message before every commit" the maintainer asked for. A `-F <file>` commit shows only the path.
4. **The Rules panel cannot get the CLAUDE.md list from the stream. Re-deriving it is wrong in a measured case.** *Verified.*
   `system/init` has `permissionMode`, `tools`, `agents`, `skills`, `plugins`, `mcp_servers` and `memory_paths`. It has no CLAUDE.md list, no hooks and no permission rules.
   Claude Code skipped a repo's CLAUDE.md because the repo sat in a folder shaped like a session scratchpad. The debug log says: "not loading …/CLAUDE.md: it … is in a session's scratchpad … or a folder named .artifact-work". A file scan would have listed that file. Nested CLAUDE.md files also load lazily.
   The truthful source is an `InstructionsLoaded` hook in Tako's `--settings`. It fired with `file_path`, `memory_type: "Project"` and `load_reason`. With `--include-hook-events` it does not show up in the stream: only `hook_started`/`hook_response` for PreToolUse did. So the hook must append to a file in the run folder.
   Hooks: the stream shows hooks that ran (`hook_name: "PreToolUse:Bash"`, `outcome`), not the ones configured, and not where they came from. The configured list has to be re-derived from the settings files.
5. **"Rules must be Tako switches" is our code, not the problem.** *Verified.*
   A committed `.claude/settings.json` loads under `project` and can hold both `attribution` and `permissions` (measured: the project's commit line reached the request). It applies in VS Code too, but each repo needs its own copy.
   Tako's `--settings` wins over it. So a Tako switch silently overrides a project's own choice, and the panel must show which one won.
   An honest "Enforced" label fits: permission mode, deny rules, and ask rules with the caveat of finding 2. It does not fit: attribution (an instruction), CLAUDE.md, agent prompts or `--append-system-prompt` (recommendations). Hooks need "unless `disableAllHooks`" unless Tako forces it to `false`.

## Constraint ledger

| Limit | Bucket | Evidence |
|---|---|---|
| The co-author line comes from Claude Code's prompt, not from the model | Platform property | request body: Bash prompt + reminder, 2 hits per request |
| `attribution.commit: ""` removes it; `--settings` beats project settings | Platform property | measured, runs A/B/C |
| An ask rule's prefix match misses `git -C`, `git -c`, `merge`, `bash -c`, scripts | Platform property | matrix, finding 2 |
| User allow rules do not load in Tako | Our code today (decided, ADR-006) | Claude.rakumod:235, :638 |
| A stage cannot answer a prompt, so an ask becomes a deny | Our code today (decided) | Claude.rakumod:233-234; measured |
| `init` does not list CLAUDE.md files, hooks or rules | Platform property | real init event, finding 4 |
| A file scan finds the loaded CLAUDE.md files | Not real: Claude Code has skip rules | debug log, scratchpad skip |
| Rules must be Tako switches | Our code today | project `settings.json` measured |

## Candidates by blast radius

1. **A setting:** `{"attribution":{"commit":"","pr":""}}` in the one `--settings` JSON of `cli-args` and `chat-args` (Claude.rakumod:252, :637). This fixes the co-author line in every Tako chat and stage. No ask switch: commits already ask.
2. **A new function:** a read-only Rules endpoint. Permission mode comes from `init`. Loaded CLAUDE.md files come from Tako's `InstructionsLoaded` hook file. Rules and hooks come from the settings files and Tako's own `--settings`. Add one computed line: "Commits ask first: yes, no allow rule covers git" or "No: `.claude/settings.local.json` allows `Bash(git:*)`". If the maintainer wants a guard even with such rules, ship Tako's PreToolUse hook and set `disableAllHooks:false`.
3. **Conservative:** change nothing in Tako. Put `attribution` in `~/.claude/settings.json`, which fixes VS Code too. The catch: under ADR-006, Tako never loads it, so Tako still needs candidate 1.

Not measured: whether changing a switch reaches a running chat. Settings are read at launch, so expect it on the next launch or `--resume`. A git `prepare-commit-msg` hook through `GIT_CONFIG_*` env, as the only real enforcement of "no co-author", is also untested.

## Questions for the maintainer

1. Where did the unasked commits and co-author lines happen: in Tako, or in VS Code or the terminal? Outside Tako, only `~/.claude/settings.json` fixes it.
2. Do any of your repos have `.claude/settings*.json` that allow `Bash(git…)` or all of `Bash`? Only then does an ask guard do anything in Tako.
3. Should the switch also drop the PR line ("Generated with Claude Code")?

Dropped: 2 findings (the `-F file` card detail and `--bare` skipping attribution), both minor.
