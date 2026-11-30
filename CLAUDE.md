# Tako

Local-first developer tool to define, run and watch pipelines of AI agents. Raku backend (`lib/`, `bin/`), React frontend (`web/`). Design in `docs/` — start at `docs/overview.md`.

## Commands

- Tests (CI): `prove6 -I. t xt` (grammar lessons in `xt/` included); locally without prove6: `prove -e 'raku -I.' --ext .rakutest -r xt t`
- Frontend: `cd web && npm run dev | test | build`

## Agent system & prompt-building

Agents in `.claude/agents/`: `ai-engineer` (conductor), `software-architect`, `constraint-challenger`, `grammar-engineer`, `raku-engineer`, `backend-qa`, `dx-reviewer`, `react-engineer`, `frontend-qa`, `ux-reviewer`, `product-owner-validator`. Lanes and pipelines: `docs/agent-roles/README.md`.

Skills (user-level in `~/.claude/skills/`, not shipped in this repo): `/build-prompt` (pipeline prompt over this roster), `/walkthrough` (tour of a finished change).

Agents write all code, grammar and runner included (decided 2026-11-25). Decisions go to `docs/decisions/` as ADRs and a row in `docs/overview.md` "Decided".
