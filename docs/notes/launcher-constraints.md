# Desktop launcher: which limits are real

Constraint challenger, 2026-12-01. Checks the macOS facts behind `tako app` ([api.md §36](../api.md), draft; [ideas.md](../ideas.md) "Desktop icon that starts Tako"). All probes ran with throwaway bundles in the session scratchpad, launched through LaunchServices with `env -i /usr/bin/open X.app` (a launch with a clean caller environment, like Finder or the Dock). macOS 27.0.1 (26A434), arm64. Nothing was installed into `~/Applications`; the real server and `~/.tako` were not touched.

**PROBLEM.** "Start the server detached, then the launcher exits" is not enough on this macOS. When a plain app's main process ends, loginwindow sends SIGTERM to everything it started: `nohup`, `perl POSIX::setsid`, even `launchctl submit` and `launchctl bootstrap` jobs (F1). One Info.plist key escapes it: `LSUIElement` (already in the §36.3 draft, by luck). Second, §36.1 says `sips` cannot read SVG. On this Mac it can, with transparent corners (F4).
**SOLUTION.** Keep `LSUIElement true` and mark it as load-bearing, with a comment and a check. Record `LANG` next to `PATH`. Test the bundle with `env -i open`, never with plain `open` from a terminal (F2).
**NEXT.** The maintainer answers the three questions at the end. The architect fixes the §36.1 `sips` row.

## Ledger

| # | Limit | Bucket | Verdict |
|---|---|---|---|
| 1 | A child the launcher detaches (nohup, setsid) outlives the launcher | platform | **false for a foreground app**: SIGTERM on app death. True with `LSUIElement` or an ad-hoc signature (F1) |
| 2 | An app opened from Finder or the Dock gets a minimal environment | platform | real: `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, `LANG` empty, cwd `/`, no tty (F2) |
| 3 | `open Tako.app` in a terminal behaves like a Finder click | platform | false: `open` passes the caller's environment on (F2) |
| 4 | Tako finds `claude` only in absolute `PATH` folders | our code today | real (Claude.rakumod:511-527). With the minimal `PATH`, `~/.local/bin/claude` is not found (F2) |
| 5 | A locally written, unsigned bundle may hit "damaged / can't be opened" | platform | not for local files: no quarantine xattr, so no Gatekeeper check. Launched 10+ times, no prompt (F3) |
| 6 | `sips` cannot read SVG (api.md §36.1) | our docs | false on macOS 27 (`sips-316`). `qlmanage` can, but with an opaque white background (F4) |
| 7 | `tako serve` stops cleanly on SIGINT only (bin/tako:246) | our code today | real. SIGINT does reach a raku started in the background by `sh` (F5) |
| 8 | A second click runs the launcher again | platform | real while the launcher process is gone. LaunchServices relaunched the probe on every `open` (F1 rounds) |

## Findings

**F1. A plain app's children die with it. `LSUIElement` or an ad-hoc signature saves them (platform, measured).**
- Probe `Plain.app`: unsigned, no extra keys, launcher `nohup /bin/sleep 184 &`, then exit. After 5 s, nothing survives.
- Same with `perl -MPOSIX` fork + `setsid` + a second fork (the process ran with pid 1 as parent and its own session). A Perl trap logged `got SIGTERM` when the launcher ended.
- `launchctl submit` and `launchctl bootstrap gui/501 <plist>` from inside the app: both returned rc=0 and both jobs ran. launchd removed both when the app ended (`removing service: dev.tako.probe3`). So a LaunchAgent loaded by the app is no escape.
- The cause is in the system log (`log show --predicate 'subsystem == "com.apple.launchservices" AND category == "quitsupport"'`):
  `applicationDeath: app=… "Plain" was foreground, and still has subordinate processes, but BTM couldn't answer whether it's allowed in the background, so scheduling its subordinates' termination, error=… BTMErrorDomain Code=-98`.
- Escapes (measured, each twice, the child alive after 4 s, no `applicationDeath` line):
  - `LSUIElement` = true in Info.plist (no Dock icon, no menu bar),
  - `LSBackgroundOnly` = true,
  - an ad-hoc signature (`codesign -s - X.app` → `Signature=adhoc`), with no plist change.
- **Unverified:** whether BTM answers differently for a bundle in `~/Applications` (the probes ran in the scratchpad, `/tmp`). `LSUIElement` avoids the question: the rule applies only to an app that "was foreground". To settle it after the first real install, run `env -i open ~/Applications/Tako.app; sleep 5; pgrep -fl 'tako serve'`, then the `log show` command above.
- Consequence for §36.3/§36.4: `LSUIElement true` is what keeps the server alive, not "detached". If someone removes it to get a Dock icon while Tako starts, the server dies with the launcher. Nobody would see why, because the launcher has already exited.

