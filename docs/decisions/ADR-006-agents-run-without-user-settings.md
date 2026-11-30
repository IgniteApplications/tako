# ADR-006: Tako's agents run without the user-level CLAUDE.md and extra directories

Status: **in force via route A**, 2026-11-25. Accepted by the maintainer
2026-11-25 on one condition: user-level skills must still load. The flag
alone failed it (V6): `/walkthrough` from `~/.claude/skills/` was missing.
Route A meets it: Tako adds its own plugin with `--plugin-dir`, whose
`skills` is a link to `~/.claude/skills`.

Observed (claude 2.1.332): user skills load as `/walkthrough` and
`/tako-user:walkthrough`, also with `--agent` and `--resume`; the user
`CLAUDE.md` and the 24 extra directories are gone. In a smoke run through
`tako run` the init line listed `tako-user:walkthrough` and 0 extra
directories, the agent said "How to talk to me" was not in its context,
and the verdict came back ($0.0014 on haiku). Without `--model`, isolated
stages fell back to an uncached default model at twice the cost, so every
stage now gets `--model` (runner.md §7): the agent's own, else the user's `model` from `~/.claude/settings.json` (2026-11-26), else Tako's default.

## Context

A `claude -p` process loads the user-level settings by default: the user's
`~/.claude/CLAUDE.md` and the extra directories named there. Observed
2026-11-25 (claude 2.1.332): a test agent's reply came back in the
personal INFORMATION/ACTION report style from that CLAUDE.md, and the
init line listed 24 extra directories, unrelated private repositories among them.
A stage should see only its repository. Claude Code can leave the user
level out with `--setting-sources project,local`.

## Decision

- Every block process Tako starts gets `--setting-sources project,local`
  and `--plugin-dir ~/.tako/plugins/tako-user` (route A). Tako makes that
  plugin when it is missing: `.claude-plugin/plugin.json` and one link
  `skills` → `~/.claude/skills` (on Windows a directory junction; if
  neither can be made, stages run without user skills and the reason is
  written next to the plugin).
- The repository's own `CLAUDE.md` and project and local settings still apply.
- **Correction (measured 2026-11-26, [framework-probe](notes/framework-probe.md)):**
  for a repository inside the home folder, `~/.claude/CLAUDE.md` still
  loads. Claude Code walks up the parent folders and reads
  `/Users/<you>/.claude/CLAUDE.md` as project instructions. So Tako's runs
  in such repositories get the user's CLAUDE.md today. Keeping it out takes
  `--settings '{"claudeMdExcludes":["<HOME>/.claude/CLAUDE.md"]}'`; the
  run's framework decides when ([ADR-013](ADR-013-frameworks.md)).
- **Condition:** a skill from `~/.claude/skills/` (for example
  `/walkthrough`) still runs under this flag. The runner engineer checks
  this with one call before the flag goes into the runner.

## Consequences

- An agent's behaviour comes from its agent file, the repository and
  Tako's task. Exception (see the correction above): for repositories under
  the home folder, the user's `~/.claude/CLAUDE.md` still loads, until the
  framework slice decides.
- User-level agents in `~/.claude/agents/` do not depend on this flag:
  Tako passes the agent inline (ADR-005).
- User-level permission settings no longer apply. The stage's permissions
  come from R4 (ADR-002) only.

Amended 2026-11-26: the user's MCP servers from `~/.claude.json` are passed
with `--mcp-config` ([ADR-011](ADR-011-chat-stage.md)); nothing else of the
user level is let through.

## Revisit when

A Claude Code release stops loading skills from a `--plugin-dir` plugin
under `--setting-sources project,local`, or starts loading user skills
under that flag by itself (then the plugin can go).
