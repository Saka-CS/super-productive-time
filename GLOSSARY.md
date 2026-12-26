# Glossary

The vocabulary this project uses. One meaning per term; if a word is not here, don't assume it.

## Time

**Tracked hours** — Time recorded against work, attributed to a single calendar day. Never
"worked hours", "logged time" or "spent time".

**Tracked day** — A day with at least one non-zero tracked-hours entry. "Tracked days" counts
tracked days, not calendar days. Never "days worked".

**Elapsed day** — A calendar day of a period that is not in the future: the period's start through
today while the period is in progress, every day once its last day has arrived, and none before it
starts. Elapsed days are the denominator of tracked days and of period comparisons.

**Matching window** — The days a period and the previous period are compared over: a completed
period against the full previous period, a partial one over its first K elapsed days against the
previous period's first K days, K capped at the previous period's length. Never "comparison
window".

**Focus session** — One completed focus-timer session, counted on the day it belongs to. Only the
number of sessions matters, not their length.

**Task done** — A completed task record, counted once on the local day it was completed. It is a
record, not an event: a task completed, reopened and completed again is still one task done, a
task marked won't-do is not one, and a parent and its sub-tasks are each one if each was
completed. Deleted tasks are gone, so tasks done is a lower bound.

**Task created** — A task record, counted once on the local day it was created, including won't-do
tasks and sub-tasks. Deleted tasks are gone, so tasks created is a lower bound, like tasks done.

**Activity day** — A day with tracked hours, at least one focus session, or at least one task done.

**Leaf task** — A work item with no sub-items. Only leaves are counted, because a parent's
recorded time is the sum of its children's; counting both would count the same hours twice.

**Project** — The stream of work a leaf task belongs to. Every counted hour is attributed to
exactly one project; work with no explicit project belongs to the inbox project.

## Periods

**Period** — One of the five spans a periodic note can represent: daily, weekly, monthly,
quarterly, yearly. Use "period", not "periodicity" or "interval".

**Periodic note** — A note that represents exactly one period. A note is a periodic note only if it
lives in that period's configured folder *and* its title parses as that period's key. A daily note's
key may instead be spread over its date folders and title.

**Date folder** — A folder below the Daily folder that the filename format names from the date, such
as `2025` and `03` in `2025/03/04`. Only daily notes are read from their date folders. A daily note
whose title is a full date is recognised wherever it sits below the Daily folder.

**Full date** — A name that fixes one calendar day on its own: `2025-03-04` or `2025/03/04`, but not
`03-04` or `04`. A Daily filename format must name a full date.

**Mismatching format** — A Weekly, Monthly, Quarterly or Yearly filename format whose title does not
always name the note's own period: it can name another period, or none. `YYYY-[W]ww` is one:
`2024-W01` names the week of 1 January 2024 and the week of 30 December 2024. So is any Weekly
format with ISO week tokens, because they ignore the work week. A period with a mismatching format
does not count as set up.

**Period key** — The name that identifies a period: `2026-12-13`, `2026-W51`, `2026-12`,
`2026-Q4`, `2026`. A key is unambiguous only together with its period. It is written in the
digits of the app's display language, so in Arabic the weekly key is `٢٠٢٦-W٥١`.

**Note name** — The one name the plugin writes for a period, folders included: its filename format
written on the period's first day. With `gggg-MM-[W]ww` and weeks starting on Monday, week 40 of
2026 is `2026-09-W40`. A period can have other recognised names: `2026-10-W40` is read as the same
week, because the week number decides.

**Day key** — The name that identifies one calendar day, `2026-12-13`, always written in Western
digits whatever the app's display language. Unlike a period key, it is never shown as a note title.

**Month key** — The name that groups a yearly note's days by month, `2026-12`, written in Western
digits by the same rule and the same helper as a day key. It looks like a monthly period key but is
never a note title; in Arabic the monthly note is still `٢٠٢٦-١٢`.

**Work week** — The seven-day span a weekly period covers. It starts on the person's chosen first
day of the week, and week 1 of a year is the week containing 1 January. Both come from that one
convention rather than being chosen per note.

**Weekend** — The weekdays the person marks as weekend days, whichever they are; Saturday and
Sunday unless they choose otherwise.

