# 0007 — The hours snapshot lives in the plugin folder

Status: accepted
Date: 2026-12-19
Amends: ADR-0002

## Context

ADR-0002 put the hours snapshot at the fixed vault path `super-productive-time/snapshot.json`. That
places plugin-owned derived data among a person's notes: it shows in the file explorer, search and
anything that indexes vault files. Research
([obsidian-sync-plugin-settings](../research/obsidian-sync-plugin-settings.md)) also found that the
vault location does not buy as much sync reach as ADR-0002 assumed. On Obsidian Sync a vault `.json`
file probably needs the non-default "Sync all other types" toggle, just as plugin files need
"Installed community plugins".

## Decision

The snapshot is a separate file, `snapshot.json`, in the plugin's own folder.

- The folder is the one the running plugin was loaded from (`manifest.dir`), so it follows each
  device's config folder (`.obsidian`, `.obsidian-mobile`, …) rather than a pinned
  `.obsidian/...` path. The path is resolved by the Obsidian adapter and handed to the snapshot
  module; it is no longer a constant. The status panel shows the resolved path.
- It is read and written through the vault adapter, because the Vault API does not index the
  config folder.
- It is **never** stored in `data.json`. Settings saves on any device would write a stale snapshot
  back with them, and Obsidian Sync's JSON conflict merge applies local keys over remote, so a phone
  could overwrite a newer desktop snapshot. That would break ADR-0002's rule that mobile never
  writes the snapshot.
- The old vault file `super-productive-time/snapshot.json` is ignored: never read, never deleted, no
  fallback. (Unpublished plugin; the owner removes it by hand.)

Everything else in ADR-0002 (as amended by ADR-0005) still holds: shape, desktop-only builds,
failed rebuilds never touch the existing file, age reporting.

## Consequences

- Notes and derived data are separated; the vault no longer contains a plugin folder of JSON.
- A phone receives the snapshot only if its sync method carries plugin folders: Obsidian Sync with
  "Installed community plugins" on for that device, folder-level sync (iCloud, Syncthing, git)
  unless plugin folders are excluded, and Remotely Save only with its experimental config-folder
  sync. The README documents the toggle per method, and the mobile "no snapshot" Notice points to
  it. A phone without the snapshot reports that none is available rather than showing wrong
  numbers.
- Devices using different config folders (settings profiles) do not share a snapshot.
- Uninstalling the plugin deletes the snapshot with its folder. Updates keep it. The desktop
  rebuilds on load; a phone has none until sync delivers a new one.
- The snapshot no longer gets a vault `modify` event or `onExternalSettingsChange`; nothing relies on
  either, because rendering reads the file on demand.

## Alternatives considered

- **Keep the vault path (ADR-0002).** Rejected: it mixes derived plugin data with notes, and its
  sync advantage on Obsidian Sync is doubtful.
- **Store the snapshot in `data.json`.** Rejected: settings writes and the JSON merge let a phone
  clobber a newer desktop snapshot.
- **Pin the path to `.obsidian/plugins/super-productive-time/`.** Rejected: on a device with a
  different config folder it writes outside the active plugin folder, defeating the move.
- **Hide the vault folder with "Excluded files" or a dot-folder.** Rejected: it treats the symptom
  and leaves plugin data in the vault.
