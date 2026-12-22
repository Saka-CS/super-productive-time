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
lives in that period's configured folder *and* its title parses as that period's key.

**Period key** — The name that identifies a period: `2026-12-13`, `2026-W51`, `2026-12`,
`2026-Q4`, `2026`. A key is unambiguous only together with its period. It is written in the
digits of the app's display language, so in Arabic the weekly key is `٢٠٢٦-W٥١`.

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

**Hours snapshot** — A derived, compact record of tracked hours per day and per project, plus
focus sessions, tasks done and tasks created per day, rendered into periodic notes. It is the only
thing rendering reads. It lives in the plugin folder, so devices that sync the plugin folder share
it and devices with different config folders do not.

**Plugin folder** — The folder the running plugin was loaded from, inside the device's config
folder (`.obsidian/plugins/super-productive-time/` by default). It holds the hours snapshot; it is
not part of the vault's notes.

**Plugin-folder sync** — A sync method carrying the plugin folder to another device. It is how a
phone gets the hours snapshot, and most methods need it turned on per device.

**Period total** — The sum of tracked hours inside one period.

**Weekend share** — The fraction of a period total tracked on weekend days.

**Project share** — One project's fraction of a period total.

**Weekday table** — A period's tracked hours totalled per weekday, in work-week order. Totals, never
averages per occurrence of the weekday. Never "by weekday".

**Share change** — A project's displayed project share minus its share in the previous period's
matching window, stated in percentage points. Never "share shift", "mix delta" or "drift".

**Renderable activity** — What a period has to show: tracked hours, or a positive focus-session or
tasks-done count for a detail that period displays. A period without renderable activity gets no
hours block.

**Note preview** — The hours block a period's note would get under the current settings, shown
before anything is written. It shows one of three views: last, so far or example.

**Last** — The most recent completed period, from the hours snapshot.

**So far** — The period in progress, from the hours snapshot, through today.

**Example** — A made-up, complete period that ships with the plugin and is the same for everyone.
It needs no hours snapshot, so it can show every section.

## Setup

**Setup health** — Whether the plugin can do its job: backups found, an hours snapshot built, and
at least one period turned on with a folder. It lists each problem with an action that fixes it.
Never "status" or "health card".
