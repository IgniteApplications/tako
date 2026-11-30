# Chat transport probe (2026-11-26)

Claude Code 2.1.332, `--model haiku`, a scratch git repo, flags as Tako uses them (`--setting-sources project,local`). Every probe: `claude -p --input-format stream-json --output-format stream-json --verbose …`, stdin kept open, one JSON object per line. Total cost under $0.25.

**The limit that isn't real:** "close the process's input right after starting it" (`docs/runner.md:269`) and "interactive stages are never started" (`docs/runner.md:314`) are our docs today. Claude Code supports a live chat over stdin, with permission prompts and interrupt.

| # | Question | Verdict | Evidence |
|---|---|---|---|
| 1 | Two turns over one process | VERIFIED | Send `{"type":"user","message":{"role":"user","content":"…"}}`. One `result` line per turn (`subtype: success`, same `session_id`). Turn 2 answered `PAPAYA` from turn 1. A `system/init` line repeats at the start of every turn. |
| 2 | Image in the message | VERIFIED | `content: [{"type":"image","source":{"type":"base64","media_type":"image/png","data":…}}, {"type":"text",…}]` → `"ZEBRA 42"`. A file path also works: Read returns an image block. |
| 3 | PDF in the message | VERIFIED | `{"type":"document","source":{"type":"base64","media_type":"application/pdf",…}}` → `"MANGO-77"`. A path works too: Read returns "PDF file read: …". |
| 4a | `--permission-mode` | VERIFIED | Choices: `acceptEdits, auto, bypassPermissions, manual, dontAsk, plan`. Under `acceptEdits`, Write and `touch` ran without asking; `python3 -c …` asked. |
| 4b | `--permission-prompt-tool stdio` | VERIFIED | Not listed in `--help`, but it works. Claude writes `{"type":"control_request","request_id":"07ce…","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"touch allowed.txt",…},"description":…,"tool_use_id":…,"permission_suggestions":[…],"blocked_path":…}}` and waits. |
| 4c | Answer allow / deny | VERIFIED | Allow: `{"type":"control_response","response":{"subtype":"success","request_id":"<id>","response":{"behavior":"allow"}}}` (`updatedInput` optional). Deny: `…{"behavior":"deny","message":"…"}` → tool result `is_error: true` with that message, plus an entry in `permission_denials`. |
| 5 | `--resume <id>` per turn | VERIFIED | Same `session_id` back. Init ~0.6 s, result ~1.3 s, exit ~2.1 s. A session written by a long-lived process resumes, base64 image included. |
| 6a | Interrupt via control request | VERIFIED | `{"type":"control_request","request_id":"int-1","request":{"subtype":"interrupt"}}` → `control_response` success in 10 ms, then `result` `error_during_execution`. The partial text is kept, and the next message in the same process works. |
| 6b | SIGINT | VERIFIED | Stops the turn, writes `error_during_execution`, then **the process exits**. `--resume` continues afterwards. |

## Follow-up: verdicts, idle, live text

| Question | Verdict | Evidence |
|---|---|---|
| `--json-schema` + inline `--agents/--agent` (ADR-005) over 3 turns | VERIFIED | **Every** turn's `result` carries `structured_output` (`{'verdict':'yes'}`, then `'no'`, then `'no'`). The agent prompt holds on every turn (each reply began "BANANA", as the prompt asked). |
| Catch | VERIFIED | `result.result` is the JSON, not the prose. The prose is only in `assistant` text. With `verdict` required, a chat turn "just say hello" was still forced to `verdict: no`. |
| Idle 5 min / 15 min | VERIFIED | Both answered the next turn (5.5 min: 1.5 s; 15.6 min: 1.1 s). After 15 min the prompt cache still hit (`cache_read_input_tokens: 2382`). |
| Text deltas | VERIFIED | `{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Yes, 2 is an"}},"session_id":…,"parent_tool_use_id":null,"uuid":…}`. Also seen: `content_block_start` (text/tool_use/thinking), `input_json_delta`, `thinking_delta`, `message_start/stop`. The full `assistant` line still follows. |

