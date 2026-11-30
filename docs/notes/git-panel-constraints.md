# Git panel: which limits are real

Constraint challenger, 2026-11-29. Checks the limits behind research idea #4 ([research-deep-dive.md](research-deep-dive.md) "#4") and api.md §29 (draft). Every probe ran in scratch repos under the session scratchpad with `GIT_CONFIG_GLOBAL=/dev/null`, on git 2.54.0 (Apple Git-157).

**PROBLEM.** Two limits are ours, not git's. (1) "A commit is a turn": a commit during a Claude turn leaves the turn's diff intact (measured), so only Pull really needs the 409. (2) "Git may ask on the terminal": what blocks is the controlling terminal. Closing stdin does not stop it, and env vars cover only git and ssh. Running git detached from the terminal makes every prompt fail fast.
**SOLUTION.** Run all git with `GIT_OPTIONAL_LOCKS=0` and with no controlling terminal (one function in `Git.rakumod`). Decide whether Stage and Commit may run during a turn.
**NEXT.** The maintainer answers the three questions at the end.

## Ledger

| # | Limit | Bucket | Verdict |
|---|---|---|---|
| 1 | Git, ssh, a curses pinentry or a hook can read the terminal | platform | real. But the terminal is `/dev/tty`, not stdin, and it can be taken away (F1) |
| 2 | Stage and commit must wait for a Claude turn in the main tree (api.md §29.3) | our docs | candidate. The turn diff does not depend on the index or on HEAD (F2) |
| 3 | Two git writers in one repository: one of them fails on `index.lock` | platform | real. Git fails at once, never waits, and cannot tell a stale lock from a live one (F3) |
| 4 | Tako's own `git status` reads take no lock | our code today | false. They rewrite the index and can make Claude's git fail (F3) |
| 5 | Tako's merge commits follow the user's signing and hooks | our code today | false. `commit-tree` signs nothing and runs no hooks (F4) |
| 6 | Tako must parse human git output | platform | no. Porcelain v2, `-z` and `%x00` cover everything; only error text is human (F5) |
| 7 | A safe pull is fast-forward only | problem law (for "never rewrite on a click") | real. Measured safe in both refusal cases (F5) |
| 8 | Ahead/behind needs the network | platform | real. `branch.ab` counts against the last fetch |

## Findings

