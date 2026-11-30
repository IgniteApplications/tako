# ADR-029: A git panel per project reads and writes the main folder through git alone; no events, no history rewriting

Status: accepted 2026-11-29. Decided by the maintainer: the commit message
is drafted only on a button press (one Haiku call, cost shown); staging is
per file, never per hunk. He answered [api.md](../api.md) §29.12 the same
day: defaults 1 to 4, auto-fetch every 5 minutes, and Stage and Commit
allowed during a Claude turn. Facts: [constraint check](../notes/git-panel-constraints.md).

## Context

Committing and pushing is the biggest remaining reason to open VS Code
([research-deep-dive.md](../notes/research-deep-dive.md) #4). Just Claude
chats edit the main folder uncommitted (ADR-012), so their work lands there
with nowhere in Tako to commit it. E20 already reads git live and stores
nothing. A turn's diff ignores HEAD and the real index (measured, F2).

## Decision

- **Git is the truth for git.** Eight project endpoints, E46 to E53: status
  with the last commits, one file's diff, stage, commit, fetch, pull, push,
  draft. All computed from git on the call. No event, no file under `.tako/`.
- **During a Claude turn**, Stage and Commit stay on. A file changed since
  the turn began (`changing`) cannot be staged until "your turn". Pull and
  E21 still answer 409. One panel action or merge per project at a time
  (an in-memory flag).
- **No terminal.** Panel git runs detached from the controlling terminal
  (fork, `setsid`, exec through `perl -MPOSIX`). It also runs with
  `GIT_TERMINAL_PROMPT=0` and ssh in batch mode unless the user set one.
  HTTPS goes through the credential helper, SSH through ssh-agent. A login
  that needs a prompt fails fast with git's words. Every git call Tako
  makes gets `GIT_OPTIONAL_LOCKS=0`.
- **Small and safe.** Hooks and signing run as configured, never skipped.
  Pull is fast-forward only, and push is never forced. No reset, rebase,
  stash or amend. `push -u` only with exactly one remote.
- **Fetch** on the button and every 5 minutes while the page is visible. A
  failure is one quiet line. **The draft** reuses E35's isolation flags, and
  its cost is returned and goes to `usage.jsonl`.

## Consequences

- The log stays the only truth for runs. Git state is never copied, so the
  panel cannot drift from VS Code or the terminal.
- §11.2 narrows to what rewrites files: Pull and E21. E21's 409 gains
  `git_action`.
- Code to change: `git-call` gets the env and a detached, timed variant
  (Git.rakumod:8). `invoke` takes stdin (Claude.rakumod:477). Panel git
  runs outside `$!lock` (Server.rakumod:52).
- Known limit, out of scope: E21's `commit-tree` signs nothing and runs no
  hooks (Worktree.rakumod:370, F4).
- When git refuses, the user can use "Ask Claude", a Just Claude chat in the
  main folder.

## Revisit when

Hunk staging, discarding changes, branches or conflict resolution are
wanted in Tako. Or a hook must be skipped, a remote needs a prompt, or a PR
flow (research idea #5) needs more than E53.
