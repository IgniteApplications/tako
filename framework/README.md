# Tako framework skills

Three Claude Code skills for running a project with a team of specialist agents.

| Skill | What it does |
|---|---|
| `create-agents` | Grounds a set of specialist agents in a codebase (recon, propose the set, mine, write, register) and installs the other two skills. |
| `build-prompt` | Turns an intake into a run-ready pipeline prompt over the agents registered in a repo, or into a Tako run file. |
| `walkthrough` | Tours a finished change one step at a time, so the human understands it and can question it. |

They pair with an `ai-engineer` conductor, a `product-owner-validator`, builders, QA and review agents in `.claude/agents/`, and with the primers in `docs/agent-roles/` (`SYSTEM-PROMPT-PRIMER.md`, `BUILDING-SYSTEM-PROMPTS.md`, `USING-THE-BUILD-PROMPT-SKILL.md`, `USING-THE-WALKTHROUGH-SKILL.md`). Tako's own `.claude/agents/` and `docs/agent-roles/` are the reference set.

## Install

For every project on your machine:

    cp -R framework/skills/* ~/.claude/skills/

For one repo, shared with its team through git:

    cp -R framework/skills/* <project>/.claude/skills/

Claude Code picks the skills up within seconds, no restart.

Coming: Tako's "Framework ready" check will offer to install them for you.
