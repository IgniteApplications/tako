# Claude accounts per pipeline: constraint challenge (2026-12-06)

Challenges the idea: Tako picks which Claude subscription runs each pipeline (a default, one per project, an optional override per pipeline) by starting each `claude` with `CLAUDE_CONFIG_DIR=<that account's folder>`.
Sources: `claude --help`, `claude auth --help`, `claude auth status --help`, the 2.1.332 binary's own strings (`strings -n 6 ~/.local/share/claude/versions/2.1.332`), `lib/Tako/Claude.rakumod`, `lib/Tako/Usage.rakumod`, `lib/Tako/Runner.rakumod`, `lib/Tako/Session.rakumod`, `lib/Tako/Projects.rakumod`, `lib/Tako/Attention.rakumod`, `docs/runner.md` V6/V28, `docs/ideas.md:28`, ADR-006/008/023/031/042.
Probes ($0, 2.1.332): scratch HOME, scratch config dirs `cfgA`/`cfgB`, a fake `security` first on PATH that logs its arguments and answers "not found" (so no probe touched the real Keychain), fake `.credentials.json` files with made-up tokens, and the fake Messages API of the V30 rig (`v30/fakeapi2.py`, port 18931, pid recorded and stopped). Rig: session scratchpad `acct/`.
Not touched: the real Keychain, `~/.claude`, `~/.claude.json`, any credentials or transcripts, port 8256. Of Xcode's folder, only file names were tested for existence (`test -e`); nothing was read.

**Answer:** one limit is not real. "A chat cannot move to another account" is only a file copy away: a resume in config dir B finds nothing until the transcript is copied, then it goes on with the whole conversation. The idea's main premise holds and is cheaper than expected. Two logins live side by side as two Keychain items. Tako's stages already share one skills folder across accounts. One detail can break it: the default account must run with `CLAUDE_CONFIG_DIR` unset. Setting it to `~/.claude` points to a different Keychain item and a different `.claude.json`.

## Findings

