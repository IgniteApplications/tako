# ADR-048: A read-only Files tab shows a run's worktree or the project's main folder through five GET endpoints; "changed by" is folded from the diffs and streams Tako already keeps, never a new event

Status: accepted 2026-12-10. The three decisions (which tree, read-only,
how detailed "changed by" is) are the maintainer's. Endpoints, caps,
security rules and placement are the architect's (veto in
[api.md](../api.md) §49.13). Facts in the
[constraint check](../notes/files-panel-constraints.md).

## Context

Browsing and searching files is a reason to still open VS Code (research
idea #2). The maintainer also wants to see which agent changed a file.
Every stage and chat turn already leaves a diff, a file list and a stream
in the run folder. Serving repository files at Tako's origin is a
cross-site-scripting risk.

## Decision

- **Which tree:** a run's Files shows its worktree, or the main folder for
  a main-folder run or chat. A pipeline's Files shows the project's main
  folder with uncommitted changes highlighted, no "changed by".
- **Read-only in v1:** E90 folder listing (`git ls-files`), E91 one file
  as JSON text, E92 images, E93 search (`git grep -I --untracked`), all
  GET. CodeMirror read-only and an "Open in editor" link. Editing is the
  next slice.
- **"Changed by" (E94)** is a fold: the stage or turn from its diff; the
  subagent when a stream Edit/Write call names the file; "a command in
  <stage>" when no call does; "during Claude's turn" in the main folder.
- **Safe by construction:** a path must be listed by git now, resolve
  inside the tree, and never follows a link out. Text only as JSON; images
  only by their bytes, with CSP `sandbox` and `nosniff`; SVG and HTML as
  text. Cross-site requests refused (`Sec-Fetch-Site`).
- **Fresh by polling** (5 s while the tab is visible, plus run events),
  never by watching. One tab per run or project, one click from the run
  header and the pipeline row.

## Consequences

- No event, no stored state, no language item: the log stays the only
  truth, and the panel can never drift from git.
- After merge or discard only E94's list and the kept diffs remain; Tako
  never offers to browse the end commit.
- Your own edits during a turn and a command's writes stay "during the
  turn" or "a command": the snapshot diff cannot say who typed.
- New web dependencies: `@codemirror/search` and language packs.
- E18 served attachments raw; fixed by [ADR-049](ADR-049-serve-user-files-safely.md).

## Revisit when

Editing lands (save with `version`, refused during a turn), a repository is
so large that listing every file per call is slow, the stream starts naming
a command's files, or ignored folders must be browsable.
