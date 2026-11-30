# Using the `/walkthrough` skill

## What it is

An interactive Q&A walkthrough of a finished implementation. Claude presents **one step**, stops, and answers your questions before moving to the next. The point is that *you* end up understanding the code and the system — not that a document gets written.

It is deliberately a **skill, not an agent**. A subagent runs to completion and hands back one report; it cannot pause mid-explanation to take your question. And the main session is the better explainer anyway: it holds the actual implementation conversation — what you asked for, what got rejected, which assumption we settled on. A fresh subagent reading only the diff would reconstruct plausible reasons instead of the real ones.

## Where it lives

- **User level:** `~/.claude/skills/walkthrough/SKILL.md` — available in **every** project on this machine, no per-repo setup. Same as [`/build-prompt`](USING-THE-BUILD-PROMPT-SKILL.md).
- Project-agnostic: it works from the real diff, so it needs nothing registered in the repo.
- To share with someone: copy the folder into their `~/.claude/skills/`. To make it team-shared via git: move it to `.claude/skills/walkthrough/` in a repo and commit.

## When to run it

| Situation | Run it? |
|---|---|
| Right after an implementation, same session | **Yes — best case.** Claude still has the real rationale and the rejected alternatives. |
| Fresh session, on a branch built days ago | Yes. It reads the diff and labels reconstructed reasoning as reconstructed. |
| Onboarding onto someone else's branch or PR | Yes — that's the same cold-read case. |
| You want a record for the ticket | No — that's `software-architect` (ADR) or the QA agents. |

The natural slot in a pipeline is **after `backend-qa` or `frontend-qa`, before you go test by hand** — you understand the change before you try to break it, and the questions surface defects while it's still cheap. The transcript is also good raw material for the ADR afterwards.

## How to use it

```
/walkthrough                       # the current working diff + this branch's commits
/walkthrough TKT-1234               # scope by ticket
/walkthrough the last two commits
/walkthrough the archive changes
```

Then the loop:

1. **You get a numbered tour list** — 5–9 steps in data-flow order (event → fold → endpoint → UI), one line each. Reorder it, skip parts, or point somewhere else before anything gets explained.
2. **Step 1 arrives, then it stops.** Each step is short (~200 words) and always has the same four parts: *what changed* (with clickable `file:line`), *why this way* (and what it replaced), *how it connects*, and *the weakest point* — the part Claude would challenge if it were reviewing.
3. **You ask.** As many questions as you want, on the same step. Depth is yours to set — if you spend four questions on one line, it stays there.
4. **`next`** when you're done with that step.
5. **The close** — the five-line mental model, a ranked *"what I'm least sure about"*, and the findings your questions surfaced.

## Your vocabulary

| Say | Get |
|---|---|
| `next` / `back` / `3` | navigate steps |
| `deeper` | this step expanded — the file opened, the method line by line |
| `why not X` | the alternative taken seriously: considered? would it work? what does it cost? |
| **`show me`** | **the actual thing run** — the query executed, the endpoint hit, the test run, the real response printed |
| `where else` | every other call site that touches this |
| `done` | skip to the closing |

`show me` is the one to over-use. It's the difference between being told the endpoint lists archived runs and watching the JSON come back from `curl`: concrete data over abstract reasoning.

## What it will and won't do

**It will** say *"no deliberate reason — that's just how I wrote it"* when there wasn't one, say *"I haven't checked that"* before going to check, mark a hypothesis as a hypothesis rather than as behaviour, and tell you when something was already like that before the change.

**It won't** fix code mid-tour. Defects your questions surface go on a findings list and come back at the close, so the tour doesn't derail into an implementation session. Say *"fix it now"* to override.

**It also won't** grade itself — no "cleanly implemented", no "robust". If you're getting adjectives instead of mechanics, push back with `deeper` or `show me`.

## Worked example

```
> /walkthrough

Scope: 6 files on this branch (working diff + 2 commits).

Walkthrough of Archive to History — 6 steps:
  1. Two new events, run-archived and run-restored — docs/api.md §17
  2. The fold decides History, nothing stores it — web/src/fold.ts
  3. E31 writes the event through the run's runner — lib/Tako/Runner.rakumod
  4. E1 leaves History out and counts it — lib/Tako/Runs.rakumod
  5. The History list and its Restore button — web/src/App.tsx
  6. Mechanical: 3 test fixtures + one import (grouped)

Start at 1, or reorder / skip.

> 1

**Step 1/6 — Two new events, run-archived and run-restored**

What changed: two event types with no fields, written only by E31 …
Why this way: History is a fold over the log, not a flag in a second
store, so every run finished before this change sorts itself …
How it connects: step 3 is the only writer; steps 2 and 4 the readers.
Weakest point: the fold's "ready = no events" must now skip these two —
miss it in one place and recovery picks up an archived run. …

next · deeper · why not a flag in the run folder · show me the log

> why not a flag in the run folder

> show me

> next
```

## Updating / removing

Edit `~/.claude/skills/walkthrough/SKILL.md` to change how it paces or what each step contains. Delete the folder to uninstall.
