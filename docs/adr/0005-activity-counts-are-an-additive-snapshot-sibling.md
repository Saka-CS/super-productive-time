# 0005 — Activity counts are an additive snapshot sibling, and rendering needs renderable activity

Status: accepted, amended by ADR-0008
Date: 2026-12-18
Amends: ADR-0002

> **Amended by [ADR-0008](0008-tasks-created-rides-on-tasks-done.md):** each `activity` day
> carries a third count, `tasksCreated`, after `tasksDone`. The "both keys" wording below is
> superseded.
>
> **Amended 2026-12-22:** Tasks done and Tasks created are on by default for every period, so by
> default a period with tasks done but no tracked hours gets an hours block, and backfill creates
> its missing note. Average, focus sessions and change still default off with strict opt-in. The
> statements below that every new section defaults off, so that an update rewrites no note, are
> superseded; the plugin is unpublished, so there are no notes to protect. Everything else still
> holds.
>
> **Amended 2026-12-26:** Tracked hours alone no longer make a period renderable: at least one
> section that is on must show them. "Tracked hours: render normally" below is superseded for a
> period whose sections would all be missing, such as one with every section off, or with only Focus
> on and no focus sessions. It used to get a block holding only the heading, which is the
> meaningless block this record rejects under "Alternatives considered". Such a period is handled
> like any other with nothing renderable: refresh leaves the note unchanged, so a block written
> before the sections were turned off keeps its old numbers. Removing that block was rejected,
> because a snapshot missing some days would then delete correct blocks. The predicate is no longer
> a separate question: rendering returns either the block or nothing to show, and refresh, create,
> backfill and the note preview all use that answer. Backfill asks it once per period, not per day,
> because change exists only for a whole period. The warning now says the period has nothing to show
> in the sections turned on.

## Context

The hours block reported only tracked hours. Super Productivity's backup also holds completed tasks
and focus sessions, and the snapshot already has enough to derive an average per tracked day,
tracked-day consistency and a comparison with the previous period. Bringing those values into
periodic notes raised four decisions that a later reader would otherwise reopen: where the counts
live, how older snapshots behave, what a comparison between periods of different lengths means, and
what happens to a period that has activity but no tracked hours.

ADR-0002 said the renderer receives "day/project totals and nothing else". That wording no longer
holds, and this record replaces it.

## Decision

### One additive `activity` sibling; `days` is frozen

The snapshot gains one top-level property after `days`:

```json
"activity": {
  "2026-12-13": { "focusSessions": 4, "tasksDone": 24 }
}
```

- Day keys are local `YYYY-MM-DD` dates in ascending order. Each day has both keys, in the order
  `focusSessions`, `tasksDone`, as non-negative integers. A day is present when either count is
  positive, and a day missing from a present `activity` object has zero of both.
- Only per-day counts enter the vault. Raw focus-session arrays and task records stay in the
  backup.
- The `days` map keeps its exact shape (`{ day: { project title: milliseconds } }`). No counter is
  added to its project objects, and aggregation of tracked hours is unchanged.
- Focus sessions are the length of each metric day's `focusSessions` array. A task done is a
  completed task record (`isDone`, a valid `doneOn`, and `wontDoOn` not equal to `doneOn`) from the
  same deduplicated task collection that tracked hours use, counted once on the local day of
  `doneOn` through the injected moment. This is the raw-record rule: a parent and its sub-tasks
  each count if each is a completed record. A finished-branch rule was considered and rejected.

### Old snapshots stay valid, and missing activity is unavailable, not zero

Validation stays permissive. A snapshot without `activity` is still valid. Missing top-level
`activity` means the data is unavailable: activity lines are omitted rather than printed as zero,
and they cannot make a zero-hour period renderable. The next desktop rebuild writes `activity`; an
old file is never migrated in place. Mobile still never builds, so a phone shows activity once sync
delivers a rebuilt snapshot.

### The renderer reads derived counts

