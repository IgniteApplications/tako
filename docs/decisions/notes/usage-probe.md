# Usage probe (2026-11-28)

Claude Code 2.1.332, macOS, scratch dir only. One new call (`claude -p "Reply OK." --output-format stream-json --verbose --model haiku --setting-sources project,local`, $0.0016). It was compared with 42 stream files from earlier probes in the same scratchpad (2026-11-25 to 2026-11-27). No `~/.claude` file, credential or `~/.claude.json` was read. No account ids appear in the JSON below.

**Answer:** yes. Every `claude -p` stream carries both windows, as a fraction with a reset time, on every call. It does not wait until a limit nears.

## Findings

1. **Platform (Claude Code).** Every call has at least one `rate_limit_event`, and it carries `unifiedWindows`.
   - Counted: 43 of 43 streams had one. Calls with several API requests had 2.
   - `utilization` went from 0.07 to 0.76, so the numbers come at low use too.
   - Today's event, at the weekly warning (verbatim):

     ```json
     {"type":"rate_limit_event","rate_limit_info":{"status":"allowed_warning","resetsAt":1795899600,"rateLimitType":"seven_day","utilization":0.76,"overageStatus":"allowed","overageResetsAt":1796083200,"isUsingOverage":false,"surpassedThreshold":0.75,"unifiedWindows":{"five_hour":{"utilization":0.44,"resetsAt":1795866600,"status":"allowed"},"seven_day":{"utilization":0.76,"resetsAt":1795899600,"status":"allowed_warning","surpassedThreshold":0.75}},"overageEnabled":true}}
     ```

   - A normal event (2026-11-27 19:13, `rate_limit_info` only):

     ```json
     {"status":"allowed","resetsAt":1795817400,"rateLimitType":"five_hour","overageStatus":"allowed","overageResetsAt":1796083200,"isUsingOverage":false,"unifiedWindows":{"five_hour":{"utilization":0.15,"resetsAt":1795817400,"status":"allowed"},"seven_day":{"utilization":0.67,"resetsAt":1795899600,"status":"allowed"}}}
     ```

   - `utilization` is 0 to 1, with two decimals. `resetsAt` is in Unix seconds: 1795866600 = 2026-11-28 12:50, and 1795899600 = 2026-11-28 22:00 local.
   - The top-level `rateLimitType`, `utilization` and `resetsAt` describe one window only: the one that binds. It switched from `five_hour` to `seven_day` once the weekly window passed `surpassedThreshold` 0.75.
   - For both windows, read `unifiedWindows`.

2. **Platform / law.** The numbers exist only as the answer to an API call. They are account-wide.
   - Tako learns them only when one of its own processes calls the model.
   - Use in VS Code or a terminal is counted in the numbers, but Tako sees it only at its next call. "As of <time>" is a law of this source.
   - Fetching the numbers on demand costs one call: about $0.0016 with haiku, and it counts toward the window itself.

3. **Platform.** No machine-readable usage command exists outside a session.
   - `claude --help` (2.1.332) has no `usage` or `status` command. The `/usage` slash command is interactive. Unverified whether it can run under `-p`.
   - The statusline JSON documents `rate_limits` (doc text inside the binary, `strings … | grep -A16 '"rate_limits": {'`):
     - `five_hour.used_percentage` (0–100) and `resets_at` (epoch s);
     - the same for `seven_day`, plus `spend_limit` behind a gateway;
     - "Only present for subscribers … after first API response".
   - The statusline runs only in the interactive TUI. Tako's stages and chats are `-p`, so it is not a source for Tako. Hooking it would mean writing into the user's settings.

4. **Our code today.** Tako parses the event and then throws most of it away.
   - `outcome-of` reads only `status` and `resetsAt`, and only to detect the limit (`Claude.rakumod:241-246`).
   - `unifiedWindows` is dropped. The lines stay on disk in each execution's `stream.jsonl`, spread across run folders.
   - Doc drift: runner.md:166 and V3 (:353) say "status not `allowed`". The code uses `starts-with('allowed')`, which is right: `allowed_warning` was seen today and is not a limit. The docs should name `allowed_warning`. V3's "value at the limit" is still unverified.

## Smallest design (blast radius 2)

1. **Keep the latest reading.** In the place every stream line already passes (`outcome-of`, or the reader that feeds it), write the newest `unifiedWindows` plus the time seen to `~/.tako/usage.json`. This is account state, not run state: no event, not the log.
2. **Serve it from E33.** E33 (`GET /api/all-runs`) is what the left column already reads. It gains a top-level `usage`:
   `{"five_hour": {"used": 0.44, "resets_at": "…"}, "seven_day": {"used": 0.76, "resets_at": "…"}, "seen_at": "…"}`, or `null` when nothing has been seen yet.
   A new endpoint would only make sense if the column polled usage at a different rate.
3. **UI:** "5h 44% · resets 12:50 · week 76% · resets Sat 22:00", greyed with "as of 10:41" when `seen_at` is old or a reset time has passed. Tako makes no calls of its own.

Ask the maintainer: is "as of the last Tako call" enough, or does he want a refresh button that spends one haiku call?
