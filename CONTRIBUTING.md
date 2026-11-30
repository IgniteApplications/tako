# Contributing to Tako

Tako is an AI-first project. **Agents write and review the code; humans
review specs and approve gates.** To contribute, you must work the same
way: Claude Code with this repository's agents, in the pipeline below.
Read [The Tako method](docs/method.md) first. A pull request written by hand
will be asked to go through the pipeline first.

## What you need

- Everything in the README's [Quick start](README.md#quick-start-5-minutes).
- Claude Code, run from the root of this repository, so it loads
  `CLAUDE.md` and the agents in `.claude/agents/`. Claude Code is
  required: the agents, the skills and the pipeline are Claude Code
  features, and other AI tools (Codex, Copilot, …) cannot run them yet.
- The skills, installed before you start:
  `cp -R framework/skills/* ~/.claude/skills/` (or into this repository's
  `.claude/skills/`). See [framework/README.md](framework/README.md).
- `zef install App::Prove6` for the Raku tests.

## The agents

| Step | Agent | Gives |
|---|---|---|
| Conduct | `ai-engineer` | Spec card, delegation, a short synthesis at the end |
| Design | `constraint-challenger` | Which limits are real |
| Design | `software-architect` | Contracts and fit; an ADR for a decision |
| Build | `grammar-engineer` | Grammar, actions, checks |
| Build | `raku-engineer` | Runner, event log, API server, CLI |
| Build | `react-engineer` | The web UI in `web/` |
| Harden | `backend-qa` / `frontend-qa` | `clean` or `blocking` |
| Check | `dx-reviewer` / `ux-reviewer` | `yes` / `friction` / `no` (UX: `yes` / `mostly` / `no`) |
| Accept | `product-owner-validator` | `pass` or `reject` |

Lanes and pipelines in detail: [docs/agent-roles/README.md](docs/agent-roles/README.md).

## How a change is made

1. **Open an issue first** for anything bigger than a typo, so we agree on
   the what before agents spend tokens on the how.
2. **Assemble the pipeline.** Run `/build-prompt` with your task. It is
   required: it writes the pipeline prompt over this repository's agents,
   with `ai-engineer` as the conductor. Run that prompt as your main
   Claude Code session.
3. **Design first.** `software-architect` and `constraint-challenger` look
   at it before anyone builds. A decision gets an ADR in
   [docs/decisions/](docs/decisions/) (next free number), a row in its
   README and a row in [docs/overview.md](docs/overview.md) "Decided".
4. **Build** with `raku-engineer`, `grammar-engineer` or `react-engineer`.
5. **Harden** with `backend-qa` or `frontend-qa`, looping until `clean`.
6. **Check** with `dx-reviewer` (backend, CLI, docs) or `ux-reviewer`
   (web UI), then `product-owner-validator`.
7. **Run both test suites** (below) and open the pull request.

`ai-engineer` does steps 3 to 7 for you and stops at its gates for your
approval. Your job is to read the verdicts, decide, and keep the scope
small.

## Tests

```sh
prove6 -I. t xt
cd web && npm ci && npm run lint && npm run test && npm run build
```

Both must be green. The web UI also runs on recorded runs, without the
backend: `cd web && npm run dev`.

## A pull request must include

- **The spec card** (or the spec) the work was built against: goal, in,
  out, at most six acceptance criteria.
- **The synthesis** from `ai-engineer`: what changed, the verdicts, what
  is left. Short.
- **The verdicts** of QA (`backend-qa` / `frontend-qa`), DX or UX
  (`dx-reviewer` / `ux-reviewer`) and PO (`product-owner-validator`),
  where they apply.
- **An ADR** when the change makes a decision.
- **Both test suites green.**

The [pull request template](.github/pull_request_template.md) has this as
a checklist. A human maintainer reviews every pull request: the spec,
the ADR and the verdicts, not the code line by line.

## House rules

- **`events.jsonl` is the only truth.** A run's state is what reading its
  log from the top produces. Lines are only added, never changed. Don't
  keep state anywhere else.
- **The language is fixed.** Twelve items: six blocks, five settings and
  parameters ([docs/building-blocks.md](docs/building-blocks.md)). No new
  keywords, no `and` / `or`, no variables. It is not a programming
  language.
- **Local-first.** Tako runs on your machine, binds to 127.0.0.1 and has
  no service of its own. Nothing leaves the machine except what Claude
  Code itself sends.
- **Write it simply.** Docs, messages and reports in plain words, short,
  the outcome first. Every agent file has a "Write it simply" section;
  follow it for your own text too.
- **One change per pull request.** No drive-by refactors.

## License of contributions

Tako is source-available under [PolyForm Noncommercial 1.0.0](LICENSE).
By opening a pull request you agree that your contribution is licensed
under the same terms.

Be kind: see the [Code of Conduct](CODE_OF_CONDUCT.md).
