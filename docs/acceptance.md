# Acceptance record — 2026-12-23

Run of the plugin the way a person installs and uses it, against a throwaway vault.

- **Command:** `npm run acceptance` (script: `node test/acceptance/run.js`)
- **Result:** PASS — 185/185 checks (run with Tasks done and Tasks created on by default: each period's switch,
  folder and filename format, the first day of the week and the weekend set in this plugin's own
  settings tab, reached through its General and Notes pages, with no other community plugin
  installed; scenario U plants other tools' saved settings files to import from)
- **Disposable root:** `/tmp/opencode/sp-acceptance-run-<pid>-<random>` (created per run, removed on
  success; `npm run acceptance -- --keep` keeps it)
- **Environment:** Linux, Node v26.14.0, `TZ=Asia/Riyadh` (fixed by the script for determinism),
  fixed clock `2026-12-14T10:00:00+03:00`, display language `en` (`getLanguage()`), and the shared
  moment locale left exactly as moment ships it. Scenarios A–N set **First day of the week** to
  Sunday through the settings tab (the owner's convention); scenarios O and P keep a fresh
  install's Monday.
- **Plugin source:** `super-productive-time/` copied into
  `<vault>/.obsidian/plugins/super-productive-time/` and enabled through
  `<vault>/.obsidian/community-plugins.json`, the only community plugin in the vault. `main.js`
  is the self-contained bundle generated from `src/` by `npm run build`; the run copies the
  folder exactly as a person would. No `data.json` was pre-written: the plugin loaded with
  defaults in memory, wrote no settings file and showed no startup Notice. Each scenario then
  set the periods it needs through the settings tab's own controls, which saved `data.json`.
- **Super Productivity data:** synthetic only. A fake home directory under the run root holds
  `<fake-home>/.config/superProductivity/backups/2026-12-14_084455.json` (and later, newer backups),
  so backup discovery runs through the real adapter code without ever scanning the machine.

## How the run works

`test/acceptance/run.js` installs the real plugin folder into a fresh vault per scenario and loads
the real `main.js` with a small Obsidian stub (`test/acceptance/obsidian-stub.js`): `Plugin`,
`PluginSettingTab`, `Setting`, `Modal`, `Notice`, `TFile`, `TFolder`, `normalizePath`, `Platform`,
`moment`, `app.vault` (backed by the real temporary directory, so files are genuinely created, read
and written), `app.workspace.onLayoutReady`, `app.plugins` and `app.metadataCache`. `app.plugins`
lists only Super Productive Time. After load, each scenario sets every period's **Tracked hours
block** switch, **Folder** and **Filename format** through the controls of the real settings tab, as
a person would; the standard setup turns all five periods on with their folders and the standard
formats.

Expected values live in `test/acceptance/expected.js` and were computed by hand from
`test/acceptance/fixture.js`; nothing in the harness derives them from the renderer. A unit test
(`test/acceptance-harness.test.js`) cross-checks the hand numbers against the synthetic backup and
guards the path rules.

The synthetic backup has the shape documented in the research notes: `task`, `project`,
`archiveYoung` and `archiveOld`; a parent whose `timeSpent` is exactly the sum of its children; a
legacy nested `subTasks` copy that must be ignored; a task with no project (Inbox); an Arabic project
title (`العمل`); a project title containing a pipe (`Client | Portal`); a zero-hour entry; and a week
that spans the year boundary (`2026-12-27 … 2027-01-02` is `2027-W01`).

## Hand-computed totals and what the plugin wrote

Tracked days in the base backup: `2026-12-13`, `14`, `15`, `20`, `31` and `2027-01-01`.

| Period | Note | Hand-computed total | Tracked days (tracked / elapsed) | Result |
| --- | --- | --- | --- | --- |
| daily | `2026-12-14` | 3.50 h (Draw A Box 2.00 / Inbox 1.00 / Client \| Portal 0.50) | — | matches |
| weekly | `2026-W51` | 8.00 h (العمل 3.50 / Draw A Box 3.00 / Inbox 1.00 / Client \| Portal 0.50) | 3 / 2 | matches |
| monthly | `2026-12` | 11.00 h (Draw A Box 4.00 / العمل 3.50 / Inbox 3.00 / Client \| Portal 0.50) | 5 / 14 | matches |
| quarterly | `2026-Q4` | 11.00 h, month table: Dec 11.00 h | 5 / 75 | matches |
| yearly | `2026` | 11.00 h, month table: Dec 11.00 h | 5 / 348 | matches |

Elapsed days run from the period's start through the fixed clock (Monday 2026-12-14): week 51
started on Sunday 13 December (2), December has 14, Q4 has 31 + 30 + 14 = 75 and 2026 has
334 + 14 = 348. The weekly note tracks more days than have elapsed because the fixture holds hours
dated 15 December. Tasks done and Tasks created are on by default, but the base backup has no
completed tasks, so these default-settings blocks have no secondary stat line; scenario M covers
the defaults with completed tasks.

The 2027-01-01 day (1 h) is in `2027-W01` and `2027-Q1`; it correctly did not leak into the 2026
yearly note. Each note carried only its own sections (no week table in a weekly note, no month
table in a monthly one). Shares were whole percentages of the period total and the pipe in
`Client | Portal` was escaped as `Client \| Portal`.

Creation through the real `create` event reported `Super Productive Time: added hours block to
2026-12-14 (snapshot just now)`; the snapshot written by the first render contained the six tracked
days from `2026-12-14_084455.json`.

## Week start (scenario O)

A fresh install starts the week on Monday and the **First day of the week** dropdown offers the
seven weekdays, Monday first. Under Monday weeks a new `2026-W51` note covers Mon 14 – Sun 20
December: 14 Dec 3.50 h + 15 Dec 3.00 h + 20 Dec 1.00 h = **7.50 h**, tracked days **3 / 1**
(the clock's Monday is day 1). Switching the shared moment locale to `fr` with Sunday-start `en`
weeks, as another plugin might, leaves that note byte-identical on refresh and the shared locale
as it was set. Choosing Sunday in the tab moves the same note to Sun 13 – Sat 19 December on the
next operation, and with a weekly format of `GGGG-[W]WW` setup health says `Weekly notes are on but
none is written: the weekly filename format "GGGG-[W]WW" can produce mismatching dates. Use
gggg-[W]ww here and in the tool that creates your weekly notes.`

## Weekend week strip (scenario P)

The installed folder holds `manifest.json`, `main.js` and `styles.css`. A fresh install's weekend
is Saturday and Sunday: the **Weekend** setting's strip shows Mon … Sun (long names as each cell's
accessible name), with Sat and Sun filled and joined into one block at the end, every cell a
`type="button"` with `aria-pressed` and a mark, and the description `Saturday and Sunday. Used for
the weekend share.` The strip is one Tab stop: ArrowRight, End, Home and ArrowLeft move the focus
and stop at the ends, Tab is left alone, and moving never toggles; with a right-to-left layout the
arrows are mirrored. Clicking Friday saves `weekendDays: [0, 5, 6]` to `data.json`, joins Fri–Sun
into one block, names `Friday, Saturday and Sunday` and keeps the focus on Friday; Space and Enter
toggle the focused day. Choosing Sunday as the first day redraws the strip at once as Sun … Sat,
with the weekend split into the two ends. With weekly weekend share switched on in the tab, W51
(7.50 h) shows `Weekend: 1.00 h (13%)` for Sat + Sun and `Weekend: 4.50 h (60%)` after adding
Monday, on the next refresh. An empty weekend (`No weekend days.`) and all seven days (`Every
day.`) show the note `Notes show no weekend share while the weekend is empty or has all seven
days.` and refresh the note without a Weekend line; the note disappears again once the weekend is
a real subset.

## Settings pages (scenario Q)

The settings tab is three pages, **General**, **Notes** and **Display**, picked with page tabs:
each tab is a `type="button"` with `role="tab"`, an icon and its label, inside one `role="tablist"`.
Opening Settings always shows General (only its tab is selected and in the Tab order). General
holds setup health, then a **Backups** card (Backups directory, with Detect on desktop) and a
**Weeks** card (First day of the week, Weekend). Notes holds a **Where notes live** card with one
row per period, `Daily notes` … `Yearly notes`, then the sections grid (scenario R). Display holds an **Hours block** card (Heading text, Heading level,
Insertion point) and a **Numbers** card (Decimal places, Show share column, Show zero-value rows)
and nothing else. A redraw keeps the current page; closing and reopening Settings shows General
again. On a focused tab ArrowRight, ArrowLeft, Home and End move to the next, previous, first and
last page, wrapping at the ends, and focus follows the selected tab; other keys are left alone.
Every setting of the old single page is reachable on one of the three, and changing one (decimals,
heading level) saves it and keeps the page.

## Notes page (scenario R)

Each period row in **Where notes live** has its switch and, only while the period is on, a folder
box and a filename format box. Its line says `Off`, `Set a folder, or no note is written.` (the
line and the folder box warn), or `Today's note: <folder>/<name>.md`. Typing in a folder or format
box saves at once and updates only that row's line and warnings: the row is the same object
before and after, focus stays in the box, and setup health on General then reflects the new
folder. Turning a period off removes its boxes and its grid column; turning it on adds both back
and keeps the folder; with every period off there is no grid. The **What each note shows** grid
has sections as rows and the periods that are on as columns, with no checkbox where a period
cannot have a section (Daily Tracked days, Monthly Month table, Yearly Compared with last period).
Tasks created and Share change are nested under Tasks done and Project table, and an add-on's box
waits (hidden, disabled) while what it adds to is off; Share change's box also waits, disabled with
`Turn on Show share column first`, while Show share column is off. Ticking a box saves the section and the
next render shows it. Under each section a grey sample comes from the Example rendered by the real
renderer: `Total: 6.50 h`, `Tracked days: 6 / 7` for a Sunday week, the project table's header and
first row; after Decimal places 1 and Show share column off, `Total: 6.5 h` and
`| Project | Hours |` / `| Writing | 2.5 h |`, while Share change's sample keeps its `Δ share`
column after a Share column.

## Note preview card (scenario S)

Under the grid, the **Preview** card opens on the Example of the first period that is on: the
period switch in its header lists Daily, Weekly, Monthly, Quarterly and Yearly (only the periods
that are on; turning Monthly off drops it), Example is pressed, and the note is
`<daily folder>/2025-06-18.md`, titled `2025-06-18`, with `**Total: 6.50 h**` rendered as
Markdown. With the hours snapshot the load-time rebuild wrote, the data switch offers
`Example`, `Yesterday`, `Today`; picking Yesterday shows `2026-12-13` (the frozen clock is
14 December), and switching to Weekly keeps Last picked, now labelled `Last week` beside
`This week so far`. A redraw while Settings stays open keeps both picks; closing and reopening
Settings goes back to the Example. Clearing Daily Tasks done redraws the note without the tasks line,
ticking it brings the line back (the glow, mark, strike-out and a hovered row's light of #72 are
checked by hand). A period with every section off shows `Nothing is turned on, so
this note gets no block.`, and refreshing such a note leaves it unchanged. A view whose sections
have nothing to show, such as Today before anything is tracked, stays in the data switch and shows
`The sections turned on have nothing to show, so this note gets no block.`; ticking or clearing a section there
switches to Example and says so. With every period off there is no card. On mobile, with no snapshot,
only Example is offered.

## Import (scenario U)

On a mobile platform, in a vault whose config folder is `.config-u`. With nothing saved there is no
import row. A planted `daily-notes.json`, with Daily notes not enabled, puts **Import settings from**
above the period rows with one **Daily notes** button. Its dialog lists `Daily folder` and `Daily
filename format` as current → new, and **Cancel** leaves `data.json` as it was. **Import** saves
`Journal` and `DD.MM.YYYY`, redraws the Notes page and leaves the source file byte-identical; the
dialog then says `Your settings already match Daily notes.` and offers only **Cancel**. Removing the
file removes the row. A Calendar Plus `data.json` under `plugins/calendar-plus/` imports the week
start (Sunday → Monday) and the weekend (Saturday and Sunday → Friday and Saturday). Periodic Notes
and Calendar files under their plugin folders each get a button and are left as they were.

The double click, leaving the page before the source is read, a source that has emptied since its
button was drawn, the row arriving without a redraw of the page and the keyboard reach of the
buttons are covered by the unit tests (`test/import-tab.test.js`, `test/keyboard-reach.test.js`).

## Load time

Enabling the plugin on desktop ran the real `onLayoutReady` path, which rebuilt the derived snapshot
from the newest backup before any note existed: the snapshot held the six tracked days and no periodic
note was created. The rebuild was silent (no Notice), because nothing had failed. A later backup
added to the fake home was picked up by calling the plugin's own rebuild method, proving the same
path the load uses. On mobile the same load point did not touch the filesystem and did not write the
snapshot.

## Refresh in place

A newer backup (`2026-12-14_093000.json`) added 1.5 h of `العمل` to 2026-12-14. The daily note was
refreshed through the real command:

- New block: **5.00 h** — Draw A Box 2.00 (40%), العمل 1.50 (30%), Inbox 1.00 (20%),
  Client \| Portal 0.50 (10%) — matching the hand computation.
- Bytes outside the markers: **identical** before and after.
- A second refresh changed no byte and reported
  `Super Productive Time: 2026-12-14 is already up to date (snapshot just now).`

## Backfill: promised versus actual

Vault state before the plan: marker-less notes for daily `2026-12-13`, monthly `2026-12` and yearly
`2026`; a weekly `2026-W51` that already had a block; the other ten periodic notes missing.

| Period | Creates | Modifies | Skips |
| --- | --- | --- | --- |
| Daily notes | 5 | 1 | 0 |
| Weekly notes | 2 | 0 | 1 |
| Monthly notes | 1 | 1 | 0 |
| Quarterly notes | 2 | 0 | 0 |
| Yearly notes | 1 | 1 | 0 |
| **Total (summary line)** | **11** | **3** | **1** |

- The real `BackfillModal` showed `Creates 11 notes, modifies 3 notes` and the same per-row counts.
- Confirming after unchecking weekly, quarterly and yearly: **created 6, modified 2, skipped 0**
  (daily 5 created + 1 modified, monthly 1 created + 1 modified) — exactly the promised subset.
  Notice: `backfill created 6 notes, modified 2 notes, skipped 0 notes (snapshot just now).`
- The modal opened with `Backfill creates and changes periodic notes in bulk. Back up your vault
  before you run it.` and offered no template choice on any row.
- The created daily `2026-12-14` and the created monthly `2027-01` contained nothing but the
  block.
- Running the same selection again: **created 0, modified 0, skipped 8**, and the periodic-note tree
  hash was unchanged.
- Filling in the remaining periods: **created 5, modified 1, skipped 9**. A plan afterwards stated
  `Creates 0 notes, modifies 0 notes` with totals `{create: 0, modify: 0, skip: 15}`, and running it
  again wrote nothing.

## Bulk refresh

After a backfill created all 15 periodic notes, a newer backup (`2026-12-14_103000.json`) added 2 h on
2026-12-16.

- `Refresh tracked hours (all periods for today)` → `Super Productive Time: refreshed 5 periodic
  notes for today (snapshot just now)`; the week became 10.00 h and the month, quarter and year
  became 13.00 h, in place.
- `Refresh all periodic notes` → `Super Productive Time: refreshed 15 periodic notes (snapshot just
  now)`.
- No note was created (15 before, 15 after; no `2026-12-16` daily note appeared), and the daily
  journal's bytes outside the markers were identical.

## Actionable diagnostics

Scenarios G–L exercise the message contract through the real bundled plugin and assert the exact
Notice and panel strings, including the `Super Productive Time: ` prefix and the standard
`Try again.` sentence.

- **Recognition (G)** — the triggering case (Daily on with an empty folder, other periods off,
  daily filename) names the missing Daily folder; a switched-off period, an outside-folder note and
  a wrong title each name their own setting in Super Productive Time settings; a basename matching
  several period kinds and a period kind that cannot be inferred both get the generic "turn on the
  periods you use" guidance. Every refusal leaves the note
  byte-identical, and no Notice contains a raw reason code.
- **Bulk refresh (H)** — the no-period-set-up summary, both with every period off and on a fresh
  install, carries the same fix as a single-note refresh; a partial failure keeps the failed note names and adds
  `Refresh those notes individually for details.`
- **Markers and snapshots (I)** — duplicate, incomplete and reversed markers keep their line numbers
  and say how to repair them; unclosed frontmatter says to close it with `---`; on desktop, a create
  and a refresh with no readable backup and no snapshot give the same cause and name the backup folder
  and Detect.
- **Setup health (J)** — setup health on General shows one headline (`2 things need attention`,
  `1 thing needs attention`, `Everything is set up`, `Nothing is being written`), the backups line
  (`<folder> · Detected automatically`), the snapshot line (`2 tracked days · 3 activity days`) and
  one chip per period (Set up, No folder, Off, Check format), a Check format chip opening Notes on
  that period's format box; General's tab shows the problem count.
  Each problem carries its action: **Set folder** opens Notes with that period's folder box
  focused, **Set format** names the cause, **Rebuild** writes the snapshot and says so,
  **Detect** fills the Backups field, **Turn one on** opens Notes on the Daily switch. A saved
  setting refreshes setup health; setting a folder in the tab updates it and the next refresh writes
  the block, with no reload. Missing and unreadable snapshots, invalid and unreadable backups
  directories, a directory without a readable backup and no backups found each get their own line; an
  unavailable setup health uses the standard retry sentence; setup health never exposes a raw reason code. On mobile the backups line
  says the snapshot arrives through plugin-folder sync and neither Rebuild nor Detect is shown.
  The headline, kinds, problems and action ids are unit-tested through `createEngine`
  (`test/setup-health.test.js`).
- **Startup, Detect and catch-alls (K)** — a fresh install starts quietly with no Notice and writes
  no note; each load-time snapshot rebuild failure keeps its specific hint; Detect failure keeps
  the cause and points at the backup folder setting; refresh, bulk, backfill, new-note and settings
  catch-alls all end with retry or report guidance.
- **Backfill warnings and results (L)** — disabled rows name the period, cause, fix and
  `Nothing will be written.`, including every row on a fresh install; a missing snapshot, missing tracked hours, nothing selected and a lost snapshot each say
  how to proceed; failed results tell the person to run the backfill again.

## Activity values (scenario M)

Scenario M uses a separate synthetic backup, `2026-12-14_095500.json`
(`fixture.activityBackup()`): the base backup plus four older Draw A Box days (2026-08-05 5.5 h,
2026-10-20 5 h, 2026-11-10 4 h, 2026-12-07 2 h), a `metric` store with focus-session arrays, and
completed task records with no tracked time. That gives 10 tracked days and this activity:

| Local day | Focus sessions | Tasks done | Shape |
| --- | --- | --- | --- |
| 2026-12-11 | 0 | 1 | completion only, no hours |
| 2026-12-12 | 3 | 0 | focus only, no hours |
| 2026-12-13 | 2 | 0 | focus on a tracked day |
| 2026-12-14 | 1 | 2 | both, on a tracked day |

Every fixture task record shares one creation instant, so the snapshot also carries a created-only
day, 2026-09-21, with 19 tasks created and no focus sessions or tasks done; the four days above
have 0 tasks created. Tasks created is never an activity day on its own.

The two tasks done on 14 December are a task finished at 01:30 Riyadh time (still the 13th in UTC,
so only local-day conversion puts it on the 14th) and a task stored in both `archiveYoung` and the
active store (counted once). A won't-do record on the same day (`wontDoOn === doneOn`) is excluded.
An empty focus array on 12-09 and a malformed one on 12-10 add nothing. Activity days = 10 tracked
+ 12-11 + 12-12 = **12**. An independent mini-reader in the fixture checks these counts against the
backup.

Checks, with every new section switched on for every period (plus `change` on yearly and
`trackedDays` on daily, which the renderer must ignore):

- **Snapshot** — keys in order `generatedAt`, `sourceBackup`, `days`, `activity`; `activity`
  serialised last with sorted days and `focusSessions`, `tasksDone`, `tasksCreated` key order,
  compared as text;
  the `days` map still holds only project milliseconds.
- **Defaults** — with default settings the daily note is scenario A's block with `Tasks done: 2`
  added to its stat line; on every period Tasks done and Tasks created read `true`, and Average,
  Focus and Compared with last period read `false`. The settings tab offers `Total`, `Tracked days`, `Average`, `Weekend share`,
  `Focus`, `Tasks done`, `Tasks created`, `Compared with last period`, `Project table`,
  `Share change`, `Week table`, `Month table` and `Weekday table`, and shows none of the old labels
  (`Days worked`, `Share shift`, `By project`, `By weekday`).
- **Rendered blocks** (exact bytes, worked out in `expected.js`):

  | Note | Primary line | Secondary line |
  | --- | --- | --- |
  | daily `2026-12-14` | `Total: 3.50 h` - `Focus: 1 session` - `Tasks done: 2` (one line) | — |
  | daily `2026-12-12` | `Total: 0.00 h` - `Focus: 3 sessions`, no table | — |
  | daily `2026-12-11` | `Total: 0.00 h` - `Tasks done: 1`, no table | — |
  | weekly `2026-W51` | `Total: 8.00 h` - `Tracked days: 3 / 2` - `Average: 2.67 h` | `Focus: 3 sessions` - `Tasks done: 2` - `vs last week: +1.50 h/day (+150%) (As of Monday)` |
  | weekly `2026-W50` | `Total: 2.00 h` - `Tracked days: 1 / 7` - `Average: 2.00 h` | `Focus: 3 sessions` - `Tasks done: 1` (change hidden: the previous week has no tracked day) |
  | weekly `2026-W52` | `Total: 1.00 h` - `Tracked days: 1 / 0` - `Average: 1.00 h` | none (not started, so no change) |
  | monthly `2026-12` | `Total: 13.00 h` - `Tracked days: 6 / 14` - `Average: 2.17 h` | `Focus: 6 sessions` - `Tasks done: 3` - `vs Nov: +0.21 h/day (+75%) (14 / 31)` |
  | monthly `2026-11` | `Total: 4.00 h` - `Tracked days: 1 / 30` - `Average: 4.00 h` | `vs Oct: -0.03 h/day (-17%)` (complete, so no suffix) |
  | quarterly `2026-Q4` | `Total: 22.00 h` - `Tracked days: 8 / 75` - `Average: 2.75 h` | `Focus: 6 sessions` - `Tasks done: 3` - `vs Q3: +0.14 h/day (+191%) (75 / 92)` |
  | yearly `2026` | `Total: 27.50 h` - `Tracked days: 9 / 348` - `Average: 3.06 h` | `Focus: 6 sessions` - `Tasks done: 3 (19 created)` (yearly never shows change) |

  Example of the working: December's change compares Dec 1–14 (7 h / 14 = 0.50 h/day) with
  Nov 1–14 (4 h / 14 = 0.2857 h/day), a delta of +0.2143 → `+0.21 h/day`, which is 75% of the
  November average. November against October compares full months: 4 / 30 = 0.1333 against
  5 / 31 = 0.1613, i.e. −0.0280 → `-0.03 h/day` and −17%.
- **Old `No tracked time.` blocks** — on 2026-12-12 (renderable) the old block is replaced by the
  focus-only block and the journal around it is untouched; on 2026-12-09 (nothing renderable) the
  note stays byte-identical with `Super Productive Time: 2026-12-09 has nothing to show in the
  sections turned on; left the note unchanged.`
- **Nothing renderable on create** — a new daily note for 2026-12-10 stays byte-identical with
  `Super Productive Time: 2026-12-10 has nothing to show in the sections turned on; nothing was added.`
- **Bulk refresh** — `Refresh all periodic notes` over the 12 notes reported `Super Productive Time:
  refreshed 10 periodic notes (snapshot just now); skipped 2 notes with nothing to show in
  the sections turned on.` and changed no byte.
- **Setup health** — the snapshot line reads `10 tracked days · 12 activity days`.
- **Old snapshots** — removing `activity` from the snapshot and rebuilding on desktop fills it in
  again. On a phone with an older snapshot (no `activity`) and every section on, the daily note
  renders hours only, with no Focus or Tasks done line, and a zero-hour day gets nothing added
  plus the warning.
- **Backfill gate** (fresh vault, so every key is a create) — planned creates per period:

  | Daily sections | Daily | Weekly | Monthly | Quarterly | Yearly |
  | --- | --- | --- | --- | --- | --- |
  | defaults (tasks on, focus off) | 11 (adds 12-11) | 7 | 5 | 3 | 2 |
  | focus and tasks off | 10 | 7 | 5 | 3 | 2 |
  | focus on | 11 (adds 12-12) | 7 | 5 | 3 | 2 |
  | focus and tasks on | 12 (adds 12-11) | 7 | 5 | 3 | 2 |

  The other periods never change because 12-11 and 12-12 fall in a week that already has hours. In
  every row but the first, their own Tasks done is off too. Running the daily backfill created 12 notes; the 12-11 and 12-12 notes hold
  exactly the activity-only blocks, and no note appeared for 12-10.

## Bytes outside the block

Every write path asserts the note's surrounding bytes, not just the block body:

- **Creation** — each new note equals the journal another tool wrote plus the inserted block,
  and an unrelated note in the vault stays byte-identical.
- **In-place refresh** — the bytes before and after the block are unchanged.
- **Bulk refresh** — the daily note's bytes before and after the block are unchanged
  after both the today refresh and the full refresh.
- **Backfill** — a modified monthly note equals its original journal plus the block and
  its separators exactly, and the weekly note that already had a block is byte-identical.

## Duplicate hours blocks are refused

A daily note (`2026-12-14`) was created with two complete hours blocks — the second start
marker on line 15 — with journal text before and after them. A real refresh through
`Refresh tracked hours (this note)`:

- left the note byte-identical: both start markers, both end markers and the journal
  lines survived;
- recorded no write to the note at all; and
- reported `Super Productive Time: the hours markers are ambiguous: more than one start
  marker was found (line 15). Leave one start marker and one end marker, then try again;
  nothing was written.`

The unit suite pins the same refusal for bulk refresh (counted as not refreshed) and
backfill (counted as skipped), together with every other malformed and preservation
case.

## Mobile checks

Run with `Platform.isDesktopApp === false`, i.e. no filesystem capability at all:

- The plugin loaded without calling `window.require('fs')` even once, wrote no snapshot, and left the
  vault's note tree empty.
- A new daily note with no snapshot stayed byte-identical and the Notice read `Super Productive
  Time: no hours snapshot has reached this device; nothing was written. Turn on plugin-folder sync on
  this device and wait for sync, then try again.`
- Refreshing a note that carried an old `No tracked time.` block, still with no snapshot, left it
  byte-identical and gave the same Notice.
- With a snapshot planted in the vault as if sync had delivered it, a new daily note rendered its
  numbers and reported `(snapshot 2 days old)`.
- A note that arrived already containing markers was left byte-identical on create — the sync
  safety rule.

## Safety confirmation

- Every one of the 1950 file operations recorded across the acceptance scenarios resolved inside the
  disposable run root; a write outside it would throw at the moment it happened, and the run asserts
  the recorded set explicitly at the end. The refused duplicate-block note was not written at all.
- The path guard refuses the real vault (`~/Documents/Obsidian`), every known Super Productivity
  data directory (Flatpak, XDG config, snap, macOS, Windows roaming), and anything outside the
  temporary workspace. Unit tests cover those refusals.
- **No file inside a real Obsidian vault was opened or modified. No Super Productivity data, backup
  or setting was read or written.** All fixtures are synthetic; the real Flatpak backups were not
  consulted for any assertion.

## Real Obsidian load check — 2026-12-14

The behavioral run above stubs Obsidian for determinism. Loading was therefore also
checked against a real Obsidian build: **1.15.1** (Electron 43, Linux/Wayland), driving
an isolated profile over the DevTools protocol against a disposable test vault.

- **Before the fix:** Obsidian found the manifest and enabled the plugin, but
  `app.plugins.plugins` stayed empty and the Notice read *Failed to load plugin
  “super-productive-time”*. The console carried the real cause:
  `Error: Cannot find module './engine.js'`. Obsidian evaluates a plugin's `main.js`
  with its own `require`, which resolves `obsidian` and Node built-ins but **not**
  relative paths, so a multi-file adapter can never load. The stub had used Node's
  `Module._load`, where relative requires do resolve, which is why the suite was green.
- **After bundling:** the same real Obsidian loaded the plugin, registered all four
  commands (`refresh-this-note`, `refresh-today`, `refresh-all`, `backfill`) and the
  settings tab. (That run predates ADR-0009 and also showed a startup Notice the plugin no
  longer has; it now loads without any Notice.)
  The plugin was verified both as the whole folder and as `main.js` + `manifest.json`
  alone (the shape the community installer uses).

## Manual GUI checklist

For a person with Obsidian installed. Items marked **automated** are also proven by
`npm run acceptance`; the rest need a human and a real Obsidian window.

1. Copy `super-productive-time/` into `<vault>/.obsidian/plugins/`, open **Settings → Community
   plugins**, enable **Super Productive Time**. — *automated: folder copy, manifest, entry in
   `community-plugins.json`, plugin load.*
2. On the fresh install, confirm there is no startup Notice and that setup health asks for the
   Daily and Weekly folders. — *automated.*
3. On the **Notes** page, switch on all five periods and set their folders and filename formats. —
   *automated through the settings tab's controls; typing into a real window is manual.*
4. Open the plugin settings and check the **setup health** card on the **General** page: the
   headline, the snapshot's age, tracked days and activity days, the backups folder and each
   period's state. — *automated: the card is constructed and renders these strings.*
5. Press **Detect** on a machine with Super Productivity installed and confirm the backups directory
   is filled in. — *automated: discovery with a fake home; a real install is manual.*
6. Create a daily note (with any tool) and confirm the block appears under the frontmatter, with
   the journal below it. — *automated: creation through the `create` event.*
7. Create weekly, monthly, quarterly and yearly notes and confirm each shape has only its own
   sections. — *automated.*
8. Edit the tracked hours block by hand (change a number), run **Refresh tracked hours (this note)**,
   and confirm the number is corrected while the surrounding text is untouched. — *automated.*
9. Run **Backfill tracked hours**, read the summary, cancel, and confirm nothing was created. Then
   run it again, keep only two periods, confirm, and compare against the summary. — *automated
   except the cancel click itself; cancellation is a no-write path in the adapter.*
10. Run **Refresh tracked hours (all periods for today)** and **Refresh all periodic notes** and read
    the Notices. — *automated.*
11. On a phone (or with the vault synced to one), create a periodic note and confirm the block appears
    with synced numbers, that a note with nothing to show is left unchanged with the "nothing was
    added" warning, and that refreshing an existing block with no snapshot leaves it byte for byte
    and says no hours snapshot has reached this device. — *automated against the platform flag;
    real-hardware sync is manual.*
12. On the **Notes** page, confirm Daily offers only Total, Focus, Tasks done, Tasks created and Project table,
    Yearly has no Compared with last period, Tasks done and Tasks created start on, and Average,
    Focus and Compared with last period start off. Turn those three on for Weekly
    and refresh the weekly note: its second bold stat line reads `Focus` - `Tasks done` -
    `vs last week …` and the first line gains `Average`. —
    *automated except the toggle clicks; the harness sets the same settings directly.*
13. On a day with focus sessions or completed tasks but no tracked time, with Daily Focus
    or Tasks done on, create the daily note and confirm it shows `Total: 0.00 h` plus those
    details; with both off, confirm nothing is added and a warning Notice appears. —
    *automated.*
14. **Settings pages (#68).** Open Settings on the plugin's tab: it shows **General**, with the
    page tabs General, Notes and Display (icon + label, accent underline on the current page).
    Click each tab and confirm its page: General has setup health, a Backups card and a Weeks card;
    Notes has one card per period; Display has the Hours block card (Heading text,
    Heading level, Insertion point) and the Numbers card (Decimal places, Show share column, Show
    zero-value rows). Scroll a long page: the tab bar stays at the top.
    Click a tab and use ArrowRight, ArrowLeft, Home and End: the page follows and focus stays on
    the selected tab. Type into a folder box, redraw the tab (`app.setting.activeTab.display()`)
    and keep typing: the text lands in the same box; the same for a toggle and Space. Switch to
    another page, close Settings and reopen it: it opens on General. Repeat in a light and a dark
    theme. Hovering a tab shows no tooltip. — *automated: pages, tab order, keys and
    reachability through the stub; checked by hand on 2026-12-22 in a disposable test vault
    (`/tmp/opencode/review-vault`, Obsidian 1.15.1, Hyprland) with real mouse clicks, wheel
    scrolling and uinput keys, in Moonstone (light) and Obsidian (dark): all of the above
    passed, and the Display page matched the lab side by side.*
15. **Notes page (#70).** On the **Notes** page, click into an empty Daily folder box and type a
    folder: focus stays in the box, the row's line turns from the orange `Set a folder, or no note
    is written.` into `Today's note: <folder>/<date>.md` and the box loses its orange border;
    delete it again and both warnings come back. Click a period's switch: its boxes and its grid
    column appear (or go). In the grid, tick Tasks done for a period: the Tasks created box below
    it appears; clear it and the box turns back into a dot. Turn Show share column off: Share
    change's box is disabled with `Turn on Show share column first` on hover, and its sample still
    shows the `Δ share` column. Confirm the grey samples match the
    Example (`Total: 6.50 h`, project table header and first row) and change with Decimal places
    and Show share column. Narrow the window: the grid scrolls inside its card. Repeat in a light
    and a dark theme. — *automated: rows, in-place updates, columns, boxes, add-ons and samples
    through the stub (scenario R); checked by hand on 2026-12-22 in `/tmp/opencode/review-vault`
    (Obsidian 1.15.1, Hyprland) with real mouse clicks and uinput keys, in Moonstone (light) and
    Obsidian (dark): typing and deleting in the Daily folder box kept focus and updated the line
    and warnings in place, the Monthly switch added its column with focus kept on the switch,
    ticking Weekly Tasks done revealed its Tasks created box, and the grid scrolled inside a
    420 px card (476 px of table in 396 px).*
16. **Setup health (#69).** Open Settings on the plugin's tab: General starts with the setup
    health: a headline with its icon, the snapshot's age, a Rebuild snapshot icon, the Backups, Snapshot and Notes lines, then each problem with its
    button; General's tab shows the problem count. Walk through: healthy (`Everything is set up`,
    no problems, no count); a period on without a folder (`1 thing needs attention`; **Set folder**
    opens Notes with that period's folder box focused and scrolled into view; typing a folder clears
    the count while focus stays in the box); a bogus Backups directory with no snapshot (`Nothing is
    being written`, two red problems, only the backups one with a button (**Detect**), since a
    rebuild needs backups; **Detect** fills the Backups field and leaves `There is no
    snapshot yet…` with **Rebuild**; **Rebuild** writes the snapshot and setup health turns to
    `Everything is set up`); the header Rebuild icon rewrites the snapshot; every period off
    (`No period is turned on…`; **Turn one on** opens Notes with Daily's switch focused, and Space
    turns it on). Repeat in a light and a dark theme. On mobile Rebuild and Detect are not shown. —
    *automated: every headline, problem, action and the mobile card through the stub, and
    `setupHealth()` through `createEngine`; checked by hand on 2026-12-22 in a disposable test vault
    (`/tmp/opencode/review-vault`, Obsidian 1.15.1, Hyprland) with real mouse clicks and uinput
    keys, in Moonstone (light) and Obsidian (dark): all of the above passed except mobile, which
    was not run on hardware.*
17. **Note preview card (#71).** On the **Notes** page, under the grid, the Preview card shows
    the period switch in the card header (only periods that are on),
    the data switch with Example pressed, the note's path and title, and its block rendered as
    Markdown with an accent bar; the grid column of the shown period is tinted. Click another
    period: the switch's highlight slides to it and the new note slides in from that side. Click
    Yesterday (or Last week, …): the highlight slides and the note shows your own hours; Today/So
    far likewise. Without an hours snapshot only Example is offered. Tick a grid box: the note is
    redrawn with the change. Repeat with the main Obsidian window hidden (moved to another
    workspace) and with reduced motion on (highlight and note jump, no animation). Repeat in a
    light and a dark theme. — *automated: card, switches, labels, picks, redraw on tick, the
    nothing-on line and the no-snapshot case through the stub (scenario S), and `notePreview()`
    through `createEngine`; checked by hand on 2026-12-22 in `/tmp/opencode/review-vault`
    (Obsidian 1.15.1, Hyprland) with real mouse clicks, in Moonstone (light) and Obsidian (dark):
    clicking Weekly and Daily slid the pill (380 ms) and slid the note in from the right and left,
    focus stayed on the clicked option, Yesterday showed 2026-12-21 from the snapshot, ticking
    Daily Tasks done redrew the note (the Example shows `Tasks done: 2`; Yesterday had no tasks
    to show, which is #73's fallback), and with the snapshot moved aside only Example was offered.
    With the main window moved to a hidden special workspace (its `requestAnimationFrame` never
    fired) both animations still ran and the pill ended on the picked option. Reduced motion was
    emulated by stubbing the Settings window's `matchMedia`: the pill jumped (0 ms) and the note
    did not slide.*
18. **Preview change feedback (#72).** On the **Notes** page, tick a grid box: its cell glows at
    once, the preview switches to that period, scrolls to the added part, and the part glows
    (holds about 1.6 s, fades over about 2 s) into a lasting mark (tint, and an outline on a table
    or around the Δ share column) that stays until the next change. Hover a grid row, or put focus
    in it: its section's part lights up in the preview and goes out when the pointer or focus
    leaves. Clear a box: the part is struck through in red at once and
    only fades (about 0.9 s) before the note is redrawn without it; clearing one in another
    period's column first shows that note as it was. No "removed" marker. Sweep every applicable
    cell (tick each, then clear each, in the Example), including the last section on a note. Click
    boxes in different columns in quick succession: every strike-out and mark lands on its own
    note, in click order, and only the last tick stays marked. Type in a folder box, then click a
    grid box straight away: the glow and mark stay. With reduced motion: no slide, no pill or scroll
    animation, the glow and mark still appear. — *automated: where each section sits in the block
    (`parts`), drawing a note with a cleared section still on (`stillOn`) and Share change hidden
    with the share column, through `createEngine`; the stub run still ticks and clears a box
    (scenario S). Checked by hand on 2026-12-22 in `/tmp/opencode/review-vault` (Obsidian 1.15.1,
    Hyprland, Moonstone) with real mouse clicks and uinput keys, the marks and strike-outs recorded
    by a MutationObserver: all 50 applicable cells ticked one by one (row by row, so every tick
    switched column) each glowed their cell and marked the right part of the right note (stats,
    tables, the Δ share column, Tasks created inside Tasks done); clearing all 50 in reverse struck
    each out on the right note. This sweep found that clearing the last section on a note showed
    "Nothing is turned on" instead of the strike-out; fixed and re-checked on all five columns. Six
    clicks across four columns 150 ms apart (three clears, three ticks) gave six feedbacks in order
    on the right notes, with only the last tick marked at the end. Typing `/xyz` into the Yearly
    folder box and then clicking Monthly Week table kept the glow and the mark (no redraw
    followed). Reduced motion, emulated through the Settings window's DevTools protocol
    (`Emulation.setEmulatedMedia`): the note did not slide, the pill moved in 0 ms, the scroll
    jumped, and the glow and mark appeared. Dark theme not re-checked for #72; the fallback when a
    view has nothing to show for the section is step 19. Re-checked after the code review on
    2026-12-22 (same vault, real mouse, Moonstone and Obsidian), sampling computed styles in the
    Settings window: a tick glowed the part at full strength from 0 ms, held to 1.5 s and faded
    into the 28% mark by 3.8 s; a clear struck the part through in red from 0 ms and only its
    opacity faded; hovering the Total row lit `Total: 40.00 h`; ticking Weekly Share change
    outlined the Δ share column as one column; with Show share column off the Share change box was
    disabled (`Turn on Show share column first`) and a click on it changed nothing, while its
    sample kept `Δ share`; the Yearly Check format chip opened Notes with the Yearly format box
    focused. This found that the hover light overrode the mark and delayed a strike-out's red;
    fixed.*
19. **Example fallback and its warning (#73).** On the **Notes** page, pick Yesterday (or Last
    week, …, or So far) and tick a section your own hours do not have for that note (for example
    Tasks done on Yesterday with no tasks done, or Share change on Last year with no year before
    it): the data switch slides to Example on its own, the part glows and stays marked there, and
    a small warning under the data switch reads "<view> has no <section> to show, so the preview
    switched to Example." (a screen reader hears it: role=status). Clearing such a section in Last
    or So far switches likewise and strikes the part out in the Example, with "… to show it being
    removed." The warning stays until the next grid change or a pick on the data switch (a period
    pick keeps it). Sweep every applicable cell with Last picked before each tick: every tick shows
    its part somewhere. Repeat in a dark theme. — *automated: with every section on, Example lists
    every section each period can have, and own hours without a year before list no Share change
    on Last year while Example does, through `createEngine`. Checked by hand on 2026-12-22 in
    `/tmp/opencode/review-vault` (Obsidian 1.15.1, Hyprland) with real mouse clicks, marks and
    warnings recorded by a MutationObserver: with every section off, Last picked by a real click
    before each tick, all 50 applicable cells ticked row by row each marked their part; 47 in the
    Last view and three fell back to Example with the right warning (Yesterday: Tasks done and
    Tasks created; Last year: Share change). Clearing Yearly Share change on Last year switched to
    Example, struck the Δ share column out and showed the removal warning. Picking Last year
    cleared the warning; a fresh fallback's warning was cleared by the next tick (Yearly Total).
    On Daily, Today (So far) had no tasks: clearing and re-ticking Tasks done fell back with
    "Today has no Tasks done to show, …". Checked in Moonstone (light) and Obsidian (dark): the
    warning is the theme's warning colour with an alert icon, hidden when empty.*

## Gaps and notes

- Obsidian behavior is stubbed for the deterministic run above; loading was additionally
  verified against a real Obsidian 1.15.1 build (see **Real Obsidian load check**). The
  remaining manual GUI steps still need a human and a real window.
- Import (#48) has no by-hand check in a real Obsidian window recorded here.
- Backup discovery for Windows and macOS is implemented from Super Productivity's source but remains
  **unverified** on those platforms; only Linux Flatpak/XDG/snap paths have been exercised.
- The acceptance run found one inconsistency: the backfill command id was written with the plugin id
  already attached while the other three were bare, which would have produced a doubled prefix in the
  command palette. It was normalised to `backfill` so Obsidian's own prefixing applies uniformly.
