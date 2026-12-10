<img src="docs/images/logo.svg" alt="" width="64" height="64">

# Tako

Run pipelines of Claude Code agents on your own machine, and watch them
on one canvas.

When you work with a team of AI agents (a builder, a reviewer, QA, a
product check), the pipeline usually lives in a long prompt. That has four
costs, and Tako exists to remove them:

- **Repetition.** You write the same handovers and gate texts again for
  every task. In Tako a pipeline is a short `.tako` file you reuse.
- **No view of the state.** You can't see which agent is working, which
  is done, and what each one used. Tako shows every block live.
- **No picture.** The pipeline is prose; you can't see or edit its shape.
  Tako draws it, and you can edit the drawing.
- **Fragile runs.** When an agent fails or the conducting session loses
  its context, the run is lost. Tako keeps a log of every step and resumes
  from it.

## The method

Tako comes with a way of working, and is built with it. **Agents write
the code; you review specs and gates.** Every change starts with a spec
card and, for a real decision, an ADR. Agents build it and check each
other (QA, DX/UX, a product owner against the spec). You decide at design
time and approve at gates. Agents report in three short steps: problem,
solution, next. Read [The Tako method](docs/method.md).

![Tako: a pipeline on the canvas, with a gate waiting](docs/images/tako.png)

