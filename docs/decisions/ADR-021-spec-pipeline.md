# ADR-021: A shipped `spec` template: the spec is a file committed with the code, and the product owner verifies the result against it; `feature` stays; no new language item

Status: accepted 2026-11-27. The shape (spec → plan → tasks → build →
verify, the spec as a file per feature, the PO checking against it) is
the maintainer's ask. The maintainer chose D1 "a new `spec` template,
keep `feature`" and took the defaults of D2 to D4.

## Context

The method's spec card ([method.md](../method.md) section 1) lives only in
a stage's reply; it dies with the run and never reaches git. The shipped
`feature` template has a spec step, but no file, no attacked plan and no
check against the spec. The maintainer wants a shipped spec pipeline that
also feeds the README demo "from spec to merge". The language stays at 12
items.

## Decision

- **A sixth template, `spec`:** `resources/templates/spec.tako`, the text
  in [examples.md](../examples.md) section 7. It uses only admitted items.
  `feature` ships unchanged.
- **The spec is a file.** The `spec` stage (`lead`, default `ai-engineer`,
  as in method.md section 1) writes `specs/<feature>.md` in the run's
  worktree, in the format of method.md section 1. With `feature` empty,
  it picks the name. The end commit carries the file with the code
  (runner.md section 12, "The end").
- **Spec gate in a loop** (R1): a rejection's note goes back to `spec`,
  at most three rounds.
- **Plan:** architect and challenger in `parallel`, read-only (R2). Then
  `tasks` (`lead`): an ordered list for one builder.
- **Build and verify:** build, optional cold review, QA until clean
  (max 3), inside a loop until the PO's `verify` passes (max 2).
- **Degrades:** every role is an `agent` parameter with a default; each can
  be `claude` (inferred verdicts, ADR-010). `review` is optional, so a repo
  without `code-reviewer` skips it. Readiness (ADR-015) is unchanged: it
  lists missing defaults as for any template.

| # | Choice | Decided |
|---|---|---|
| D1 | Name: rewrite `feature` / add `spec` next to it / `spec` replaces `feature` | Add `spec`; `feature` stays |
| D2 | "Merge?": the result panel's Merge and Discard / also a gate before the end | The result panel: it shows the whole diff, and a gate cannot merge |
| D3 | What `verify` sees: `run changes` (`git diff HEAD`) / `build.diff` | `run changes`: `build.diff` in a loop is its last round only |
| D4 | Plan gate: only when the architect says `conflicts` / always / none | Only on `conflicts`: the spec gate is your design decision |

## Consequences

- No new item, check, endpoint or event. Shipping is one template file.
- The spec file is a work product, not run state. The log stays the only
  truth, and Tako's code writes no spec; an agent does, in the worktree.
- Two templates now build features: `feature` (spec in a reply, code
  review loop, final gate, test plan) and `spec` (spec in git, attacked
  plan, verify against the file).
- `changes` needs the worktree's HEAD to stay at the base. A stage that
  commits hides that commit from `verify`.
- Ten parameters: New run shows nine fields under Task.

## Revisit when

A real run shows `verify` misjudging the change, or specs drifting from the
code after merge; `use` inputs get built (a used build pipeline's `diff`
is its whole change); or `feature` goes unused next to `spec` (then
retire it).
