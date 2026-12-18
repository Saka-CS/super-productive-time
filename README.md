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
| Writes an automatic backup every few minutes | Syncs the vault, including the derived hours snapshot |
| Is never modified by this plugin | Is only ever changed inside the hours block, or by creating a periodic note during a backfill |

The plugin does not talk to Super Productivity while it runs. On desktop it reads the
newest backup in the backups folder, derives a small **hours snapshot** and writes it
into the vault at `super-productive-time/snapshot.json`. Every rendering — desktop or
phone — reads only that snapshot. On a phone the snapshot is whatever sync delivered.

Period configuration is not duplicated here: folders, filename formats, templates and
which periods are active all come from **Calendar Plus**, read live on every
operation. The plugin has no stylesheet. It ships one self-contained `main.js`,
generated from the modules in `src/` by `npm run build`, because Obsidian's plugin
loader does not resolve relative `require()` calls.

## Installation

1. Copy the whole `super-productive-time/` folder into your vault's plugin folder:

   ```
   <your vault>/.obsidian/plugins/super-productive-time/
   ```

   The folder must contain `manifest.json` and `main.js` — that is the entire
   installed plugin. `main.js` is already built and self-contained; the source
   lives in `src/` at the repository root and is not copied into the vault.
   There is nothing to compile before installing.

2. In Obsidian, open **Settings → Community plugins** (turn off Restricted mode if it
   is on) and enable **Super Productive Time**.

3. Open the plugin's settings once to check the status panel, described below.

Installing the plugin changes no files. Nothing is written until you create a periodic
note, refresh one, or run a backfill.

## First-run configuration

1. **Install and enable Calendar Plus first.** It owns the period folders, filename
   formats, templates and enabled flags. Configure them there:
   - the folder each period writes into,
   - the filename format (`YYYY-MM-DD`, `gggg-[W]ww`, `YYYY-MM`, `YYYY-[Q]Q`, `YYYY`),
   - an optional template per period,
   - which periods are enabled.
2. Enable this plugin. It reads that configuration live; changing a folder or format
   in Calendar Plus takes effect on the next operation, with no reload of this plugin.
3. Optionally point this plugin at a specific Super Productivity backups directory in
   **Backups directory**, or press **Detect** and let it find one. Leaving the field
   empty means "detect automatically".
4. The snapshot lives at `super-productive-time/snapshot.json` inside the vault. It has
   no setting and is created when the plugin loads on desktop; a render or backfill
   rebuilds it from the newest backup.

A period whose folder is empty, that is disabled in Calendar Plus, or that is switched
off in this plugin is skipped and reported. The plugin deliberately does not adopt
Calendar Plus' "empty folder means the whole vault" behaviour: a decorator must never
claim unrelated notes.

## The Calendar Plus dependency

Calendar Plus is required — but only for the decisions about *where* notes live.
If it is missing or disabled, the plugin still registers its four commands, explains
the missing dependency in a Notice, and performs no writes. Installing Calendar Plus
and reloading Obsidian is all that is needed afterwards. At load the Notice reads
`Super Productive Time: Calendar Plus is not installed or enabled. Install and enable
it, then reload Obsidian; periodic notes won't be updated until then.`

## Commands

All commands appear in the command palette under their names below. None of them
creates a note except the backfill, which asks first.

### Refresh tracked hours (this note)

Refreshes the hours block in the note you are looking at. If the note is not a
periodic note, or contains duplicate or incomplete markers, a Notice names the
specific cause, tells you what to change, and confirms that nothing was written. When
the filename identifies one period kind, the Notice names that period's setting — for
example a missing Daily folder in Calendar Plus, or a period switched off in this
plugin's settings. When the filename matches several period kinds or none, it gives
the generic "enable the periods you use and set their folders" guidance instead of
guessing. If the note changes while the refresh is running, the write is refused
rather than overwriting the newer content. Does not create notes.

### Refresh tracked hours (all periods for today)

Refreshes the existing daily, weekly, monthly, quarterly and yearly notes that contain
today. Periods without a note for today are silently left alone — this command creates
nothing. Reports how many notes were refreshed and how old the snapshot is, e.g.
`Super Productive Time: refreshed 5 periodic notes for today (snapshot just now).`
If Calendar Plus is missing or no period is ready, the summary gives the same specific
fix a single-note refresh would, e.g. `Super Productive Time: no periodic notes are ready
in Calendar Plus. Enable the periods you use and set their Daily, Weekly, Monthly,
Quarterly and Yearly folders in Calendar Plus settings, and check they are on in Super
Productive Time settings; nothing was written.`

### Refresh all periodic notes