## Rendered output

**Hours block** — The region of a periodic note holding that period's tracked hours. It is
delimited by markers so it can be rewritten in place without touching the note around it.

**Readable backup** — A Super Productivity backup the hours snapshot can be built from: a JSON file
that holds Super Productivity's tasks, even if there are none yet. A damaged file, or JSON from
something else, is not one. A backups folder is usable only if it holds at least one.

**Hours snapshot** — A derived, compact record of tracked hours per day and per project, plus
focus sessions, tasks done and tasks created per day, rendered into periodic notes. It is the only
thing rendering reads. It lives in the plugin folder, so devices that sync the plugin folder share
it and devices with different config folders do not.

**Plugin folder** — The folder the running plugin was loaded from, inside the device's config
folder (`.obsidian/plugins/super-productive-time/` by default). It holds the hours snapshot; it is
not part of the vault's notes.

**Plugin-folder sync** — A sync method carrying the plugin folder to another device. It is how a
phone gets the hours snapshot, and most methods need it turned on per device.

**Operation** — One thing the plugin does from start to finish, such as a refresh, a backfill plan, a
backfill write or a note preview. It uses the settings and the time it started with, and one hours
snapshot throughout. A setting changed meanwhile applies to the next operation.

**Period total** — The sum of tracked hours inside one period.

**Weekend share** — The fraction of a period total tracked on weekend days. Never just "weekend",
which names the days themselves.

**Project share** — One project's fraction of a period total.

**Weekday table** — A period's tracked hours totalled per weekday, in work-week order. Totals, never
averages per occurrence of the weekday. Never "by weekday".

**Share change** — A project's displayed project share minus its share in the previous period's
matching window, stated in percentage points. Never "share shift", "mix delta" or "drift".

**Renderable activity** — What a period has to show: tracked hours, or a positive focus-session or
tasks-done count, that at least one section turned on for that period would show. Tracked hours that
no section would show are not renderable activity. A period without renderable activity gets no hours
block.

**Section** — One part of an hours block that is turned on or off per period: a stat line (such as
Total or Focus), a table (such as Project table or Weekday table), or a column added to a table.
Each period offers only the sections it can have. Never "detail".

**Add-on** — A section that only adds to another shown section and cannot appear without it:
Tasks created adds to Tasks done, Share change adds to Project table.

**Sample line** — What a section adds to a note, shown under its name in the settings, taken from
the example.

**Note preview** — The hours block a period's note would get under the current settings, shown
before anything is written, or why it would get none. It shows one of three views: last, so far or
example.

**Last** — The most recent completed period, from the hours snapshot.

**So far** — The period in progress, from the hours snapshot, through today.

**Example** — A made-up, complete period that ships with the plugin and is the same for everyone.
It needs no hours snapshot, so it can show every section.

**Part** — Where one section sits in a rendered hours block: its stat, its table, or its column.

**Glow** — The brief highlight on a part, and on the grid cell that caused it, when a section is
turned on. It appears at once, holds, then fades.

**Strike-out** — The red line through a part when its section is turned off. It appears at once,
then the part fades away.

**Lasting mark** — The quiet tint that stays on the most recently changed part until the next
change.

**Example fallback** — Switching a note preview to the example on its own because the chosen view
has no data for the section just changed, with a warning saying so.

## Setup

**Import** — A one-time copy of period settings, week start and weekend days from an import
source into this plugin's settings, made when the person asks and confirms. Nothing stays linked
afterwards. Never "sync" or "migration".

**Import source** — Another tool whose saved settings can be imported: Calendar Plus, Calendar,
Periodic Notes or Daily notes. It is never required.

**Setup health** — Whether the plugin can do its job: backups found, an hours snapshot built, and
at least one period turned on with a folder. It lists each problem with an action that fixes it.
Never "status" or "health card".

**Problem** — One thing setup health finds wrong, such as no backups or a period turned on without
a folder, paired with the one action that fixes it. Never "error" or "issue".

**Period row** — A period's own line in the settings: whether it is turned on, its folder and its
filename format.

**Sections grid** — The settings table with sections as rows and the periods that are turned on
as columns; a box at each crossing turns that section on for that period.
