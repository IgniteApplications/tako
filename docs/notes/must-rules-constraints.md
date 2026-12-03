# Make it a must: constraints (constraint check, 2026-12-02)

What looked like a limit but isn't: **"a path rule only covers Claude's file tools" is false once Claude Code's own sandbox is on.**
With `"sandbox": {"enabled": true, "allowUnsandboxedCommands": false}` in Tako's `--settings`, an `Edit(prod/**)` deny also stops
`python3` and `sh ./w.sh` at the operating system ("Operation not permitted"), in every mode, `bypassPermissions` included.
Without the sandbox, a deny rule matches command text. It leaks to scripts the moment anything allows `Bash`.
Most boundary lines cannot become a rule at all. Of the 10 lines Tako itself writes (Conductor.rakumod:195-206), one maps to a
tool rule ("Never commit or merge"), and the commit guard already enforces it.

How it was measured: Claude Code 2.1.332 against the fake Messages API of [rules-constraints.md](rules-constraints.md), extended
to send any tool call (Bash, Write, Read). A scratch HOME, a scratch repo with `prod/` and a local bare remote under
`/private/tmp/tako-must-probe/`, $0. 30 tool calls (13 push forms, 12 writes into `prod/`, 4 reads of `prod/secret.txt`,
1 `curl`) x 17 setups. Deny rules always came from `--settings`, as Tako passes them. Allow rules came from
`.claude/settings.local.json`. Verdict = what changed on disk or in the remote, not what Claude said. Rig and outputs (`out*-<setup>.txt`):
a session scratchpad (`must/m.py`, not kept in the repo).

## Findings

