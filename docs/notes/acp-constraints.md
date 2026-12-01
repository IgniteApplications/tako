# ACP as the seam for other AI providers: constraint check (2026-12-01)

**PROBLEM.** "An ACP client must serve file access and terminals" is not a real limit. Every client capability is optional. ACP v2 removes those methods. A small client is enough: no fs, no terminals, agents write to disk, and git worktree diffs keep working.
**SOLUTION.** Keep Claude on the direct `claude -p` path. Add one ACP v1 client performer for Codex, Gemini and Copilot. Codex comes first, because the README promises it.
**NEXT.** Three questions only the maintainer can answer (bottom). Then an ADR for the performer seam (architect + challenger).

Sources: the ACP docs pages (`agentclientprotocol.com/protocol/v1/*.md`, `/protocol/v2/migration.md`, `/updates.md`, `/community/governance.md`), the adapter READMEs and source (`agentclientprotocol/claude-agent-acp`, `agentclientprotocol/codex-acp`), and the Gemini CLI `docs/cli/acp-mode.md`. All were fetched on 2026-12-01. No agent was installed or run.

## Findings (5)

**1. File access and terminals are optional for the client.** *Platform property (ACP spec).* The client does not have to provide them.
- v1 `file-system.md`: "If `readTextFile` or `writeTextFile` is `false` or not present, the Agent **MUST NOT** attempt to call" them. `terminals.md` says the same for `terminal`. `initialization.md:106`: "All capabilities included in the `initialize` request are **OPTIONAL**."
- v2 migration, section "Client file system and terminal execution removed": `fs/*` and `terminal/*` are gone. Clients that want to offer them pass an MCP server instead.
- Gemini CLI falls back to the local disk when the client has no `fs` (`packages/cli/src/acp/acpFileSystemService.ts:52,74`). So agents edit files on disk, and the `GIT_INDEX_FILE` snapshot and worktree diff keep working.
- Minimal client: `initialize`, `session/new` or `session/resume`, `session/prompt`, `session/cancel`, reading `session/update`, and answering `session/request_permission`. That is newline-delimited JSON-RPC over stdio (`transports.md:24`). It is the same shape as the `control_request` matching Tako already does (`lib/Tako/Claude.rakumod:927`).

**2. ACP has nested subagents and cost.** *Platform property.* It has no plan-window rate limit.
- Subagents were stabilized on 2026-11-20 (`updates.md`). They "nest to any depth" (v1 `subagents.md:141`). Each child is its own `sessionId`, announced with `subagent_update`. This matches subagent cards (ADR-025), but only if the client advertises `subagents: {}`.
- `usage_update` carries `used`, `size` and a cumulative `cost` that "includes the costs of its descendants" (v1 `prompt-turn.md:513-538`). This matches Tako's running total per session.
- The spec has no rate-limit or plan-window notion (grep for `rate.limit|quota` over the prompt pages finds nothing). Per-turn tokens are still a Draft RFD (`rfds/end-turn-token-usage.md:16`). The usage line and daily budget (ADR-031) stay Claude-only.

**3. The agent picks the session id.** *Platform property (ACP), and it conflicts with our code today.*
- `session/new` returns the id (v1 `session-setup.md:425`). There is no client-chosen id.
- The runner writes the id into `block-started` before the process exists (`docs/runner.md:86,190`). That is the `--session-id` design.
- Even `claude-agent-acp` overwrites a caller's id on a new session (`src/v1/acp-agent.ts:11009`, `options.sessionId = … randomUUID() : sessionId`).
- For ACP performers, the gap between process start and the `session/new` answer is back. Close it with a new event, or a `block-started` that is written after `session/new` answers. Recovery uses `session/list` (filter by `cwd`) and `session/resume`, which was stabilized on 2026-04-22.

**4. Claude over ACP is possible, but it only adds a layer.** *Our choice, not a limit.*
- `_meta.claudeCode.options` forwards the Agent SDK `Options` (`src/new-session-meta.ts`). That includes `agents`, `settingSources`, `strictMcpConfig`, `effort`, `forwardSubagentText` and `additionalDirectories`, which are SDK reference rows 545-601. User options are spread after the adapter's defaults (`src/v1/acp-agent.ts:10784,10811`).
- `emitRawSDKMessages` sends the raw stream lines back as `_claude/sdkMessage`.
- So nothing is strictly lost. But the adapter owns `permissionMode` and `canUseTool`, and it picks the session id (finding 3).
- It adds a Node/Bun binary and a 0.x adapter: v0.93.0 on 2026-10-16, v0.113.0 on 2026-11-26, so 20 minors in 6 weeks.
- Tako gains nothing it has today. Keep the direct path.

