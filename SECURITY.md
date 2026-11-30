# Security

## What Tako does on your machine

Tako starts Claude Code processes that **edit files and run commands in
your repositories**. Know what it allows before you use it:

- **Chats** (Just Claude, Continue as chat) ask before each tool call:
  **Allow**, **Always** (for this chat) or **Deny**.
- **Pipeline stages** run unattended. File edits in the run's worktree
  are accepted without asking. Other tools run only if the Claude Code
  settings in force allow them, including the repository's own
  `.claude/settings.json`; anything else is refused and the run waits for
  you.
- **`run` blocks** in a `.tako` file run their shell command directly,
  with no prompt.
- Your MCP servers from `~/.claude.json` are loaded in every stage and
  chat.
- The server binds to **127.0.0.1 only** and answers only requests for
  `127.0.0.1` or `localhost`. There is no login: any program on your
  machine can use the API.

**Don't run Tako on a repository you don't trust** without reading its
`.tako/` files, its `.claude/agents/` and its `.claude/settings*.json`
first. Those decide which commands run without asking.

## In scope

- Tako running a command, writing a file or loading a setting that it
  should not, or without the approval it should ask for.
- A pipeline stage writing outside its worktree.
- Reaching the API from another machine or from a web page.
- Leaking files, attachments or secrets through the API, the logs or the
  web UI.

## Out of scope

- Claude Code itself: report to Anthropic.
- What an agent does with a permission you granted.
- Running Tako on an untrusted repository without reviewing it.

## Reporting

Report privately through a
[GitHub private security advisory](../../security/advisories/new) on this
repository. Please don't open a public issue. Include the steps, what you
expected, what happened, and the Tako commit.

Tako is a prototype maintained in spare time. We will answer as soon as we
can and credit you in the fix unless you ask us not to.
