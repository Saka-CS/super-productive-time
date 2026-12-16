# Super Productive Time

An Obsidian community plugin that writes the hours you tracked in Super Productivity
into your period notes — daily, weekly, monthly, quarterly and yearly — and can
rewrite that block later without touching the rest of the note.

## What it does, and how the two apps split the work

Super Productivity tracks time. Obsidian is where the thinking happens. This plugin
is the bridge between them, and it keeps the two sides strictly apart:

| Super Productivity | Obsidian |
| --- | --- |
| Records hours per task, per day, per project | Holds the period notes a person actually reads |
| Writes an automatic backup every few minutes | Syncs the vault, including the derived hours snapshot |
| Is never modified by this plugin | Is only ever changed inside the hours block, or by creating a period note during a backfill |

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

Installing the plugin changes no files. Nothing is written until you create a period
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
and reloading Obsidian is all that is needed afterwards.

## Commands

All commands appear in the command palette under their names below. None of them
creates a note except the backfill, which asks first.

### Refresh tracked hours (this note)

Refreshes the hours block in the note you are looking at. If the note is not a
recognized period note, or contains duplicate or incomplete markers, a Notice
explains why and nothing is written. If the note changes while the refresh is
running, the write is refused rather than overwriting the newer content. Does not
create notes.

### Refresh tracked hours (all periods for today)

Refreshes the existing daily, weekly, monthly, quarterly and yearly notes that contain
today. Periods without a note for today are silently left alone — this command creates
nothing. Reports how many notes were refreshed and how old the snapshot is, e.g.
`Super Productive Time: refreshed 5 periodic notes for today (snapshot just now).`

### Refresh all periodic notes

Refreshes every recognized periodic note under the configured period folders. It never
creates a note and does not report missing ones; it repairs what exists. Notes with
ambiguous or malformed markers are counted as not refreshed and left untouched.
Reports the count and the snapshot age.

### Backfill tracked hours

Opens a warning-first dialog listing every period that has tracked hours, with a
checkbox, the number of notes it would create, the number it would modify, and a
per-row choice of **from template** or **block only** for notes it creates. The
summary states the totals before anything happens, e.g. `Creates 11 notes, modifies 3
notes`. Nothing is written until you confirm, and the dialog can write a subset of
the periods. See [Backfill](#backfill) below. This is the only command that creates
notes and folders.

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
  configured or explaining why it cannot be decorated.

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
- Each row is a period with a checkbox and its own counts; periods without tracked
  hours are not offered, and unconfigured periods appear disabled with the reason.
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
  age, e.g. `backfill created 6 notes, modified 2 notes, skipped 0 notes (snapshot just
  now).`

## On a phone

The plugin is enabled on mobile and behaves conservatively:

- It never reads Super Productivity backups there, because a phone cannot reach that
  folder. Rendering uses the snapshot the vault sync delivered.
- A new period note still gets the markers, so a later desktop refresh has somewhere
  to write. With no snapshot the block says `No tracked time.`; with a synced snapshot
  it shows the numbers and the Notice says how old the snapshot is
  (`snapshot 2 days old`).
- A note that already contains markers is never rewritten when it is created — this is
  what stops a stale phone from overwriting fresher numbers that arrived by sync.
- **Detect** is hidden, since detection needs a filesystem.

## Troubleshooting

**"Calendar Plus is not installed or enabled"** — install and enable Calendar Plus,
then reload Obsidian. Until then the plugin writes nothing.

**A period is reported as not configured** — the status panel and the backfill dialog
name the reason: disabled in Calendar Plus, no folder set in Calendar Plus, shares the
daily notes folder (the second daily series), or switched off in this plugin. Fix the
one you care about in Calendar Plus or in this plugin's own settings.

**No backups found** — use **Detect**, or type the directory that contains Super
Productivity's backups (normally files named `YYYY-MM-DD_HHmmss.json`). Any `.json`
file in that directory counts, and the newest one by file time is read. A wrong manual
path is reported and never breaks rendering, because the snapshot already in the vault
keeps being used.

**The snapshot cannot be read** — the status panel says so. The next desktop render
rebuilds it from the newest readable backup; a corrupt newest backup falls back to the
one before it. On mobile, wait for sync.

**Weeks look shifted** — weeks follow the app's week start and week numbering, which
Calendar Plus sets (`weekStart: locale` by default). The monthly breakdown labels weeks
by date range instead of number, so the label and the week key can never disagree.
Recognition reads a weekly filename format exactly as Calendar Plus does: when the
format mixes week tokens with month or day tokens (`YYYY-MM-[W]ww`), the month/day
tokens are stripped for the retry, and only the last `/` segment of a format is used.

**Windows and macOS backup detection is implemented but unverified.** The candidate
locations come from Super Productivity's source (roaming `%APPDATA%`, the MSIX
virtualised path, and `~/Library/Application Support`), but only the Linux Flatpak,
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
- The only file this plugin writes outside period notes is
  `super-productive-time/snapshot.json`, which lives inside the vault so any sync
  mechanism carries it.
- It never modifies Calendar Plus' configuration, Super Productivity's data, or any
  note outside the configured period folders.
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
