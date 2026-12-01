# ADR-034: "Add project" is one panel behind three doors; a new E56 lists one folder's subfolders for path completion and sibling repos; E14 takes several paths

Status: accepted 2026-12-01. The maintainer took all five defaults in
[api.md](../api.md) §35.8.

## Context

The maintainer started a Just Claude run in one repo of a family of sibling
repos (`shop-api`, `shop-web`, `shop-billing` in one parent folder) to also
work in the others (ADR-020). Some siblings were not listed, and "Add
project…" was found only after a search: it is the last option of New run's
project list (NewRunPanel.tsx:433). A browser cannot give a folder's
absolute path, so the server must list folders.

## Decision

- **Three doors, one panel.** "+ Add project" in the side head of every
  rail view; "Add project…" in New run's project list (kept); "+ Add repo…"
  in "Also work in…", which now always shows for a `tree: main` template.
- **New `GET /api/folders` (E56).** The subfolders of one folder, one
  level, filtered by `prefix` and `repos=1`, each marked `git` and
  `listed`. At most 200. Writes nothing, runs no git.
- **Path completion and siblings are both E56.** Completion lists the
  typed parent with the typed tail as prefix. Siblings list a project's
  parent with its name prefix (`shop-`), with a switch for all repos.
- **E14 takes `paths`**, up to 50, all or nothing, one write of
  `~/.tako/projects.json`.
- **No server fence.** The UI starts only at `~` and listed projects'
  parents; the server lists any folder the user types.

## Consequences

- No event, no new store: the list stays in `~/.tako/projects.json`
  (§9.1), which Tako owns.
- A local page can now read folder names anywhere the user can. Host
  check and no CORS keep other sites out, as for every GET.
- The frontend builds against `web/fixtures/folders.json`, no server.
- Projects without runs still do not show in the Runs view; the panel and
  New run's list show what is listed.

## Revisit when

Repos sit deeper than one level under a common parent, the 200 cap cuts a
real folder, or Tako ever listens beyond `127.0.0.1`.
