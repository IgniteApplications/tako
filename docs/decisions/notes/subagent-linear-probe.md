# Subagents in a chat's stream, and Linear access (2026-11-29)

Claude Code 2.1.332, macOS, scratch repo only. Each chat was launched like a Tako chat: `-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio --setting-sources project,local`, `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, haiku.

The scratch repo has one agent, `echoer`. A small driver answered each `can_use_tool` with allow. Cost: $0.018 + about $0.02 for the two chats, plus two init-only calls and one docs fetch (`linear.app/developers/graphql`). No Linear tool was called. No config file or credential was read. Session ids and uuids are left out of the lines below.

**Answer:** a subagent's tool calls stream live, tagged with its parent `Agent` call. Its text streams only with `--forward-subagent-text`, and only as whole messages. Claude.ai connectors, Linear among them, load under `claude -p`. They come from the account, not from config files, and only `--strict-mcp-config` removes them.

## Probe A: subagents

1. **Platform: one Agent call, then a `task_started` line.**

   ```json
   {"type":"assistant","message":{"model":"claude-haiku-5-5","content":[{"type":"tool_use","id":"toolu_01QKCx37nTqzepJo7BCG1QhK","name":"Agent","input":{"description":"Echo alpha","prompt":"alpha","subagent_type":"echoer"},"caller":{"type":"direct"}}]},"parent_tool_use_id":null}
   {"type":"system","subtype":"task_started","task_id":"a8d6af5b1de151cd8","run_id":"0mx1lpegv-84af8711","tool_use_id":"toolu_01QKCx37nTqzepJo7BCG1QhK","description":"Echo alpha","subagent_type":"echoer","is_backgrounded":false,"spawn_depth":1,"task_type":"local_agent","prompt":"alpha"}
   ```

   - `task_id` is the subagent's `agent_id`. `tool_use_id` links it to the `Agent` call.

2. **Platform: the subagent's own lines stream while it works.** Each carries `parent_tool_use_id` (the Agent call), `agent_id`, `subagent_type` and `task_description`.

   ```json
   {"type":"assistant","message":{"model":"claude-haiku-5-5","content":[{"type":"tool_use","id":"toolu_01PADw7MGv38zSHHia1qBfh5","name":"Bash","input":{"command":"echo alpha","description":"Echo the given word"}}]},"parent_tool_use_id":"toolu_01QKCx37nTqzepJo7BCG1QhK","agent_id":"a8d6af5b1de151cd8","subagent_type":"echoer","task_description":"Echo alpha"}
   {"type":"user","message":{"content":[{"tool_use_id":"toolu_01PADw7MGv38zSHHia1qBfh5","type":"tool_result","content":"alpha","is_error":false}]},"parent_tool_use_id":"toolu_01QKCx37nTqzepJo7BCG1QhK","agent_id":"a8d6af5b1de151cd8","tool_result_meta":[{"id":"toolu_01PADw7MGv38zSHHia1qBfh5","permission_decision":{"decision":"accept","source":"config","reason_type":"subcommandResults"}}],"subagent_type":"echoer","task_description":"Echo alpha"}
   {"type":"system","subtype":"task_progress","task_id":"a8d6af5b1de151cd8","tool_use_id":"toolu_01QKCx37nTqzepJo7BCG1QhK","description":"Running Echo the given word","subagent_type":"echoer","usage":{"total_tokens":26413,"tool_uses":1,"duration_ms":1251},"last_tool_name":"Bash"}
   ```

   - No partial text for subagents. 0 `stream_event` lines carried a `parent_tool_use_id` (sa1: 34 `stream_event`s, all top-level).
   - Without `--forward-subagent-text`, the subagent's text never appears; its two `assistant` lines held only `tool_use`.
   - With the flag, its final text arrives as one whole message:

     `{"parent_tool_use_id":"toolu_016PRVNMgZpZenQzHBQZMbxh","agent_id":"abb9eba283307efdd","text":"I wrote `alpha.txt` containing the word \"alpha\" …"}`

3. **Platform: the end of a subagent is three lines.** There is usage per subagent, but no cost.

   ```json
   {"type":"system","subtype":"task_updated","task_id":"acfec6638d4daa628","patch":{"status":"completed","end_time":1795942353350}}
   {"type":"system","subtype":"task_notification","task_id":"acfec6638d4daa628","tool_use_id":"toolu_012dcEY8svjjXXpMFVmfHW5q","status":"completed","output_file":"…/tasks/acfec6638d4daa628.output","summary":"BETA","usage":{"total_tokens":33125,"tool_uses":1,"duration_ms":2685}}
   {"type":"user","message":{"content":[{"tool_use_id":"toolu_012dcEY8svjjXXpMFVmfHW5q","type":"tool_result","content":[{"type":"text","text":"  <tools-used-before-summary>Bash</tools-used-before-summary>\n  \n[Subagent hand-back] … BETA"}]}],"parent_tool_use_id":null}
   ```

   - `result.subagent_stats`: `{"spawned":2,"completed":2,"failed":0,"max_depth":1,"by_type":{"echoer":2},…}`.
   - Cost is given only for the whole turn (`total_cost_usd`, `model_usage_since_last_result`).

4. **Platform: two subagents at once interleave in one stream.**
   - Both `Agent` calls shared one `request_id`.
   - Their lines alternate (alpha, beta, alpha …), and the two `task_notification`s came in completion order (beta first).
   - Keying every line by `parent_tool_use_id` or `agent_id` keeps them apart.

5. **Platform: a permission request from inside a subagent carries `agent_id`, not `parent_tool_use_id`.**

   ```json
   {"type":"control_request","request_id":"9370d1de-5b9f-43ef-b77f-a766645b4f6c","request":{"subtype":"can_use_tool","tool_name":"Write","display_name":"Write","input":{"file_path":"…/SA/alpha.txt","content":"alpha\n"},"description":"alpha.txt","permission_suggestions":[{"type":"setMode","mode":"acceptEdits","destination":"session"}],"tool_use_id":"toolu_01BtSLx3va2p3Zrsi9DXDmYv","agent_id":"abb9eba283307efdd"}}
   ```

   - The chain to the card: `agent_id` → `task_started.task_id` → its `tool_use_id`.
   - Two requests were open at once, one per subagent. Answering each by `request_id` worked, and both files were written.

**Our code today.**
- `Claude.rakumod:272` skips lines with a `parent_tool_use_id` when reading the model.
- Nothing in `lib/` or `web/src` reads `task_*`, `agent_id` or `--forward-subagent-text`.
- api.md §10.6 already plans child cards "reusing the import's parsing of `Agent` `tool_use` lines (section 8.2)".
- A chat's `tool` wait (§10.1) does not say which subagent asked. `agent_id` would.

## Probe B: Linear

6. **Platform: claude.ai connectors load under `claude -p`.** They do not depend on `--setting-sources` or `--mcp-config`. `--strict-mcp-config` removes them all.
   - `-p … --setting-sources project,local`: the `system/init` `mcp_servers` listed 25 `claude.ai …` servers. 4 were `connected`, the rest `needs-auth`, including `["claude.ai Linear","needs-auth"]`.
   - The same call with `--mcp-config '{"mcpServers":{}}' --strict-mcp-config`: `mcp_servers: []`.
   - The binary says a connector's "credentials live on claude.ai, not this machine". So `needs-auth` means Linear is not connected for the account this CLI is logged in with, at least not today.
   - **Our code:** chats (`chat-args`, `Claude.rakumod:539-550`) and stages (`cli-args`, `:226-244`) pass `--mcp-config` without `--strict-mcp-config`, so they get the connectors. Only `Usage.rakumod:138` passes `--strict-mcp-config`.
   - Stages run with `--permission-prompts none`, so a Linear tool call there is denied unless an allow rule names it. In a chat it becomes a `tool` wait.
   - **The maintainer must check:** in an interactive `claude` session, does `/mcp` show `claude.ai Linear` as connected? If it says needs authentication, is he logged in with the same account or organization where he uses Linear?

7. **Platform (Linear, docs only, no call):**
   - Endpoint `https://api.linear.app/graphql`.
   - A personal API key is created under Settings → Security & access (`linear.app/settings/account/security`). It is sent as `Authorization: <API_KEY>`, with no `Bearer`; OAuth tokens use `Bearer`.
   - The docs say `issue(id:)` also takes the identifier: "We can also get an issue by id: `query Issue { issue(id: "BLA-123") { id title description } }`".
   - The minimal query for Tako: `{ issue(id: "ABC-123") { identifier title url state { name type } } }`. The field names other than those in the docs example are unverified. One `curl` with a key settles it.

8. **Law: the ticket id is in the URL.** The form is `https://linear.app/<workspace>/issue/<TEAM>-<n>/<slug>`, and the first segment is the workspace, not the team.
   - Raku, measured:
     - `…/acme/issue/ABC-123/add-discount-field` → `ABC-123`
     - `…/acme/issue/ENG2-7` → `ENG2-7`
     - `linear.app/acme/issue/abc-123/x` → `ABC-123`
     - `…/acme/project/foo-1a2b3c` → none
     - `ABC-123` → `ABC-123`
   - Pattern: `^ ['https://']? 'linear.app/' <-[/]>+ '/issue/' (<alpha><alnum>* '-' \d+)`.
   - Unverified: whether an old identifier still resolves after the issue moved to another team.

## Options for reading a ticket, by blast radius

1. **Parse and link (2):** take the id from a pasted URL or `ABC-123`, name the run after it, show a link, and hand the URL to the agent in the task. No key, no call.
2. **The agent reads it (1, plus a check by the maintainer):** the connector already loads in chats. Once `claude.ai Linear` is connected, the agent fetches the ticket itself. Tako changes nothing.
3. **Tako reads it (3):** a personal key in Tako's config, one GraphQL call at start, and title, state and description frozen into the run. Needed only if Tako must show the ticket before any agent runs.

## Follow-up: V23, V24, V25 (2026-11-29)

Same version and scratch repo. This time the `echoer` agent writes `<word>.txt`.

The stage-style launch copied `cli-args` (`Claude.rakumod:224-247`): `-p "<task>" --output-format stream-json --verbose --session-id <uuid> --json-schema '{"type":"object","properties":{"verdict":{"type":"string"}},"required":["verdict"]}' --permission-mode acceptEdits --permission-prompts none --setting-sources project,local --model haiku --forward-subagent-text`, with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` and stdin from `/dev/null`. The second turn used `--resume <uuid>` with the same flags. Cost $0.030 for both. Linear: the public schema `packages/sdk/src/schema.graphql` from github.com/linear/linear was read. No call to Linear, no key.

**V23: verified.** A `-p` stage stream carries the same subagent lines as a chat.
- Fresh turn:
  - `system`: `task_started` 1, `task_progress` 1, `task_updated` 1, `task_notification` 1;
  - `assistant` with `parent_tool_use_id` and `agent_id`: 3;
  - `user` with both: 2.
- The `--resume` turn had the same counts.
- `result.structured_output` was `{"verdict": "done"}` both times, and `subagent_stats.spawned` was 1. Both files were written.

**V24: verified.** The forwarded line is a plain `assistant` line. Only its tags mark it as the subagent's. The flag works on a fresh `-p`, on `--resume`, and in a chat (sa2 above). Verbatim, ids left out:

```json
{"type":"assistant","message":{"id":"msg_011ChX1yAG6f3M2HWwRbhM35","type":"message","role":"assistant","model":"claude-haiku-5-5","content":[{"type":"text","text":"I wrote `gamma.txt` containing the word \"gamma\" at `…/SA/gamma.txt`."}],"stop_reason":null},"parent_tool_use_id":"toolu_019vYuySmfhUnMtTK2gh28u8","agent_id":"a830d03f32351eadb","timestamp":"2026-11-29T09:54:52.668Z","request_id":"req_011ChX1yA6RiWxYFW2fxa9KF","subagent_type":"echoer","task_description":"Run echoer subagent"}
```

**Our code today: adopting the flag changes a stage's reply.**
- `outcome-of` (`Claude.rakumod:269-279`) adds every `assistant` text to the reply, and clears the reply on every `tool_use`. It checks `parent_tool_use_id` only for the model (`:272`).
- With `--forward-subagent-text`, a subagent's text would be glued in front of the main thread's final reply.
- Even without the flag, a subagent's `tool_use` clears text the main thread wrote before it.
- Fix: skip lines with a `parent_tool_use_id` in both branches.

**V25: field names verified from Linear's public schema.** The call itself is still unverified.
- `Query.issue(id: String!): Issue!`: "Issue UUID or identifier, such as ENG-123"; "The query fails if the issue does not exist or you cannot access it."
- `Issue.identifier: String!`: "It changes when the issue moves to another team; use id when you need a stable identifier."
- `Issue.title: String!`.
- `Issue.url: String!`.
- `Issue.state: WorkflowState!`, with `WorkflowState.name: String!` and `.type: String!` (the category, such as `started` or `completed`).
- `Issue.description: String` (Markdown or null). `Issue.branchName: String!` is a suggested git branch.
- `Query.viewer: User!`. Not checked: the field names on `User` (`name`).
- So `{ issue(id: "ABC-123") { identifier title url state { name type } } }` uses only fields that exist.
- Still open: that a personal key answers it (one `curl`), and whether an old identifier still finds an issue that moved to another team.