Refreshes every recognized periodic note under the configured periodic-note folders. It never
creates a note and does not report missing ones; it repairs what exists. Notes with
ambiguous or malformed markers are counted as not refreshed and left untouched.
Reports the count and the snapshot age. If some notes fail, the summary keeps their
names and tells you where to find the cause, e.g. `Super Productive Time: refreshed 3
periodic notes (snapshot 2 hours old); 1 note could not be refreshed: 2026-W51. Refresh
those notes individually for details.`

### Backfill tracked hours

Opens a warning-first dialog listing every period that has tracked hours, with a
checkbox, the number of notes it would create, the number it would modify, and a
per-row choice of **from template** or **block only** for notes it creates. The
summary states the totals before anything happens, e.g. `Creates 11 notes, modifies 3
notes`. A period that cannot be decorated appears disabled with its cause, its fix and
`Nothing will be written.` Nothing is written until you confirm, and the dialog can
write a subset of the periods. See [Backfill](#backfill) below. This is the only
command that creates notes and folders.

## Settings

### Data

- **Backups directory** — the Super Productivity backups folder. Leave it empty to
  detect automatically on desktop. A manually set path wins over detection.
- **Detect** — scans Super Productivity's known locations (Flatpak, XDG config, snap,
  Windows roaming and MSIX, macOS Application Support), validates each candidate by
  the JSON backups it contains, and fills the field with the one holding the newest
  backup, by file time. Desktop only.
- **Status** — a read-only panel showing the snapshot path, its age (or why it is not
  available), the number of tracked days, the backups directory in use and whether it
  was set manually or detected, and a **Periods** list naming every period series as
  configured or explaining the cause and the setting that fixes it.

### Display

- **Heading text** — the heading written above the block. Empty omits the heading.
- **Heading level** — 1 to 6.
- **Decimal places** — 0, 1 or 2. Hours are shown as `3.50 h`.
- **Show share column** — adds a whole-percentage column to the per-project table.
- **Show zero-value rows** — includes weeks and months with no tracked hours in the
  monthly, quarterly and yearly breakdowns.
- **Insertion point** — **After frontmatter** (default) or **End of note**. Only affects
  where a *new* block is inserted; a block that already exists is rewritten where it is.

### Per period

For each of the five periods there is a **Tracked hours block** master switch and the
section toggles that period's shape can carry:

| Period | Total | Days worked | By project | By week | By month |
| --- | --- | --- | --- | --- | --- |
| Daily notes | on | — | on | — | — |
| Weekly notes | on | on | on | — | — |
| Monthly notes | on | on | on | on | — |
| Quarterly notes | on | on | on | — | on |
| Yearly notes | on | on | on | — | on |

Sections a period cannot carry are not offered, and the renderer refuses them even if
a hand-edited settings file asks for them. Switching a period off here does not change
Calendar Plus; it only stops this plugin decorating that period.

## Period shapes

The defaults reproduce these shapes, in this order:

- **Daily** — total, then the per-project table. "Days worked" is meaningless for a
  single day, so it is not offered at all.
- **Weekly** — total, days worked, per-project table.
- **Monthly** — total, days worked, per-project table, then the month split by work
  week. Week rows are clipped to the month and labelled by date range (`Dec 1–5`), not
  by week number.
- **Quarterly** and **yearly** — total, days worked, per-project table, then a
  short-month table that omits months without tracked hours unless zero-value rows are
  enabled.