1. **Platform property (measured): two logins live side by side, one Keychain item per config dir.**
   - The service name is `Claude Code-credentials` plus `-<first 8 hex of sha256(config dir)>`, and the hash is added only when `CLAUDE_CONFIG_DIR` is set. The account is `$USER`. Source: the binary's `$4()`: `r=n?"":\`-${G("sha256").update(o).digest("hex").substring(0,8)}\``.
   - Fake `security` log: no variable → `find-generic-password -a probeuser -w -s Claude Code-credentials`. `cfgA` → `…-credentials-fdde11b3`, and `cfgB` → `…-credentials-a458ba87`. Both match `shasum -a 256` of the path.
   - **The trap:** `CLAUDE_CONFIG_DIR=$HOME/.claude` asks for `…-credentials-19d738f7`, not the default item. It also looks for `$HOME/.claude/.claude.json` and fails with "Claude configuration file not found". So the default account (VS Code's) must run with the variable **unset**.
   - Fallback on macOS: a plaintext `<config dir>/.credentials.json`. With fake files, `claude auth status --json` in `cfgA` said `loggedIn: true, subscriptionType: pro`, and in `cfgB` it said `max`. Both ran in the same minute.
   - `claude auth status --json` costs $0 and makes no model call. It names `email`, `orgName`, `subscriptionType`, `configDirectory` and `projectsDirectory`. This is how Tako can label an account and spot "not logged in".
   - **Xcode (inferred):** `~/Library/Developer/Xcode/CodingAssistant/ClaudeAgentConfig/` has `.claude.json` and `projects/`, and no `.credentials.json`. Xcode's agent likely runs Claude Code with that folder as its config dir, and keeps its login in the Keychain item `Claude Code-credentials-059178e6`. **Unverified:** that Xcode passes `CLAUDE_CONFIG_DIR` and does not hand a token over by environment. Only the maintainer can settle it, because the check reads his Keychain: `CLAUDE_CONFIG_DIR=~/Library/Developer/Xcode/CodingAssistant/ClaudeAgentConfig claude auth status --text`.
   - Even if that check succeeds, a folder of Tako's own (`~/.tako/accounts/private`) plus one `claude auth login` is cleaner. Otherwise Tako's transcripts would land in Xcode's `projects/`. Never copy a login into a second folder. *Inferred:* refresh tokens rotate, so two copies would log each other out.

2. **Our code today: usage, budgets and spend have one account, and every stage overwrites the reading.**
   - Every stage and chat stream's `rate_limit_event` is written to `~/.tako/usage.json` and `usage.jsonl` (`Claude.rakumod:1161`, `Usage.rakumod` `record-usage`). With two accounts, the reading would flip between the work and the private window with each stage.
   - Neither the stream nor `/usage` names the account. Measured: the init line's keys carry no account or email, and `apiKeySource` is `none`. The binary describes `usage_report` as "session totals, the plan's usage rows and extra-usage spend". So Tako must key each reading by the account **it started the process with**.
   - These must be keyed by account:
     - `usage.json`;
     - `usage.jsonl`, both readings and cost lines. The dollars-to-% factor differs per plan: Pro and Max windows are not the same size;
     - the one-read-at-a-time lock (`%usage-reads` keyed by home, `Claude.rakumod:694-697`);
     - the stale-reading refresh before a budget check (`Runner.rakumod:992-1000`);
     - the daily budget and pace (ADR-031);
     - Estimate (ADR-023);
     - the spend week (ADR-042).
   - Per-run budgets (E11) stay as they are: they are dollars of this run.
   - The account must be frozen in `run-started`, as rules are, so that recovery and run-again use the same one.
   - Problem law: each subscription has its own 5-hour and weekly windows. That is the point of two accounts.

3. **Platform property + our design (measured): skills are already shared across accounts for stages and chats. Some parts are per account by nature.**
   - Tako's plugin links `$HOME/.claude/skills`, a real path, never `$CLAUDE_CONFIG_DIR/skills` (`Claude.rakumod:143-153`).
   - Measured under `CLAUDE_CONFIG_DIR=cfgB` with the stage flags (`--setting-sources project,local --plugin-dir …/tako-user`): the init line lists `tako-user:myskill` from `$HOME/.claude/skills`. It does not list `cfgbskill` from `cfgB/skills`.
   - Without those flags (a terminal session), Claude Code loads `cfgB/skills` and not `~/.claude/skills`. So for Tako, one shared source needs no change. The "personal commands" idea (`ideas.md:28`) works the same way: link `~/.claude/commands` into the plugin. That is safe, because skills and commands are read-only files with no account state.
   - For his own terminal or IDE use, `ln -s ~/.claude/skills <account dir>/skills` does the same. That is his choice, not Tako's.
   - MCP servers are shared too: Tako passes them by `--mcp-config`, read from `~/.claude.json` (`Claude.rakumod:941`).
   - **Per account by nature:**
     - the login (Keychain item);
     - MCP OAuth tokens and plugin secrets, which sit in the same credential store (binary: `mcpOAuth`, `pluginSecrets`). *Inferred:* a remote MCP server with OAuth needs one sign-in per account;
     - `.claude.json` (`oauthAccount`, trust, onboarding);
     - `projects/` transcripts, history and file history;
     - an organization's managed settings, which follow the login.

4. **Not a platform limit (measured): a chat can move to another account by copying one file.**
   - Session started in `cfgA` with `--session-id`. Resumed in `cfgB`: exit 1, "No conversation found with session ID: 1111…".
   - After `cp cfgA/projects/<slug>/<id>.jsonl cfgB/projects/<slug>/`, the resume exits 0 with the same session id. The fake API's request held 3 messages, with both the first message ("ALPHA") and the new one ("BRAVO").
   - A stage of a pipeline is its own `claude -p` process with its own session, so a different account per stage needs nothing more.
   - Tako's fallback already catches the case without a copy. `--resume` with "No conversation found" starts fresh, logs `block-continued reason session-lost`, and sends a recap of the first message and the last reply, 1,800 characters each (`Runner.rakumod:2327-2355`). It is lossy but honest. The copy makes it lossless.
   - The switch itself would follow the existing path for a model change: close the process, then resume with the new environment (`Runner.rakumod:2187-2193`).
   - Problem law: the prompt cache belongs to an organization. The first turn on the other account pays full input.
   - **Unverified with the real API:** whether the other account accepts the old turns' thinking-block signatures. The fake API cannot tell. If it does not, the recap path is the fallback.
   - The transcript in A goes stale after the switch. `--fork-session` gives B a new id if A's copy must stay resumable.

5. **What exists already: one place for the environment. The alternatives are worse.**
   - Every process Tako starts gets its environment from `claude-env` (`Claude.rakumod:292`), used at `:818` for stages and E35/E53 and at `:1137` for chats. Adding `CLAUDE_CONFIG_DIR` there is one argument.
   - Tako's other readers of Claude's folder hard-code `$HOME/.claude`: session import (`Session.rakumod:22`), "last used" (`Projects.rakumod:169,203`), Attention (`Attention.rakumod:43`), Statuses (`Statuses.rakumod:153`), `user-model` and `cleanup-days` (`Claude.rakumod:114,127`). They would miss the private account's sessions until they scan each account's folder.
   - `--settings` `env` cannot pick the account: the config dir is fixed before settings are read.
   - `apiKeyHelper` gives an API key, which means Console billing, not a subscription. `--help` (`--bare`): "Anthropic auth is strictly ANTHROPIC_API_KEY or apiKeyHelper".
   - `ANTHROPIC_PROFILE` names **Console** profiles (`ant auth login --profile`; binary: "choose Anthropic Console account"), not subscriptions.
   - `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` works per process with no folder. But its scopes default to `["user:inference"]` (binary `zC()`). *Inferred:* `/usage` would then give no reading, so Tako's budgets go blind. Tako would also have to store a token that lasts a year.
   - **Undocumented `CLAUDE_SECURESTORAGE_CONFIG_DIR`** swaps only the login. Measured: `projectsDirectory` stayed `home/.claude/projects` while `subscriptionType` became `max`, from `cfgB`'s login. That would make resume and import need no copy at all. But the account label then comes from the shared `.claude.json`. Measured: `email: work@example.invalid, orgName: WorkOrg` next to `subscriptionType: max`, which is the private plan. It only appears in env lists, with no user-facing text. Not recommended.

## Constraint ledger

| Limit | Bucket | Verdict |
|---|---|---|
| One login per machine | Our assumption | not real: one Keychain item per config dir, `…-credentials-<sha8>` (measured, binary `$4()`) |
| The default account can be named as `CLAUDE_CONFIG_DIR=~/.claude` | Our idea | not true: that is a different Keychain item and `.claude.json` (measured `…-19d738f7`); the default must leave the variable unset |
| Xcode's login cannot be used by Tako | Our assumption | open: Xcode keeps a Claude Code config dir (`ClaudeAgentConfig/`); one `auth status` by the maintainer settles it |
| `/usage` and the stream name the account they read | Our hope | not true: no account in the init line or `usage_report` (measured); Tako keys by the account it chose |
| Usage, budgets, factor and spend are one per home | Our code today (`Claude.rakumod:1161`, `:694-697`, `Runner.rakumod:992`) | real today; key by account |
| Skills differ per account | Our worry | not real for stages and chats: the plugin links `$HOME/.claude/skills` (measured under `cfgB`) |
| A chat cannot continue under another account | Platform, assumed | not real: a one-file copy into B's `projects/` resumes it whole (measured); without the copy, the recap fallback (`Runner.rakumod:2327`) |
| The prompt cache and MCP OAuth tokens do not carry over | Problem law / platform property | real: the first turn after a switch costs full input; an OAuth MCP server signs in once per account |

## Candidates by blast radius

1. **Blast 1, conservative, no code:** start Tako itself with `CLAUDE_CONFIG_DIR=<dir>` for a private session, and leave it unset for work. It works today, but `~/.tako/usage.json` and the factor then mix the two accounts. This is acceptable only for rare use.
2. **Blast 2-3, recommended:**
   - `claude-env` takes an account dir, and the default leaves the variable unset.
   - Accounts are `{name, dir}` in `~/.tako`, and each is labelled by `claude auth status --json`.
   - `run-started` gains `account`.
   - The usage files, the read lock, the factor and the spend move under `~/.tako/usage/<account>/`.
   - The readers of `~/.claude/projects` scan each account's folder.
3. **Blast 3, later:** switching a chat's account copies the transcript into B's `projects/` (or uses `--fork-session`) before `--resume`. The recap fallback stays the safety net.

## Only the maintainer knows

1. **Is the work subscription an organization seat (Team or Enterprise) or a personal plan your employer pays for?** A seat brings managed settings into every stage run on it, and maybe a rule against private projects. That decides whether Tako needs a lock: "never run project X on account Y".
2. **Run `CLAUDE_CONFIG_DIR=~/Library/Developer/Xcode/CodingAssistant/ClaudeAgentConfig claude auth status --text`.** Does it show the private login? Also, does VS Code run without `CLAUDE_CONFIG_DIR` in `claudeCode.environmentVariables`? This decides whether you need a new login, and which account is the default.
3. **Should Tako ever move work to the other account by itself when one window is full, or only when you pick it?** Automatic moves need the per-account budgets first, and run into question 1.

Dropped: 2 findings (Tako started from a shell that already sets `CLAUDE_CONFIG_DIR` passes it on to every stage through `%*ENV`; a stage's rate-limit pause is already per process, `Claude.rakumod:323-327`) and 1 question (whether a session's account may change while a run is paused).