## Follow-up: typed slash commands, plan mode, MCP

| Question | Verdict | Evidence |
|---|---|---|
| Custom command `/shout banana` (`.claude/commands/`) and skill `/fruit` | VERIFIED | Typed as a plain user message → `BANANA`, `KUMQUAT`. Both appear in the `init` line's `slash_commands`. |
| `/cost`, `/model`, `/mcp` | VERIFIED, run headless | Each gives one `assistant` text line and a `result` at once, with no model call (cost unchanged). `/model sonnet` → "Set model to `Sonnet 5.5` for this session only"; the next turn ran on `claude-sonnet-5-5`. `/mcp` gives a one-line summary ("Use `/mcp` in the terminal for details"). |
| `/compact` | VERIFIED | `system/compact_boundary` (`trigger: manual`), a synthetic summary user line, then `result` with `""`. It re-emits the earlier local-command outputs as `assistant` lines, so don't render those twice. Memory survived: "BANANA" was recalled afterwards. |
| `set_permission_mode` mid-chat | VERIFIED | `{"type":"control_request","request_id":"tkt-1","request":{"subtype":"set_permission_mode","mode":"plan"}}` → `control_response` `{"mode":"plan"}` and a `system/status` line with `permissionMode`. Switching back to `acceptEdits` worked the same way, and the file was then written. |
| Plan mode (at start or switched) | VERIFIED | The plan comes back as `can_use_tool` with `tool_name: ExitPlanMode`, `input: {plan, planFilePath}`. Allow → mode becomes `default` and Claude implements. Deny → it stays in plan mode and says so. |
| Plan mode catch 1 | VERIFIED | It writes the plan file to `~/.claude/plans/` (outside the repo, no prompt). `--settings '{"plansDirectory":".tako/plans"}'` keeps it in the repo (must be inside the project root). |
| Plan mode catch 2 | VERIFIED | Planning ran on `claude-sonnet-5-5` although `--model haiku`; implementing went back to haiku. Expect higher cost. |
| Project `.mcp.json` under `--setting-sources project,local --plugin-dir` | VERIFIED | `init` → `mcp_servers: [{"name":"projping","status":"connected","source":"project"}]`. The tool was called (`pong-from-projping`). **Corrected below:** it did ask (`can_use_tool` for `mcp__projping__ping` in `m_iso.log`); the probe driver answered Allow by itself. |
| User-scope MCP (`~/.claude.json`) | VERIFIED: **not loaded** under isolation | Tested with a scratch `HOME`; the real file was not touched. With `project,local`, `init` listed only `projping`. Without `--setting-sources` (or with `user,project,local`), `homeping` showed `source: user, connected`. A scratch HOME is not logged in, so its tool calls could not be made. |
| `--mcp-config <file>` under isolation | VERIFIED | `cfgping` loaded and was called (`pong-from-cfgping`). This is the way to give a chat stage user-level servers without `user` settings. claude.ai connectors also showed up (`source: claudeai`). |

## Recommendation

One long-lived process per chat stage while the chat is open. Use `--session-id` (Tako picks the id), `--input-format stream-json`, `--permission-prompt-tool stdio`, and `--include-partial-messages`. Use `--resume <id>` with the same flags only after a crash, a Tako restart or an idle close. That path already exists (`docs/runner.md:158`).

Pass typed text through as is: slash commands, skills and `/model` all work as user messages. Plan mode is a `set_permission_mode` control request plus an ExitPlanMode Allow/Deny. Add `plansDirectory` so plans stay in the repo.

Why one process:
- Allow/Deny and Stop need a live stdin while the turn runs anyway.
- It saves about 1.5 s per turn.
- An idle process was still usable after 15 minutes, with the cache warm.

Scripts and logs: in the probe session's scratchpad, not kept (`drive.py`, `drive2.py`, `p*`, `s*`, `idle*`, `c1`, `pl*`, `m_*` logs).

