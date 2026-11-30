# Usage source challenge (2026-11-29)

Challenges api.md §20.1 row 1: "The numbers exist only as the answer to a model call and are account-wide" (class: law, from `decisions/notes/usage-probe.md` finding 2).
Public docs, the public changelog and public GitHub issues only. No `~/.claude`, `~/.claude.json`, keychain or credential file was read. `claude` was not run.

**Answer:** the limit is not real. "Account-wide" holds. "Only from a model call" does not.
Claude Code reads plan usage from a separate plan-usage endpoint, with no model call. It hands the numbers to other programs in one documented, machine-readable way: send `/usage` as the prompt, and the reply carries a structured `usage_report`.

## Findings

1. **Documented platform property (experimental).** `/usage` sent as a prompt returns structured plan usage.
   - Agent SDK TypeScript reference, `SDKAssistantMessage.usage_report` and `SDKUsageReport`: "When you send `/usage` as a prompt, Claude Code delivers the report as an assistant message ... It attaches `usage_report` to that same message".
   - Shape: `rate_limits.limits[]` with `kind` (`session`, `weekly_all`, `weekly_scoped`), `percent` 0–100, `resets_at` (ISO 8601), `scope` (model), `severity`, `is_active`; plus `extra_usage` (usage credits).
   - Conditions: a claude.ai login with a known plan or the `user:profile` scope. A `setup-token` / `CLAUDE_CODE_OAUTH_TOKEN` login does not qualify (only `user:inference`).
   - Needs SDK v0.3.273, which bundles Claude Code 2.1.273. This machine has 2.1.332 (usage probe). The SDK runs the CLI, so `claude -p "/usage" --output-format stream-json` should carry the same field. **Unverified**: the docs describe the SDK message, not the raw `-p` line.
   - `-p` runs built-in commands except terminal-only ones like `/login` (headless docs, "Command support differs in `-p` mode").
   - The type is marked "experimental: its shape may change".
   - Sources: https://code.claude.com/docs/en/agent-sdk/typescript (SDKAssistantMessage, SDKUsageReport) · https://code.claude.com/docs/en/headless

