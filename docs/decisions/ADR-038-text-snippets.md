# ADR-038: Text snippets are Markdown files Tako owns, reached by scope and name (E59 to E64); `#` and a Snippets view insert them; E65 lists the Claude Code commands beside them

Status: accepted 2026-12-02. The maintainer approved the feature and
answered the three open questions of
[snippets-constraints.md](../notes/snippets-constraints.md). Design in
[api.md](../api.md) §39.

## Context

The maintainer retypes the same texts into chats ("leverage our agents",
"we have 3 repos, check them"). Claude Code's own commands run only at the
start of a message and are never seen before sending. The log already
records every message as typed, so inserted text needs no event. Tako may
write only in `.tako/` and `~/.tako/`.

## Decision

- **One `.md` file per snippet, first line the title:** personal in
  `~/.tako/snippets/`, per project in `<main folder>/.tako/snippets/`,
  committed. Project snippets are read and written in the main folder only,
  never in a run's worktree.
- **The API takes a scope (`mine`, `project`) and a name, never a path.**
  Names use the existing file-name check, compare without case, and are made
  from the title. 64 KB per snippet. Writes under the server lock.
- **Use:** a Snippets rail view to search, click-insert and drag
  (`text/plain`, never an attachment); `#` + a letter at a word start opens a
  picker in the chat and New run boxes, not the builder. Text lands in the
  box and stays editable.
- **E65 lists commands and skills** that load under Tako's flags, inserted
  as `/name` at the start of the chat message, apart from snippets: under
  `#`, and alone when `/` starts the chat box (Enter completes, the next
  Enter sends, as in Claude Code).
- **Nothing goes into `events.jsonl`;** no language item.

## Consequences

- No second store: snippet files are inputs like `.claude/agents/`; history
  never depends on them, so editing or deleting one changes no past run.
- A project snippet saved in Tako shows as a changed file in the Changes tab;
  the user commits it.
- Personal skills appear as `/tako-user:<name>` and only with `user_skills`
  on; `~/.claude/commands` appear only if a probe shows they load.
- `#` is taken in the three boxes; `# ` headings and `#123` stay plain.
- Seven endpoints and one rail item; the fixture server answers all of them.

## Revisit when

Snippets need placeholders, the builder's CodeMirror boxes need `#`, or
Claude Code changes how commands are named or loaded under
`--setting-sources`.
