# ADR-011: A chat is a stage, driven by one long-lived `claude -p` process

Status: proposed 2026-11-26. Transport decided by the maintainer; the rest are
defaults they can veto bullet by bullet. The tree a chat holds is its run's
tree since ADR-012.

## Context

The maintainer wants Tako to replace the VS Code Claude extension: chat with an
agent, paste screenshots and documents, watch answers stream in, allow or
deny tool use. Until now Tako never started an interactive stage
(runner.md §11). The probe ([notes/chat-transport-probe.md](notes/chat-transport-probe.md))
showed that Claude Code supports a live chat over stdin, with permission
prompts and interrupt.

## Decision

- **Transport.** One `claude -p` per open chat, with Tako's `--session-id`,
  `--input-format stream-json --output-format stream-json
  --include-partial-messages --permission-prompt-tool stdio`. `--resume`
  only when the process is gone (crash, restart, idle close).
- **A chat is a stage.** An `interactive stage` is a chat; `solo`'s stage
  becomes one; any finished stage can be continued as one (E16). No new
  language item. Done ends it; its output is the last answer; the user picks
  the verdict at Done when the pipeline tests the block. A chat gets no
  `--json-schema`.
- **Events.** One new type, `block-interrupted`. Messages, turn ends, tool
  requests and answers reuse `human-answered`, `block-continued` and
  `block-waiting` (reasons `turn`, `tool`). File bytes never enter the log;
  attachments live in `<run>/attachments/` and events name them.
- **Permissions.** Mode `manual` (Claude Code's default), switchable to
  `acceptEdits` or `plan` with the next answer. "Always" is kept per chat,
  in the log only. Unattended stages are unchanged.
- **Commands.** What the user types is sent unchanged, slash commands
  included. A plan to approve is a tool wait (`ExitPlanMode`).
- **The user's MCP servers load** (maintainer, 2026-11-26). Tako passes only
  the `mcpServers` of `~/.claude.json` (user scope plus this repository's
  entry) with `--mcp-config`: a 0600 temp file outside the repository,
  deleted when the process ends, leftovers removed at the next `tako
  serve`. A server the repository's `.mcp.json` also names is left to it.
  Every stage, not only chats.
- **The user's allow rules hold** (maintainer, 2026-11-26). An MCP tool that the
  repository's `.claude/settings*.json` allows runs without asking, as in
  VS Code. Tako deliberately does not add `permissions.ask: ["mcp__*"]`.
- **Recovery and idle.** A chat never continues by itself. After a
  restart it waits for the user; an open tool request counts as denied.
  After 30 minutes on "your turn" Tako ends the process quietly, with no
  event; the next message resumes the session. A tool wait is never ended
  for being idle.
- **Long-lived chats** (the user leaves a tab open for hours). Only a working turn
  holds the working tree; a chat on "your turn" blocks nothing. E1 lists
  waiting runs first, so the chat is found again.

Contract: [api.md](../api.md) section 10, [runner.md](../runner.md) §7.

## Consequences

- Write first holds: the event is on disk before each stdin line. An
  automatic "always" allow acts on an answer already in the log.
- One working turn per working tree: no other block of the project starts
  or continues while a chat turn works or waits on a tool. Turn diffs stay
  honest; another run's changes between turns fall into no turn's diff.
- A finished run can open again (E16). `run-finished` no longer ends the
  fold by itself (api.md §6).
- Tako never writes Claude's permission suggestions to
  `.claude/settings.local.json`; it writes only `.tako/`.
- Verified by the probe (runner.md V7–V12): mode switch, plan approval,
  typed slash commands, MCP servers, 15 minutes idle. Planning costs more
  (it runs on Sonnet).
- ADR-006's isolation now deliberately lets one thing through: the MCP server
  list. (The user's `~/.claude/CLAUDE.md` also gets through, by accident, for repos
  under home; see the correction in ADR-006.)
  Allow rules in `~/.claude/settings.json` still do not load.

Next slice, not this one: subagents fired inside a chat appear live as
child cards, reusing the import's parsing of `Agent` calls.

## Revisit when

Claude Code drops stream-json input or `--permission-prompt-tool stdio`, or
the user needs two chats editing one project at once.