2. **Documented platform property.** `/usage`, VS Code and `-p` read a plan-usage endpoint that is not the model. That endpoint has its own rate limit.
   - costs.md, "When the usage request fails": "most often because the usage endpoint is rate limited, `/usage` shows the last usage bars it loaded on this machine within the past 60 minutes". A message like `rate limited until 3:14am` "means Claude Code can't fetch your plan limits again until then, not that your work with Claude is limited".
   - Changelog: "Improved plan-usage reads: editor windows and non-interactive sessions on one machine now share a read made in the last minute instead of each calling the usage endpoint".
   - Changelog: "Fixed repeated calls to the plan-usage endpoint after it rate-limits or rejects your login: `/usage`, `/extra-usage` and IDE usage views now back off".
   - VS Code: `/usage` opens the "Account & usage" dialog with plan bars (vs-code docs, "Check account and usage").
   - Cost per read: zero model tokens. One public report: `claude -p "/usage" --output-format json` gave `total_cost_usd: 0`, `num_turns: 0`, `duration_api_ms: 0`, about 2.5 s (issue #13585, comment 2026-08-25). A later report says the output showed token usage and an estimated cost, which is probably the Session block text (same issue, 2026-11-03). **Unverified here.**
   - Risk: the endpoint's rate limit is shared with the user's own `/usage` and VS Code meters. Tako polling too often could lock his VS Code meter out for hours (issue #30930; the changelog back-off fixes).
   - Sources: https://code.claude.com/docs/en/costs · https://code.claude.com/docs/en/vs-code · https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md · https://github.com/anthropics/claude-code/issues/13585 · https://github.com/anthropics/claude-code/issues/30930

3. **Undocumented internal, and against the credential rule.** Calling the endpoint directly is out.
   - Community tools call `GET https://api.anthropic.com/api/oauth/usage` with `Authorization: Bearer <OAuth access token>` and `anthropic-beta: oauth-2025-04-20`. It returns `five_hour` / `seven_day` `utilization` and `resets_at` (issues #13585, #30930). No Anthropic doc names it.
   - The token sits in the macOS Keychain, or in `~/.claude/.credentials.json` (Linux, Windows, and the macOS fallback). Source: authentication docs, "Credential management".
   - legal-and-compliance: "developers may not collect, store, or intermediate Claude.ai credentials or session tokens". Reading the token out of the Keychain is that. The rule allows "an end user signing in to the unmodified Claude Code binary", so finding 1 is fine.
   - claude.ai and the desktop app use `claude.ai/api/organizations/<org>/usage` with a browser session. Community reports say it sits behind Cloudflare and needs cookies or a real browser (issue #13585, 2026-08-25; #30930). This is also undocumented and also touches session tokens.
   - `cachedUsageUtilization` in `~/.claude.json` is an undocumented internal cache (issue #13585, 2026-10-05). It is off-limits by Tako's own rule.
   - Sources: https://code.claude.com/docs/en/authentication · https://code.claude.com/docs/en/legal-and-compliance

4. **Documented platform property, opt-in.** The status line gets `rate_limits` for free. Hooks, OTel and VS Code do not.
   - statusline docs: `rate_limits.five_hour` / `seven_day` with `used_percentage` (0–100) and `resets_at` (epoch s). Present "only for claude.ai Pro, Max, and Ultra subscribers ... only after the first API response in the session". So it rides on the user's own interactive turns.
   - It runs only in the terminal UI. The docs describe "a customizable bar at the bottom of Claude Code". VS Code has its own usage dialog instead. The maintainer's script comment says it does not run in VS Code. A public report says the desktop app renders no status line (issue #13585, 2026-08-04).
   - Tako could receive it in two ways. (a) Be the `statusLine.command` in user or project settings. There is only one slot, so this would replace his own script. (b) Have his own script also write Tako's file. That is free and documented, but covers terminal sessions only.
   - Hooks: hooks.md never mentions `rate_limits` (0 hits). OTel exports consumption metrics only, with no quota gauge (monitoring-usage). Issue #13585 confirms both.
   - Sources: https://code.claude.com/docs/en/statusline · https://code.claude.com/docs/en/hooks · https://code.claude.com/docs/en/monitoring-usage

5. **Our code today, plus one undocumented field.** Tako already gets a free reading on every stage and chat turn. Its two-window part is undocumented.
   - `Claude.rakumod:285` and `:838` call `record-usage` on every `rate_limit_event`. The result goes to `~/.tako/usage.json`. So every stage and chat turn already refreshes E33 at no extra cost.
   - The documented event has only the binding window: `status`, `resetsAt`, `utilization`, and in Python `rate_limit_type` (`five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`, `overage`). `unifiedWindows` is not in the docs. Python exposes it only through `raw`: "Full raw dict from the CLI, including fields not modeled above".
   - So Tako's both-windows reading (`Usage.rakumod:3`) leans on an undocumented field. `usage_report` (finding 1) is the documented form.
   - Sources: https://code.claude.com/docs/en/agent-sdk/typescript (SDKRateLimitEvent) · https://code.claude.com/docs/en/agent-sdk/python (RateLimitInfo)

## Constraint ledger

| Limit | Bucket | Verdict |
|---|---|---|
| Numbers are account-wide; use outside Tako shows only on the next read | Problem law | real |
| Numbers come only from a model call | Our docs today (api.md §20.1) | not real: plan-usage endpoint, reached through `/usage` (findings 1, 2) |
| No machine-readable usage outside a session | Our docs today (usage-probe finding 3) | not real for `-p "/usage"` + `usage_report` (finding 1); unverified on raw `-p` |
| The plan-usage endpoint is rate limited, shared with the user's own meters | Platform property (costs docs) | real: polls must be sparse |
| A third-party tool may not hold claude.ai tokens | Platform property (legal-and-compliance) | real: rules out a direct endpoint call |
| Status line runs only in the terminal UI, after a first API response | Platform property (statusline docs) | real |
| `unifiedWindows` in `rate_limit_event` | Undocumented internal | works today, can vanish |

## Candidates by blast radius

1. **Blast 2, recommended.** E35 runs `claude -p "/usage" --output-format stream-json --verbose --no-session-persistence --setting-sources project,local` in place of the haiku call. It reads `usage_report.rate_limits.limits` (`kind` `session` → five_hour, `weekly_all` → seven_day). If the field is missing, it falls back to today's haiku call. The same code can do automatic polling, but only when no Tako stream gave a reading in the last ~10 min, and never more than once per 5 min. It should back off when the reply says "rate limited". Cost: no tokens (unverified). Risk: an experimental shape, and the shared endpoint limit.
2. **Blast 1, opt-in.** Document a one-line tee for the user's own status-line script into a Tako-readable file. It is free and documented. It covers only terminal sessions.
3. **Conservative.** Keep today's setup: free readings from Tako's own turns, plus the haiku button.

Rejected: a direct `api/oauth/usage` or claude.ai call. Both are undocumented and both need a credential Tako may not hold (finding 3).

**Settle it before building** (the maintainer runs this, in an empty scratch directory):

```sh
claude -p "/usage" --output-format stream-json --verbose --no-session-persistence --setting-sources project,local > u.jsonl
jq -c 'select(.type=="assistant") | .usage_report' u.jsonl
jq -c 'select(.type=="result") | {total_cost_usd, num_turns, duration_api_ms}' u.jsonl
grep -c rate_limit_event u.jsonl   # 0 means no model call was made
```

## Only the maintainer knows

1. Does `usage_report` show up on the raw `-p` line for his login, and is `total_cost_usd` 0? Run the command above. This decides between candidate 1 and keeping the haiku call.
2. When should Tako poll: always while Tako is open, or only while a run is active? This sets how often Tako uses the shared endpoint, and so how likely his VS Code meter gets locked out.
3. Does he want the per-model weekly rows (`weekly_scoped`, for example Fable or Opus)? `usage_report` has them. `unifiedWindows` does not.

Dropped: 2 findings (Claude Code mods' in-session `$.session.usage()`, because it needs a mod installed; the API-key `anthropic-ratelimit-*` headers, because they don't apply to a subscription).

## Verified 2026-11-29 (coordinator, Claude Code 2.1.332)

`claude -p "/usage" --output-format stream-json --verbose --no-session-persistence --setting-sources project,local --strict-mcp-config` in an empty scratch dir: exit 0, ~4.8 s. The `assistant` line carries `usage_report.rate_limits.limits[]` (`session` 31%, `weekly_all` 17%, `weekly_scoped` per model, each with `resets_at`, `severity`, `is_active`). The result line: `total_cost_usd: 0`, `num_turns: 0`, `duration_api_ms: 0`, all token counts 0. Both open points of finding 2 are settled: the field is on the raw `-p` line, and the read costs no tokens.
