# New run: declutter (ux-reviewer, 2026-11-29)

Looked at it in the running app (fixtures, 1440×900). The panel's content is 1591 px tall in an 868 px panel (1.8 screens; bugfix 1658 px).
It opens scrolled to Task, so Project, Framework and the pipe list are off screen. The pipe list alone takes about 600 px: 7 cards with long purpose text and an Edit button each.

## Inventory (top to bottom) — NewRunPanel.tsx and children

| # | Control / text | Need |
|---|---|---|
| 1 | Header "new run · TA Tako", × | every run |
| 2 | Project select (+ "Add project…" → path field) | sometimes |
| 3 | "Also work in…" 4 checkboxes + hint (Just Claude only) | rarely |
| 4 | "! Not framework ready · details" (ProjectReadiness) | rarely |
| 5 | "2 leftover worktrees" | rarely |
| 6 | "Import a Claude Code session…" | rarely |
| 7 | Framework select + "Always use X for P" | rarely |
| 8 | Kind of task: 7 radio cards, purpose text, Edit / Copy and edit each | pick: every run · edit: rarely |
| 9 | "Works in your main folder" / "Runs in its own worktree; you merge the result" | every run (glance) |
| 10 | "From a Linear ticket…" | sometimes |
| 11 | Task (+ files pasted or dropped in) | every run |
| 12 | More information (8 rows) + attached files | sometimes |
| 13 | Agent fields (Builder, Tester, Architect…): required + empty / already set | every run of that pipe / rarely |
| 14 | Optional blocks (switches) | sometimes |
| 15 | Model · Effort; "Per stage…" (2 selects per stage) | sometimes; rarely |
| 16 | Budget (optional): % of 5h window, or $ | rarely |
| 17 | "To start, fill in: …", busy (409) line | only when it applies |
| 18 | Start (Cmd+Enter) | every run |
| 19 | Estimate "≈ 3–17% of your 5-hour window (now 43%) · about $1.28–5.30 · partly a guess…" | every run (glance) |

## Proposed layout

```
new run · [TA Tako ▾] · own worktree                    ×
Pipe   [bugfix ▾]  a bug from a ticket: fix, review, QA
Task                                From a Linear ticket…
┌──────────────────────────────────────────────────────┐
│                                                      │
└──────────────────────────────────────────────────────┘
+ More information
Builder [— ▾]                  (only required and empty)
Options ▾
───────────────────────────────────────────────── footer
[Start]   Opus 5.5 · high   explain on   pause 70%   +shop
≈ 3–17% of 5h window · $1.28–5.30
```

- **Options ▾** (in this order): Model · Effort + Per stage…, Optional blocks, agent fields that already have a value, Also work in…, Budget, Framework + readiness + "Always use…".
- **Chips** next to Start, only for non-default settings. A click opens Options and focuses that field. Keyboard: Tab reaches each chip.
- **Pipe** is one select with a one-line purpose, not 7 cards. Edit / Copy and edit go: the Pipelines view already opens a pipe in the builder.
- **Out of New run:** "Import a Claude Code session…" goes to the foot of each Pipelines group, next to New pipeline (the import makes a pipe). Leftover worktrees go to the project's group in Runs.

## Open points (recommendation first)

1. **Must stay visible (challenge to "only task, pipe, Start"):** the project and where it works (header picker merged with the Project select, plus "own worktree" / "main folder"), the estimate (one line, the basis in its `title`), and required agent fields with no value, because Start waits for them. Recommend yes to all three.
2. **ADR-019 says readiness and the framework default move into New run.** Moving them into Options and leftovers into Runs changes that. Recommend: amend ADR-019 in one line.
3. **"Import sessions" as a rail item does not fit ADR-019** / api.md §18.5. The rail is three views (Runs, Pipelines, History), and an import is one action, not a list. Recommend: Pipelines group foot, no rail item.
4. **Rename:** click the name to edit it in the run header (runs) and in the builder header (pipes). Enter saves, Esc cancels, the tab title follows. Do not rename from the tab (double-click there keeps the tab), and do not use a context menu (Tako has none; it is hidden and needs a mouse). Open: is a run rename a new display name or a folder rename? That is for a human to decide.
5. **"From a Linear ticket…"** stays as a quiet link on the Task line, not inside Options: it fills the task, so it is input, not a setting. Once a ticket is picked, it shows as a chip ("SHOP-42").
