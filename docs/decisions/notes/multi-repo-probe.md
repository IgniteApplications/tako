# Multi-repo probe (2026-11-27)

Claude Code 2.1.332, macOS. Scratch dirs `A` (cwd) and `B` (the "other repo", with `.claude/agents/probe-b.md`, a skill and a `CLAUDE.md`). The maintainer's repos were only listed (`ls .claude/agents`), never touched by git. API cost about $0.17 (one sonnet call with a subagent: $0.158).

**The limit that isn't real:** "a stage's agent comes from the run's repo and runs in the run's tree". Tako already reads the agent file itself and passes it inline, apart from the cwd. A stage in another repo is two arguments, not a new mechanism. The only real wall is the language: `in` per block is deferred, and its own revisit trigger is this use case.

## Findings

1. **Platform (Claude Code).** `--add-dir B` loads B's agents and skills, but not B's `CLAUDE.md`. A subagent always runs in the session's cwd.
   - Run in `A` with `--add-dir B`: the `system/init` line lists `probe-b` in `agents` and `probe-skill-b` in `skills`.
   - "Reply with the secret word from your instructions" (B's `CLAUDE.md` holds it): `NONE`. The same with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`: `NONE` (haiku, one run each).
   - The Agent tool's parameters: `description, effort, isolation, model, prompt, run_in_background, subagent_type`. There is no cwd parameter. `probe-b` ran `pwd` and got `…/scratchpad/A`.
   - So inside one chat, "delegate to the frontend engineer in the frontend repo" means: cwd stays in the backend, and the subagent edits the frontend by absolute path. Tako stages are separate processes, so this limit does not apply to them.
   - Unverified: which agent wins when A and B both have one with the same name. My probe got no answer.

2. **Our code today.** The agent's source is already separate from the cwd.
   - `agent-args($name, repo => $!project)` reads `<repo>/.claude/agents/<name>.md` and passes it with `--agents` JSON (`Claude.rakumod:30-55`, `Runner.rakumod:608-611`).
   - The cwd is set on its own (`Claude.rakumod:407`, `Runner.rakumod:75`).
   - So a stage in B needs `repo => B` and cwd = B's worktree. `--add-dir` is not needed for stages.
   - A session started in `A` resumed from `B` (`--session-id`, then `--resume` from B: answered `MANGO`). This matches worktree-probe.md row 5.

3. **Our docs today (a decision with a trigger).** A pipeline stage in a second repo needs the language to change.
   - `in` per block is **Deferred**: "A pipeline spanning two repositories is the evidence that would bring it back" (`building-blocks.md:84`). The maintainer's use case of 2026-11-27 meets T1.
   - `stage ui: frontend/frontend-engineer` does not parse. The performer is `<skill> | <name>` (`Grammar.rakumod:37`), and a name has no `/` (`:61`). Measured with `Tako::Grammar.parse`: `FAILS`.
   - `start p { frontend "~/dev/web" }` parses as a setting (`Grammar.rakumod:53`), but check C12 rejects it as not a parameter (`Check.rakumod:447`). It would also only map a name. It cannot say which stage runs where.
   - An implicit "the agent's home repo" without syntax would be ambiguous. The backend repo keeps its own `frontend-engineer.md`, and it differs from the frontend repo's copy. All 9 agent names in the frontend repo also exist in the backend repo (`ls` + `comm`). Today's workaround is a copied agent that has drifted.

4. **Our code today, plus one law.** The worktree code is already keyed by project. Only the run model assumes one repo.
   - Already per project: `worktree-path`, `worktrees-home`, `make-base`, `add-worktree` and the merge helpers all take `$project` (`Worktree.rakumod:14-20, 93`). The path `~/.tako/worktrees/<project-id>/<run-id>` is per project too.
   - Single-repo in the run model:
     - one `$.project` (`Runner.rakumod:27`);
     - one tree `repo` (`:75`);
     - one `worktree` object in the fold;
     - `worktree-*` events with no `project` field (api.md §11.3);
     - one `result.diff` and one E19–E22 per run (api.md §11.4).
   - **Law:** git cannot merge two repos in one atomic step. "Merge both" can half succeed. One result per repo, merged separately, is the honest shape.

5. **Inputs are text. A chat's `--add-dir` can write.**
   - Diffs and outputs are files that the next stage reads as text (`Runner.rakumod:647, 811-812`). They are handed over under `## build.diff` (`:662`).
   - A diff from A works as input in B. The heading does not say which repo its paths belong to. That is one word to add.
   - **Our code:** under `acceptEdits`, `--add-dir` grants writes there, which is why attachments use a read rule (`Runner.rakumod:291-292`).
   - So a chat with `--add-dir B` writes B's **main** tree. The "one working turn per tree" lock (api.md §11.2) would not know about it.

## Smallest shapes, by blast radius

1. **Chat (1–2):** E11 takes extra projects. The chat gets `--add-dir <B>`, lists B's main tree path in `--append-system-prompt` (B's CLAUDE.md does not load), and holds B's main-tree lock too. No new event or syntax.
2. **Pipeline (5):** admit `in` (or a project prefix on the performer), naming a project Tako already knows (E13). The runner then calls `agent-args(repo => B)`, makes B's worktree with the same helpers, and writes `project` on `worktree-*`. The fold becomes one entry per repo.
3. **Conservative:** change nothing. Keep the copied agent plus `--add-dir` in a plain session, as today.

