# ADR-024: Model and effort are shown everywhere and chosen per chat turn, per stage for a run, or in the agent file

Status: accepted 2026-11-29. The feature is the maintainer's (2026-11-28:
"I need to see the selected effort level for the session and be able to
change it same for the selected model"). He answered the four questions
of [api.md](../api.md) §24.9 on 2026-11-29 with "Yes, plus per-stage
override". #2 to #4 took the defaults. #1 added a per-stage choice in
New run.

## Context

Every Tako launch passes `--model`, but no event records it, and effort
appears nowhere in `lib/`. The probe ([notes](notes/model-effort-probe.md))
found that `--model` switches cleanly on `--resume` and that the stream
names the real model. Effort is set per launch with `--effort`, and the
stream never reports it. A model switch pays for the conversation's cache
again.

## Decision

- **One order for every launch:** a chat's next message, then the chat's
  current choice, then this run's choice for the block, then the agent
  file (`model:`, and `effort:`, which is new), then the fallback. Tako
  always passes `--model`. It passes `--effort` only when an effort is
  chosen.
- **A chat's choice goes with the next message** (E5 `answer`, E16). It
  holds until changed, as the permission mode does.
- **A run's choice per stage** is E11/E4 `stages: {"<block id>": {model,
  effort}}`. This is also how Just Claude picks a model and effort. It is
  frozen in `run-started` and never written to `run.tako`. It applies to
  every execution, loop rounds and multi-repo stages included.
- **The log records what was asked and what ran.** Turn-starting events
  gain `model_requested` and `effort_requested`. Turn-ending events gain
  the real `model`.
- **One way to apply a chat's change:** Tako closes the live process and
  resumes it with the new flags. `--model` is the only model source. The
  server checks the form of the values. Claude Code judges model names,
  and `unrecognized_model` is `cannot-start`.

## Consequences

- No new endpoint, event type, block state or language item. E38's stage
  rows and E25's agent rows gain the agent-file defaults.
- A run's per-stage choice is not in the `.tako` text. Like `framework`
  and `budget`, it is a start option of the run and lives in its log.
- The UI shows the effort as "asked", never as applied.
- A model switch in a chat costs more for that one turn, and the UI warns
  about it.
- An `effort:` line in an agent file now means something in Tako, even if
  Claude Code ignores it there.

## Revisit when

Claude Code reports the applied effort or offers `set_model` and an
effort control over stdin. Revisit also if the per-stage choices start
being wanted in the template, which would need a language change and the
admission test.
