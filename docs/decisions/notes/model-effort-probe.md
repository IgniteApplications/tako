# Model and effort probe (2026-11-28)

Claude Code 2.1.332, macOS, scratch dir only. Every call used `--setting-sources project,local`, as Tako's stages do. No `~/.claude` file, credential or `~/.claude.json` was read. Cost about $0.20, over the "few cents" cap: three sonnet calls ($0.13, mostly cache writes) and about 20 haiku calls.

**Answer:** Tako can set both per launch, and both carry over a `--resume`. The stream reports the model on every turn. It never reports the effort, so Tako must record what it passed.

## Findings

1. **Platform: the model switches cleanly on `--resume`.** One `--session-id`, three turns:

   | Turn | Flags | `system/init` `model` | `assistant.message.model` | `result.modelUsage` keys |
   |---|---|---|---|---|
   | 1 | `--model haiku --effort low` | `claude-haiku-5-5` | `claude-haiku-5-5` | `claude-haiku-5-5` |
   | 2 | `--resume <id> --model sonnet --effort high` | `claude-sonnet-5-5` | `claude-sonnet-5-5` | `claude-haiku-5-5`, `claude-sonnet-5-5` (totals for the session) |
   | 3 | `--resume <id>`, no `--model` | `claude-sonnet-5-5` | `claude-sonnet-5-5` | both |

   - Aliases resolve to full ids in the stream: `haiku` → `claude-haiku-5-5`, `sonnet` → `claude-sonnet-5-5`. A full id is accepted as is.
   - An unknown model fails at no cost: `[claude-code:unrecognized_model] {"model":"nonsense-model","query_source":"sdk"}`, with `total_cost_usd: 0`.
   - The model of the turn just run: `result.model_usage_since_last_result` gives only this turn's model, with `"canonicalModel": "claude-sonnet-5-5"`.
   - **Law:** the prompt cache belongs to one model. Turn 2 wrote `cacheCreationInputTokens: 15313` again, at $0.064 against $0.003 for turn 1. A switch pays for the context once more.
   - Turn 3 kept sonnet. Unknown whether the session or the user's default chose it, since the settings were not read. Tako always passes `--model`, so this does not matter for Tako.

2. **Platform: effort is set by `--effort` or `CLAUDE_CODE_EFFORT_LEVEL`, per launch.**
   - Valid values: `low, medium, high, xhigh, max`. `--effort bogus` prints `Warning: Unknown --effort value 'bogus' — ignoring it and using the default effort. Valid values: low, medium, high, xhigh, max.` and runs anyway.
   - Measured on haiku with one counting question. Every answer was correct (191).

     | Setting | `thinkingTokens` per run |
     |---|---|
     | no effort given | 180, 247 |
     | `--effort low` | 204, 208, 257 |
     | `--effort high` | 314, 234 |
     | `--effort max` | 649, 778, 634 |
     | `CLAUDE_CODE_EFFORT_LEVEL=max` | 559 |
     | `--settings '{"effortLevel":"max"}'` | 281, 222, 258 |
     | `--settings '{"effortLevel":"xhigh"}'` | 336, 284 |
     | `--agents '{"e":{…,"effort":"max"}}' --agent e` | 236, 221 |

   - Only `max` stands out clearly. The flag and the env var work. `effortLevel` in `--settings` and `effort` in the inline agent JSON had no visible effect for `--agent`.
   - Unverified: whether low, medium, high and xhigh differ. This question was too easy to show it.
   - Not probed: `effort` in the Agent tool call, which is one of the tool's parameters (multi-repo probe, finding 1), and in a subagent's frontmatter.
   - The binary's statusline docs say `"effort": {"level": "low" | "medium" | "high" | "xhigh" | "max"}` is present "only when the current model supports reasoning effort". Haiku 5.5 accepted it.

3. **Platform: the stream never names the effort.**
   - `system/init` has only `"per_turn_effort_active": true`, plus `ultrathink_available` and `ultrathink_typed_raises`.
   - No `result` field names it, and `--debug-file` has no line with "effort" (379 lines).
   - What is reported: `thinkingTokens` in `modelUsage` and `model_usage_since_last_result`, and `usage.output_tokens_details.thinking_tokens`.
   - So Tako can show the effort it **asked for**, not the effort that was applied.

4. **Our code today.**
   - The model is passed on every stage and chat launch: `stage-model` reads the agent's `model:`, then the user's model, then the default (`Claude.rakumod:56-63`), and `chat-args` passes `--model` (`Claude.rakumod:449-462`).
   - Effort appears nowhere in `lib/` (`grep -n effort lib/Tako/*.rakumod`: nothing).
   - `agent-args` copies only `description`, `prompt`, `model` and `tools` from the agent file (`Claude.rakumod:40-44`). An `effort:` line would be dropped, and the probe says inline `effort` would not apply anyway.
   - Changing either "for the next turn" fits the code: every chat turn and every stage call is a new process with `--resume` (`chat-args`, `how => 'resume'`).

## Smallest design (blast radius 3)

1. **Effort on every launch.** Pass `--effort <level>` when one is chosen. Leave it out otherwise, so Claude Code keeps its default.
2. **Log what was chosen.** `block-started` and each chat turn's event gain `effort` (or `null`) next to the model Tako chose. After the turn, show the model from `assistant.message.model` or `model_usage_since_last_result` (the real one), and the effort from Tako's own event (the requested one).
3. **Change for the next turn.** The chat panel gets model and effort pickers. The values go with the next E5 answer or turn, and Tako uses them on that launch's `--resume`. Warn that a model switch pays for the cache again.
