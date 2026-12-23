# 0002 — Rendering reads a derived snapshot, not Super Productivity's backups

Status: accepted, amended by ADR-0005 and ADR-0007
Date: 2026-12-14

> **Amended by [ADR-0005](0005-activity-counts-are-an-additive-snapshot-sibling.md):** the
> snapshot gains an additive `activity` sibling holding per-day focus-session and tasks-done
> counts, and the renderer now receives day/project totals **and** those per-day activity counts.
> The "day/project totals and nothing else" wording below is superseded. Everything else in this
> record still holds.

> **Amended by [ADR-0007](0007-snapshot-lives-in-the-plugin-folder.md):** the snapshot no longer
> lives at the vault path `super-productive-time/snapshot.json`. It is a separate `snapshot.json`
> in the plugin's own folder (`manifest.dir`), never inside `data.json`.

> **Amended 2026-12-23 (what "readable" means):** any `.json` file is still a candidate, but it is a
> readable backup only if it parses to an object with Super Productivity's task store
> (`task.entities`). Before, any JSON object passed, so a stray file could replace a good snapshot
> with an empty one. A backups directory is usable only if it holds a readable backup; setup health,
> detection and rebuilding share that one check, and detection ranks directories by their newest
> readable backup. A corrupt newest file with an older readable one beside it is not a problem.

## Context

Tracked hours live in Super Productivity's automatic backups, outside the
vault, in a profile directory that only a desktop app can reach. Periodic notes
live inside the vault and sync between devices, including phones. Rendering
happens when a note is created and whenever a person refreshes a note.

Reading and aggregating a backup at render time would make rendering depend on
a filesystem that mobile does not have, repeat the same work for every note,
and couple every render to Super Productivity's backup schema. It would also
mean that two devices could render different numbers from backups they happen
to hold.

## Decision

All rendering reads one derived document, the hours snapshot.

- The snapshot lives at the fixed vault path `super-productive-time/snapshot.json`
  and is the only artefact the plugin writes outside periodic notes.
- Its shape is
  `{ generatedAt, sourceBackup, days }`, where `days` is
  `{ "YYYY-MM-DD": { "<project title>": milliseconds } }`. Project titles are
  resolved at build time, so rendering needs no project metadata. Zero and
  non-positive values are omitted. (ADR-0005 adds an optional `activity`
  sibling after `days`; `days` keeps this shape.)
- On desktop the engine rebuilds the snapshot from the newest readable backup on
  plugin load, before every render and on demand. Any `.json` file in the
  backups directory is a candidate; its file time decides "newest" when the
  platform reports one, with the filename as a fallback. Non-JSON files are
  ignored.
- Mobile never builds the snapshot. It renders whatever the vault holds, which
  is what sync delivered.
- A failed rebuild never deletes or rewrites an existing snapshot. Rendering
  then uses the last snapshot and reports its age, or states that no snapshot
  is available when there is none.
- Every render and refresh reports snapshot age in its Notice. The age is the
  difference between the clock and `generatedAt`; a freshly built snapshot is
  "just now".
- Backup-specific knowledge (filenames, task stores, leaf-only aggregation,
  inbox fallback, deduplication) is confined to the snapshot builder. The
  renderer receives day/project totals and nothing else. *(Superseded by
  ADR-0005: the renderer also receives per-day activity counts.)*

## Consequences

- The same rendering code runs on desktop and mobile, and produces identical
  text from the same snapshot.
- Sync carries the numbers along with the notes, at the cost of one small JSON
  file in the vault.
- Staleness is visible rather than hidden: a phone or a failed desktop rebuild
  reports an old snapshot age.
- Hours are only as fresh as the last successful rebuild. A person who tracks
  time after the last render must refresh (or rely on a later create/refresh)
  to see it.
- The snapshot is derived data with no merge semantics. Two devices that build
  it independently simply overwrite it; rendering never depends on another
  device having written first.
- Super Productivity schema changes are absorbed in one module (the builder)
  without touching recognition, rendering or insertion.

## Alternatives considered

- **Read the newest backup at every render.** Rejected: impossible on mobile,
  repeated work, and ties the shared render path to a desktop filesystem.
- **Keep the numbers in Obsidian plugin `data.json`.** Rejected: plugin data is
  device-local in a way that is not guaranteed to sync with the vault, and the
  spec wants the derived data to travel with notes.
- **Write hours directly into each note at tracking time.** Rejected: requires
  a running desktop importer, cannot repair notes on demand, and loses the
  marker contract that protects surrounding writing.
- **Store one snapshot per period.** Rejected: the day-keyed snapshot is
  smaller, serves every period, and leaves period spans a rendering concern.