Hours come from leaf tasks only (a parent's recorded time is the sum of its children),
are attributed to their project, and work with no project falls back to `Inbox`.
Project titles have pipes and newlines escaped so a title can never break a table.
Shares are whole percentages of the period total; project rows are ordered by hours
descending. A period with no tracked hours says `No tracked time.` rather than showing
an empty table.

The week convention — which day a week starts on, and which week is number one — is the
app's global moment convention, the same one Calendar Plus configures. This plugin does
not introduce a second one.

## Backfill

The backfill writes history. It never does so silently:

- It opens a dialog stating the exact totals, e.g. `Creates 11 notes, modifies 3 notes`.
  The plan is read-only, so cancelling leaves the vault byte-identical.
- Each row is a period with a checkbox and its own counts. A note is planned for a
  period key with tracked hours, or with focus sessions or tasks done when that
  period's Focus sessions or Tasks done section is enabled; with both sections off a
  period stays hours-only. Periods with nothing to show are not offered. A period that cannot be decorated appears disabled with the
  cause, its fix and the consequence, e.g. `Daily: no Daily folder is set in
  Calendar Plus. Set the Daily folder in Calendar Plus settings. Nothing will be
  written.`
- Notes it **creates** are either **from template** (the period's Calendar Plus
  template, with `{{date}}`, `{{title}}`, `{{yesterday}}`, `{{monday:…}}` and friends
  resolved) or **block only** (the note contains nothing but the hours block).
- Existing notes **without** a block are modified by inserting the block at the
  configured insertion point; their bytes outside the block are untouched.
- Notes **with** a block are skipped, so running the backfill twice is harmless.
- Notes with **ambiguous or malformed** markers are also skipped and counted, so
  the summary never claims a note it could not safely change.
- A note that exists but cannot be read is skipped rather than recreated, and a
  note that appears while the backfill runs is never overwritten.
- Afterwards a Notice reports created, modified and skipped counts and the snapshot
  age, e.g. `Super Productive Time: backfill created 6 notes, modified 2 notes,
  skipped 0 notes (snapshot just now).`

An empty or stopped backfill always says why and what to do next:

- Nothing to backfill: `Super Productive Time: there are no tracked hours or enabled activity to backfill.
  Track time in Super Productivity and refresh the snapshot, then try again.`
- Nothing selected: `Super Productive Time: nothing was selected; no notes were
  written. Select at least one period and try again.`
- Snapshot lost between planning and writing: `Super Productive Time: no hours snapshot
  is available; nothing was written. Refresh on desktop or wait for sync, then try
  again.`
- Some notes failed: the result keeps the honest counts and adds `Run the backfill
  again to retry failed notes.`, e.g. `Super Productive Time: backfill created 6 notes,
  modified 2 notes, skipped 0 notes (snapshot just now); 1 note could not be written.
  Run the backfill again to retry failed notes.`

## On a phone

The plugin is enabled on mobile and behaves conservatively:

- It never reads Super Productivity backups there, because a phone cannot reach that
  folder. Rendering uses the snapshot the vault sync delivered.
- A new periodic note still gets the markers, so a later desktop refresh has somewhere
  to write. With no snapshot the block says `No tracked time.`; with a synced snapshot
  it shows the numbers and the Notice says how old the snapshot is
  (`snapshot 2 days old`).
- Refreshing an existing block with no snapshot leaves it byte-identical and says
  `Super Productive Time: no hours snapshot is available; left the existing block in
  2026-12-14 unchanged. Refresh on desktop or wait for sync.`
- A note that already contains markers is never rewritten when it is created — this is
  what stops a stale phone from overwriting fresher numbers that arrived by sync.
- The settings status panel explains the same recovery path: refresh a periodic note on
  desktop to create or rebuild the snapshot, or wait for sync on mobile.
- **Detect** is hidden, since detection needs a filesystem.

## Troubleshooting

Every diagnostic Notice starts with `Super Productive Time: ` and follows one
contract: say what happened, name the specific cause, say what happened to the vault
(`nothing was written`, `the note was left unchanged`, `nothing will be written` or
`no notes were changed`), and give one next step when you can act. A refusal never
changes the note.

### A note is not recognized as a periodic note

A note is a periodic note only when it sits in the folder Calendar Plus configured for
its period and its title parses as that period's filename format. When that check
fails, the plugin matches the note's basename against every Calendar Plus series'
configured format. Exactly one matching period kind lets it name the setting to fix;
zero or several matching kinds fall back to the generic guidance rather than guessing.
The settings status panel and backfill dialog use the same cause and fix; a period row
reads e.g. `Daily: not configured — no Daily folder is set in Calendar Plus. Set the
Daily folder in Calendar Plus settings.`

- **Calendar Plus is missing or disabled.** At load the Notice reads `Super
  Productive Time: Calendar Plus is not installed or enabled. Install and enable it,
  then reload Obsidian; periodic notes won't be updated until then.` A refresh adds the
  consequence: `Super Productive Time: this note isn't a periodic note: Calendar Plus
  is not installed or enabled. Install and enable Calendar Plus, then reload Obsidian;
  nothing was written.`
- **The period's folder is missing.** The triggering case reads `Super Productive Time:
  this note isn't a periodic note: no Daily folder is set in Calendar Plus. Set the
  Daily folder in Calendar Plus settings; nothing was written.` The same wording names
  Weekly, Monthly, Quarterly or Yearly when the filename identifies that period.
- **The period is disabled in Calendar Plus.** `Super Productive Time: this note isn't
  a periodic note: Daily is disabled in Calendar Plus. Enable Daily in Calendar Plus
  settings; nothing was written.`
- **The period is switched off in this plugin.** `Super Productive Time: this note
  isn't a periodic note: Daily is switched off in Super Productive Time. Turn Daily
  back on in Super Productive Time settings; nothing was written.`
- **The note is outside every configured folder.** A recognizable daily note elsewhere
  gets `Super Productive Time: this note isn't a periodic note: it isn't inside a
  configured Daily folder. Move it into the Daily folder or change the Daily folder in
  Calendar Plus settings; nothing was written.` When the period kind is unknown, the
  message says `it isn't inside a configured periodic-notes folder` and asks you to
  move the note or set its folder in Calendar Plus settings.
- **The title does not match the filename format.** Inside one series' folder the
  format is named: `Super Productive Time: this note isn't a periodic note: its title
  doesn't match the Daily filename format (YYYY-MM-DD). Rename the note to match that
  format or change the format in Calendar Plus settings; nothing was written.` If
  several series share the folder, the message stays generic.
- **No period is ready and the filename matches no period, or more than one.** The
  generic fallback reads `Super Productive Time: this note isn't a periodic note
  because no periodic notes are ready in Calendar Plus. Enable the periods you use and
  set their Daily, Weekly, Monthly, Quarterly and Yearly folders in Calendar Plus
  settings, and check they are on in Super Productive Time settings; nothing was
  written.`
- **The second daily series shares the Daily folder.** The status panel says `Second
  daily: not configured — Second daily uses the same folder as Daily. Choose a
  different folder for Second daily in Calendar Plus settings, or turn it off.`
- **No filename format is set.** A backfill row names the missing format: `Monthly
  notes: no Monthly filename format is set in Calendar Plus. Set a filename format for
  Monthly in Calendar Plus settings. Nothing will be written.`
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

The plugin renders only from the hours snapshot in the vault. On desktop it rebuilds
that snapshot from the newest readable Super Productivity backup; on mobile it waits
for sync. A failure here is reported but never deletes a snapshot that already exists.

- **Detect finds nothing.** `Super Productive Time: no Super Productivity backups were
  found (no Super Productivity backups were found in the known locations). Check the
  backup folder or enter its path in Super Productive Time settings.`
- **A new note has no readable backup.** `Super Productive Time: no readable Super
  Productivity backup was found; the note was left unchanged. Choose your backup folder
  in Super Productive Time settings or use Detect, then try again.`
- **A refresh has no snapshot.** `Super Productive Time: no hours snapshot is
  available; the note was left unchanged. Refresh on desktop after choosing your Super
  Productivity backup folder, or wait for sync on mobile.`
- **The backups directory is invalid or unreadable.** The status panel keeps the cause
  and says `Use Detect or correct the backup folder in Super Productive Time settings.`
  When no backups are found at all it says `Use Detect or enter the backup folder in
  Super Productive Time settings.`
- **The snapshot is missing or unreadable.** The status panel says `Refresh a periodic
  note on desktop to create a snapshot` or `Refresh a periodic note on desktop to
  rebuild it; on mobile, wait for sync.` The next desktop render rebuilds from the
  newest readable backup; a corrupt newest backup falls back to the one before it.
- Manually setting the folder wins over detection. A wrong manual path is reported and
  never breaks rendering, because the snapshot already in the vault keeps being used.
  Any `.json` file in the folder counts, and the newest one by file time is read.

### Weeks look shifted

Weeks follow the app's week start and week numbering, which Calendar Plus sets
(`weekStart: locale` by default). The monthly breakdown labels weeks by date range
instead of number, so the label and the week key can never disagree. Recognition reads
a weekly filename format exactly as Calendar Plus does: when the format mixes week
tokens with month or day tokens (`YYYY-MM-[W]ww`), the month/day tokens are stripped
for the retry, and only the last `/` segment of a format is used.

### An unexpected failure

When something the plugin did not anticipate fails, the message still states the
failure and ends with the standard sentence `Try again; if this keeps happening,
report this message.` The refresh, bulk-refresh, backfill-plan, backfill-execution and
settings-save catch-alls all use it. For example, a refresh that throws says `Super
Productive Time: the hours block could not be refreshed. Try again; if this keeps
happening, report this message.` A new note whose decoration fails is more specific:
`Super Productive Time: the new note could not be decorated. Run "Refresh tracked hours
(this note)" to try again; if it keeps failing, report this message.` Unknown internal
reasons are never shown as raw codes; the message falls back to understandable text.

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
- Existing-note writes go through Obsidian's atomic process operation. A note that
  changes during a refresh is not overwritten; the refresh is skipped and reported as
  changed during the write.
- The only file this plugin writes outside periodic notes is
  `super-productive-time/snapshot.json`, which lives inside the vault so any sync
  mechanism carries it.
- It never modifies Calendar Plus' configuration, Super Productivity's data, or any
  note outside the configured periodic-note folders.
- Every failure — missing dependency, unconfigured period, unreadable backup, stale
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
folder is the distribution: only `manifest.json` and `main.js` are installed. A test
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
