# Notes for working on this plugin

What is not obvious from the code. For commands, tests and project structure, see
[README.md](README.md#development).

## Principles

- Tasks are captured in Obsidian and processed in Todoist. **Todoist takes
  precedence**; a line that lags behind is better than one that overwrites a task.
- **Simplicity over backward compatibility.** No code for Todoist data from before
  API v1, no repair tools, no reports. If something needs repairing, fix the cause.
- Never delete or change anything because of missing information. Absence is usually
  a note that has not arrived yet, a request that failed, or a lost `data.json`.
- Do not hold Obsidian up: no requests and no note reads in `onload`, and one request
  and no note reads for an idle sync. The tests check this.
- One notice per sync at most for what was done, not one per task.

## How the sync works

`SyncEngine` (`src/sync/engine.ts`) makes one pass over the whole vault at a time,
started by the timer or 2 s after the last edit. There is no other code path that
syncs; do not add one.

- **Who changed what** is decided in `src/sync/merge.ts`, by comparing each side with
  what it looked like last time (`link.seen` in `data.json`). Two differing values
  alone never show which side was edited. Most of the old bugs came from guessing.
- A difference that was never compared before is not an edit, so it is not pushed.
  The exception is a tick, which is.
- A pass that sent something is followed by another, to pick up consequences such as
  the next date of a recurring task.
- `link.done` marks tasks that are completed or deleted. They cost no requests.
- A removed line deletes its task only after 60 s, if its note still exists, and if
  the scope is "Everything". It may be on its way to another note.
- Tasks are found by the `todoist_id` in their line. Moved lines, renamed notes and a
  lost `data.json` need no special handling.

## Todoist API v1

- The first `/sync` returns open tasks only. A task missing from it was completed
  *or* deleted; only `GET /tasks/:id` tells which. That is limited to 40 per run.
- An incremental `/sync` reports a completion once, with `checked: true`.
- Closing a recurring task moves it to its next date, and it stays open. Never retry
  a close because the task is still open.
- Numeric ids from before v1 are answered with 400.
- Priority 4 is the most urgent, shown as P1 in Todoist's apps.

## Obsidian

- **An open note is ahead of its file.** Read and write it through the editor
  (`src/vault/notes.ts`). Obsidian saves the editor's text over anything written to
  the file behind it.
- Look for the line again before writing: the user may have typed during a request.
- Obsidian's classes have members that are missing from its published types. A
  method called `setting` on the settings tab was hidden by one, and the page stayed
  empty. `settings.test.mjs` checks our names against a list taken from 1.16.2.
- The minimum version is 1.1.0, for `vault.process`.

## Security

- The API token must not get into backups, logs or notes. `redactCredentials.ts` strips
  it from backups.
- Titles, labels and comments can be written by anyone in a shared project, and other
  plugins execute what is in notes. Pass titles and comments through `toSafeLine` and
  labels through `labelToTag` first.

## Tests

- Modules without an `obsidian` import are unit-tested; keep logic in those.
- Everything else runs as the real bundle against the fakes in
  `tests/integration/support/`. These only know what we know: when Todoist or Obsidian
  turns out to behave differently, teach the fake first, then fix the bug.
- Run `npm test`, not `node --test`, after changing source.
- Look at the build in a real vault before a release, the settings page included.

## Releasing

1. Add the changes to `CHANGELOG.md`.
2. `npm version <version> --no-git-tag-version` updates the package files,
   `manifest.json` and `versions.json`. Commit them.
3. Tag the commit with the bare version (`3.0.1`, no `v`) and push the tag. The release
   workflow builds and publishes it, if GitHub Actions is enabled on the repository.
   Otherwise create the release by hand, with `main.js`, `manifest.json`, `styles.css`
   and `ultimate-todoist-sync.zip`, which contains these in a folder.
