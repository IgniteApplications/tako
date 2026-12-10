# Tako style: Quiet

A calm, dense, graphite tool you keep open all day. Colour is a signal, not decoration: **amber means "needs you"**, **blue means "chosen" or "the main action"**. Everything else is greys. Picked 2026-11-27 (mock-up: `style-directions.html`, section A).

The tokens live in `web/src/index.css`. Light is the default; dark follows the system setting. Never write a colour in a module: use a token.

## Colours

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--surface` | `#ffffff` | `#1e1f22` | main area, panels, editor |
| `--surface-sunk` | `#f7f8fa` | `#2b2d30` | side column, agents list, code blocks |
| `--canvas` | `#f7f8fa` | `#1e1f22` | behind the cards |
| `--raised` | `#ffffff` | `#2b2d30` | cards, buttons, fields |
| `--group` | `#eef0f4` | `#232427` | loop and parallel boxes |
| `--hover` | black 4.5% | white 5% | row and button hover |
| `--sel` | `#d4e2ff` | `#2e436e` | the chosen row, chip or kind |
| `--line` | `#e4e6eb` | `#393b40` | dividers |
| `--line-strong` | `#b9bdc9` | `#4e5157` | fields, buttons, pending cards |
| `--edge` | `#8d93a3` | `#7c8088` | canvas lines and arrowheads; in dark, the border of pending cards |
| `--text` | `#1f2024` | `#dfe1e5` | text |
| `--text-muted` | `#626775` | `#9da0a8` | meta lines, labels, cost, age |
| `--accent` / `--accent-text` | `#3574f0` / `#2a5cc7` | `#3574f0` / `#6c9cf7` | primary button, selection ring, links |
| `--running` | `#2a63d4` | `#56a8f5` | the running sign and border |
| `--need` / `--waiting` | `#e49b1f` / `#8f5300` | `#f0a732` / `#f0a732` | amber: borders and fills / as text |
| `--need-bg` | amber 20% | amber 16% | the "waiting for you" pill, open prompts |
| `--done` | `#23833c` | `#5fb865` | the ✓ word |
| `--error` | `#c9283b` | `#f75464` | problems, a refused action, destructive confirm |
| `--diff-add` / `--diff-del` | `#dcf1e1` / `#fbe1e3` | `#253c2c` / `#4a2a2e` | diff lines (the `+`/`-` sign says it too) |
| `--prio-high` | `#7a3fc8` | `#b392f0` | the word High (violet; api.md §48.1) |
| `--prio-medium` | `#0b7285` | `#4fb8c9` | the word Medium (teal) |
| `--prio-low` | `#5c6676` | `#a3abb8` | the word Low (slate) |

Muted text meets 4.5:1 on its surface in both themes. Amber text has its own token (`--waiting`) because the fill amber is too light to read on white.

Priority colours are used for priority only: the word's text, always with the word (High, Medium, Low), never a pill or a left bar.

## Type, spacing, radii

- **Font:** `-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", system-ui, sans-serif` (system fonts only, nothing loaded). **Mono:** `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`.
- **Sizes:** 13px base · 12px meta, labels, buttons in bars · 11px pills and card status · 14px panel titles. No upper-case labels; weight 600 marks a heading.
- **Spacing:** 2 · 4 · 6 · 8 · 12 · 16 · 24 px. Rows are dense: 4px vertical padding, 18px line.
- **Radii:** 4px (`--r`) buttons, fields, rows · 6px (`--r-card`) cards and kinds · round (999px) pills and chips.
- **Bars:** headers are 38px high, a 1px `--line` below.

## Status language

Every state has a **sign + word**; the shape of the border says it again on cards and chips. Colour only repeats both, so a black-and-white screenshot still reads.

| State | Sign | Word | Row (side column) | Card / chip border |
|---|---|---|---|---|
| running | ◐ | running | blue sign | 2px solid, blue |
| waiting for you | `!` in a filled amber circle | **waiting for you** (amber pill) + what for | amber pill, thin amber bar at the left | 3px double, amber, soft amber glow |
| your turn | › | your turn | plain words, no pill | 3px double, grey (no amber: nothing is blocked on you yet) |
| paused | ‖ | paused | grey sign | (a run state: the header and row say it) |
| done | ✓ | done | green ✓ | 1px solid grey, green status word |
| stopped | ■ | stopped | grey sign | 1px grey, heavy grey bar at the left |
| problem | `!` in a red ring | **problem** (red, bold) | red ring and word | 2px red, 8px red bar at the left (builder) |
| pending / ready | ○ | pending / ready to start | grey sign | 1px solid grey |
| skipped | – | skipped | grey | 1px dotted, faded to 60% |

Dashed borders are kept free for an AI-conducted run (inferred state).

## Side column rows

One run per row: **sign · name · cost · age** on the first line, the status words below. Only "needs you" gets a pill. A run's name is cut in its middle, never its end. Archive and Restore appear over the cost and age while the row is hovered or focused. The chosen row has the `--sel` background.

## Canvas

