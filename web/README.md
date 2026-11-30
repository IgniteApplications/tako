# Tako web

```sh
npm run dev     # the canvas on http://127.0.0.1:5173 (recorded runs from fixtures/ when no Tako server answers)
npm run test    # Vitest + React Testing Library
npm run build   # type check, then web/dist
```

## Draw what happened

A chat's agent calls as a flow (api.md §34.1), folded from E12 by `src/flow.ts` over the same cards as the chat
(`src/subagents.ts`). Columns come from stream line ids, so a reload draws the same and nothing moves while live.
The full-width chat draws it as a band above the chat; on the canvas, Just Claude draws it in the chat's node and a
pipeline stage keeps its three lines and has "Show flow".
Recorded: `fixtures/solo-flow`.

## Claude conducts

A pipeline run that one Claude session conducts (api.md §34.4). Start and New run offer "Claude conducts (status
inferred)". The canvas draws the pipeline with each block's state inferred from the session's `stage-<id>` calls
(`src/conduct.ts`), dashed and marked "inferred". Claude decides the order. A gate is answered on its card. "What happened" shows the session's flow. No Pause, no Run again.
Recorded: `fixtures/bugfix-conducted`.
