# ADR-005: Tako passes each agent inline, with StructuredOutput added, to get its verdict

Status: accepted, approved by the maintainer 2026-11-25.

## Context

A stage's verdict comes from `--json-schema`. An agent file with a `tools:`
line silently drops the hidden `StructuredOutput` tool. The call then ends
with subtype `success` and `structured_output: null` (verified, Claude Code
2.1.332). 100 of the maintainer's 133 agent files have a `tools:` line. Tako must
not edit agent files (contract option B, 2026-11-19).

## Decision

Tako reads the agent's file and passes it inline:

```
claude -p --agents '{"<name>": {…, "tools": […, "StructuredOutput"]}}' --agent <name> --json-schema …
```

- The definition is built from the file's frontmatter and body, as Claude
  Code would read it.
- `StructuredOutput` is added only when the file has a `tools:` line.
  Without one the agent already has every tool.
- No agent file is edited or copied to disk.

## Consequences

- V1 holds: the verdict comes back with `--agent` (runner.md §10).
- Tako now reads the agent file format (frontmatter, body). A new field in
  that format is ignored until Tako learns it.
- Tako finds the file as Claude Code does: `.claude/agents/<name>.md` in the
  repository first, then `~/.claude/agents/<name>.md`. Not found is
  "cannot start" (runner.md §5).
- `structured_output: null` on a stage that needs a verdict is "missing
  verdict", whatever the subtype says.
- Amended 2026-11-25: every stage gets `--json-schema`, not only those
  with a verdict. Its optional `question` field is how an agent asks the
  human (runner.md §7).

## Revisit when

Claude Code keeps `StructuredOutput` for agents with a `tools:` line. Then
`--agent <name>` alone is enough and the inline definition goes.
