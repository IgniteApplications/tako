# ADR-007: `/build-prompt` writes one folder per run; starting the run freezes the pipeline into it

Status: accepted, approved by the maintainer 2026-11-25.

## Context

`/build-prompt` is the seam between a Claude session and Tako. Where it puts
a run file was only a proposal ("a folder Tako watches",
building-blocks.md §5). The runner stores each run's log and block files in
one folder (runner.md §2), and the API takes the folder name as the run id.

## Decision

- `/build-prompt` writes `.tako/runs/<id>/run.tako`. The folder name is the run id.
- That file holds the `start` declaration, and a `pipeline` only when the
  run carries its own modified copy.
- Starting the run (E4) copies the template's `pipeline` into that same
  file, together with every pipeline it `use`s.
- From then on the run reads only its own `run.tako`.

## Consequences

- A run is one folder: `run.tako`, `events.jsonl`, `blocks/`. Deleting the
  folder deletes the run.
- A later change to a template cannot affect a started run.
- A `ready` run still follows its template, so the UI shows template changes
  until the run starts.
- `/build-prompt` writes inside `.tako/`, which Tako owns. It writes only a
  new folder and never touches an existing run.

## Revisit when

Runs need to live outside the repository, or one run file must start
several runs.
