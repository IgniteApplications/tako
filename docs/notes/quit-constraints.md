# Quit Tako: which limits are real

Constraint challenger, 2026-12-02. Checks the limits behind the three maintainer decisions (auto-stop after the last tab closes, "Tako is stopped" in a tab, a Quit control in the UI). Probes ran against a throwaway `tako serve` on a random port (26871), `HOME` and repos in the session scratchpad, `TAKO_CLAUDE=/usr/bin/false`. It was stopped with SIGINT afterwards. Port 8256, `~/.tako` and `~/Applications` were not touched.

**PROBLEM.** A home tab in the background sends nothing today. It holds no stream, and its polls stop while it is hidden. The server cannot tell it from a closed tab (F1). Separately, a cross-site form already hides a project: api.md:45 says "other sites cannot post", but bodyless POSTs prove it wrong (F4).
**SOLUTION.** Every page holds one new presence stream (SSE, pings only). A closed stream is seen in under 0.2 s (F2). Quit and every other POST need a JSON body plus an `Origin` check. "Working" = a driver is active, read from memory (F5).
**NEXT.** The maintainer answers the three questions at the end. The architect adds the presence stream, `POST /api/quit` with an Origin check, and fixes for `hide` and `usage/refresh`.

## Findings

- **F1. No "page open" signal exists today.** The page opens a stream only for the active run, and only while that run has not ended (web/src/App.tsx:505-511, 1206). E33 and the usage poll skip hidden tabs (App.tsx:393, 418). A heartbeat timer is not a fix: Chrome's intensive throttling runs hidden-tab timers once a minute after 5 minutes hidden. That would flap against a 60 s grace (documented by Chrome, **unverified** here).
- **F2. A held stream is a reliable signal.** Measured: after `kill` of the curl client, the server's ESTABLISHED socket was gone within 0.2 s (`lsof -a -p PID -iTCP`). A client frozen with SIGSTOP for 20 s (two pings) stayed ESTABLISHED, so it still counts as open, which is the safe direction. `sendBeacon` adds nothing on top. Close the stream on `pagehide` and reopen it on `pageshow`, so bfcache and Safari behave the same (**unverified** in a browser). The same EventSource gives #2: `onerror` while CONNECTING means "Tako is stopped", and `onopen` means it is back. The browser retries on its own.
- **F3. Browsers allow 6 connections per host over HTTP/1.1, shared by all tabs** (MDN EventSource). Each tab already holds up to two (follow plus liveText). A presence stream per tab means about 3 tabs on live runs starve every `fetch`. If more tabs are normal, one tab leads with `navigator.locks.request('tako-presence')` and tells the others over a BroadcastChannel.
- **F4. CSRF is measured and real.** A POST with `Origin: https://evil.example` and `Content-Type: application/x-www-form-urlencoded` to `/api/projects/{id}/hide` got **200**, and the project left the list. The cause: `!hide-project` never calls `json-body` (lib/Tako/Server.rakumod:709). The same POST to `/api/usage/refresh` ran `claude` (Server.rakumod:788-830). A `text/plain` JSON body sent to `/api/projects` got 400, so the json-body guard holds where it is used. The fix: `POST /api/quit` takes `json-body`, and `!route` refuses any request whose `Origin` is present and is not `http://127.0.0.1:PORT` or `http://localhost:PORT` (403). Hide and refresh need a JSON body too.
- **F5. "A run is working": the cheapest truthful check is `%!drivers{*}<active>`** (Server.rakumod:54, 140-143, 2387-2408). It is in memory, and it is True exactly while `runner.run` drives a stage or a chat turn (kicked at 1962 and 1996). Do not use `busy-ids`: it scans the disk and counts waiting and paused runs (Attention.rakumod:121-127), so a gate left waiting overnight would keep Tako up forever. Three gaps remain. A budget-paused run's armed reset timer (`%!resets`, 2416-2427) would resume only at the next start. Git actions and drafts (`%!git-actions`, `%!drafts`) can still be in flight.

## Ledger

| # | Limit | Bucket | Verdict |
|---|---|---|---|
| 1 | The server notices when a held connection closes | platform + our code | real: < 0.2 s, measured (F2) |
| 2 | A page holds a stream on every screen | our code today | false: only an active, not-ended run (App.tsx:505-511) |
| 3 | Hidden tabs keep polling | our code today | false: they skip polls on purpose (App.tsx:393) |
| 4 | Page timers keep running in a hidden tab | platform | Chrome throttles them to 1/min after 5 min hidden (documented, unverified here) |
| 5 | 6 HTTP/1.1 connections per host, across tabs | platform | real (MDN), not measured |
| 6 | "Other sites cannot post" (api.md:45) | our docs | false for bodyless POSTs: `hide` answered 200, measured (F4) |
| 7 | "Working" needs a disk scan | our code today | false: `%!drivers` is in memory (F5) |
| 8 | `tako serve` stops only on SIGINT (bin/tako:248) | our code today | removable: the server keeps a `stopped` Promise, and `serve` adds a `whenever` for it |

## Candidates by blast radius

1. **A flag:** `tako serve --idle-stop SECONDS`, passed only by `tako app open` (bin/tako:288-289). A terminal `tako serve` keeps today's behaviour and stops only on Ctrl+C.
2. **New functions in Server:** a presence counter separate from `$!streams` (Server.rakumod:57), an idle timer through `&!timer` (testable with fake time), the Origin check in `!route`, and `json-body` on hide and refresh.
3. **New endpoints:** `GET /api/presence` (SSE, pings only) and `POST /api/quit` (JSON body). The event format and the stage graph stay as they are.

Conservative option: change nothing. Quit Tako.app and `tako app stop` already quit (api.md §36.5).

## Questions for the maintainer (1 dropped)

1. Does a run paused at its budget, waiting for the 5-hour reset, count as working? If yes, Tako stays up until the run resumes. If no, the run resumes only when Tako is next opened.
2. The Quit button while a stage runs: refuse it, or confirm and stop? Stopping means the stage is redone when the run is recovered at the next start.
3. How many browser tabs on Tako do you keep open at once? Two or fewer: one presence stream per tab is enough. More: one leader tab through Web Locks (F3).
