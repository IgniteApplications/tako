# Stay-open applet for Tako.app: which limits are real

Constraint challenger, 2026-12-02. Checks the macOS facts behind generating Tako.app with `osacompile -s` (amends [api.md §36](../api.md), [ADR-035](../decisions/ADR-035-desktop-app.md); idle stop §37, [ADR-036](../decisions/ADR-036-stop-when-idle-and-quit.md)). Probe applets built and launched with `env -i /usr/bin/open` in the session scratchpad only. macOS 27.0.1 (26A434), arm64. `~/Applications`, `~/.tako` and port 8256 untouched; every probe process stopped.

**PROBLEM.** Two steps of the obvious install break the app. Replacing `applet.icns` alone keeps the script icon (F2). Any bundle edit after `osacompile` breaks the ad-hoc signature, and then macOS SIGTERMs `tako serve` when the applet quits (F1). Re-running `osacompile` over an existing bundle ignores `-s` (F2).
**SOLUTION.** Install = `rm -rf` the bundle → `osacompile -s` → delete `Assets.car` and `CFBundleIconName`, write `Tako.icns` and the plist keys → `codesign --force -s -` last. `on quit` stops the server itself (SIGINT or E57): it does not die with the applet.
**NEXT.** Architect folds F1–F6 into §36.3. Maintainer: one manual Dock right-click → Quit on the first real install (F3).

## Findings

**F1. Valid ad-hoc signature: the server outlives the applet. Broken signature: macOS SIGTERMs it (verified).**
`osacompile` signs ad hoc (`codesign -dv` → `Signature=adhoc`). After `plutil -replace CFBundleIdentifier`, `codesign --verify` fails ("invalid Info.plist"), the app still launches, but on quit loginwindow logs `applicationDeath: … "P2" was foreground … scheduling its subordinates' termination` and the child dies; after `codesign --force -s -` the child lives on (ppid 1). So `on quit` must stop Tako by SIGINT/E57, never rely on the kill (SIGTERM is not a clean stop, bin/tako:246).

**F2. Icon and reinstall: `Assets.car` wins, and recompiling in place keeps the old bundle (verified).**
With only `applet.icns` replaced, `NSWorkspace iconForFile` still shows the script icon; deleting `Contents/Resources/Assets.car` and `CFBundleIconName` shows Tako's blue (0.21/0.46/0.94 = app-icon.png). `osacompile -s -o X.app` over an existing X.app prints "The -s option will be ignored", keeps old plist edits and leaves "a sealed resource is missing or invalid": always delete first. No quarantine xattr (only `com.apple.provenance`); `spctl` says "rejected" but is never consulted without quarantine.

**F3. `on run` / `on idle` / `on reopen` / `on quit` all fire; `return` without `continue quit` cancels cleanly (verified, except the Dock click).**
`osascript -e 'quit app "P1"'` and `quit app id "…"` reach `on quit`; `open` while running fires `on reopen`, never a second instance; `tell me to quit` inside `on idle` runs `on quit` and ends the app. In `on quit`, `display dialog … giving up after 3` then `return` leaves the app running; a pressed Cancel (error -128) also cancels the quit and the sender gets "User canceled (-128)". **Unverified:** a real Dock right-click → Quit and logout (same `aevt/quit` event; logout would hang on the dialog). Settle: click it once, check the log.

**F4. `do shell script` blocks until stdout and stderr close (verified).**
`do shell script "/bin/sleep 4 &"` takes 4.07 s; with `> /dev/null 2>&1 &` (or `>> log 2>&1 < /dev/null &`) 0.06 s. Env is the Finder one: `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, `LANG` empty, cwd `/`. Pass the recorded values inside the command (`export PATH=…; export LANG=…; …` with `quoted form of`), or keep calling the generated sh launcher.

**F5. Polling is cheap; the idle timer keeps time (verified for 60 s).**
50 polls via `do shell script`: `kill -0 pid` 0.19 s (≈4 ms each, same as `true`), `curl -m 2` on a local server 0.47 s (≈9 ms each). `on idle` returning 5 fired every 5–6 s for 60 s with no window. App Nap over hours: unverified. A slow poll blocks `on quit` (one thread): keep `curl -m 2`.

**F6. No permission prompts (verified for this flow).**
tccd logged no Automation prompt for valid applets; `do shell script`, `display dialog`, self-quit need none. A broken signature makes tccd refuse to identify the app (`Refusing … kTCCServiceAppleEvents … P2`): one more reason to re-sign. **Unverified:** `quit app id "local.tako.app"` sent by osascript from another app (e.g. a terminal) may ask for Automation once.
