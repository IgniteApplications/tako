# Scheduled runs: constraint challenge (2026-12-04)

Challenges the first slice of research idea #9, "Automations" (`docs/ideas.md:45`, `docs/notes/research-deep-dive.md:42-49`): a pipeline starts by itself on a schedule. Schedules only; git-event triggers come later.
Sources: `bin/tako`, `lib/Tako/Server.rakumod`, `lib/Tako/Runner.rakumod`, `lib/Tako/Claude.rakumod`, `lib/Tako/App.rakumod`, `lib/Tako/Worktree.rakumod`, ADR-002/012/023/031/036/039/040, `man launchd.plist`, `man pmset`, `man caffeinate`, `claude --help` (2.1.332), `pmset -g`, one scratch launchd job (label `local.scratch.takoprobe`, plist in the session scratchpad, removed with `launchctl bootout`). Not touched: `~/Library/LaunchAgents`, `~/.tako`, `~/.claude`, port 8256.

**Answer:** two limits in our docs are not real. "No launchd" is not part of local-first: launchd is local and runs a job without Tako running. "Needs the R4 allow-list first" is not a safety blocker: every stage already runs unattended today. The real limits are the Mac's: it sleeps after 1 minute, launchd cannot wake it without root, and a launchd job starts with a bare PATH.

## Findings

1. **Our docs, not law: "no launchd".**
   - `research-deep-dive.md:46` says automations fire "only while `tako serve` runs and the machine is awake (law, local-first; no cloud, no launchd)".
   - launchd is local. Measured: `launchctl bootstrap gui/501 <scratchpad>/local.scratch.takoprobe.plist` → exit 0, job ran (`runs = 1`, `last exit code = 0`), `bootout` → exit 0. No root, and no write to `~/Library/LaunchAgents` for the session.
   - A plist outside `~/Library/LaunchAgents` lasts until logout only. A schedule that survives a reboot must be written there. That is outside Tako's own files, as Tako.app in `~/Applications` already is (ADR-037).
   - An in-server timer alone almost never fires at 7:00. An app-started Tako stops 1 minute after its last page closes (ADR-036, `Server.rakumod:186-196`).

2. **Platform property (measured + man page): the Mac is asleep at 7:00, and Tako cannot wake it without root.**
   - `pmset -g`: `sleep 1`, battery present. The Mac idle-sleeps after 1 minute.
   - `man launchd.plist:363-366`: `StartCalendarInterval` runs a job missed during sleep "the next time the computer wakes up". Several missed times become one run. So "7:00" really means "7:00, or the first wake after".
   - Waking the Mac needs `pmset repeat wakeorpoweron MTWRF 06:55:00`, and "pmset must be run as root" (`man pmset:35`). That is a one-time `sudo` by the user.
   - `caffeinate -i` stops idle sleep only. `-s` holds only on AC power (`man caffeinate`). Neither stops sleep when the lid closes. So the parked "Keep the Mac awake" idea (`ideas.md:27`) becomes a prerequisite. A scheduled stage started at wake would otherwise freeze 1 minute after the user walks away.
   - **Unverified:** whether launchd also fires on a Power Nap dark wake, where the Mac goes back to sleep at once. **Unverified:** a missed time while the Mac is powered off or logged out is not caught up; the man page only promises catch-up after sleep. Settle both with a scratch calendar job across a night.
   - **Unverified:** whether `Promise.in` (libuv) counts time asleep. `libmoar.dylib` imports `_mach_continuous_time`, which does count sleep, but the timer's wait may not. Settle it with `raku -e 'my $t = now; await Promise.in(600); say now - $t'` and a `pmset sleepnow` in between. An in-server schedule should check the wall clock every minute and never set one long timer. The same risk applies to today's 5-hour budget resume (`Server.rakumod:3063-3075`).

