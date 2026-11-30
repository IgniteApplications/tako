# Demo: the spec template, from spec to merge

Status: outline (2026-11-27), for the `spec` template
([ADR-021](decisions/ADR-021-spec-pipeline.md), accepted).
No screenshot is taken yet; each step names the one to take. The repo
`shop` is made up for the demo.

The story in one line: you write one sentence and approve two things, the
spec and the merge. Agents do the rest, and the spec ends up in git next
to the code.

## The setup

- **Repo:** `~/dev/shop`, a tiny web shop with a cart, tests and
  `make verify`. Grounded agents from "Make framework ready":
  `ai-engineer`, `software-architect`, `constraint-challenger`,
  `backend-engineer`, `qa-engineer`, `product-owner-validator`.
- **Task:** "Let shoppers enter a discount code in the cart."
  Feature `discount-code`. Builder `backend-engineer`. `review` off (no
  `code-reviewer` in `shop`), `explain` off.

## The walkthrough

| # | Step | What the reader sees | Screenshot |
|---|---|---|---|
| 1 | **Start.** New run, project `shop`, template `spec` | Task, feature name, builder; the other roles preselected | `docs/images/demo/01-new-run.png` |
| 2 | **The spec.** `spec` done, `approve-spec` waiting | The spec card at the gate: goal, in, out, three criteria | `02-spec-gate.png` |
| 3 | **Reject once** with "Codes are not case-sensitive" | Round 2 on the loop; the new criterion in the spec | `03-spec-round-2.png` |
| 4 | **The plan.** `architecture` and `constraints` side by side | The architect says "fits"; `approve-plan` is skipped | `04-plan.png` |
| 5 | **Build.** QA blocks in round 1, is clean in round 2 | The loop's round counter, QA's finding, then clean | `05-build-loop.png` |
| 6 | **Verify.** The product owner against the spec file | Each criterion met, with where; verdict `pass` | `06-verify.png` |
| 7 | **The result.** Files changed, Merge into `main` | `specs/discount-code.md` listed next to the code | `07-result.png` |
| 8 | **In git.** `git show --stat HEAD` in `shop` | One commit: the spec and the code together | `08-git.png` (terminal) |

The README gets a short "Demo" section: one sentence, screenshot 7, and a
link here.

## What the maintainer must run

A real Claude run is needed; no step can be faked from a fixture.

1. **Make `shop`.** A Just Claude chat in an empty folder: "Create a
   tiny web shop (cart, prices, tests, `make verify`), then `git init`
   and commit." Check `make verify` passes.
2. **Ground the agents.** Add `shop` in Tako, press "Make framework
   ready", and make sure the six agents above are in the set.
3. **Get the template.** Once `resources/templates/spec.tako` ships,
   nothing to do. Before that: copy the text of [examples.md](examples.md)
   section 7 to `~/.tako/spec.tako`, and remove it after the demo (it
   hides the shipped one).
4. **Run it** as in the table, rejecting the spec once. Take each
   screenshot at its step, at the window size of `docs/images/tako.png`.
5. **Merge** from the result panel, then take screenshot 8.
6. **Note** the run's total cost and time from the run header, for the
   README line.
