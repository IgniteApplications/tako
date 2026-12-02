# Text snippets: constraints (constraint check, 2026-12-02)

What looked like a limit but isn't: **drag needs no new drop code.** The attachment handlers only accept drags that carry
`Files`. A snippet dragged as `text/plain` falls through to the browser, which inserts the text into the box.
The one real clash is `/`: it starts Claude Code slash commands. `#` is free once two small rules are added.

## Findings

1. **Use `#` as the trigger, not `/`.** *Verified.*
   `/` is taken: Tako sends slash commands as typed, and they run (api.md:977, runner.md:376 V12).
   A leading `#` in print mode is a plain message: `claude -p '# always answer in French'` (2.1.332, haiku) answered normally, cost $0.004, and wrote no CLAUDE.md in a scratch repo.
   The clashes are inside Tako: a Markdown heading (`# ` with a space) and an issue reference (`#123`). Rule: `#` at the start of a word, followed by a letter, opens the picker. `# ` and `#<digit>` stay plain text. Escape keeps the `#`.
2. **Text drags already avoid becoming attachments.** *Code verified. Browser insertion unverified.*
   `onDragOver` only calls `preventDefault` when the drag carries `Files`, and `onDrop` returns early when there are no files (AttachedFiles.tsx:97-108). So a text drag reaches the browser default.
   Set both `text/plain` and a custom type on the dragged snippet, the way Builder.tsx:617-621 does with `AGENT_DRAG`. With `text/plain`, a drop works in every textarea, and even outside Tako. Add an explicit `onDrop` for the custom type: it controls where the text lands, and jsdom can test it. To settle whether the browser's own insertion fires React's `onChange`: drop text on the chat box in Chromium.
3. **Where snippets apply: four plain text boxes, plus one CodeMirror box.** *Verified.*
   The plain boxes: the chat message (ChatView.tsx:725), New run Task and More information (NewRunPanel.tsx:531, :560), both using `filesInto`, and the builder's TaskBox, which autosaves to the `.tako` file (TaskBox.tsx:36).
   In the CodeMirror text editor, `#` starts a comment (takoEditor.ts:42), and `@codemirror/autocomplete` is not installed (web/package.json). Recommendation: `#` in the chat and New run boxes, through one hook. Drag works everywhere through `text/plain`. No `#` in the builder in v1.
   Reuse the combobox and listbox from AddProjects.tsx:220-241 for the picker.
4. **Read and write project snippets only in the main checkout, never in a run's worktree.** *Verified.*
   `<repo>/.tako/` already exists. `.tako/.gitignore` ignores only `runs/` and `tmp/` (Runner.rakumod:167-185), so `snippets/` can be committed, and template files are `*.tako`, so `.md` files do not clash with them.
   A worktree is a snapshot of the main tree that includes untracked files (Worktree.rakumod:113-120), kept in `~/.tako/worktrees/` (ADR-012). Its copy is frozen when the run starts. A snippet saved there would also show up in the run's diff and merge.
5. **The API takes a scope and a name, never a path. Names are compared without case.** *Verified.*
   Reuse the name check from Server.rakumod:2475 (`^[a-zA-Z0-9._-]+$`, no leading dot). APFS ignores case, and `rename` replaces an existing file without asking (rename-constraints.md #5). So turn a title into a lower-case file name, and check it under the server lock.
   A personal and a project snippet with the same name is a real clash. The maintainer decides (question 1).
   The only size cap today is the 32 MiB request body (Server.rakumod:104). Add a snippet cap (for example 64 KB). When there are no snippets yet, show one line on how to create one ("Save as snippet", or a `.md` file in either folder).
6. **Nothing goes into events.jsonl, and nothing needs to.** *Verified from the docs.*
   The text that was inserted is already logged as the message of `human-answered` or `block-continued` (runner.md:87, api.md:973). History therefore never depends on a snippet file, and editing or deleting a snippet changes no past run.
   Claude Code commands and skills have the same personal and project split, but they are not text the user inserts. They run only at the start of a message, and the user never sees the text before it is sent (V12). Keep them separate from snippets.

## Constraint ledger

| Limit | Bucket | Evidence |
|---|---|---|
| `/` at message start is a Claude Code command | Platform property | api.md:977, runner.md:376 V12 |
| `#` is a memory shortcut | Not real in print mode | measured: `claude -p '# …'` wrote no file |
| A drop on the box becomes an attachment | Our code today, files only | AttachedFiles.tsx:97-108 |
| A worktree snapshot is frozen at run start | Our code today (decided, ADR-012) | Worktree.rakumod:113-120 |
| `.tako/` holds only runs and templates | Our code today, `snippets/` fits | Runner.rakumod:167-185 |
| File names are case-insensitive, and `rename` overwrites | Platform property (APFS) | rename-constraints.md #5 |
| `events.jsonl` is the only truth for runs | Law (decided) | overview.md "Decided" |

## Candidates by blast radius

1. **A new function in existing modules:** `GET`, `PUT` and `DELETE` for snippets by scope and name in Server.rakumod, read from the main checkout and `~/.tako/snippets/`. A Snippets panel and a `#` hook in the web app. No event, no change to the language. This reaches the goal.
2. **Lower:** a drag-only panel. It needs no composer change at all (finding 2).
3. **Conservative:** change nothing. Keep the texts as `.claude/commands/*.md` and type `/name`. The cost: only at the start of a message, and no way to edit the text before it is sent.

## Questions for the maintainer

1. A personal and a project snippet have the same name: show both with a badge, or let the project one hide the personal one?
2. Should `#` also work in the builder's stage task text, or only in the chat and New run boxes?
3. Should the picker also list `.claude/commands` and skills, inserting `/name`, or keep them out?
