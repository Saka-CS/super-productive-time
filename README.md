# Super Productive Time

An Obsidian community plugin that writes the hours you tracked in Super Productivity
into your periodic notes — daily, weekly, monthly, quarterly and yearly — and can
rewrite that block later without touching the rest of the note.

## What it does, and how the two apps split the work

Super Productivity tracks time. Obsidian is where the thinking happens. This plugin
is the bridge between them, and it keeps the two sides strictly apart:

| Super Productivity | Obsidian |
| --- | --- |
| Records hours per task, per day, per project | Holds the periodic notes a person actually reads |
| Writes an automatic backup every few minutes | Syncs the vault, and the derived hours snapshot in the plugin folder if plugin-folder sync is on |
| Is never modified by this plugin | Is only ever changed inside the hours block, or by creating a periodic note during a backfill |

The plugin does not talk to Super Productivity while it runs. On desktop it reads the
newest backup in the backups folder, derives a small **hours snapshot** and writes it
as `snapshot.json` in the plugin's own folder, usually
`.obsidian/plugins/super-productive-time/snapshot.json`. It is plugin data, not a note: it never appears in the
file explorer or search. Every rendering — desktop or phone — reads only that snapshot.
On a phone the snapshot is whatever sync delivered into the plugin folder; see
[Sync](#sync).

The plugin depends on no other plugin. Each period's on/off switch, folder and filename
format live in this plugin's own settings and are read live on every operation. It
ships one self-contained `main.js`,
generated from the modules in `src/` by `npm run build`, because Obsidian's plugin
loader does not resolve relative `require()` calls, and a hand-written `styles.css`
for its settings tab.

## Installation

1. Copy the whole `super-productive-time/` folder into your vault's plugin folder:

   ```
   <your vault>/.obsidian/plugins/super-productive-time/
   ```

   The folder must contain `manifest.json`, `main.js` and `styles.css` — that is the
   entire installed plugin. `main.js` is already built and self-contained; the source
   lives in `src/` at the repository root and is not copied into the vault.
   There is nothing to compile before installing.

2. In Obsidian, open **Settings → Community plugins** (turn off Restricted mode if it
   is on) and enable **Super Productive Time**.

3. Open the plugin's settings once to check setup health, described below.

Installing the plugin changes no files. Nothing is written until you create a periodic
note, refresh one, or run a backfill.

## First-run configuration

1. Open **Settings → Super Productive Time → Notes**. A fresh install has the
   standard filename formats filled in (`YYYY-MM-DD`, `gggg-[W]ww`, `YYYY-MM`,
   `YYYY-[Q]Q`, `YYYY`), every folder empty, and only daily and weekly switched on, so
   nothing is written until you choose where notes live. Under **Where notes live**, for
   each period you use:
   - switch its row on (the folder and format boxes appear),
   - type the folder that period's notes live in into the first box, or pick it from the
     list of your vault's folders that opens under it,
   - check the filename format in the second box, the moment.js format of the note titles.

   The row's line then names today's note, or warns while the folder is missing.

   A change takes effect on the next operation, with no reload.

   If you already set up Calendar Plus, Periodic Notes, Calendar or the core Daily notes
   plugin, **Import settings from** at the top of the card has a button for each (see
   [Import](#import)).
2. On the **General** page, under **Weeks**, set **First day of the week** (Monday by default). Weekly note
   titles, the days a weekly note covers and the weekday table's order all follow it.
3. Check setup health at the top of **General**: its Notes line has a chip per period
   reading Set up, No folder, Off or Check format, and each problem names what is missing
   with a button that fixes it, e.g. `Daily notes are on but have no folder, so none is
   written.` with **Set folder**.
4. Optionally point this plugin at a specific Super Productivity backups directory in
   **Backups directory**, or press **Detect** and let it find one. Leaving the field
   empty means "detect automatically".
5. The snapshot lives in the plugin's own folder, usually
   `.obsidian/plugins/super-productive-time/snapshot.json`. It has no setting and is created when
   the plugin loads on desktop; a render or backfill rebuilds it from the newest backup.
6. To render on a phone, turn on plugin-folder sync for every device; see [Sync](#sync).

A period is used only when it is switched on and both its folder and filename format
are set; otherwise it is skipped and reported as not set up. An empty folder never
means the whole vault: a decorator must never claim unrelated notes.

## Creating notes with another plugin

The plugin does not care which tool creates a periodic note — Calendar Plus, Periodic
Notes, the core Daily notes plugin, or you by hand. A new note is decorated when it
lands in a configured folder with a title that matches that period's format. It reads
no other plugin's settings on its own, so if you create notes with another plugin, keep the
folders, filename formats and week start in step with that plugin by hand, or
[import](#import) them again: a change in one is not seen by the other.

## Import

**Import settings from**, at the top of **Where notes live** on the **Notes** page, copies
the settings another tool has saved in this vault. The row shows only while there is a
source, with one button per source. A button opens a dialog listing each change as
current → new; **Import** copies the values once and **Cancel** changes nothing. Nothing
stays linked afterwards, the other tool's settings are never changed, and there is no undo.

| Source | What is imported |
| --- | --- |
| Calendar Plus | The switch, folder and filename format of every period that is on there, the week start and the weekend days. |
| Periodic Notes | The switch, folder and filename format of every period that is on there. |
| Daily notes (core) | The daily folder and filename format; Daily is switched on. |
| Calendar | The week start, and the weekly folder and filename format; Weekly is switched on if its week-number switch is on or a weekly folder or format is filled in there. |

A source is offered once it has saved something to import, even while it is disabled.
Calendar Plus saves its settings as soon as it has run once, so an import from it can set
the weekend to its default, Saturday and Sunday, even if you never chose one. A week start
of "locale default" leaves the week start here as it is. An empty format imports that
tool's default. When a source keeps notes in the vault root, the folder here is left as it
is. Each source is imported on its own, compared with your settings as they are then.
Templates and Calendar Plus's second daily series are not imported, and the Periodic Notes
1.0 beta ("calendar sets") is not a source.

## Commands

All commands appear in the command palette under their names below. None of them
creates a note except the backfill, which asks first.

### Refresh tracked hours (this note)

Refreshes the hours block in the note you are looking at. If the note is not a
periodic note, or contains duplicate or incomplete markers, a Notice names the
specific cause, tells you what to change, and confirms that nothing was written. When
the filename identifies one period kind, the Notice names that period's setting — for
example a missing Daily folder, or a period switched off, in this plugin's settings.
When the filename matches several period kinds or none, it gives the generic "turn on
the periods you use and set their folders" guidance instead of guessing. If the note changes while the refresh is running, the write is refused
rather than overwriting the newer content. Does not create notes.

### Refresh tracked hours (all periods for today)

Refreshes the existing daily, weekly, monthly, quarterly and yearly notes that contain
today. Periods without a note for today are silently left alone — this command creates
nothing. Reports how many notes were refreshed and how old the snapshot is, e.g.
`Super Productive Time: refreshed 5 periodic notes for today (snapshot just now).`
If no period is set up, the summary says how to fix it, e.g. `Super Productive Time:
no periodic notes are set up. Turn on the periods you use and set their folders and
filename formats in Super Productive Time settings; nothing was written.`

### Refresh all periodic notes

Refreshes every recognized periodic note under the configured periodic-note folders. It never
creates a note and does not report missing ones; it repairs what exists. Notes with
ambiguous or malformed markers are counted as not refreshed and left untouched.
Reports the count and the snapshot age. If some notes fail, the summary keeps their
names and tells you where to find the cause, e.g. `Super Productive Time: refreshed 3
periodic notes (snapshot 2 hours old); 1 note could not be refreshed: 2026-W51. Refresh
those notes individually for details.`

### Backfill tracked hours

Opens a warning-first dialog that advises backing up your vault first and lists
every period that has tracked hours, with a checkbox, the number of notes it would
create and the number it would modify. Notes it creates contain only the hours
block. The summary states the totals before anything happens, e.g. `Creates 11 notes, modifies 3
notes`. A period that cannot be decorated appears disabled with its cause, its fix and
`Nothing will be written.` Nothing is written until you confirm, and the dialog can
write a subset of the periods. See [Backfill](#backfill) below. This is the only
command that creates notes and folders.

## Settings

The settings tab has three pages, picked with the tabs at its top: **General**,
**Notes** and **Display**. Settings always opens on General.

### General

- **Setup health** — whether the plugin can do its job, read-only and drawn first. A
  headline (`Everything is set up`, `1 thing needs attention`, `Nothing is being
  written`) with the snapshot's age (`Snapshot built 12 minutes ago`) and a Rebuild
  snapshot button on desktop; then the **Backups** line (the directory in use and
  whether it was set manually or detected), the **Snapshot** line (`<N> tracked days ·
  <M> activity days`, activity days being days with tracked hours, focus sessions or
  tasks done; a snapshot without activity data falls back to the tracked-day count) and
  the **Notes** line, one chip per period (Set up, No folder, Off, Check format) that
  opens that period's control on Notes. Each problem follows with the button that fixes
  it: **Detect**, **Rebuild**, **Set folder**, **Set format** or **Turn one on**. The
  General tab shows the number of problems.

**Backups**

- **Backups directory** — the Super Productivity backups folder. Leave it empty to
  detect automatically on desktop. A manually set path wins over detection.
- **Detect** — scans Super Productivity's known locations (Flatpak, XDG config, snap,
  Windows roaming and MSIX, macOS Application Support), validates each candidate by
  the JSON backups it contains, and fills the field with the one holding the newest
  backup, by file time. Desktop only.

**Weeks**

- **First day of the week** — any of the seven weekdays, **Monday** by default. Week 1
  of a year is always the week containing 1 January. Weekly note titles (`gggg`,
  `ww`), the seven days a weekly note covers, the monthly week rows and the
  weekday table's order all follow it.
- **Weekend** — the days counted as the weekend for the weekend share, **Saturday and
  Sunday** by default. Pick them on the week strip under the description: seven days in
  the order of your week, weekend days filled, neighbouring weekend days joined into one
  block. Click or tap a day to switch it in or out. By keyboard the strip is one Tab
  stop: the arrow keys and Home/End move between days and Space or Enter switches the
  focused day. Any set of days is allowed; with none, or all seven, notes show no
  weekend share, and a note under the strip says so.

### Notes

**Where notes live** has one row per period: its switch and, while it is on, a folder
box and a filename format box (see [First-run configuration](#first-run-configuration)).
The row's line says `Off`, asks for a folder, or names today's note.

**What each note shows** is a grid with the sections as rows and the periods that are
on as columns. A dot means that kind of note cannot carry the section. **Tasks created**
sits under **Tasks done** and **Share change** under **Project table**: each only adds to
the section above it, so its box appears once that section is on. Under each section a
grey sample shows what it adds to a note, rendered from a made-up example period with
your decimals and share column. The sections and their defaults:

| Period | Total | Tracked days | Average | Weekend share | Focus | Tasks done | Tasks created | Compared with last period | Project table | Share change | Week table | Month table | Weekday table |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Daily notes | on | — | — | — | off | off | off | — | on | — | — | — | — |
| Weekly notes | on | on | off | off | off | off | off | off | on | off | — | — | — |
| Monthly notes | on | on | off | off | off | off | off | off | on | off | on | — | off |
| Quarterly notes | on | on | off | off | off | off | off | off | on | off | — | on | off |
| Yearly notes | on | on | off | off | off | off | off | — | on | off | — | on | off |

`on` and `off` are the defaults; `—` means the period cannot carry that section.
**Average**, **Weekend share**, **Focus**, **Tasks done**, **Tasks created**, **Compared with last
period**, **Share change** and **Weekday table** are opt-in: they are off for every period
until switched on here.

Sections a period cannot carry are not offered, and the renderer refuses them even if
a hand-edited settings file asks for them. Switching a period off only stops this
plugin decorating that period; it never deletes a block already written.

### Display

**Hours block**

- **Heading text** — the heading written above the block. Empty omits the heading.
- **Heading level** — 1 to 6.
- **Insertion point** — **After frontmatter** (default) or **End of note**. Only affects
  where a *new* block is inserted; a block that already exists is rewritten where it is.

**Numbers**

- **Decimal places** — 0, 1 or 2. Hours are shown as `3.50 h`.
- **Show share column** — adds a whole-percentage column to the per-project table.
- **Show zero-value rows** — includes weeks, months and weekdays with no tracked hours
  in the monthly, quarterly and yearly breakdowns.

## Period shapes

The defaults reproduce these shapes, in this order:

- **Daily** — total, then the per-project table. Tracked days, average and change are
  meaningless for a single day, so they are not offered at all.
- **Weekly** — total and tracked days, then the per-project table.
- **Monthly** — total and tracked days, the per-project table, then the month split by
  work week. Week rows are clipped to the month and labelled by date range
  (`Dec 1–5`), not by week number.
- **Quarterly** and **yearly** — total and tracked days, the per-project table, then a
  short-month table that omits months without tracked hours unless zero-value rows are
  enabled.
- **Weekday table** (opt-in, monthly, quarterly and yearly) — after the week or month
  table, each weekday's total tracked hours in the period, with a share column when
  shares are shown. Rows start on the **First day of the week** and use the display
  language's short weekday names. Values are totals, not averages, so a month with five Fridays weighs
  Friday more. Left out of periods with no tracked hours.

Hours come from leaf tasks only (a parent's recorded time is the sum of its children),
are attributed to their project, and work with no project falls back to `Inbox`.
Project titles have pipes and newlines escaped so a title can never break a table.
Shares are whole percentages of the period total; project rows are ordered by hours
descending.

The week convention — which day a week starts on, and which week is number one — is
this plugin's own: the **First day of the week** setting, with week 1 being the week
containing 1 January. The plugin keeps these in its own date settings, so another
plugin that changes Obsidian's shared date settings cannot shift these weeks. It leaves
the shared settings as they were: the only time it touches them is the instant it first
sets up its own, when moment briefly switches the shared settings and the plugin switches
them straight back in the same step. Period keys (note titles)
use the digits of Obsidian's display language, so under Arabic a weekly note is
`٢٠٢٦-W٥١`; the day keys in the hours snapshot always use Western digits.

### Stat lines

The stats sit on at most two adjacent bold lines above the tables, each item bold and
separated by ` - ` (space, hyphen, space):

- weekly and longer: a primary line `Total`, `Tracked days`, `Average`, `Weekend`, and a secondary
  line `Focus`, `Tasks done`, `vs <previous period>`;
- daily: everything enabled on one line, e.g.
  `**Total: 2.50 h** - **Focus: 4 sessions** - **Tasks done: 3**`.

Only enabled items appear, and a line with no items is not written. With every section
on, a partial week reads:

```
**Total: 8.00 h** - **Tracked days: 3 / 2** - **Average: 2.67 h** - **Weekend: 2.00 h (25%)**
**Focus: 3 sessions** - **Tasks done: 2** - **vs last week: +1.50 h/day (+150%) (As of Monday)**
```

- **Total** — tracked hours in the period, with the configured decimal places.
- **Tracked days** — `tracked / elapsed`: days with tracked hours anywhere in the
  period, over elapsed days (the period's start through today while it is in progress,
  its full length from its last day on, zero before it starts). Hours dated in the
  future can make the first number larger than the second.
- **Average** — total hours divided by tracked days, so `Average × tracked days`
  matches the total. It is omitted when there are no tracked days.
- **Weekend share** — `Weekend: <hours> h (<share>%)`: tracked hours on weekend days and their
  whole-percent share of the total, rounded like project shares. The weekend is the
  **Weekend** setting (Saturday and Sunday by default). The line is omitted when the
  total is zero, or when the weekend has no days or all seven.
- **Focus** — completed focus sessions in the period, `1 session` or `N sessions`.
- **Tasks done** — completed task records in the period. Each record counts once on the
  local day it was completed, parents and sub-tasks alike; a task stored both in the
  active list and in an archive counts once, and won't-do tasks do not count. Deleted
  tasks are gone from the backup, so this is a lower bound.
- **Tasks created** — with its section on, a shown Tasks done line gains the task
  records created in the period, e.g. `**Tasks done: 31 (42 created)**`. Each record
  counts once on the local day it was created, won't-do tasks and sub-tasks included;
  like tasks done it is a lower bound. It is only ever a footnote: it is left out when
  the count is zero or the Tasks done line is not shown, and created tasks alone never
  give a period an hours block.
- A zero focus or tasks-done count is omitted rather than printed as `0`, and both are
  omitted whenever the snapshot predates activity data (see
  [The hours snapshot](#the-hours-snapshot)).

### Compared with last period

**Compared with last period** is offered for weekly, monthly and quarterly notes, never daily or yearly.
It compares average tracked hours per elapsed day with the period before:

- A completed period (today is on or after its last day) is compared in full with the
  full previous period.
- A partial period compares its first K days with the previous period's first K days,
  where K is its elapsed days capped at the previous period's length.
- The delta is shown in `h/day` with the configured decimals and a `+` or ASCII `-`
  sign, followed by the whole-number percentage of the previous average. Both round
  half away from zero, zero is always shown as `+`, and a delta that rounds to zero
  shows `+0%`, so the two signs never disagree (no `+0.00 h/day (-1%)`).
- Labels are `vs last week`, `vs <short month>` (e.g. `vs Nov`) and `vs Q<n>`. A
  partial week adds `(As of <weekday>)`; a partial month or quarter adds
  `(K / <days in the period>)`. On 30 March, against a 28-day February, March 1–28 is
  compared with February 1–28 and labelled `(28 / 31)`. A completed period has no
  suffix, e.g. `**vs Oct: -0.03 h/day (-17%)**`.
- The item is hidden when the period has not started, when either window has no
  tracked days, or when the previous average is zero.

### Share change vs the previous period

**Share change** is offered for weekly, monthly, quarterly and yearly notes. It adds a
**Δ share** column to the per-project table with each project's change in share
against the previous period, in percentage points:

```
| Project | Hours | Share | Δ share |
| :--- | ---: | ---: | ---: |
| Writing | 4.00 h | 50% | new |
| Draw A Box | 2.00 h | 25% | −50 pp |
| Inbox | 2.00 h | 25% | ±0 pp |
```

- Each value is the project's whole-percent share as shown in the **Share** column
  minus its whole-percent share in the previous period's matching window, shown as
  `+N pp`, `−N pp` or `±0 pp`, so it is always the difference of the share you see
  and the previous one. A project with no hours in the previous window shows `new`.
  Projects that dropped to zero get no row.
- The previous window is the one **Compared with last period** uses: the full previous period for a
  completed period, and for a partial one the previous period's first K days, K being
  the elapsed days capped at the previous period's length. On 30 March, against a
  28-day February, the shares shown for March to date are compared with February
  1–28. Yearly notes are included, compared with the previous year, even though Compared with
  last period is not offered there.
- The column is left out when **Share** is off, when the period has not started, when
  the previous window has no tracked hours, and in periods with no tracked hours.

### Periods with no tracked hours

A period with no tracked hours still gets a block when an enabled Focus or
Tasks done section has something to show: `Total: 0.00 h` (and `Tracked days: 0 / N`
where enabled) plus the positive details, with average, change and every table
omitted, e.g. `**Total: 0.00 h** - **Focus: 3 sessions**`.

When there is nothing to show at all, nothing is written. An empty note, a note without
markers and an old `No tracked time.` block from an earlier version all stay
byte-identical, and a warning says so:

- refresh: `Super Productive Time: 2026-12-10 has no tracked hours or enabled details;
  left the note unchanged.`
- new note: `Super Productive Time: 2026-12-10 has no tracked hours or enabled details;
  nothing was added.`

An old `No tracked time.` block is replaced normally as soon as its period has
something to show. Bulk refreshes count notes with nothing to show as skipped, not
failed, e.g. `Super Productive Time: refreshed 10 periodic notes (snapshot just now);
skipped 2 notes with no tracked hours or enabled details.`

## The hours snapshot

The snapshot is a separate `snapshot.json` in the folder the running plugin was loaded
from, so it follows each device's config folder: usually
`.obsidian/plugins/super-productive-time/snapshot.json`, or `.obsidian-mobile/plugins/...` on a device
that uses another config folder. It is never
stored in the plugin's `data.json`, so saving settings on a phone can never carry an old
snapshot back to the desktop.

It is pretty-printed JSON with a fixed key order and a trailing newline:

```json
{
  "generatedAt": "2026-12-15T04:30:00+03:00",
  "sourceBackup": "2026-12-15_042854.json",
  "days": {
    "2026-12-13": { "Draw A Box": 7200000 }
  },
  "activity": {
    "2026-12-13": { "focusSessions": 4, "tasksDone": 24, "tasksCreated": 9 },
    "2026-12-14": { "focusSessions": 2, "tasksDone": 0, "tasksCreated": 0 }
  }
}
```

- `days` maps each local day to tracked milliseconds per project title. Its shape is
  unchanged from earlier versions.
- `activity` maps each local day, ascending, to its focus-session, tasks-done and
  tasks-created counts, always all three in that order. A day appears when any count
  is positive; a day missing from `activity` had none.
- A snapshot written by an earlier version has no `activity`. It stays valid: activity
  is treated as unavailable, not zero, so Focus and Tasks done lines are omitted and a
  zero-hour period has nothing to show. The next desktop rebuild adds `activity`; the
  old file is never migrated in place.
- Only per-day counts enter the snapshot, never task records or session lengths.

## Backfill

The backfill writes history. It never does so silently:

- It opens a dialog that first advises backing up your vault (`Backfill creates and
  changes periodic notes in bulk. Back up your vault before you run it.`) and states
  the exact totals, e.g. `Creates 11 notes, modifies 3 notes`. The plan is read-only,
  so cancelling leaves the vault byte-identical.
- Each row is a period with a checkbox and its own counts. A note is planned for a
  period key with tracked hours, or with focus sessions or tasks done when that
  period's Focus or Tasks done section is enabled, because section settings
  are per period. With both sections off a period stays hours-only; switching on daily
  Focus, for instance, adds daily notes for focus-only days without adding
  weekly ones. Periods with nothing to show are not offered, and a note is never
  created for a key that has nothing to show by the time the backfill runs. A period
  that cannot be decorated appears disabled with the cause, its fix and the
  consequence, e.g. `Daily: no Daily folder is set. Set the Daily folder in Super
  Productive Time settings. Nothing will be written.`
- Notes it **creates** contain nothing but the hours block. No template is read or
  applied.
- Existing notes **without** a block are modified by inserting the block at the
  configured insertion point; their bytes outside the block are untouched.
- Notes **with** a block are skipped, so running the backfill twice is harmless. That
  includes a block that arrives, for example by sync, while the backfill runs.
- Notes with **ambiguous or malformed** markers are also skipped and counted, so
  the summary never claims a note it could not safely change.
- A note that exists but cannot be read is skipped rather than recreated, and a
  note that appears while the backfill runs is never overwritten.
- Afterwards a Notice reports created, modified and skipped counts and the snapshot
  age, e.g. `Super Productive Time: backfill created 6 notes, modified 2 notes,
  skipped 0 notes (snapshot just now).`

An empty or stopped backfill always says why and what to do next:

- Nothing to backfill: `Super Productive Time: there are no tracked hours or enabled activity to backfill.
  Track time in Super Productivity, or turn on Focus or Tasks done for a period
  that has them, then try again.`
- Nothing selected: `Super Productive Time: nothing was selected; no notes were
  written. Select at least one period and try again.`
- Snapshot lost between planning and writing: `Super Productive Time: no hours snapshot
  is available; nothing was written. Refresh on desktop, or turn on plugin-folder sync
  on this device and wait for sync, then try again.`
- Some notes failed: the result keeps the honest counts and adds `Run the backfill
  again to retry failed notes.`, e.g. `Super Productive Time: backfill created 6 notes,
  modified 2 notes, skipped 0 notes (snapshot just now); 1 note could not be written.
  Run the backfill again to retry failed notes.`

## On a phone

The plugin is enabled on mobile and behaves conservatively:

- It never reads Super Productivity backups there, because a phone cannot reach that
  folder. Rendering uses the snapshot that sync delivered into the plugin folder.
- A new periodic note with no snapshot has nothing to show, so nothing is added and
  the Notice says `Super Productive Time: 2026-12-14 has no tracked hours or enabled
  details; nothing was added.` With a synced snapshot it shows the numbers and the
  Notice says how old the snapshot is (`snapshot 2 days old`).
- Refreshing an existing block with no snapshot has nothing to show either, so the note
  stays byte-identical and the Notice says `Super Productive Time: 2026-12-14 has no
  tracked hours or enabled details; left the note unchanged.` A bulk refresh counts such
  notes as skipped, not failed.
- A note that already contains markers is never rewritten when it is created — this is
  what stops a stale phone from overwriting fresher numbers that arrived by sync.
- Setup health explains the recovery path: without a snapshot it says `There is no
  snapshot yet, so no note gets an hours block. It arrives through plugin-folder sync.`
  (see [Sync](#sync)), and its Backups line reads `Not used on this device · The snapshot
  arrives through plugin-folder sync`.
- **Detect** is hidden, since detection needs a filesystem.

## Sync

Desktop builds the snapshot; a phone only reads it. A phone therefore renders hours only
if your sync method carries the plugin folder (`<config folder>/plugins/super-productive-time/`)
to it. Without it, the phone reports that no snapshot is available instead of showing
wrong numbers. The setting depends on the sync method:

- **Obsidian Sync:** open **Settings → Sync → Vault configuration sync** and turn on
  **Installed community plugins** on *every* device, phone included. Sync settings are
  per device and this toggle is off by default. After the first sync, restart Obsidian
  on the phone (a force-quit may be needed) so the plugin picks it up.
- **Remotely Save:** the config folder (normally `.obsidian`) is skipped by default, so
  the snapshot never reaches the phone. Opt in on each device: in Remotely Save's
  settings, under **Advanced Settings**, turn on **Sync Config Dir (experimental)** and
  accept its second confirmation. It syncs the whole config folder, other plugins'
  settings included, and Remotely Save warns that Obsidian may need a restart after a
  sync.
- **iCloud, Syncthing, git and other folder-level tools:** they carry the whole vault
  folder, including the config folder, so the snapshot syncs by default. Excluding
  `.obsidian`, `.obsidian/plugins` or this plugin's folder (a `.gitignore` entry, a
  `.stignore` pattern) also excludes the snapshot.

Further points:

- **Devices with different config folders don't share a snapshot.** A device that uses
  another config folder (for example `.obsidian-mobile` for separate mobile settings)
  reads `snapshot.json` from its own plugin folder, so the desktop's snapshot never
  reaches it.
- **Uninstalling deletes the snapshot** together with the plugin folder. Updating the
  plugin keeps it. After a reinstall, the desktop rebuilds it on load; a phone has none
  until sync delivers a new one.

## Troubleshooting

Every diagnostic Notice starts with `Super Productive Time: ` and follows one
contract: say what happened, name the specific cause, say what happened to the vault
(`nothing was written`, `the note was left unchanged`, `nothing will be written` or
`no notes were changed`), and give one next step when you can act. A refusal never
changes the note.

### A note is not recognized as a periodic note

A note is a periodic note only when it sits in the folder this plugin's settings give
its period and its title parses as that period's filename format. When that check
fails, the plugin matches the note's basename against every period's configured
format. Exactly one matching period kind lets it name the setting to fix, and the
message opens with the cause; zero or several matching kinds fall back to guidance
that starts `this note isn't a periodic note`, rather than guessing. Setup
health, the Notes page's period rows and the backfill dialog use the same cause and
fix: e.g. a Notes row reads `Set a folder, or no note is written.` and setup health
`Daily notes are on but have no folder, so none is written.`

- **The period's folder is missing.** The triggering case reads `Super Productive Time:
  no Daily folder is set. Set the Daily folder in Super Productive Time settings;
  nothing was written.` The same wording names Weekly, Monthly, Quarterly or Yearly
  when the filename identifies that period.
- **The period is switched off.** `Super Productive Time: Daily is switched off. Turn
  Daily on in Super Productive Time settings; nothing was written.` This and the
  missing folder are reported whenever the filename identifies that period, wherever
  the note sits and whether or not other periods are working.
- **The note is outside every configured folder.** A recognizable daily note elsewhere
  gets `Super Productive Time: this Daily note isn't inside the Daily folder. Move it
  into the Daily folder or change the Daily folder in Super Productive Time settings;
  nothing was written.` When the period kind is unknown, the message reads `this note
  isn't a periodic note: it isn't inside a configured periodic-notes folder` and asks
  you to move the note or set its folder in Super Productive Time settings.
- **The title does not match the filename format.** Inside one period's folder the
  format is named: `Super Productive Time: this note's title doesn't match the Daily
  filename format (YYYY-MM-DD). Rename the note to match that format or change the
  format in Super Productive Time settings; nothing was written.` If several periods
  share the folder, the message stays generic.
- **No period is set up and the filename matches no period, or more than one.** The
  generic fallback reads `Super Productive Time: this note isn't a periodic note
  because no periodic notes are set up. Turn on the periods you use and set their
  folders and filename formats in Super Productive Time settings; nothing was
  written.`
- **No filename format is set.** A backfill row names the missing format: `Monthly:
  no Monthly filename format is set. Set a filename format for Monthly in Super
  Productive Time settings. Nothing will be written.`
- **The note is not Markdown.** `Super Productive Time: this note isn't a periodic
  note because it isn't a Markdown (.md) file. Open a Markdown note and try again;
  nothing was written.`

### The hours markers need repair

The markers are a strict contract, so a malformed note is refused with its line number
and a repair instruction. Every case leaves the note byte-identical.

- **More than one start or end marker.** `Super Productive Time: the hours markers are
  ambiguous: more than one start marker was found (line 15). Leave one start marker and
  one end marker, then try again; nothing was written.` No duplicate is deleted for you.
- **A start marker without an end marker.** `Super Productive Time: the hours markers
  are incomplete: the start marker on line 3 has no end marker. Add an end marker after
  it, then try again; nothing was written.`
- **An end marker without a start marker.** `Super Productive Time: the hours markers
  are incomplete: the end marker on line 3 has no start marker. Add a start marker
  before it, then try again; nothing was written.`
- **The markers are reversed.** `Super Productive Time: the hours markers are out of
  order: the end marker on line 3 comes before the start marker on line 7. Put the
  start marker before the end marker, then try again; nothing was written.`
- **YAML frontmatter is unclosed.** `Super Productive Time: the YAML frontmatter
  starting on line 1 is not closed. Close it with ---, then try again; nothing was
  written.`
- **The markers cannot be read safely.** `Super Productive Time: the hours markers
  could not be read safely. Check the markers and try again; nothing was written.`
- Marker-shaped text in frontmatter, a fenced code block, a quote, indented code, or
  with trailing text is ignored; the Notice names the first ignored line.

### Backups, snapshots and Detect

The plugin renders only from the hours snapshot in its plugin folder. On desktop it
rebuilds that snapshot from the newest readable Super Productivity backup; on mobile it
waits for sync. A failure here is reported but never deletes a snapshot that already exists.

- **Detect finds nothing.** `Super Productive Time: no Super Productivity backups were
  found (no Super Productivity backups were found in the known locations). Check the
  backup folder or enter its path in Super Productive Time settings.`
- **A new note has no readable backup.** `Super Productive Time: no readable Super
  Productivity backup was found; the note was left unchanged. Choose your backup folder
  in Super Productive Time settings or use Detect, then try again.`
- **A refresh has no snapshot.** `Super Productive Time: no hours snapshot is
  available; the note was left unchanged. Refresh on desktop after choosing your Super
  Productivity backup folder, or wait for sync on mobile.`
- **The backups directory is invalid or unreadable.** Setup health keeps the cause, e.g.
  `The backups folder /srv/sp-backups could not be used (the configured backups
  directory does not exist), so the snapshot (12 minutes old) is not refreshed.`, with
  **Detect**. When no backups are found at all it says `No Super Productivity backups
  were found in the known locations, so no snapshot can be built.`
- **The snapshot is missing or unreadable.** On desktop with backups, setup health says
  `There is no snapshot yet. Rebuild it now, or it is built when a note is refreshed.`
  (or `The snapshot file could not be read. …`) with **Rebuild**; on mobile, `There is no
  snapshot yet, so no note gets an hours block. It arrives through plugin-folder sync.`
  The next desktop render
  rebuilds from the newest readable backup; a corrupt newest backup falls back to the
  one before it. A phone that never has a snapshot is almost always a sync setting;
  see [Sync](#sync).
- Manually setting the folder wins over detection. A wrong manual path is reported and
  never breaks rendering, because the snapshot already in the plugin folder keeps being
  used.
  Any `.json` file in the folder counts, and the newest one by file time is read.

### Weeks look shifted

Weeks follow **First day of the week** in this plugin's settings, and week 1 is the
week containing 1 January. If another tool creates your weekly notes, set the same
week start there. A weekly filename format with ISO week tokens (`GGGG`, `WW`, `W` or
`E`) numbers weeks from Monday with its own week 1, whatever the setting says, so the
plugin reports Weekly as not set up — `the Weekly filename format uses ISO week tokens
(GGGG, WW, W or E), which ignore the week start` — until the format uses `gggg` and
`ww` instead. The monthly breakdown labels
weeks by date range instead of number, so the label and the week key can never
disagree. When a weekly filename format mixes week tokens with month or day tokens
(`YYYY-MM-[W]ww`), recognition strips the month/day tokens for the retry, so the week
tokens decide the week, and only the last `/` segment of a format is used.

### An unexpected failure

When something the plugin did not anticipate fails, the message states the failure, and
ends with `Try again.` when there is something to repeat. For example, a refresh that
throws says `Super Productive Time: the hours block could not be refreshed. Try again.`
A new note whose decoration fails is more specific: `Super Productive Time: the new note
could not be decorated. Run "Refresh tracked hours (this note)" to try again.` The
underlying error is logged to the developer console, prefixed `Super Productive Time:`.
Unknown internal reasons are never shown as raw codes; the message falls back to
understandable text.

### Windows and macOS backup detection is implemented but unverified

The candidate locations come from Super Productivity's source (roaming `%APPDATA%`, the
MSIX virtualised path, and `~/Library/Application Support`), but only the Linux Flatpak,
XDG and snap paths have been exercised on a real machine.

## Safety

- The plugin rewrites only the region between `<!-- sp-hours:start -->` and
  `<!-- sp-hours:end -->`. Everything outside those markers is preserved byte for byte;
  the acceptance run checks that for creation, in-place refresh, bulk refresh and
  backfill.
- The markers are a contract, not a substring search. A marker line must be exactly
  `<!-- sp-hours:start -->` or `<!-- sp-hours:end -->` at column zero; trailing spaces
  and tabs are allowed and consumed. Marker-shaped text inside YAML frontmatter,
  fenced code, quotes, indented code, or with text after it is ignored, and the
  Notice names the first ignored line when it matters.
- Duplicate or incomplete markers are refused: nothing is written, no pair is chosen
  and no duplicate is deleted. The Notice names the conflicting line.
- Existing-note writes go through Obsidian's atomic process operation. If a note
  changes during a refresh, the block is placed into its latest text, so edits outside
  the block are kept. The refresh is refused, and reported as changed during the write,
  only when the change left the markers ambiguous or malformed. Creating and backfilling
  keep a complete block that arrives in the meantime instead of replacing it.
- The only file this plugin writes outside periodic notes is `snapshot.json` in its
  own plugin folder (usually `.obsidian/plugins/super-productive-time/snapshot.json`). It never
  writes a file among your notes for its own data.
- It reads another tool's settings only to offer and run an [import](#import).
- It never modifies another plugin's configuration, Super Productivity's data, or any
  note outside the configured periodic-note folders.
- Every failure — a period not set up, unreadable backup, stale
  snapshot, malformed markers — is a non-destructive no-op with a Notice. Nothing
  throws out of a vault event handler.

## Working on this repository

```
npm install
npm test            # engine, packaging and bundle tests
npm run acceptance  # installs the plugin into a throwaway vault and drives it
npm run build       # regenerates super-productive-time/main.js from src/
```

Obsidian loads a plugin's `main.js` with its own `require()`, which resolves
`obsidian` and Node built-ins but never relative paths. The modules therefore live
in `src/` at the repository root for testing, and `scripts/build-plugin.js` inlines
them into the committed `super-productive-time/main.js`. The `super-productive-time/`
folder is the distribution: only `manifest.json`, `main.js` and the hand-written
`styles.css` are installed. The stylesheet uses Obsidian's theme variables only, and
every selector is scoped to the plugin's own classes (ADR-0003). A test
fails if the committed bundle is stale, so run `npm run build` after changing
anything in `src/`.

The acceptance run builds a disposable vault under the temporary workspace
(`/tmp/opencode/...` on Linux), copies this plugin folder into its
`.obsidian/plugins/super-productive-time/`, enables it through the vault's
`community-plugins.json`, and exercises creation, refresh, backfill and mobile
behaviour against synthetic Super Productivity backups. It refuses to run if its root
is inside a real vault or Super Productivity's data directory. `npm run acceptance --
--keep` keeps the run root for inspection. See `docs/acceptance.md` for the recorded
run.
