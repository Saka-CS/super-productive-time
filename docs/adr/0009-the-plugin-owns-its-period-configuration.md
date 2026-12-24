# 0009 — The plugin owns its period configuration

Status: accepted
Date: 2026-12-19
Supersedes: ADR-0001

## Context

ADR-0001 made Calendar Plus the single source of truth for period folders, filename formats,
templates and enabled flags, and let its changes to Obsidian's shared moment locale decide the
week convention, the weekend and the digits of period keys. That avoided a second copy of the
configuration, but made the plugin unusable without another plugin that has no public API: its
settings object and its side effects on the shared moment were a standing integration risk.

## Decision

The plugin depends on no other plugin. Everything it needs to recognise and write periodic notes
lives in its own settings.

- Each of the five periods has an on/off switch, a folder and a filename format. A period is
  usable only when it is on and its folder is set; an empty folder never means the whole vault.
  A Daily format must also name a full date (year, month and day). Its folder part may hold some
  of it, as in `YYYY/MM/DD`: like Obsidian's core Daily notes, the plugin then reads the date from
  the note's path below the Daily folder. A filename that is a full date is enough on its own,
  whatever folder it is in. The other periods are read from the filename only (#96), so their
  filename must name its own period. A format whose filename can read back as another period, such
  as `YYYY-[W]ww`, `gggg/[W]ww` or `YYYY/MM`, counts as not set up (#92).
  A fresh install has the standard formats filled in, every folder empty, and only daily and
  weekly switched on, so nothing is written until a folder is chosen.
- A note is named from the first day of its period, folders included, in the plugin's own work week
  (#91). A format such as `gggg-MM-[W]ww` or `YYYY/MM/gggg-[W]ww` writes a period's days
  differently, and this gives every period one name. `YYYY/gggg-[W]ww` therefore puts a week
  spanning New Year in the old year's folder. A weekly title that also has a month or day is read
  by its week number and week year. It must fit the whole format, but its month and day need not
  belong to that week: `2026-09-W40` and `2026-10-W40` are both week 40.
  This follows the stable Periodic Notes plugin (0.0.17), and Calendar and Calendar Plus also name
  a week from its first day, so these tools choose the same note.
- A period's existing notes are found before one is created (#91). Backfill and refresh for today
  list the period's folder and use every note recognised as that period's, whatever it is called
  and in whichever subfolder it sits. This replaces the #96 rule that backfill checks only the path
  the format gives, which wrote a second note beside a renamed or moved one. Refresh updates all of
  a period's notes. Backfill skips the period when any of them has a complete hours block, or when
  one cannot be read, because it may have such a block. Otherwise it uses the note at the path its
  note name gives, or else the first by path. It creates a note only when the period has none.
  Notes are never merged, renamed or deleted. The settings tab and the note preview show the note
  name without searching the vault.
- A note belongs to the one period recognition gives it, whether or not it exists yet (#91). With
  Daily and Monthly both `YYYY-MM-DD` in one folder, October's note name `2026-10-01` is read as a
  daily note. Backfill then plans no note for that month, and no row for a period left with none.
- A folder that cannot be listed fails the whole backfill plan, because notes missing from the list
  would be created again. Both refreshes only update notes, so they pass over that folder and
  refresh the rest.
- There is one series per period. Calendar Plus's second daily series is not carried over.
- The first day of the week is a setting with the seven weekdays as choices, Monday by default.
  Week 1 of a year is the week containing 1 January. A weekly format that uses ISO week tokens
  (`GGGG`, `WW`, `W`, `E`) ignores that convention, so it counts as not set up and the
  warning gives `gggg-[W]ww` instead. The plugin applies this to its own moment locale, so another
  plugin changing Obsidian's shared locale cannot shift it. The one exception: moment's
  `defineLocale` makes the new locale the shared one as a side effect, and no public moment API
  avoids that. So the first time a private locale is defined, the plugin notes the shared locale,
  defines its own, and switches the shared locale straight back, all in one synchronous call.
  Apart from that the plugin never reads or changes the shared locale.
- The weekend is a setting, Saturday and Sunday by default.
- Period keys use the digits of Obsidian's display language. Day keys and month keys stay in
  Western digits (ADR-0006).
- Templates are dropped. A note created by backfill contains only the hours block.

## Consequences

- The plugin works on its own, and needs no startup dependency check.
- Someone who also creates notes with Calendar Plus, Periodic Notes or the core Daily notes
  plugin keeps the folders, formats and week start in two places, and a change in one is not seen
  by the other. A one-time import button (#48) softens this: on request it copies the values
  another tool has saved, once, after showing each change. It never makes that tool a
  requirement, and nothing but the import reads its settings.
- Notes created by backfill do not match notes created from a template elsewhere.

## Alternatives considered

- **Keep reading Calendar Plus (ADR-0001).** Rejected: an undocumented dependency on another
  plugin's private settings and its global side effects.
- **Read Obsidian's core Daily notes settings.** Rejected: it only covers daily notes and is
  still another plugin's configuration.
- **Live import from whichever periodic-notes plugin is installed.** Rejected: that is the same
  dependency again, spread over several plugins.
- **Follow the Periodic Notes 1.0 beta for note names.** Rejected: it names a new note from today,
  so one week can get two notes, and it reads `2026-09-W40` as the week of 31 August, not week 40.
- **Keep per-period templates.** Rejected: backfill would fill the vault with copies of empty
  template boilerplate.