3. **Platform property (measured): a launchd job has a bare environment, so `tako run` does not start as-is.**
   - The probe printed `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, `raku=none`, `claude=none`, `git=/usr/bin/git`, `cwd=/`, `tty=not a tty`.
   - Already solved once: `tako app install` records `PATH LANG TAKO_CLAUDE TAKO_WEB GIT_SSH GIT_SSH_COMMAND` (`App.rakumod:17`). A plist carries the same values as `EnvironmentVariables` and `WorkingDirectory`.
   - "A launchd job that runs `tako run <file>`" gets about half of the way, not 80%:
     - It starts the run in a worktree (`bin/tako:84-86`).
     - The daily budget check still applies, because it lives in the runner (`Runner.rakumod:939`).
     - It has no `--budget` option (`bin/tako:33-36`).
     - The process exits at the first wait or pause. A budget pause resumes only once a `tako serve` starts and recovers the run (`Server.rakumod:287-305`).
     - It has no check that the last scheduled run is still open, and no caffeinate.
   - Claude Code has no local scheduler. `claude --help` (2.1.332) has `--bg` and `agents` for background sessions, and no schedule or cron command. Cloud routines would run off this Mac and outside Tako (ADR-011).

4. **Our docs, not law: "needs the R4 allow-list first".**
   - Every stage already runs with nobody watching. Its flags are `--permission-mode acceptEdits --permission-prompts none --setting-sources project,local` (`Claude.rakumod:246-248`). `claude --help` says: with `none`, "anything that would prompt is denied automatically".
   - A refused tool does not hang a stage. The stage ends `block-waiting`, reason `permission`, "Finished with refused permissions" (`Runner.rakumod:1284-1290`).
   - The commit guard answers `ask`, which a stage refuses (ADR-039). Musts and the sandbox switch reach stages through the same `--settings` (ADR-040). They are frozen in `run-started.rules`.
   - So a scheduled run can do nothing that a run started by hand cannot. R4 (ADR-002:19, `runner.md:403`) only changes how often a run ends waiting. It does not change what a run may do. The project's own `.claude/settings.json` `permissions.allow` is already a working allow-list for stages. Tako's repo has none (`.claude/` holds only `agents/`).
   - Problem law: gates, questions and refused permissions wait for the human. A scheduled run that hits one stops there, and its worktree stays open until he looks. That is acceptable, provided the next fire does not stack on it (finding 5).

5. **Problem law + our design: a second fire while the last result is unmerged repeats the work.**
   - The base is a snapshot of the main tree "as it is now, uncommitted and untracked work included" (ADR-012, `Worktree.rakumod:113-115`). A 7:00 run starts from whatever half-done edits were left. The merge rule then refuses (409) on any file the run changed that is dirty in the main folder (ADR-012). Nothing is lost, but the agent sees the half-done work and may act on it. This was decided by the maintainer for runs started by hand, and it can be revisited for automations, for example a base on `HEAD` only.
   - A new run does not contain an unmerged earlier run's change. "Update the docs" twice writes the same change twice, and the second merge conflicts. Guard: skip a fire while this automation's last run is open, and show "skipped: last run not merged". That needs runs to name their automation (research note: optional `trigger` in `run-started`).
   - Two different automations firing at once get separate worktrees (ADR-012), so they cannot collide while they work. They collide only at merge (`merge-tree` check), and in usage: both spend the same 5-hour window.
   - Budget: E11 takes `budget` (`api.md:3608`). The runner checks it and the daily budget before every stage (`Runner.rakumod:939-950`), so a run over pace pauses before its first stage at $0. A scheduled run should require a budget and never send `daily_budget: false`.

## Constraint ledger

| Limit | Bucket | Verdict |
|---|---|---|
| Automations fire only while `tako serve` runs; "no launchd" | Our docs (`research-deep-dive.md:46`) | not real: launchd is local, needs no root (measured probe) |
| An app-started Tako stops 1 min after its last page | Decided (ADR-036, `Server.rakumod:186`) | real for the server; launchd can start it again |
| The Mac sleeps after 1 min; launchd fires at the next wake, coalesced | Platform property (`pmset -g`; `man launchd.plist:363-366`) | real |
| Waking the Mac on a schedule needs root (`pmset repeat`) | Platform property (`man pmset:35`) | real: a one-time `sudo` by the user, or accept "first wake after" |
| A launchd job has `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, `cwd=/` | Platform property (measured) | real; solved by recorded env (`App.rakumod:17`) |
| Unattended runs need the R4 allow-list first | Our docs (`ideas.md:45`, ADR-002 R4) | not real for safety: stages already run with prompts refused (`Claude.rakumod:246-247`) |
| Gates, questions and refusals wait for the human | Problem law | real: a scheduled run can end waiting |
| The base includes the user's uncommitted work | Decided (ADR-012) | can be revisited for automations (a `HEAD` base) |

Platform elsewhere (docs, not checked here). On Linux, a systemd user timer with `Persistent=true` catches up a run missed while the machine was off. On Windows, Task Scheduler has "run as soon as possible after a missed start" and "wake the computer to run this task". Both are out of scope.

## Candidates by blast radius

1. **Blast 1, conservative, works today with no code: a hand-written LaunchAgent.** It runs `tako run <file>.tako`, with `EnvironmentVariables` (the recorded PATH) and `WorkingDirectory` (the repo). There is no per-run budget, no "last run open" guard and no caffeinate.
2. **Blast 2-3, recommended: `tako schedule add|remove` plus `tako fire <automation>`.**
   - `add` writes `~/Library/LaunchAgents/local.tako.schedule.<id>.plist` with the env recorded as `app install` does.
   - `fire` starts a headless `tako serve --idle-stop 60` if none answers. It reuses `app-open` without opening a page.
   - It skips the fire if this automation's last run is open.
   - It holds `caffeinate -i` while the run works.
   - It calls E11 with a required budget. The server then drives the run, resumes budget pauses (`Server.rakumod:3063`), and stops itself when the run waits or ends (`Server.rakumod:205-213`).
   - "Last fired" and "skipped" fold from runs that carry an optional `trigger`.
3. **Blast 3, not alone: the in-server timer with catch-up at start** (the research note's design). It fires only while Tako is open, so it suits only a Tako that runs in a terminal all day.

## Only the maintainer knows

1. **"7:00 or the first wake after", or really 7:00?** Really 7:00 needs a one-time `sudo pmset repeat wakeorpoweron`, AC power, and maybe the lid open. Is the Mac on power and logged in overnight?
2. **Base on your last commit, or on your tree with uncommitted work** (today's rule, ADR-012)? This sets what an unattended agent sees at 7:00.
3. **When the last scheduled result is still unmerged: skip (the default), or run anyway?** And may a scheduled run stop at a gate or a refused command until you look?

Dropped: 2 findings (the Power Nap dark-wake detail and the existing 5-hour resume timer's sleep risk, folded into finding 2) and 1 question (whether a 7:00 run may use the 5-hour window before the workday).