This amends ADR-0002. The renderer receives the snapshot's day/project totals **and** its per-day
activity counts. It derives the rest itself from those two maps: period sums, tracked days, elapsed
days, average and the previous-period comparison. Backup-specific knowledge (metric stores, task
stores, won't-do, deduplication, local-day conversion) stays confined to the snapshot builder.

### Comparison is average hours per elapsed day over matching windows

`change` applies to weekly, monthly and quarterly notes. It compares average tracked hours per
elapsed day, not raw totals, so periods of different lengths and partial periods compare fairly.

- A period is complete once today is on or after its last day, including the last day itself.
  A complete period is compared in full with the full previous period.
- A partial period compares its first K days with the previous period's first K days, where K is
  its elapsed days capped at the previous period's length. A short previous month caps both
  windows: 30 March against a 28-day February compares March 1–28 with February 1–28.
- Partial labels make the window explicit: `(As of <weekday>)` for a week and `(K / <days in the
  period>)` for a month or quarter. A complete period has no suffix.
- The item is suppressed when the current window has no elapsed days, when either window has no
  tracked days, or when the previous average is zero or not finite. It never invents a percentage
  from nothing. Yearly has no comparison.

Average, by contrast, divides total hours by tracked days (not elapsed days), so it reconciles with
the visible total.

### Renderable activity gates rendering, decoration, bulk refresh and backfill

The old unconditional `No tracked time.` block is replaced by one shared predicate. A period has
renderable activity when it has tracked hours, or when activity data is present and a focus-sessions
or tasks-done section that the period enables has a positive count.

- Tracked hours: render normally.
- Zero hours with renderable activity: render `Total: 0.00 h` (and `Tracked days: 0 / N` where
  enabled) plus the positive details. Zero-valued details, average, change and every table are
  omitted.
- Nothing renderable: write nothing. Empty notes, notes without markers and old `No tracked time.`
  blocks stay byte-identical, the operation reports a skip, and a warning Notice says the period
  has no tracked hours or enabled details and that the note was left unchanged (refresh) or nothing
  was added (create). Bulk refresh counts these notes as skipped, not failed. An old `No tracked
  time.` block is replaced normally once its period has renderable activity.
- Backfill applies the same predicate per period kind, because section settings are per period.
  With a period's focus and tasks sections off, that period stays hours-only.

Every new section (average, focus sessions, tasks done, change) defaults off with strict opt-in, so
installing the update rewrites no note until a person enables one.

## Consequences

- Rendering stays a pure function of one synced document, so desktop and phone still show identical
  numbers.
- A phone with an older snapshot shows hours without activity lines instead of misleading zeroes.
- Upgrading does not churn notes: old `No tracked time.` blocks and notes with nothing to show are
  left alone, and the new sections are off until chosen.
- A period with no tracked hours and no enabled detail now leaves a note without a block. A person
  who relied on an empty block appearing needs an enabled detail section with something to show, or tracked hours.
- Tasks done is a lower bound: a deleted task leaves no record to count.
- The snapshot grows by one small object per activity day. Counts are not sliced by project, so a
  per-project activity view would need another decision.

## Alternatives considered

- **Add counters into each day's project object.** Rejected: it breaks the frozen `days` shape that
  every existing snapshot and render path relies on, and activity is not attributed to projects.
- **Treat a missing `activity` as zeroes.** Rejected: a synced old snapshot would print false
  zeroes and hide real work until a desktop rebuild.
- **Compare raw period totals.** Rejected: a partial month would always look worse than a full one,
  and months of different lengths would never compare fairly.
- **Keep writing `No tracked time.` for empty periods.** Rejected: it writes a meaningless block,
  rewrites notes after upgrade, and backfill would create notes with nothing in them.
- **Count finished branches instead of task records.** Rejected: it hides completed sub-tasks and
  needs tree rules the backup does not guarantee. The raw-record rule is simpler and was validated
  against a real backup.