**F1. The terminal, not stdin, is what hangs (platform, measured).**
- Under a pty with stdin `/dev/null`, git still wrote `Username for 'http://127.0.0.1:18765':` to the terminal and read the answer from it (the probe's `script -q /dev/null … </dev/null` run). `tako serve` started from a Terminal tab gives every child that terminal. `git-call` also passes Tako's stdin on (`Git.rakumod:9`, `run` without `:in`).
- `GIT_TERMINAL_PROMPT=0` → `could not read Username …: terminal prompts disabled`, exit 128. That covers git's own prompt only.
- A hook that runs `exec </dev/tty` (the husky v4 pattern) got the terminal under the pty: `hook got the tty`.
- Detached from the terminal (fork, then `POSIX::setsid`, then exec), the same calls fail fast. git prints `could not read Username …: Device not configured`; the hook prints `/dev/tty: Device not configured`. One move covers git, ssh passphrases, tty hooks and editors. macOS has no `setsid(1)` (`which setsid` → not found) and Raku's `run` cannot call setsid, so a small `perl -MPOSIX` wrapper does it. Also unset `GPG_TTY`: gpg-agent is a separate daemon, and it opens the terminal that variable names.
- Measured with no terminal: `core.editor=vim` without `-m` hung until killed. With `-m` it never opens an editor. So always use `-F <file>` (api.md §29.7 already does).
- Hooks get stdin `/dev/null`: `read x` returned rc=1. Hook stdout goes to git's stderr (seen: `to-stdout` arrived on stderr), so `output` must take stderr. `--no-verify` skips the hook (exit 0).
- Signing failure (`commit.gpgSign=true`, `gpg.program=false`): `error: gpg failed to sign the data` / `fatal: failed to write commit object`, exit 128. That text is fine to show as it is.
- osxkeychain without a terminal: **unverified**. It is a GUI-session service; at worst it shows a GUI dialog, never a tty prompt. To settle it, the maintainer runs this from a non-terminal context: `GIT_TERMINAL_PROMPT=0 git ls-remote <a private https remote> </dev/null >/dev/null; echo $?`.

**F2. A commit during a turn does not break the turn (our docs; measured).**
- A turn's diff is two snapshots of the working tree, each built in a temporary index copy (`Git.rakumod:22-36`, used at `Runner.rakumod:502`). HEAD and the real index are not part of it.
- Probe with `Tako::Git` in a scratch repo: Claude edits `a` and `b`, then the snapshot. The user stages and commits `a`. Claude edits `b` again, then the snapshot. `tree-diff` files = `(b)`. Only Claude's work counts.
- Only Pull (E51) and E21's merge rewrite working files, so §11.2 really applies to those two. For E48 and E49 the 409 is a choice. Its real risk is committing a file Claude is still writing.
- Options: (a) keep the 409 for E48 and E49 (api.md §29.3 as drafted); (b) allow Stage and Commit during a turn, with the line "Claude is still editing in this folder". VS Code allows this. **Recommended: (b)**, with the 409 kept for E51 and E21. Conservative option: (a).

**F3. `index.lock` plus a clear 409 is enough. Tako's own reads take the lock today (platform + our code).**
- With `index.lock` held, `git add` and `git commit` exit 128 at once: `Unable to create '…/index.lock': File exists. Another git process seems to be running …, or the lock file may be stale`. `git status` still exits 0.
- By default `git status` rewrites the index (measured: the index mtime changed). With `--no-optional-locks` it did not. git-status(1), "BACKGROUND REFRESH": "the lock held during the write may conflict with other simultaneous processes, causing them to fail".
- Today `git status` runs in the main tree without that flag: `Worktree.rakumod:361` (`dirty-files`, called by E20) and `:389` (worktree). api.md §29.2 sets it for E46 and E47 only. Fix: put `GIT_OPTIONAL_LOCKS=0` into `git-call` for every call (`Git.rakumod:9`). It changes no result.
- A Tako lock cannot hold off Claude's own git, which never sees it. The in-memory flag per project in §29.3 is enough for Tako against Tako.
- Other git that Tako runs in the main folder:
  - snapshots and `make-base`: a temporary index, objects only, no `index.lock` (`Worktree.rakumod:93`, `Runner.rakumod:502,509`);
  - `worktree add`: refs only (`Worktree.rakumod:216-219`);
  - `worktree prune` at start (`Server.rakumod:153`);
  - E21's `merge --ff-only`: the real index and the files (`Worktree.rakumod:375`). Only E21 races, and it runs under `$!lock` (`Server.rakumod:1837`). §29.3 holds if the panel sets its flag under the same lock.

**F4. Tako's merge commits skip signing and hooks (our code today; measured).**
- E21 makes its commit with `git commit-tree` (`Worktree.rakumod:370`). With `commit.gpgSign=true` and `gpg.program=false`, `commit-tree` exited 0 and printed a commit. `git commit` failed (exit 128) under the same settings. git-commit-tree(1) signs only with `-S`.
- So in one repository the panel's commits are signed and hooked, and Tako's merge commits are neither. A remote that requires signed commits refuses the push (E52) of a branch that holds a Tako merge.
- Option: pass `-S` to `commit-tree` when `git config --bool commit.gpgSign` is true. This machine's global `commit.gpgsign` is unset, so it is not urgent here. It matters for public users.

**F5. Machine output is complete; pull `--ff-only` is safe (platform, measured).**
- `status --porcelain=v2 -z --branch --untracked-files=all` on a diverged branch prints `# branch.ab +1 -1`. A rename is `2 RM … R100 f2` with the old path `f` as the next NUL field. Untracked files are `? new file.txt`. There is no `branch.ab` line without an upstream.
- `diff --numstat -z -M`: a binary file is `-\t-\tbin.dat\0`. A rename is `0\t0\t\0f\0f2\0` (empty path, then old and new).
- `log -z --format=%H%x00%h%x00%an%x00%aI%x00%s` splits cleanly.
- Diverged pull: `fatal: Not possible to fast-forward, aborting.`, exit 128, files untouched. Ff possible but a local edit is in the way: `Your local changes … would be overwritten by merge`, refused, the edit kept.
- Human text appears only in errors and `hint:` lines. Show them as they are.

## Human-knowledge gap (ask the maintainer)

1. How do you start `tako serve`: in a Terminal tab, or from a launcher with no terminal? With a terminal, F1's detach is needed from day one. Without one, the env vars are enough.
2. Do your remotes use https with osxkeychain (it is the global `credential.helper` here) or ssh with a passphrase key? Is signing on in any repository (globally it is off)? The answer decides whether F1's ssh/pinentry cases and F4 matter for you now.
3. May you stage and commit while Claude works in the folder (F2 b), as VS Code allows?

## Candidates by blast radius

1. **Env + detach in `git-call`** (a new function in an existing module): `GIT_OPTIONAL_LOCKS=0` always, `GIT_TERMINAL_PROMPT=0`, unset `GPG_TTY`, stdin closed, a fork+setsid wrapper. Covers F1 and F3 without touching any endpoint.
2. **`commit-tree -S` when `commit.gpgSign`** (Worktree.rakumod): F4.
3. **§29.3 narrowed** (an API rule): the 409 for a turn applies to E51 and E21 only; E48 and E49 show a warning instead (F2). Option (a) changes nothing beyond the ask.

Dropped: 3 lesser points (the post-merge hook running on pull; a hook's PATH under a GUI launch; Claude Code's own use of `--no-optional-locks`, unverified because `claude` is not on this shell's PATH).
