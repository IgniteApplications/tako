# ADR-035: `tako app install` generates a thin Tako.app on the user's Mac; it starts `tako serve` once, then only opens the page; Quit Tako.app stops it

Status: accepted 2026-12-01. The maintainer took all five defaults in
[api.md](../api.md) §36.9 and added a "Quit Tako" app. Amended by
[ADR-037](ADR-037-stay-open-applet.md) (stay-open applet, no Quit Tako.app).

## Context

The maintainer wants a desktop icon that starts Tako (2026-12-01). Today
Tako starts only from a terminal with `tako serve`. An app started from
Finder gets no shell `PATH`, so it finds neither `raku` nor `claude`. Tako
ships no binaries, so the app must be generated on the user's machine.

## Decision

- **`tako app install`** writes `~/Applications/Tako.app`: an `Info.plist`
  with `LSUIElement true`, an `.icns`, and a launcher that sets the install
  shell's `PATH` and `LANG` and runs `tako app open` from the recorded checkout.
- **`tako app open`** probes `GET /api/projects` on 127.0.0.1:8256. Tako
  answers: open the page. Nothing listens: start `tako serve` detached,
  log to `~/.tako/serve.log`, pid to `~/.tako/serve.pid`, then open. Another
  program answers: alert, start nothing.
- **The server keeps running** after the browser closes, until
  `tako app stop` (SIGINT to the recorded pid), logout or restart.
- **`~/Applications/Quit Tako.app`**, written by the same install, runs
  `tako app stop --notify`: stopping needs no terminal.
- **One origin:** always `http://127.0.0.1:PORT`, never another port by
  itself, so the browser keeps one workspace.
- **Icon:** a committed 1024 px PNG of the logo; `sips` and `iconutil`
  build the `.icns` at install. Linux and Windows later.

## Consequences

- `LSUIElement true` is load-bearing: on macOS 27 a foreground app's
  children get SIGTERM when it ends ([launcher-constraints.md](../notes/launcher-constraints.md) F1). No Dock icon while Tako starts.
- Tako writes two things outside `.tako/` and `~/.tako/`: its own two
  bundles, only on `tako app install`, recognised by `CFBundleIdentifier`
  `local.tako.app` and `local.tako.quit`.
- The launcher meets the server only at the API (E13) and by a signal; no
  new endpoint, no event, no new store.
- `git pull` needs no reinstall: the logic lives in bin/tako. Moving the
  checkout or changing `PATH` does.
- Variables outside `PATH` and Tako's own (e.g. `ANTHROPIC_API_KEY`) do
  not reach Tako started from the icon.

## Revisit when

A macOS update kills the server despite `LSUIElement` (then sign ad hoc),
Tako is installed as a package rather than a checkout, or Linux or Windows users ask for an icon.