- **Cards:** `--raised`, 6px radius, 8×10px padding, title 600, meta 12px muted, the status line (sign + word, 11px) on top. The chosen card gets a 2px blue ring outside its border, so its state border still shows.
- **Groups (loop, parallel):** `--group` box with its own title, status and round line.
- **Edges:** `--edge`, 1px for the run's order. In the builder, an input is 1.5px solid with a closed head; file order is 1px dashed with an open head.
- **Gates:** a waiting gate is the amber double card; its panel opens with the question on an amber bar and **Approve** as the blue primary button, **Reject** beside it in grey. Retry / Start afresh / Skip follow the same rule: the first choice is blue.
- **Destructive confirm** (Stop's second click, Discard): 2px red border, bold red word, never a red fill.

## Chat

Dense and quiet. Your messages: a `--surface-sunk` bubble at the right. Claude's text: a 2px grey bar at the left. Tools: one small monospace line (the tool name in the text colour, its target muted). A turn ends on a faint rule with "Turn N · time · cost · Changes". While Claude works: "Claude is working… for 27s". An open permission prompt or question is the amber double box; its first choice is blue.

## Structure (step 2, accepted 2026-11-27)

The layout of the restyle's step 2. The data and the rules behind it: [api.md](../api.md) §18, [ADR-019](../decisions/ADR-019-all-projects-one-list-runs-as-tabs.md).

```
rail  side column               tab strip
┌───┬─────────────────────────┬─────────────────────────────────────────┐
│ R │ Runs        + [New run] │ [TA] feat…status ◐ ×  │ [BL] bug…1301 ! │
│   │ ▾ [BL] blog    2    ! 1 ├─────────────────────────────────────────┤
│ P │     ! bugfix-tkt-1301   │ blog · bugfix-tkt-1301 · pipeline bugfix│
│   │     ✓ quick-readme      │                                         │
│ H │ ▾ [TA] Tako    3        │     canvas, chat or builder             │
│   │     ◐ feature…status    │                                         │
│   │ ▸ [SH] shop    5        │                                         │
└───┴─────────────────────────┴─────────────────────────────────────────┘
R Runs · P Pipelines · H History
```

### Rail

- 40px wide, `--surface-sunk`, a 1px `--line` at its right. Items 32×32, 4px apart, from the top: **Runs**, **Pipelines**, **History**.
- Icons are inline SVG in the code, 16px, `--text-muted`; nothing is loaded. Each item is a button with its word as `aria-label` and tooltip, `aria-pressed` on the active one.
- The active item: `--sel` background, icon in `--text`.
- Runs carries `! N` (11px, `--waiting` on `--need-bg`, round) at its top right while another view shows and a run needs you.

### Side column

- Its head is a 38px bar: the view's word (14px, 600) · **New run** (primary). "Add project…" lives in New run's Project list.
- **Group head:** a 28px row: chevron (▸ closed, ▾ open) · badge · name (13px, 600; path as tooltip) · run count (12px, muted) · `! N` (`--waiting` text, 600) when runs need you. Hover shows **+** (New run here) at the right. The whole head toggles; Enter and Space too.
- Rows under a group are indented by 12px; otherwise as "Side column rows" above.

### Project badge

- **Shape:** 18×18px, radius 4px, letters 10px weight 600, white, centred. In a tab: 16×16px, 9px letters.
- **Letters:** split the name into words at every character that is not a letter or digit, and where a lower-case letter is followed by an upper-case one. Two or more words: the first letter of each of the first two. One word: its first two characters. Upper-cased (the one exception to "no upper-case labels": a badge is a mark, not a label). Nothing left: `?`.
  Examples: `Tako` → TA, `blog` → BL, `api-gateway` → AG, `webShop` → WS.
- **Colour:** FNV-1a (32-bit) over the name's UTF-8 bytes, modulo 6, picks `--badge-1` … `--badge-6`. Same name, same colour, in every browser. Examples: `Tako` → 1, `api-gateway` → 3, `blog` → 4, `shop` → 6.
- **Palette:** one value per token works in both themes (white letters at least 5:1; each fill readable on `--surface-sunk` dark). Hues stay away from the signals: no blue (chosen), amber (needs you), red (problem) or green (done). This replaces the mock-up's green badge.

| Token | Value | Hue | White on it |
|---|---|---|---|
| `--badge-1` | `#0e7a72` | teal | 5.2:1 |
| `--badge-2` | `#7048c0` | violet | 6.2:1 |
| `--badge-3` | `#a3367c` | magenta | 6.2:1 |
| `--badge-4` | `#5f6b17` | olive | 5.8:1 |
| `--badge-5` | `#556178` | slate | 6.2:1 |
| `--badge-6` | `#7a4c44` | cocoa | 7.1:1 |

Two projects with the same letters and colour are told apart by the name next to the badge and the path in its tooltip.

### Tab strip

- 32px high, `--surface-sunk`, a 1px `--line` below; the run's 38px header bar follows.
- **A tab:** badge · name (12px, cut in its middle, at most 220px) · status sign · ×. 4px radius on top, 8px side padding.
- **Active:** `--surface` background and a 2px `--accent` line on its top (blue = chosen). Inactive: no background, text `--text-muted`.
- **Preview:** the name in italics. Kept: upright.
- **Needs you:** the amber `!` sign, as in rows; never an amber tab background.
- × shows on the active tab and on hover or focus; middle click closes too; Alt+W closes the active tab unless the focus is in a text field or CodeMirror. Too many tabs: the strip scrolls sideways; no menu.
- **Empty main area** (no tab): one muted line, centred: "Nothing open. Pick a run on the left, or New run."
