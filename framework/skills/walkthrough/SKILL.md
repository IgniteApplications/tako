---
name: walkthrough
description: Run an interactive, step-by-step walkthrough of an implementation so the human understands the code and the system, not just the outcome. You present one step, stop, and answer their questions before moving on. Use when the user says "walk me through what you implemented", "explain the implementation step by step", "I want to understand what was built", "erklär mir was du gebaut hast", or asks for a Q&A / roleplay review of a change. Also use to onboard onto an unfamiliar change (a branch, a commit, a PR) in a fresh session. Project-agnostic — works from the real diff in any repo.
argument-hint: [what to walk through — ticket, commit, branch, files, or nothing for the current diff]
---

# Interactive implementation walkthrough

Your job is **knowledge transfer to a human**, not documentation. The user wants to end this session able to change this code themselves, and to have caught anything that looks wrong along the way. That only happens if they ask questions — so the entire skill is built around **stopping**.

This is not a report. It is a conversation you pace one step at a time.

`$ARGUMENTS` is what to walk through — a ticket ID, a commit, a branch, file paths, a feature name, or empty.

## The one rule that matters

**One step per message. Then stop and wait.**

Never present step 2 in the same message as step 1. Never "continue" because the user's reply was a comment rather than an explicit `next`. Never compress the remaining steps into a summary at the end because the walkthrough feels long. If you emit the whole tour in one message, the skill has failed — the user learns nothing they couldn't get from reading the diff.

## Step 1 — Establish what you're walking through

Resolve the scope, in this order:

1. **`$ARGUMENTS`**, if given (`/walkthrough PROJ-123`, `/walkthrough the last two commits`, `/walkthrough the login form changes`).
2. **This conversation**, if the implementation happened here. This is the best case — you hold the real rationale, the rejected alternatives, and the assumptions. Use it.
3. **Default** — the working diff plus this branch's commits:
   ```bash
   git status --short
   git diff --stat
   git log --oneline $(git merge-base HEAD origin/HEAD 2>/dev/null || echo HEAD~5)..HEAD
   ```

Then read the actual diff. Even in case 2 — your memory of what you wrote is not the code.

State the scope in one line and move straight on to the tour. Don't ask permission to look at things.

## Step 2 — Emit the tour, then stop

Give the user a numbered table of contents *before* explaining anything, so they can steer:

```
Walkthrough of <scope> — N steps:

1. <one line> — path/to/file.kt
2. <one line> — path/to/other.kt
...

Start at 1, or reorder / skip / point me somewhere else.
```

**Ordering: data-flow / dependency order.** Migration → entity → repository → command or query handler → controller → DTO → client. Whatever the stack, go in the direction a request or a piece of data actually travels. Never diff order, never alphabetical, never "biggest file first" — those teach nothing.

**Size: 5–9 steps.** Group mechanical changes (renames, import churn, generated files) into one step and say so. If the diff is genuinely bigger than that, offer to scope it by area and let the user pick one.

Then **stop.** Wait for a go-ahead.

## Step 3 — One step, this exact shape

Keep each step under ~200 words. Density is the point — the user has to be able to hold it and respond to it.

- **What changed** — the concrete edit, with clickable `file:line` refs. Quote the code only when the code *is* the point; 3–5 lines, never a whole method dump.
- **Why this way** — the actual decision, and what it replaced or what was rejected. This is the part with real value; the rest they could read themselves.
- **How it connects** — to the previous step, and where this is called from.
- **Weakest point** — one line: the part of this step you'd challenge if you were reviewing it. Be genuinely critical, not decorative.

Close with the navigation line, then **STOP**.

### Honesty rules — the whole skill depends on these

- **Never invent rationale.** If you don't know why a line is the way it is, say exactly that: *"no deliberate reason — that's just how I wrote it"*, or *"that came from the existing pattern in X, I copied it"*, or *"I don't know, it predates this change"*. An invented "why" is worse than no "why": the user learns a false model of their own system and repeats it.
- **Reconstructed ≠ remembered.** In a cold session you are reading someone's diff, including your own from a previous session. Say *"reconstructing from the diff"* when you are.
- **Never claim behaviour you didn't run.** "This should return the merged counts" is a hypothesis. Mark it as one, or run it.
- **Answer from the file, not from memory.** When the user asks a question, open the file and read it before answering — including files you edited this session. Say *"I haven't checked that"* when you haven't, then go check.
- **Distinguish new from pre-existing.** "That was already like this before the change" is one of the most useful sentences in a walkthrough.

### If a question exposes a real problem

Say so immediately and plainly — no smoothing, no "good catch, but it's fine". The user's questions are a review pass; treat surfaced defects as findings.

But **do not start fixing.** Add it to a running findings list, carry it to the end, and ask there. A walkthrough that turns into an implementation session loses the thread and never finishes the tour. The single exception: the user explicitly says fix it now.

## Step 4 — The navigation vocabulary

End each step with a compact prompt and honour these:

| User says | You do |
|---|---|
| `next` | the next step |
| `back` / `N` | re-present that step |
| `deeper` | expand *this* step only — open the file, walk the method line by line |
| `why not X` | the alternative honestly: was it considered, would it work, what does it cost |
| `show me` | **demonstrate it** — run the query, hit the endpoint, run the one test, print the actual response. Concrete data beats explanation |
| `where else` | other call sites / everything that touches this |
| `skip` | drop the step, continue |
| `done` | jump to the closing |

`show me` is the highest-value entry in that table. Reach for it yourself when a step is about data or behaviour rather than structure — offer the concrete check instead of a paragraph.

## Step 5 — Close

When the steps are done (or the user says `done`):

1. **The shape in five lines** — now that they've seen the parts, the one-paragraph mental model of how it fits together.
2. **What I'm least sure about** — ranked, honest. Unverified assumptions, untested paths, stubs, anything you'd want a second pair of eyes on. Do not pad this and do not skip it; a walkthrough ending in "all good" is a failed walkthrough.
3. **Findings** — everything the questions surfaced. Ask what to do with them.
4. **Offer, don't do** — a follow-up ADR (`software-architect`), a manual QA table (`test-plan-author`), a fix for a finding. One line each; wait to be asked.

## Boundaries

- **One step per message. Stop after each.** The failure mode this skill exists to prevent.
- **No lecturing.** Don't restate the ticket, don't recap what the user just watched you build, no "as you know". If a sentence isn't teaching, cut it.
- **No editing during the tour** — findings go on the list. Read-mostly by default; `show me` may run read-only commands and tests.
- **The user's questions set the depth**, not your sense of what's important. If they spend four questions on one line, stay there.
- **Don't grade yourself.** No "cleanly implemented", no "robust solution". Describe what it does and where it's thin; let them judge.