**Status: prototype.** It works, but it changes often and has rough
edges. Windows is untested. See [Not built yet](#not-built-yet).

Tako is an independent project. It is not affiliated with or endorsed by
Anthropic. Claude Code is Anthropic's product and comes with its own
terms; Tako only starts it on your machine.

## Quick start (5 minutes)

### Needs

- Rakudo 2026.11 or later, with `zef`
- Node.js and `npm` (to build the web UI once)
- [Claude Code](https://claude.com/claude-code), logged in and on your
  `PATH` (`claude --version` works). Tako runs every chat and stage
  through Claude Code; it is the only provider today. Connectors for other
  AI coding tools (OpenAI Codex CLI, GitHub Copilot CLI and others) are
  coming soon.
- git; Tako works on git repositories
- perl (macOS and Linux ship it): Tako's commit guard and git calls use it

### Install

```sh
git clone https://github.com/IgniteApplications/tako.git ~/tako && cd ~/tako
zef install --deps-only .
cd web && npm install && npm run build && cd ..
alias tako="raku -I$HOME/tako/lib $HOME/tako/bin/tako"
```

Or install it, and tell it where the UI is:

```sh
zef install .
export TAKO_WEB=$HOME/tako/web/dist
```

The desktop app (below) needs the git checkout, not a `zef` install.

### Start

```sh
tako serve
```

Open <http://127.0.0.1:8256>.

- **The rail** on the far left switches between **Runs**, **Pipelines**,
  **History**, **Sessions**, **Snippets** and **Spend**.
- **Snippets** are text you'd otherwise type again and again ("use our
  agents", "check these repos"). Open **Snippets** in the rail next to a chat
  and drag one into the message box, or click it to insert it at the cursor.
  Or type `#` and a letter in the chat box or New run's Task to search them.
  The text stays editable before you send. Make one with **New snippet**, or
  select text in a chat and pick **Save as snippet**. Yours live in
  `~/.tako/snippets/` (every project); a project's live in
  `<repo>/.tako/snippets/` (commit them to share), each one a Markdown file
  whose first line is its title. Tagged `mine` or `project`.
- **`/` at the start of the chat box** lists the repo's Claude Code
  commands and skills; Enter fills one in, the next Enter sends.
- **The list** shows the runs of all your projects at once, each project
  under a two-letter badge. Projects with runs that need you come first.
- **Tabs** on top hold the runs you opened. A single click opens a
  preview; a double click, or typing in it, keeps the tab. Close one with
  ×, a middle click or Alt+W (outside text fields). Tabs stay open
  across a reload.
- **Your own order.** Drag a tab, a run, a pipeline or a project's head
  (not in Sessions) to where you want it; a line shows where it lands.
  Alt+Shift+↑/↓ (←/→ on a tab) moves the focused one a place. Runs that
  need you stay on top; new ones come first in your order. A dragged tab
  is kept. **Sort by activity** (**Default order** for pipelines) or
  **Default project order** in a project's ⋯ goes back. The order is
  kept in this browser only.
- **New run** opens a side panel. It asks for the project (preset to the last
  one you used). Tako offers the git repositories you used with
  Claude Code. **+ Add project** in the side head, **Add project…** at the
  end of New run's list and **+ Add repo…** in **Also work in…** open one
  panel: type a path (it completes; ↑/↓, Tab, Enter), or tick the repos
  next to a project (`shop-*` beside `shop-web`) and **Add selected**.
  From **+ Add repo…** the missing `shop-*` repos come ticked: one Enter adds
  them all and ticks them in **Also work in…**.
  - **Pipe** picks what runs, with its purpose in one line beside it.
    **Edit** (your own pipe) or **Copy and edit** (a shipped or home one)
    on that line opens the builder in New run's place. **New run** or the
    builder's **Run** brings it back with what you typed.
  - **Options** holds the rest: **Model · Effort** and **Per stage…**, the
    optional blocks, the agent fields already filled, **Budget**,
    **Framework** and the project's readiness. **Also work in…** sits
    above it, for Just Claude.
  - A chip next to **Start** names each setting that is not its default;
    click it to open Options at that field.
  - New run opens on the last pipe you started in that project, with the
    agent fields you picked for it. This is kept in your browser only,
    and never the task.
- **Sessions** shows one group per project with its past Claude Code
  sessions, newest first. **Import** turns one with agent calls into a
  finished run, a template and a ready run, and opens the run. On the
  command line: `tako sessions` and `tako import`.
- **Rename a run:** click its name in the run header, type, press Enter
  (Esc cancels). An empty name goes back to the default. The run's id,
  branch and folder stay the same, and so do its place and age in the
  list.
- **Tickets: Linear and Jira Cloud.** **From a ticket…** in New run takes
  a Linear or Jira URL, or an id (`ABC-123`), and writes the first line of
  the task. A bare id works when only one tracker and one Jira site are
  set up. With no Jira token saved, paste the Jira URL: a bare id is read
  as Linear. Agents read the full ticket through the Linear or Atlassian
  connector: connect it once in claude.ai → Settings → Connectors. Tako
  itself never reads the description. A chat asks once before the
  connector runs; an unattended stage needs your own allow rule. The run
  header shows the ticket as a chip, `SHOP-42 · title · state ↗`;
  **Ticket ▾** next to it pins, changes or removes it on any started run.
  - **A key or token is optional.** Without one, the chip shows the id and
    the link. With one, it also shows title and state.
  - **Linear:** **Ticket ▾ → Linear API key…**, or the hint **Add a Linear
    API key to see titles** under the field in New run. The key is stored
    only in `~/.tako/linear.json` and sent only to Linear, through `curl`.
  - **Jira:** **Ticket ▾ → Jira tokens…**, or the hint under the field in
    New run, lists your sites and adds one: site (`example.atlassian.net`),
    email and an API token from id.atlassian.com → Security → API tokens.
    Add as many sites as you work on. Each token is stored only in
    `~/.tako/jira.json` and sent only to its own site, through `curl`.
    Jira tokens expire within a year; add a new one then.
- **Usage** sits at the bottom of the left column: `5h 43% · resets 12:50`
  and `week 76% · resets Sat 22:00`, read from Claude Code's own `/usage`
  at no cost. It refreshes by itself every 5 minutes while the page is
  visible; ↻ asks at once. Hover for when the numbers were read.

### Desktop app (macOS)

```sh
tako app install
```

- Writes `~/Applications/Tako.app` with the Tako icon. Drag it to the Dock.
  It removes an old `Quit Tako.app`.
- Run it from the git checkout. From a `zef` install, run
  `raku -I<checkout>/lib <checkout>/bin/tako app install` instead.
- **Click Tako.app:** it starts `tako serve` if it isn't running, then opens
  <http://127.0.0.1:8256>. The Dock shows a dot while Tako runs. A second
  click opens the page again. The server logs to `~/.tako/serve.log`.
- **Stopping:** right-click Tako.app in the Dock → **Quit** (or ⌘Q), click
  **Quit Tako** at the foot of the page's left rail, or run `tako app stop`.
  While Claude works, Quit asks "Quit anyway?"; with no answer in 30 s it
  quits. Closing the last Tako tab also stops Tako after a minute, but never
  while Claude works. When Tako stops, the dot goes within 5 s. A page whose
  server is gone says "Tako is stopped" and reconnects by itself.
- A `tako serve` started in a terminal stops only with Ctrl+C or the rail's
  Quit Tako. Quit in the Dock then closes only Tako.app.
- The app uses the `PATH` and `LANG` of the shell you installed from. Run
  `tako app install` again after you move the checkout or switch Raku, Node or
  Claude Code. `tako app uninstall` removes the app.
- Port 8256 taken by another program: the app says so and starts nothing;
  use `tako app install --port 8257`.
- **First install:** test with `env -i open ~/Applications/Tako.app`
  (plain `open` passes your shell's `PATH` and hides a missing one). Then
  check once:
  1. The Dock shows the dot.
  2. Start a Just Claude chat and, while it answers, right-click → **Quit**:
     "Quit anyway?" appears. **Cancel** keeps Tako and the dot.
  3. Quit again and pick **Quit anyway**: the dot goes, and
     `tail -1 ~/.tako/serve.log` ends with `Tako stopped from the Dock.`
     (any other last line means the Dock's Quit didn't reach Tako).
  4. `codesign -v ~/Applications/Tako.app` still says nothing.

  The first start after a `git pull` can take longer (Raku recompiles).

### A first chat

1. **New run → Just Claude.** Type the task. Paste a screenshot, drop a
   file or press **Attach…** if you like (New run and the chat box: images,
   PDFs or any file). Press **Start** (or Cmd/Ctrl+Enter).
2. The answer streams in. When Claude wants to edit a file or run a
   command, press **Allow**, **Always** (for this chat) or **Deny**.
3. Each turn shows its diff. **Stop** ends a turn, **Done** ends the chat.

A chat works in your own folder, next to your editor.

**Model and effort.** The chat's header shows **Model** and **Effort** next
to the mode. Change either on your turn: it applies from your next message
and holds until you change it again; Tako restarts Claude Code on the same
conversation. Switching the model costs more that turn, because Claude
reads the whole conversation again. Hover to see the model that really
answered. The effort is shown as asked, because Claude Code doesn't report
the effort it used.

**Subagents as cards.** When Claude hands work to an agent ("use the repo
agents"), each subagent gets its own card in the chat: its name, its job
and its status (running, done, asks you), with its messages and tool calls
folded in, and a summary with tokens and time when it ends. A subagent
that asks to use a tool shows **Allow**, **Always** and **Deny** on its
card; two asking at once are answered one after the other. Pipeline stages
show the same cards. On the canvas, up to three subagents appear under
their stage; click one to jump to its card.

**Draw what happened.** Above a chat, **Agent calls** draws every agent
Claude called, in order: calls that ran at the same time side by side,
repeats as rounds, an agent's own calls inside it. It updates live; click a
call to jump to its card, or close the band. On the canvas, Just Claude's
node holds the same drawing, and a pipeline stage with two or more agent
calls has **Show flow**.

**Two repositories in one chat.** When a feature spans two repositories,
tick the other one under **Also work in…** in New run (Just Claude only).
The chat stays in the project you started it in and can also edit the
other project's main folder. That project's agents are offered as
`<handle>-<agent>`, e.g. `shop-web-frontend-engineer`, so Claude can hand
work to the frontend repository's own engineer. Claude is told to read
that repository's `CLAUDE.md`; its MCP servers and settings are not
loaded. The run is listed once, under the project you started it in, with
the other project's badge. Each turn shows one diff per repository
("Changes", "Changes in shop-web"). While a turn works, both main folders
count as busy.

**Two repositories in one pipeline.** A stage can run an agent of another
of your projects: `stage ui: shop-web/frontend-engineer <- spec, build.diff`,
or pick the agent under that project in the builder's sidebar. `shop-web`
is the project's folder name in lower case, as Tako lists it. That stage
works in its own worktree of `shop-web`, made when it first runs; every
other block works in the project you started the run in. The run is listed
once, under that project, with `shop-web`'s badge. When it ends, the result
panel has one section per repository: merge or discard each on its own
(git can't do both in one step). Until every result is settled, the run
stays in the list, marked as waiting for you.

### A first pipeline

1. **New run →** pick the template **`quick`**: one builder makes the
   change, then your test command runs.
2. Fill in the task. As **builder** pick `claude` (plain Claude Code,
   always there). Set **verify** to your test command, for example
   `npm test` (the default is `make verify`).
3. Press **Start**. The canvas shows each block as it runs.
4. When it ends, the result panel shows the diff. **Merge into <branch>**
   applies it to your branch as one commit; **Discard** throws it away.

The run worked in its own git worktree, so your folder was never touched.

**Claude conducts.** In Start or New run → Options, pick **Claude conducts
(status inferred)**: one Claude session runs the whole pipeline, with one
agent per stage. Claude decides the order. Stage states are inferred from
its agent calls, so the canvas draws them dashed and marked "inferred";
**What happened** shows every call, including agents outside the pipeline.
A gate is Claude's question: answer **Approve** or **Reject** on the gate
or in the chat. There is no Pause and no Run again for such a run; a model
per stage, a budget and chat stages need Tako as conductor.

### Comment on a diff

Click a line in any diff (or its number), type a comment, press **Enter**.
Add as many as you like; **Esc** cancels one. They go as one message, each
as `path:line: text` with the line quoted. In a chat, the message box's
**Send** carries them ("+ 2 comments"), after anything you typed; on a
finished stage it continues that stage as a chat. At a gate, **Add N
comments to Reject** puts them in Reject's message; you still press Reject.
In the result panel, **Send N comments to <stage>** goes to the last stage
that changed the file (change it with "to <stage>" on the file); Merge,
Approve and Reject ask before dropping comments. Unsent comments stay
in your browser, never in the run's log.

## The framework

Tako's parts, in the order you meet them.

### Agents

An agent is a Claude Code subagent file: `.claude/agents/<name>.md` in
your repository, or `~/.claude/agents/<name>.md` for all of them. A stage
runs one agent, or a skill such as `/code-review`, as one Claude Code
process. The agent `claude` is built in: plain Claude Code, no agent file.

The shipped templates name agents such as `qa-engineer` or
`code-reviewer` as defaults. If you don't have them, pick `claude` or one
of your own in New run.

A stage runs with the `model:` and `effort:` lines of its agent file
(`effort:` is `low`, `medium`, `high`, `xhigh` or `max`). Without them it
uses your Claude Code model setting, and Claude Code picks the effort. To
change them for one run, use the **Model · Effort** row in New run → Options or a
ready run's Start panel (e.g. Opus 5.5 · high). It applies to every stage;
**Per stage…** overrides single stages. The run header always shows the
choice: `Opus 5.5 · high`, `from agent files`, or `mixed`. That choice holds
for this run only; Tako never writes it into the `.tako` file or the agent
file.

### Pipelines and the `.tako` language

A pipeline is a short text file. This is the shipped `bugfix` template:

```
pipeline bugfix(ticket: text, context: text = "", builder: agent,
                tester: agent = qa-engineer) {

  loop until qa is clean, max 3 {
    stage fix:    builder      <- ticket, context, review?, qa?
    stage review: /code-review <- fix.diff
    stage qa:     tester       <- fix.diff, ticket, review
  }

  gate approve <- fix.diff, qa

  optional interactive stage explain: /walkthrough <- fix.diff
}
```

`<-` names what a block gets: a parameter, or the output, verdict or diff
of an earlier block (`qa?` means "if it ran"). The language is small on
purpose: twelve items (stages, shell commands, gates, loops, parallel,
other pipelines, parameters and a few settings). There is no `and`, no
`or`, no variables. Full reference: [docs/syntax.md](docs/syntax.md);
examples: [docs/examples.md](docs/examples.md).

Six templates ship: `solo` (Just Claude), `quick`, `bugfix`, `feature`,
`spec`, `analysis`. `spec` writes the spec as a file you approve, has the
plan attacked, builds in a review and QA loop, and checks the result
against the spec ([the method](docs/method.md)).

A file of the same name in your repository's `.tako/` (or in `~/.tako/`)
replaces it.

**A run file** starts a template with values. Write one by hand, or let
Claude write it with `/build-prompt tako bugfix <the task>` (see
[Skills](#skills)):

```
# .tako/runs/2026-11-25-quick-readme/run.tako
start quick {
  task     "Fix the typo in README.md"
  builder  claude
  verify   "make test"
}
```

`tako check FILE` checks it and names any missing parameter. The run then
waits in the UI as *ready to start*; `tako run FILE` runs it without the
UI.

### Gates and questions

A run stops when it needs you, and its panel opens by itself:

- **A gate:** **Approve** or **Reject**, with a note if you like.
- **A question** from an agent: **Answer**; the agent goes on.
- **A failure:** **Retry**, **Start afresh** or **Skip**.
- **A loop at its limit:** **Another round** or **Accept**.
- **A tool to allow** in a chat: **Allow**, **Always** or **Deny**.

**Pause**, **Resume** and **Stop** are in the run's header. The canvas
centres on the stage that waits and never zooms out below a readable
size. In the list, runs that wait for you come first, marked `!` and
bold, and so do their projects.

### Usage and budget

**Spend.** **Spend** in the rail, or the usage line's `week … · Spend ›`
row, shows which projects and which agents used most of your weekly
window, with a chat split by the subagents it called. The main number is an
estimate: Tako's dollars at API list price times one factor learned from
your `/usage` readings. While most of your Claude use is outside Tako that
factor runs high, so Tako's share reads high; the view says so. **Outside
Tako** is the week's reading minus Tako's share (it includes Tako's own
small calls outside runs). Projects' dollars are exact; how a stage's cost
splits between its agent and its subagents is partly estimated. This week
by default; Today, 30 days and All time on a switch (longer ranges read
`≈ 1.6 weekly windows`). Nothing new is recorded: Spend reads the run logs
and the stream files Tako already keeps.

**Daily budget.** Under the usage rows, e.g. `daily budget: week 22% · 40%
by tonight`: how much of the weekly window you have used, and how much an
even share per working day allows by tonight (Mon–Fri by default, 20% a
day). Unused days carry over within the week. Over the daily budget the row
turns amber and says `over`. Hover for what it is based on and when it was
read; use outside Tako shows at the next reading.

**Settings.** Click the row: which days count (Mon–Fri, all 7, or custom)
and what happens over the daily budget: **Warn only** (the default),
**Pause stages and new runs**, or **Off** (then a quiet `daily budget off`
opens the same settings; so does `daily budget` while no reading has a
pace yet). Saved in `~/.tako/daily-budget.json`.

**Pause mode.** Over the daily budget the row says `new stages wait till
Tue 00:01`.
A running pipeline waits before its next stage (`waiting for you · daily
budget reached · resumes Tue 00:01`) and goes on by itself then; **Go on
anyway** lets it run to its end. **Start** (in New run and on a ready run)
says the daily budget is reached and offers **Start anyway**. Chats (Just
Claude) are never stopped.

**New run** shows a rough estimate under **Start**, e.g. `≈ 3–13% of your
5-hour window (now 43%) · about $1.28–4.10`. It learns from your past runs
and says when it is partly or wholly a guess. A chat adds whatever you talk
on top, and use of Claude outside Tako in the same window counts too, so
the estimate errs high.

**Budget (optional)** in New run → Options pauses the run between stages: at a level
of the 5-hour window ("pause at 70%") or at a dollar amount for this run.
Before checking a reading older than 10 minutes, Tako reads Claude Code's
`/usage` again, for free (only if that gives no numbers does it make one
tiny paid Claude call, as ↻ does). A stage already running finishes, so the window
can go up to one stage past the budget. A paused run shows `waiting for
you · budget reached`. A window budget resumes by itself one minute after
the window resets; a dollar budget never does. You can always **Raise …
and resume**, **Resume without budget** or **Stop**.

### Claude accounts

With two Claude subscriptions (say a work seat and a private plan), pick
which one runs each pipeline, chat and stage, so each window pays for its
own work.

- **Where to find them**: every run tab and chat header shows
  **Account: <name> ▾**, even with one account. Its menu lists your
  accounts, **Add account…** and **Manage accounts…**. The **Claude accounts** icon
  in the rail foot, next to the bell, and the usage line's ⋯ → **Accounts…**
  open the same panel. With one account the other pickers stay hidden.
- **Add one**: **Add account…** (in the header chip's menu or the Accounts
  panel). Tako makes the folder
  `~/.tako/accounts/<id>/` and shows one command to run once in a terminal,
  e.g. `CLAUDE_CONFIG_DIR='/Users/you/.tako/accounts/private' claude auth login`
  (on Windows, PowerShell: `$env:CLAUDE_CONFIG_DIR='<folder>'; claude auth login`); then
  press **Check**. Tako never logs in for you and never reads a login: each
  account is only a different `CLAUDE_CONFIG_DIR`. The first account,
  **default**, is Claude Code's own login (VS Code's) and runs with
  `CLAUDE_CONFIG_DIR` unset.
- **Which account runs**: the stage's choice ("Per stage…"), then the one
  picked at New run or Start (this run only), then the pipeline's own
  (**Account…** on its row in Pipelines; its schedules use it too), then the
  project's (its settings), then default. A run keeps the account it
  started with, through retries, recovery and run again.
- **A chat can switch** with its header chip (a pipeline stage's chat: with
  its own picker, next to its model); a run not started yet picks
  its account there too, and a started run shows its account(s). Tako copies the conversation into
  the other account's folder and resumes it there; the first turn there costs
  more (no shared prompt cache). If the copy fails, the chat starts fresh
  with a recap, and says so.
- **Usage, budgets and Spend count per account**: the usage box (bottom
  left) shows a full block per account (5h and week bars, its own daily
  budget, Spend), the one this tab uses marked; a budget pause checks
  the account the next stage runs on; Spend has an account switch. Tako never
  moves work to another account by itself.
- **A Team or Enterprise seat** shows that its organization's managed
  settings may apply (Rules panel, New run); Tako cannot list them. Skills
  and MCP server settings stay shared across accounts, but a remote MCP
  server that signs in (OAuth) needs one sign-in per account.
- **Limits.** Xcode's Claude login is not reused: the private account logs
  in once in the folder Tako makes. `tako run` has no `--account` (it uses
  the pipeline's, project's or default account). Session import and "last
  used" read only the default account's history. Tako's own small calls
  (the commit message draft, the rule suggestion) use the project's
  account, not the pipeline's. A `~/.tako/projects.json` that does not parse
  stops starts and scheduled runs until you fix it, so nothing falls to the
  default account by mistake.
- **Not logged in**: the stage stops at once with the command that logs it in.
- **Remove an account**: **Remove** in the Accounts panel takes it off the list
  (not default). Its folder and login stay on disk, and its readings too;
  a pipeline or project that saved it then stops with "not set up" until
  you pick another account.
- **Files**: `~/.tako/accounts.json` (the list), readings in `~/.tako/usage/<id>/`, saved accounts of projects and
  pipelines in `~/.tako/projects.json`.

### Worktrees and results

- **A pipeline works in its own git worktree**, in
  `~/.tako/worktrees/<project>/<run>` on the branch `tako/<run>`. It
  starts from your folder as it is, uncommitted work included. Your
  folder, index and stash are not touched, so several runs can work at
  once.
- **Just Claude works in your main folder.**
- **Merge into <branch>** applies only the run's change, as one commit on
  your current branch. It shows only when nothing conflicts and the files
  the run changed have no uncommitted edits of yours.
- **Ask Claude to merge it** (on a conflict) or **Ask Claude to fix it**
  (when your own edits are in the way) opens a chat that cherry-picks the
  result and asks before committing.
- **Discard** throws the result away; **Clean up** appears instead when
  the change is already in your branch. Both remove the worktree and the
  branch.
- **`tako run`** leaves the result on `tako/<run>`: merge it in the UI or
  with `git cherry-pick tako/<run>`.
- **Continue as chat** is on every finished stage, until the result is
  discarded. After a merge it reads **Continue chatting · starts round 2**
  (also in the run's header) and starts a new round: the same worktree path
  and branch, made again from your folder as it is now. Done commits only
  that round's changes; merge it again ("(round 2)" in the commit
  message). The earlier round's diff stays as `result.1.diff`.

Everything a run does is in `.tako/runs/<id>/`: `events.jsonl` (the log,
the only record of truth), `run.tako` (frozen at start), attachments, and
each block's output and diff. `.tako/.gitignore` ignores `runs/` and
`tmp/`, so your own templates in `.tako/` stay committable.

### Run again from a stage

On a finished or stopped pipeline run, click a stage and press **Run
again from here**. Add a note if you like ("check the retry queue too");
the stage gets it as its last input. The stage and everything after it
run again in the same run, in its worktree put back to how it was before
that stage. Earlier stages keep their results.

- **Earlier executions stay.** The stage's history shows round 1, round 2,
  then `run again 1, round 1`; the loop on the canvas reads `run again 1 ·
  round 1 of 3`. **Output and diff of review.2** opens an earlier one.
  The run's cost counts every execution.
- **Files you changed by hand** in the worktree: Tako asks first, "Run
  again and lose them?".
- **The button isn't offered** on a run that still waits (stop it first), a
  run you put in History yourself (restore it first), a run whose result
  you merged or discarded (its worktree is gone), Just Claude, an imported
  run, or a run in several repositories.

### Changes (git)

**Changes** on a project's group head opens its main folder's git in a
tab: the branch, `↑ahead ↓behind` its upstream, when it was last fetched,
the changed files and the last 10 commits.

- **A tick stages the whole file** in git's own index, the one VS Code and
  the terminal see. A dash means partly staged. Click a file for its diff. **All** ticks
  every file at once, except files Claude is changing.
- **While Just Claude works in the folder**, files it changed since its
  turn began say "Claude is changing this" and can't be ticked until its
  turn ends. Pull waits too.
- **Commit** runs your hooks and signing as configured. **Draft with
  Claude** writes a message for what is staged (one Haiku call, about
  $0.01; its cost is shown).
- **Fetch**, and a fetch every 5 minutes while its Changes tab is open and
  the page is visible. **Pull** only fast-forwards. **Push** sets the upstream on a first push when the
  repository has one remote. A login that needs a password or passphrase
  fails: push from a terminal once, or load your key into ssh-agent.
- **When git says no**, its words show under the button, with **Ask
  Claude**: a Just Claude chat in the folder that finds out why and asks
  before committing, pushing or changing history.
- There is no force push, reset, rebase, stash or amend.

### Files

**Files** in a run's header opens the run's worktree (or the main folder,
for a chat there) in a tab; **Files** on a pipeline row opens the
project's main folder. Read only: edit in your editor.

- **The tree** lists what git lists: ignored folders (`node_modules`,
  `dist/`) are greyed and never opened. Changed files are bold with M or A.
- **Search** finds literal text with `git grep`, ignored files left out,
  at most 500 matches.
- **A file** opens read-only. Binary files, files over 1 MiB and links
  say so instead; PNG, JPEG, GIF and WebP show as images. **Open in
  editor** opens VS Code at the line.
- **Changed by** names the stage (and its agent), or the subagent when
  the stream names one. "Not by a Claude edit" means no Claude edit names
  the file: a command changed it, or you did. In the main folder it says
  "during Claude's turn"; your own edits during a turn count as that
  turn's. A line opens that stage's or turn's diff at the file.
- **After a merge or discard** only the list of changed files is left,
  each opening its kept diff.

### Rules

**Rules** in a run's or chat's header lists every rule it runs under, in
two kinds, with switches that are off at the foot under **Not in force**:

- **Enforced:** Claude Code applies it, whatever Claude decides:
  permission rules, the permission mode, hooks, tool limits.
- **Advice only:** text Claude reads and may ignore: CLAUDE.md files,
  agent prompts, and the lines of a `<boundaries>` section in your task or
  first message.

A run keeps the rules it started with; a change applies from the next run
or chat. Three switches; the first two are on and Sandbox is off unless you
change them:

- **Remove co-author line:** Claude Code no longer tells Claude to add
  "Co-Authored-By: Claude" to commits or "Generated with Claude Code" to
  pull requests. Advice only: Claude could still write one.
- **Ask before commits:** Tako's own hook makes every `git commit`,
  `merge`, `pull`, `cherry-pick`, `revert`, `rebase` and `am` wait for your
  OK in a chat, with the full command and message. A stage can't ask, so
  it is refused (Tako's end commit replaces a stage's commits anyway). The
  hook reads the command, not what a script runs: a commit inside
  `sh ./commit.sh` goes through. It can also ask once too often, when a
  quoted text holds a separator and a git word (`grep "a|git merge"`).
  Without perl the guard can't run, and the panel says so.
- **Sandbox** (macOS only, measured on Claude Code 2.1.332): Claude Code's
  sandbox runs shell commands. It closes the gap where a program writes,
  reads or connects around a path or host must. It allows `~/.npm`,
  `~/.raku`, `~/.cache` and `registry.npmjs.org`; add more under
  `sandbox_allow` in `.tako/rules.json` (in the file only). A stage that
  needs anything else is refused.

**Make it a must** sits on an Advice only row. It turns the line into an
enforced rule from one of five templates: no command, ask before a
command, no writes in a path, no reads in a path, no network host. Claude
pre-picks one, and "Cannot be enforced" is a normal answer: most lines are
not tool calls. You check the words and the exact rules, then save. A must
reaches only new runs and chats; **Remove** takes it out again.

The limits: a command must sees the command, not what a script runs.
MCP tools and connectors are outside file, web and sandbox rules: in a
chat you are asked first and in a stage they are refused, unless a project
allow rule names the tool.

Change them for you (`~/.tako/rules.json`) or for one project
(`<project>/.tako/rules.json`, commit it to share); the project's file
wins. Your own `~/.claude/settings.json` does not apply in Tako, so set
these here.

### Frameworks

A framework decides how much of your personal Claude setup a run sees.
Pick one in **New run → Options → Framework**; **Always use … for <project>**
makes it that project's default. A project you never set uses `full`, or `pipelines` on a machine
without `~/.claude/CLAUDE.md`.

| Framework | Your `~/.claude/CLAUDE.md` | Your skills | Auto memory | Templates |
|---|---|---|---|---|
| `default` | no | no | no | Just Claude only |
| `pipelines` | no | yes | yes | all |
| `full` | yes, added as a system prompt | yes | yes | all |

Every framework keeps the repository's own `CLAUDE.md`, its
`.claude/agents/` and your MCP servers.

Make your own in `~/.tako/frameworks/<name>/framework.json` (the same
name as a shipped one replaces it):

```json
{"prompt": "~/notes/how-I-work.md",
 "user_claude_md": false, "user_skills": true, "auto_memory": true, "templates": "all"}
```

`prompt` is added to every stage's and chat's system prompt. A run copies
it at start (`.tako/runs/<id>/framework.md`) and keeps that copy, so
editing the file later changes only new runs.

### Framework ready

**New run → Options** says whether the chosen project is *framework ready*: it has agents of its own, the framework is `full`, and the
skills `build-prompt`, `walkthrough` and `create-agents` are installed
(in `~/.claude/skills/` or the repository's `.claude/skills/`). Tako
doesn't install them yet; it says which one is missing.

A project without agents gets **Create agents (chat)**: a Just Claude
chat that runs `/create-agents`. Claude reads the repository, proposes a
set of agents, asks you, and writes them to `.claude/agents/`. Every
write into `.claude/` asks; press **Always** once to allow the rest. If
only the framework is missing, the button is **Switch to full**.

### Skills

Three Claude Code skills ship in [framework/skills/](framework/README.md):

- `/create-agents` writes a set of agents for your repository.
- `/build-prompt` turns a task into a pipeline prompt or a Tako run file.
- `/walkthrough` tours a finished change one step at a time.

Install them for every project on your machine:

```sh
cp -R ~/tako/framework/skills/* ~/.claude/skills/
```

or for one repository, shared through git, into its `.claude/skills/`.
Claude Code picks them up within seconds.

### History

Nothing is deleted. A run goes to **History** by itself once nothing is
left to do: its result is merged or discarded, it ended with no changes,
or it ended in your main folder; and it has no status of yours, or the
last one (see Your own statuses). **Archive** on a run's row sends any
other ended run there; it refuses a run that still works, waits, or has
a result to merge. **Archive** on a pipeline moves its file to
`.tako/archive/` (git shows a rename); **Pipelines** then shows
"N archived · in History" for that project. **History** in the rail lists
them per project; every row has **Restore**.

### Your own statuses

Give a run or a chat a status of your own: **Set status** on its row or
in its header, with a one-line note ("PR #42"). The built-in list is
In review → Merged to dev → Integration → Done; **Edit statuses…** changes
it for all projects or for one. Your lists live in
`~/.tako/statuses.json`; the status itself is written to the run's log.

**A status is only a label for you.** It never merges, pushes, stops or
runs anything. Tako's own state (working, waiting, needs you) stays next
to it, and a chat's **Done** button is not the Done status.

- **A status keeps the run in the list**, even after a merge or a chat's
  Done. The last status of the list (Done) lets it go to History by
  itself once nothing is left to do.
- **Status: All ▾** at the top of Runs shows only the runs with one status,
  with a count per status. Runs that need you always stay in view.
- **Coming back weeks later.** Claude Code deletes a conversation after
  `cleanupPeriodDays` (30 by default) without activity. A run with a status
  shows "Chat kept until <day>" in its header (on its row in the last
  7 days). After that day the conversation may be gone; if so, your next
  message starts a new session with a recap. To keep conversations longer, raise
  `cleanupPeriodDays` in `~/.claude/settings.json` yourself (Claude Code
  suggests 3650 for about ten years); Tako never writes that file.

### Priority and to-dos

Give a run or a pipeline a priority (High, Medium, Low or none) and a
short to-do list of your own: **Priority ▾** and **To-dos** in a run's
header, **Priority…** and **To-dos** on a pipeline's row.

- **A run keeps both in its log**, so two tabs can edit at once and nothing
  is lost. A pipeline keeps them in `~/.tako/pipelines.json`, for you only;
  renaming the pipeline takes them along, archiving keeps them.
- **A new run copies its pipeline's priority once**, when it starts. You can
  change it after; the pipeline's to-dos stay with the pipeline.
- **Nothing runs because of them.** Open to-dos never hold a run out of
  History, and a broken `pipelines.json` never stops a start (Tako names
  the file and leaves it alone until you fix or delete it).

### Scheduled runs (macOS)

**Schedule…** on a pipeline row starts that pipeline by itself on
weekdays or every day at a time, e.g. "update the docs, weekdays 07:00".
It takes the same task, parameters and optional blocks as New run, and a
budget, which is required. Only pipelines that work in their own worktree
can be scheduled.

- **At the time, or once at the first wake after.** Tako never wakes your
  Mac. Several missed times give one run; a Mac that was off or logged
  out does not catch up. While the run works, Tako keeps the Mac from idle sleep
  (`caffeinate -i`); closing the lid still puts it to sleep.
- **From your folder as it is then**, uncommitted changes included, as a
  run you start by hand.
- **Skipped while its last run is still open**: running, paused, waiting
  for you, or with a result to merge. Also skipped while your daily budget
  pauses new runs. A skip or a failure shows on the schedule's row, with why.
- **A schedule that needs you shows from anywhere**: one that failed, is not
  installed, or was skipped for the daily budget counts in the Runs `! N`
  and gets a line atop the Runs list until a later fire, Install again, Off
  or Delete clears it. A skipped one also clears when you set that daily
  budget to warn.
- **Two cases show nothing or too much**: a LaunchAgent that cannot start
  Tako at all (moved checkout, changed `PATH`) shows nothing; check
  `~/.tako/fire.log`. Without launchctl (Linux, Windows) a schedule cannot
  be installed, so one that is on shows as "not installed" until you switch
  it off.
- **Tako opens its page when no Tako page is open**: a fire that failed,
  one skipped for the daily budget, or a run that stops and needs you (a
  gate, a question, a refused command, a result to merge, a budget pause)
  opens Tako in your browser in the background, once: the run's tab, or
  the Runs list for a schedule. That page shows `(N) Tako` in its tab, a
  dot on its icon, and with the bell on (rail foot) a banner for it.
  `~/.tako/fire.log` says `· opened the page` or why not. With a page
  already open, `tako fire` opens nothing: that page tells you. A run you
  started by hand that waits with no page open still alerts no one.
- **One LaunchAgent per schedule that is on**:
  `~/Library/LaunchAgents/local.tako.schedule.<id>.plist`. It runs
  `tako fire <id>`, which starts Tako without a page if none runs and stops
  it a minute after the run stops working. The plist holds the `PATH` Tako
  had when you saved the schedule: if you move the checkout or change
  `PATH`, switch the schedule off and on again.
- **Files**: the schedules in `~/.tako/schedules.json`, skips and failures
  in `~/.tako/schedule-log.jsonl`, one line per fire in `~/.tako/fire.log`.
  A fired run is marked "scheduled · weekdays 07:00" in its own log.
- **Removing Tako**: `tako schedule uninstall` removes every schedule's
  LaunchAgent and switches every schedule off. It touches no other plist.

### The builder

**New pipeline** (under a project in **Pipelines**), or **Edit** /
**Copy and edit** on New run's Pipe line, opens the builder in a tab.

- **Rename a pipeline:** click its name in the builder header, type,
  press Enter. Its file is renamed too. A shipped or home pipeline must
  be copied first. Runs and templates that name the old name are not
  changed; Tako lists them as "Still named X — won't start until changed".
- **Canvas.** Drag an agent onto it, or press **Add to pipeline** in its
  details. Agents of your other projects run in that project's repository;
  see [Two repositories in one pipeline](#a-first-chat). **Add approval
  step** adds a step where the run pauses until you approve; you see the
  results of the steps before it. Click a card and tick what it gets under
  **This stage gets**, or draw a line from one card to another. A solid
  line means "gets"; a dashed arrow means "runs after". **Run** opens New
  run with the pipeline chosen.
- **A card's bar.** Click a card: a bar above it has **←** **→** (move
  earlier or later), **Duplicate**, **Change agent**, **Repeat until…**
  and **Delete**. Keys: Alt+← / Alt+→, Cmd/Ctrl+D, Delete or Backspace.
  Drag a card to reorder it; a line shows where it lands.
- **Loops.** **Repeat until…** asks which step decides and which result
  ends the loop (say, until qa is clean, at most 3 times), and hands that
  step's result to the loop's first stage in the next round. Shift-click
  cards to pick several and repeat them together. Click a loop to change
  its test or limit. **Unwrap (keep steps)** removes the loop and keeps its
  steps; **Delete** asks first, then removes the loop with its steps.
- **Refused moves.** A move that would break an input (a card before the
  one it gets) is refused, and the reason shows next to the card.
- **Undo.** Cmd/Ctrl+Z (or the Undo button by the zoom controls) undoes
  the last canvas change, Cmd/Ctrl+Shift+Z redoes it, until something else
  writes the file. If a browser keeps Cmd+D or Alt+← for itself, use the
  toolbar buttons.
- **Zoom.** **+**, **−** and **Fit** sit in the canvas corner.
- **Text.** Opens the whole file in an editor with line numbers and
  colours, problems marked on their line. Use it for what the canvas
  can't create: `parallel`, `run`, `use`, `optional`, `when`, chats
  (`interactive`), parameters and the purpose comment. A parallel written
  in Text still shows on the canvas, where you can move, unwrap or delete
  it. The file calls an approval step `gate`.
- It writes `.tako/<name>.tako` in your repository, a normal template.
  Commit it: git keeps the history. A shipped template is copied there
  on your first change.
- It saves when you click away or stop typing for a second, even while
  the file doesn't parse. Problems block **Run**, not saving. Your
  comments stay.
- An edit in your own editor wins: the canvas reloads. If the file
  changed while you typed, Tako asks: **Keep mine** or **Take the file**.

## Commands

| Command | Does |
|---|---|
| `tako serve [--port 8256] [--repo .] [--web DIR] [--claude CMD]` | The UI and API on 127.0.0.1 |
| `tako templates [--json]` | Lists templates: repo `.tako/`, then `~/.tako/`, then shipped |
| `tako check FILE` | Checks a `.tako` or run file; exit 1 on problems |
| `tako run FILE` | Runs a run file without the UI |
| `tako sessions [--repo .]` | Lists this repo's Claude Code sessions, newest first, with their agent calls |
| `tako import [SESSION] [--repo .] [--name NAME]` | Turns a past session into a finished run, a template and a ready run |
| `tako app install \| open \| stop \| uninstall` | macOS: the desktop app that starts Tako and opens the page |
| `tako fire ID [--port 8256]` | macOS: what a schedule's LaunchAgent runs; fires schedule ID once (or says why it skipped) |
| `tako schedule uninstall` | macOS: removes every schedule's LaunchAgent and switches every schedule off |

`tako --help` shows all options. The HTTP API is in [docs/api.md](docs/api.md).

## Not built yet

- In another repository a pipeline runs only agent stages
  (`shop-web/frontend-engineer`); a skill (`/name`), a `run` command and a
  gate always work in the home repository. There is no **Merge all**: each
  repository's result is merged on its own. A chat stage of a pipeline
  can't work in a second repository; only Just Claude can (**Also work in…**).
- In a chat: rewind and @-mentions.
- `conductor session` from the command line (`tako run`): start it from the UI.
- `parallel` runs its blocks one after another.
- `use` does not hand its inputs to the used pipeline's blocks.
- An allow-list of shell commands for unattended stages.
- Windows: untested; Stop does not yet end running Claude processes there.
- Other AI providers: coming soon (connectors for OpenAI Codex CLI, GitHub
  Copilot CLI and others). Today every chat and stage runs on Claude Code.

## Development

```sh
zef install App::Prove6
prove6 -I. t xt                                  # Raku tests
cd web && npm ci && npm run lint && npm run test # web tests
cd web && npm run dev                            # UI on recorded runs, no backend
```

Tako is built by its own agents: they write and review the code;
humans review specs and approve gates ([the method](docs/method.md)).
Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request.
Design: start at [docs/overview.md](docs/overview.md). Decisions:
[docs/decisions/](docs/decisions/). Security: [SECURITY.md](SECURITY.md).

## License

Tako is **source-available, not open source.** It is licensed under
[PolyForm Noncommercial 1.0.0](LICENSE): you may use, change and share it
for any noncommercial purpose, personal use included. Commercial use
needs a separate license from Ignite Applications Inc., which holds the copyright: [contact@ignite-applications.com](mailto:contact@ignite-applications.com).