## Questions for the maintainer

- Today, how does the backend session reach the frontend repo: `--add-dir`, `cd`, or absolute paths? Should the frontend work get its own worktree, or is the main tree fine? If the main tree is fine, shape 1 is enough.
- Is the delegation always a chat (the AI decides), or also a fixed pipeline? If it is only ever a chat, no language change is needed.
- Is "one result per repo, merged separately" acceptable, or must both merge together? Together is not possible atomically.

## Follow-up: V21 and V22 (2026-11-27)

Same version and setup. New scratch dirs: `A2` (cwd, with agent `dup` = "I AM A-COPY"), and `B2` (`dup` = "B-COPY", plus `bonly` and `writer`). Every run used `--setting-sources project,local` and haiku. Each subagent replied with its marker. Cost about $0.06.

**V21: verified.** The inline agent beats a same-named agent from a folder. The cwd's agent beats the `--add-dir` agent.

| Run | `system/init` `agents` | Agent call → reply |
|---|---|---|
| `--add-dir B2` (both have `dup`) | `bonly, dup` (one `dup`) | `dup` → `I AM A-COPY`: the cwd wins, and B's copy is hidden |
| Same, plus `--agents '{"dup": …INLINE}'` | `bonly, dup` | `dup` → `I AM INLINE`: inline beats both folders |
| `--add-dir B2 --agents '{"shop-web-dup": …}'` | `bonly, dup, shop-web-dup` | `shop-web-dup` → `I AM PREFIXED-INLINE`: a hyphen-prefixed inline name loads and is used |
| `--add-dir B2 --disallowedTools "Agent(bonly)"` | `bonly` still listed | `Agent type 'bonly' has been denied by permission rule 'Agent(bonly)' from cliArg.` |

- The plain names from `--add-dir` stay visible next to `<handle>-<name>`.
- On a name clash, the visible plain name is the **home** copy, which has drifted. The prefix is what keeps the two apart.
- `Agent(<name>)` in `--disallowedTools` can block a plain name that exists only in B. It cannot block a clashing name without also blocking the home agent.

**V22: verified, with one condition.** `--add-dir` must be passed again on every `--resume`. Claude Code does not keep it.

| Turn (one `--session-id`, `--permission-mode acceptEdits`, `--permission-prompts none`) | `agents` | Result |
|---|---|---|
| 1, fresh, `--add-dir B2` | `bonly, dup, writer` | `OK` |
| 2, `--resume`, `--add-dir B2` again | `bonly, dup, writer` | The subagent `writer` ran `Write` on `B2/edited.txt`. It returned `File created successfully`, and the file holds `EDITED-BY-WRITER`. No prompt |
| 3, `--resume` **without** `--add-dir` | `dup` only | "the `writer` agent type is no longer available". No file |
