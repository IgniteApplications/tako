# ADR-037: Tako.app is a stay-open AppleScript applet generated at install; its Dock Quit stops Tako through E57; Quit Tako.app goes

Status: accepted 2026-12-02. The maintainer decided the applet and took
all three defaults in [api.md](../api.md) §38.7. Amends ADR-035.

## Context

ADR-035's Tako.app is a launcher that exits (`LSUIElement true`), so the
Dock never shows that Tako runs, and stopping needs a second app, Quit
Tako.app. ADR-036 added E57 (quit) and idle stop, so Tako can now end
without the app. Tako ships no binaries; whatever runs in the Dock must be
generated on the user's Mac.

## Decision

- **`tako app install` compiles Tako.app with `osacompile -s`** from a
  generated AppleScript into a freshly removed bundle, replaces the icon
  (`Assets.car` out), sets `CFBundleIdentifier` `local.tako.app`, and signs
  it ad hoc (`codesign --force --sign -`) last.
- **The applet stays open while its Tako runs:** the Dock shows the dot. It
  runs `tako app open` (unchanged start logic), which answers `owner <pid>`,
  `opener` (a terminal Tako) or nothing (failed).
- **It quits itself when the server stops** (page Quit, idle stop, a
  crash): a 5 s check, `kill -0` on the pid or E13 on the port.
- **Dock Quit sends E57** (`on quit` stops Tako itself); a `409` asks "Quit
  anyway?", Cancel keeps both running, no answer in 30 s forces it. A second click (`on reopen`) opens the page.
- **Quit Tako.app is removed** by install and uninstall; `tako app stop
  --notify` goes.

## Consequences

- No `LSUIElement`: a valid ad-hoc signature keeps the server alive when the
  applet ends; a broken one gets it SIGTERMed. An install test checks `codesign -v`.
- The applet is a client of E13 and E57 only: no endpoint, no event, no store.
- With a terminal Tako the dot means only "page opener".
- A logout while Claude works waits at most 30 s, then forces the quit.
- AppleScript is untestable on Linux CI: prove6 checks the generated text;
  the applet's run is a manual check on macOS.

## Revisit when

The applet writes into its own bundle and breaks the signature, macOS stops
honouring ad-hoc signatures for background children, or Tako ships as a
signed package.
