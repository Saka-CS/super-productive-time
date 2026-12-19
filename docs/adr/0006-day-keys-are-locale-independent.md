# 0006 — Period keys follow the calendar's locale; day keys never do

Status: accepted
Date: 2026-12-19
Amends: ADR-0001

## Context

Calendar Plus sets Obsidian's shared moment locale from the interface language and names periodic
notes with `date.format(format)`. Under a locale with its own digits (ar, fa, hi, bn, mr, ne, ta,
my, km, …) it names a weekly note `٢٠٢٦-W٥١.md`. The plugin used the same moment for every string,
so the day keys it computed for a period (`٢٠٢٦-١٢-١٤`) never matched the snapshot's
Super Productivity day keys (`2026-12-14`). Notes reported no tracked hours, activity days were
written in native digits and then dropped on read, and `generatedAt` could not be parsed on another
device.

## Decision

Date strings fall into three kinds, each with one rule:

- **Period keys and note filenames** (recognition, backfill names, template date tokens) are
  formatted with the shared moment in the active locale, exactly as Calendar Plus does. Anything
  else would name or recognise different notes than the calendar.
- **Day keys and timestamps** (snapshot `days` and `activity` keys, the days inside a period,
  today, period start/end, `generatedAt`) are always formatted in the `en` locale, so they use
  Western digits on every device. One helper owns this formatting; the locale switch happens only
  at format time, after any week arithmetic, because switching a moment to `en` also changes its
  week convention.
- **Display labels** (weekday and month names) follow the active locale.

## Consequences

- A snapshot is identical whichever locale built it, so desktop and phone agree even when their
  interface languages differ.
- `DAY_KEY` stays ASCII-only and rejects native-digit day keys rather than tolerating them.
- Numbers inside display labels are not yet consistent with localised words; tracked separately.

## Alternatives considered

- **Force `en` everywhere.** Rejected: the plugin would no longer recognise or create the notes
  Calendar Plus names in native digits.
- **Normalise native digits on read.** Rejected: it spreads locale handling through every reader
  and leaves the synced snapshot in a locale-dependent shape.