**5. The protocol is still changing; the licences are fine.** *Platform property.*
- v2 has been in Preview since 2026-11-20 and comes with breaking changes. `session/load` is gone, the permission request shape changed, `fs` and terminals are gone, and MCP configs need `type` and an absolute `command`. The ACP team says: "we suggest keeping that choice opt-in for users while Preview feedback comes in" (v2 `migration.md`, "Scope").
- About 20 features were stabilized in 2026 (`updates.md`).
- Zed and JetBrains govern ACP jointly, with veto by the two lead maintainers (`governance.md:14,82`).
- `codex-acp` went from v1.5.1 (2026-08-19) to v2.12.1 (2026-11-26).
- Licences: the spec repo, `claude-agent-acp`, `codex-acp` (LICENSE, Copyright JetBrains) and Gemini CLI are all Apache-2.0. They run as separate processes, so there is no conflict with PolyForm NC.
- Speak v1 now, because all three agents serve it. Keep the wire shapes in one module.

## Keep / lose for a non-Claude performer over ACP v1

| Tako dependency | ACP | Note |
|---|---|---|
| Resume (`--resume`) | **native** `session/resume` (no replay) or `session/load` (replay) | capability-gated |
| Session id chosen by Tako | **lost** | finding 3 |
| `--model`, `--effort` | **native** config options, categories `model`, `thought_level` (`session-config-options.md:222-228`) | codex-acp: model, effort, approval, sandbox. Gemini: `unstable_setSessionModel` |
| Permission waits (api.md §10) | **native** `session/request_permission` | a JSON-RPC request with no spec timeout. Allow/reject once/always. "The Agent owns remembered decisions" |
| Tool-call streaming, file edits | **native** `tool_call` / `tool_call_update`, `diff` content, `locations` | worktree diff stays the source of truth |
| Plan updates | **native** `plan` (+ `plan_update` opt-in) | |
| Subagents (ADR-025, §34) | **native** child sessions, nested | client must advertise `subagents` (v1). Gemini support unverified |
| Stage agents (`--agents`, ADR-033) | **native-ish** `systemPrompt` on `session/new` (stabilized 2026-11-06) | whether codex-acp and gemini advertise it is **unverified** |
| `rate_limit_event`, `/usage` (ADR-031) | **lost** | cost only, via `usage_update` |
| MCP servers (temp config) | **native** `mcpServers` on new/resume | must be resent on every resume |
| `--add-dir` | **native** `additionalDirectories` (stabilized 2026-06-01) | capability-gated |
| Isolation (`--setting-sources`, `--strict-mcp-config`) | **lost** in ACP; provider-specific | Codex: `CODEX_CONFIG` env. Gemini: unknown |

## Recommendation

- **Options.** (a) Change nothing, and the README keeps "coming soon". (b) One `Tako::Acp` performer that speaks the minimal v1 profile. Claude stays direct. Blast radius: a new module, a `provider` on `block-started`, and one new event for the late session id. (c) Move Claude onto ACP too.
- **Recommend (b), Codex first.** (c) costs the chosen session id and adds a fast-moving adapter, and it gains nothing.
- The same seam also covers GitHub Copilot CLI, whose ACP has been in public preview since 2026-01-28 (`get-started/agents.md`). Its current status is unverified.

## What only the maintainer knows

1. **Which provider accounts do you have, and do you want them for stages or only for chats?** Chats only means the stage-agent (`systemPrompt`) and isolation gaps don't matter.
2. **Is a Node runtime or a bundled adapter binary acceptable for Tako users?** `codex-acp` comes via `npx`, and Gemini CLI is Node. If not, Tako waits for native ACP in each CLI.
3. **Do other providers need a budget gate (ADR-031), or is the cost shown enough?** A budget gate means provider-specific `_meta` or polling, per provider.

Unverified, with the check that settles each:
- Does codex-acp advertise `sessionCapabilities.systemPrompt`, `additionalDirectories` and `resume`? Read its `initialize` answer.
- Does Gemini CLI send `subagent_update`? `grep subagent_update` in `packages/cli/src/acp/`.
- Does the Codex `workspace-write` sandbox allow writes inside a git worktree whose `.git` is outside it? Run a scratch worktree.