1. **A `deny` on a Bash prefix leaks exactly like the `ask` did, but only when something allows Bash.** *Verified.*
   Deny `Bash(git push:*)` caught `git push`, `cd x && git push`, `true; git push`, `X=1 git push`, `env git push`,
   `/usr/bin/git push`, `git  push` (two spaces) and `--force`.
   With local allow `Bash`, 4 of 13 pushed: `git -C <dir> push`, `git -c k=v push`, `bash -c 'git push'`, `sh ./p.sh`. With
   allow `Bash(git:*)`, 2 pushed: `-C` and `-c`. Under `bypassPermissions`, the same 4 as allow `Bash`.
   With no allow rule (Tako's default), 13 of 13 were refused in a stage: the forms the deny missed needed approval.
   In a chat those forms become a permission card, not a block.
   A Tako PreToolUse hook answering `deny` (a 3-line pattern) stopped 12 of 13, also under `bypassPermissions`. Only
   `sh ./p.sh` got through. So a command must belongs in the deny list **and** in Tako's hook, now with `deny` instead of `ask`.
   Over-blocking is real: the `\bprod\b` pattern also refused `ls prod`.
2. **A path deny holds against parsed shell writes but not against programs. The sandbox closes the gap.** *Verified.*
   `Edit(prod/**)` blocked the Write tool and 10 Bash forms: `>`, `cat > <<EOF`, `tee`, `sed -i`, `cp`, `mv`, `rm`, `touch`,
   and `cd prod && echo > y` ("Output redirection … was blocked by a deny rule"). This held with allow `Bash` and under bypass.
   2 got through with allow `Bash`: `python3 -c "open('prod/x','w')"` and `sh ./w.sh`. `Read(prod/secret.txt)`
   leaked the same way to `python3 … print(open(…).read())`. `WebFetch(domain:127.0.0.1)` did not stop `curl`.
   With `sandbox.enabled`, 0 of 12 writes, 0 of 4 reads and the `curl` (exit 7) got through.
   One escape is left: Claude can ask to run outside the sandbox (`dangerouslyDisableSandbox: true`). Under acceptEdits that
   call needed approval (refused in a stage, a card in a chat). Under bypass it went through. With
   `allowUnsandboxedCommands: false` it stayed sandboxed in every mode.
   Without the sandbox, Tako's default stage lets 7 of 12 writes into `prod/` through by itself: acceptEdits auto-allows
   the Write tool, `>`, `cp`, `mv`, `rm` and `touch`.
3. **Deny beats allow, and deny beats `bypassPermissions`.** *Verified.*
   Each direct form above was refused with a `--settings` deny against a local allow `Bash`, and under `bypassPermissions`.
   Tako never uses bypass itself: stages run with `acceptEdits` (Claude.rakumod:233), chats with `manual`, `acceptEdits`
   or `plan` (Claude.rakumod:638).
   A side fact: allow rules in a committed `.claude/settings.json` were dropped. The debug log says "Dropped 5 project-scoped
   permissions.allow entries — workspace not yet trusted". Local and `--settings` allow rules applied.
4. **Most boundary lines are not rules. A free-text-to-rule call would fake the rest.** *Inferred from the measured shapes.*
   Only 5 shapes are enforceable: no command (deny + hook), no writes in a path (Edit deny + sandbox), no reads in a path
   (Read deny + sandbox), no network host (WebFetch deny + sandbox network), and ask before a command (hook `ask`).
   In a stage, "ask before" means "never": nobody answers prompts (rules-constraints finding 3).
   "Write simply", "keep the ADR one page", "ask if unsure" and "confirm the tests pass" are not tool calls. They stay
   Advice only and must say "Cannot be enforced: not a tool call".
   "Show me the commit message first" is the commit guard, already on. The row should point to it, not make a second rule.
   A cheap Claude call can still help, but only to fill one of the 5 shapes, with `--json-schema` and `"none"` as an
   allowed answer. It must never write raw rule text.
5. **"One click" cannot be one click. It also cannot reach the run you clicked in.** *Problem law, plus our code.*
   Turning text into a pattern is a guess (law). `Edit(src/**)` from a line like "never touch the source of truth" would
   quietly stop every stage from writing code. A wrong deny never hangs a stage: the call is refused and the turn goes on
   (measured). It degrades the work silently.
   A run keeps the rules it started with (api.md §40.4, an architect decision). So a must made in a run's panel only
   reaches new runs and chats.
   A confirm step is needed: plain words, the exact rule, and what changes for stages.

## Constraint ledger

| Limit | Bucket | Evidence |
|---|---|---|
| Bash deny/ask rules match command text; `-C`, `-c`, `bash -c` and scripts slip past when Bash is allowed | Platform property | finding 1, `out4-denylocal.txt` |
| Edit/Read path denies do not cover programs (`python3`, scripts) | Platform property, **removable by `sandbox.enabled`** | finding 2, `out4-sandboxlocal.txt` |
| The sandbox can be left through `dangerouslyDisableSandbox` | Platform property, removable by `allowUnsandboxedCommands: false` | `out5-sbbypass.txt` vs `sbstrictbypass` run |
| A hook cannot see inside a script | Platform property (text, not a sandbox) | `sh ./p.sh` through in `out2-hookbypass.txt` |
| Deny beats allow and bypass | Platform property | finding 3 |
| Most boundary lines are not tool calls | Problem law | Conductor.rakumod:195-206 |
| A run keeps its rules; a new must reaches new runs only | Our docs today (decided, api.md §40.4) | §40.4 "Every process of the run uses the frozen switches" |
| Tako writes only `.tako/` and `~/.tako/` | Our docs today (decided, api.md §40.11) | rules go in Tako's `--settings`, which the probe shows is enough |

## Candidates by blast radius

1. **A setting:** when a project has a path or host must, add `"sandbox": {"enabled": true, "allowUnsandboxedCommands": false}`
   to Tako's `--settings`, with the Edit/Read denies. Only then may the panel say Enforced for a path. Without it the label
   is "Enforced for Claude's file tools and simple shell commands; a program can still write here".
2. **A new function in `Tako::Rules`:** 5 must templates compiled to deny rules + a pattern list for `tako-hook`
   (a new `must` mode that answers `deny`) + sandbox paths. "Make it a must" picks a template from a cheap `--json-schema`
   call, or from a menu. Unmatched lines say "Cannot be enforced". The user confirms every must.
3. **Conservative:** no new action. Point each boundary row that the commit guard covers at the guard, and label every other
   row Advice only with a reason.

Not measured: a push to a network remote under the sandbox (the local remote failed only because it is outside the write
root); whether a real stage still works under the sandbox (`npm install`, `~/.npm`, raku precompilation, git inside a
worktree whose `.git` is outside it); the sandbox on Linux.

## Questions for the maintainer

1. Do your stages need network or writes outside the worktree (installs, caches)? If yes, the sandbox can be on only for
   projects that have a path must, and every allowed host needs its own entry.
2. Where should a must made from one task's boundary apply: that project's new runs, all your runs, or the next run of that task?
3. Name 5 boundary lines you would really click. If they are all push, path and commit lines, a menu of templates is
   enough and the Claude call can go.

Dropped: 3 findings (committed allow rules need workspace trust, in detail; over-blocking by the hook's text match;
acceptEdits auto-allowing `cp`/`mv`/`rm` without any rule), folded into findings 1 to 3.

## Measured since: a real stage under the sandbox (V30, 2026-12-03, macOS)

A stage still works with the sandbox on, given two allow lists. Details: [runner.md](../runner.md) V30. *Verified* on macOS, 33 cases, $0.
- Works as is: Edit/Write, shell edits, `git add`/`diff`/`status` in a worktree whose `.git` is outside it, `npm test`, `raku -Ilib` precompiling.
- Fails: `npm install` (network "user denied", then `~/.npm` not writable); `use Test` when `~/.raku` is missing; `git init` in the tree.
- Fix: `"filesystem": {"allowWrite": ["~/.npm", "~/.raku"]}`, `"network": {"allowedDomains": ["registry.npmjs.org"]}`. Scratch repos go in `$TMPDIR`.
- With those lists, `python3`, `npm run` and a git alias still cannot write into `prod/`. `excludedCommands` is worse: an excluded `npm run` wrote there.
- Shell commands still need an allow rule. `autoAllowBashIfSandboxed: true` (from `--settings`) removes that need; then only Tako's commit guard stops a commit.
- Still not measured: Linux, Windows, a push to a network remote, caches other than npm and raku.
