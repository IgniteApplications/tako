# Tako agent system

Eleven agents in `.claude/agents/`, grounded in `docs/` (overview, building-blocks, syntax, runner, examples). Agents build everything, the grammar and the runner included (decided 2026-11-25).

| Agent | Lane | Tools |
|---|---|---|
| `ai-engineer` | Conductor: spec card → delegate → gate on verdicts → synthesis + PO page | all but builder-only |
| `software-architect` | Contracts (API, event format, stage graph), fit review, ADRs in `docs/decisions/` | docs only |
| `constraint-challenger` | Are the limits real? Runs before or alongside a design | read + probe, no Edit |
| `grammar-engineer` | Grammar, actions → stage graph, checks C1–C12 | builder |
| `raku-engineer` | Runner, event log, Claude processes, API server, CLI | builder |
| `backend-qa` | Clean / correct / covered for Raku | edit + run |
| `dx-reviewer` | Developer friendliness: install, CLI, `.tako` errors, API, docs | read + probe, no Edit |
| `react-engineer` | The one-canvas UI in `web/` | builder |
| `frontend-qa` | Clean / correct / covered for React | edit + run |
| `ux-reviewer` | User friendliness: one click to everywhere | read + probe, no Edit |
| `product-owner-validator` | Does it remove one of Tako's four costs and keep its rules? | read-only |

## Pipelines

`ai-engineer` carries two, written in Tako's own notation: `backend-slice` (challenger ∥ architect → build ⟲ backend-qa → tests → dx → PO → gate → ADR) and `frontend-slice` (build ⟲ frontend-qa → tests → ux → PO → gate).

## Skills (user-level, `~/.claude/skills/`; not shipped in this repository)

| Skill | Where it slots in |
|---|---|
| `/build-prompt` | Turns a task into a pipeline prompt over this roster. Later: writes Tako run files |
| `/walkthrough` | After a slice lands: step-by-step tour of the diff |
| `/create-agents` | Re-grounds this set when the code outgrows the docs |

## Docs

- [SYSTEM-PROMPT-PRIMER.md](SYSTEM-PROMPT-PRIMER.md) — the prompt format
- [BUILDING-SYSTEM-PROMPTS.md](BUILDING-SYSTEM-PROMPTS.md) — how pipeline prompts are assembled
- [USING-THE-BUILD-PROMPT-SKILL.md](USING-THE-BUILD-PROMPT-SKILL.md)
- [USING-THE-WALKTHROUGH-SKILL.md](USING-THE-WALKTHROUGH-SKILL.md)