**F2. The environment is minimal, and `open` from a terminal hides it (platform, measured).**
- `env -i open EnvProbe.app` gave: `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, `HOME`, `USER` and `SHELL` set, `LANG` empty, cwd `/`, `tty: not a tty`. `command -v claude` → none, `command -v raku` → none, `perl` → `/usr/bin/perl`.
- `launchctl getenv PATH` → empty, so launchd's built-in default applies. The only system-wide fix is `sudo launchctl config user path …` plus a reboot. That is too invasive for Tako.
- Plain `open EnvProbe.app` from the shell gave the app the **whole shell environment**, every exported variable included. A manual test done that way passes even when the launcher records no `PATH`.
- With the minimal `PATH`, `bin/tako:237` warns "Claude Code not found", and every stage fails in `invoke-once` with "not in an absolute PATH folder" (Claude.rakumod:546). Here `claude` is `~/.local/bin/claude`, a native arm64 binary. It runs with only `HOME` and `PATH=/usr/bin:/bin` (`claude --version` → `2.1.332`).
- Recording the install shell's `PATH` (as §36.3 drafts) is enough for Tako. It matters for more than `claude`: the user's hooks and MCP servers that Claude Code starts (`npx`, `node`) need it too.
- `LANG` empty means the C locale for git messages and for the commands Claude's Bash tool runs. Record `LANG` (and any `LC_*`) as well; it costs one line.
- No tty is good: git prompts fail fast ([git-panel-constraints.md](git-panel-constraints.md) F1).

**F3. Gatekeeper does not check a bundle written locally. Signing is optional (platform, measured).**
- `xattr -lr` on the bundle shows only `com.apple.provenance`, with no `com.apple.quarantine`. Files written by `sh`, Raku or `iconutil` get no quarantine.
- `spctl -a -vv` → `rejected / source=no usable signature`. That is only an assessment. Gatekeeper enforces it for quarantined items alone, and the unsigned probe launched every time.
- A shell script as `CFBundleExecutable` runs on arm64. The code-signing rule for Apple silicon covers Mach-O binaries only, and the kernel runs `/bin/sh`, which Apple signs.
- Risk: `cp` keeps xattrs. If the checkout came from a downloaded zip, a copied file can carry quarantine. So write every bundle file fresh (spurt, `iconutil -o`) and never `cp` one out of the checkout.
- Rewriting a bundle that has already launched worked in the scratchpad, and its ad-hoc signature stayed valid when only a file outside the signed set changed. Whether macOS's "App Management" privacy check stops a terminal from rewriting `~/Applications/Tako.app` is **unverified**. To settle it, run `tako app install` twice from Terminal.

**F4. `sips` renders the SVG cleanly. `qlmanage` gives it a white background (our docs; measured).**
- `sips --formats` lists `public.svg-image svg` (sips-316).
- `sips -s format png -z 1024 1024 docs/images/logo.svg --out x.png` → 1024×1024, sharp (rendered as vector), corner pixel RGBA `0,0,0,0` (transparent).
- `qlmanage -t -s 1024 -o dir logo.svg` → 1024×1024 with alpha, but corner pixel RGBA `255,255,255,255`. The rounded corners come out white, so it is unusable for an icon.
- `iconutil -c icns` from 10 PNGs (16…512 plus @2x, made with `sips -z`) → `Mac OS X icon, 165537 bytes, "ic12" type`.
- Older macOS: **unverified** when `sips` gained SVG. So the §36.6 choice, a committed `app-icon.png`, is still the safe one for other users. `sips` can make that PNG once. Whether `sips -p … --padColor` pads with transparent pixels (for the 824 px grid) is **unverified**.

**F5. Probing, the pid file and SIGINT all hold (our code today, measured).**
- `GET http://127.0.0.1:PORT/api/projects` passes the host check, since curl sends `Host: 127.0.0.1:PORT` (Server.rakumod:470).
- `sh -c 'raku -e "react whenever signal(SIGINT) {…}" & … kill -INT $!'` → `raku got SIGINT`. Raku installs its own handler, so `sh` setting SIGINT to ignored for background jobs does not matter. `tako app stop` with SIGINT works however the server was started.
- `raku -I. bin/tako --help` takes 0.56–0.68 s. With `LSUIElement` there is no Dock bounce, so the user sees nothing until the browser opens: about 1 s plus the server's start.

## Candidates by blast radius

1. **A setting (recommended).** Keep `LSUIElement true` in the generated Info.plist, with a comment saying it keeps the server alive. Record `LANG`/`LC_*` with `PATH`. Do manual checks with `env -i open`.
2. **One step in `tako app install`.** Also sign ad hoc (`codesign -s - --force Tako.app`), a second escape in case a later macOS changes the `LSUIElement` exemption. The cost is one call per install. Not needed today.
3. **Nothing beyond the draft.** The conservative option: §36 as drafted already has `LSUIElement`. Only §36.1's `sips` row is wrong.

Dropped: a LaunchAgent installed into `~/Library/LaunchAgents` at install time and kick-started by the app (heavier, its BTM attribution unverified, not needed); `launchctl config user path` (needs admin and a reboot).

## What only the maintainer knows

1. **Do you switch Raku or Node versions often** (rakubrew, nvm)? Your `PATH` holds versioned folders (`.rakubrew/versions/moar-2026.11/bin`, `.nvm/versions/node/v25.2.1/bin`). A recorded `PATH` pins them until the next `tako app install`. If you switch often, the launcher could ask your login shell for `PATH` at each start instead (`zsh -lc 'printf %s "$PATH"'`). That is slower and runs your rc files.
2. **Is about 1–3 s with no visible sign between the click and the browser acceptable?** `LSUIElement` removes the Dock bounce. If not, add a notification at start (`osascript -e 'display notification …'`, unverified from a UI-element app).
3. **Must the app work on macOS versions older than 27, for other users?** That decides between rendering the icon with `sips` straight from `logo.svg` and a committed PNG. It also decides how much to trust F1's escapes: Background Task Management arrived in macOS 13 and may behave differently on older versions.