## Follow-up: does an MCP call ask? (2026-11-26)

Claude Code 2.1.332, `--model haiku`, total $0.064. Scratch repo, Tako's exact chat flags (`chat-args`, `lib/Tako/Claude.rakumod:401`). One stdio server `fs.py` with `write_note` (writes `note-<server>.txt`) and `read_note`. Loaded twice: `userfs` via `--mcp-config` (`source: dynamic`), `projfs` via the repo's `.mcp.json` (`source: project`). Driver answers Allow to every `can_use_tool` and logs it.

Isolation: a scratch `HOME` cannot reach the login keychain ("Not logged in"). Instead: real `HOME`, `CLAUDE_CONFIG_DIR=<scratch>/cfg`, and `CLAUDE_SECURESTORAGE_CONFIG_DIR=` (empty) so the default keychain item is used (`function $4` in the binary). The scratch repo path appears only in the scratch `cfg/.claude.json`, never in `~/.claude.json`.

```
claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages \
  --session-id <uuid> --permission-mode <manual|acceptEdits> --permission-prompt-tool stdio \
  --settings '{"plansDirectory":".tako/plans"[,"permissions":{…}]}' --setting-sources project,local \
  --plugin-dir <plugin> --model haiku --mcp-config user-mcp.json
prompt: "Call these MCP tools one at a time … mcp__userfs__write_note with text u1, mcp__projfs__write_note
         with text p1, mcp__userfs__read_note, mcp__projfs__read_note. Then reply DONE."
```

| Case | `can_use_tool` lines | Verdict |
|---|---|---|
| `manual` (shows as `permissionMode: default`), no rules | all 4: `userfs__write_note`, `projfs__write_note`, `userfs__read_note`, `projfs__read_note` | asks, both server kinds |
| `manual`, tools annotated (`readOnlyHint: true` on `read_note`) | all 4 | the annotation does not skip the ask |
| `acceptEdits`, with and without annotations | all 4 | asks |
| Project `.claude/settings.json` allow `mcp__projfs` + `settings.local.json` allow `mcp__userfs`, repo **not trusted** | all 4 | rules ignored |
| Same rules, repo **trusted** (`hasTrustDialogAccepted: true`), `manual` and `acceptEdits` | **none** — notes written, no prompt | **this is the gap** |
| `--settings` allow `mcp__userfs` | only the 2 `projfs` calls | flag allow rules apply |
| Trusted allow rules + `--settings '{…,"permissions":{"ask":["mcp__*"]}}'`, `manual` and `acceptEdits` | all 4, with `"decision_reason_type":"rule","decision_reason_rule_source":"flagSettings"` | ask beats allow |

A sample request: `{"type":"control_request",…,"request":{"subtype":"can_use_tool","tool_name":"mcp__userfs__write_note","mcp_server":{"name":"userfs","source":"dynamic"},"display_name":"Write Note","input":{"text":"u1"},"permission_suggestions":[{"type":"addRules","rules":[{"toolName":"mcp__userfs__write_note"}],"behavior":"allow","destination":"localSettings"}],"server_policy_ask_only":true,…}}`.

Why it can run without asking: an allow rule in the repo's `.claude/settings.json` or `.claude/settings.local.json`, which `--setting-sources project,local` loads once the repo is trusted. Real repos have such rules today (e.g. an `mcp__<server>__<tool>` rule for an issue tracker in a repo's `.claude/settings.local.json`). Claude Code's own "always allow" writes there (`destination: localSettings`). Not the cause: `readOnlyHint`, the MCP source, or `acceptEdits`.

Fix: add `permissions: { ask: ["mcp__*"] }` to the JSON Tako already passes with `--settings`. No new flag. Tako's "Always" is answered by Tako itself (`lib/Tako/Runner.rakumod:1006`), so the ask rule does not fight it.

Logs: in the probe session's scratchpad, `mcp-perm/`, not kept (`run.sh`, `fs.py`, `q1`, `q2ann`, `q3*`, `q4*` logs).
