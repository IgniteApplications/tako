**Issue:** #

## Spec

<!-- The spec card the work was built against: goal in one sentence, what is
in, what is out, at most six acceptance criteria. Or a link to the spec. -->

## Synthesis

<!-- ai-engineer's short synthesis: what changed, the verdicts, what is left. -->

## Verdicts

<!-- Paste each verdict line, or "n/a" where the stage doesn't apply. -->

- QA (`backend-qa` / `frontend-qa`):
- DX / UX (`dx-reviewer` / `ux-reviewer`):
- PO (`product-owner-validator`):

## Checklist

- [ ] Made with Claude Code and this repository's agents (CONTRIBUTING.md)
- [ ] The spec card (or spec) is above
- [ ] An ADR in `docs/decisions/` if this makes a decision (or n/a)
- [ ] `prove6 -I. t xt` is green
- [ ] `cd web && npm ci && npm run lint && npm run test && npm run build` is green
- [ ] Keeps the house rules: `events.jsonl` is the only truth, the language
      stays at twelve items, local-first, written simply
