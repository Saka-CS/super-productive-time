# Super Productive Time

An Obsidian plugin that writes the hours you tracked in [Super Productivity](https://super-productivity.com) into your periodic notes.

Integrate and work seamlessly with templates and periodic notes.

You choose what each kind of note shows:

<div align="center">
  <img src="docs/images/weekly-note.png" alt="A weekly note: tracked hours at the top, then a line, then the user's own note template" width="45%">
  <img src="docs/images/settings-sections.png" alt="The settings table with sections as rows and daily, weekly, monthly, quarterly and yearly notes as columns" width="45%">
</div>

## What it does

When you create a daily, weekly, monthly, quarterly or yearly note, the plugin adds a block with your tracked hours. You can refresh the block later. The rest of the note stays as you wrote it and follow your template.

The numbers come from the backups that Super Productivity saves on your computer. The plugin read and store a copy of it to enable the plugin to work with mobile devices.

## Install

The plugin is not in Obsidian's community plugin list yet, so you copy it in by hand. It needs Obsidian 1.11 or later.

1. Download this repository.
2. Copy its `super-productive-time` folder into your vault's `.obsidian/plugins/` folder.
3. In Obsidian, open **Settings → Community plugins** and turn on **Super Productive Time**.

## Set up

Open **Settings → Super Productive Time**.

1. On the **Notes** page, switch on each kind of note you use and choose its folder. Check that the filename format matches your note titles. A daily format may put part of the date in folders, such as `YYYY/MM/DD`, but it must include the year, month and day. [Filename formats](docs/filename-formats.md) lists the formats that work for the other notes.
2. On the **General** page, set the first day of your week.
3. Look at the setup health card at the top of **General**. It names anything that is missing and has a button to fix it.

The plugin looks for your Super Productivity backups by itself. If it can't find them, enter the folder under **Backups directory**.

If you already use Calendar Plus, Periodic Notes, Calendar or the core Daily notes plugin, you can copy its settings with **Import settings from** on the **Notes** page.

## Commands

Run these from the command palette.

| Command                                       | What it does                                           |
| --------------------------------------------- | ------------------------------------------------------ |
| Refresh tracked hours (this note)             | Updates the open note.                                 |
| Refresh tracked hours (all periods for today) | Updates the existing notes that include today.         |
| Refresh all periodic notes                    | Updates every existing periodic note.                  |
| Backfill tracked hours                        | Adds hours to past notes and creates the missing ones. |

Backfill can change many notes at once, so back up your vault first. It shows how many notes it will create and change, and writes nothing until you confirm.

## What a note can show

You choose the sections for each kind of note on the **Notes** page, which also shows a preview. This is the preview of a yearly note, filled with the plugin's built-in example data:

<p align="center">
  <img src="docs/images/yearly-preview.png" alt="Preview of a yearly note with totals, hours per project, hours per month and hours per weekday" width="45%">
</p>

- **On by default:** total hours, tasks done, tasks created and hours per project. Longer periods also show tracked days, and monthly, quarterly and yearly notes add a table by week or month.
- **Off by default:** average per tracked day, weekend share, focus sessions, comparison with the last period, change in each project's share, and hours by weekday.

The images on this page show a customized setup, not the defaults. The heading, decimal places and position of the block are on the **Display** page.

## Sync and phones

Your computer reads the backups and saves the hours in `.obsidian/plugins/super-productive-time/snapshot.json` (Inside the plugin settings). The plugin works on mobile too, but a phone can't read the backups. It needs that file, so your sync tool must include the plugin folder.

- **Obsidian Sync:** turn on **Settings → Sync → Vault configuration sync → Installed community plugins** on every device. Then restart Obsidian on the phone.
- **Remotely Save:** turn on **Sync Config Dir (experimental)** in its advanced settings on every device. This syncs the whole config folder, including the settings of your other plugins.
- **iCloud, Syncthing or git:** this works unless you excluded the `.obsidian` folder.

All devices must use the same config folder name. If you uninstall the plugin, the file is deleted too. Your computer builds it again after you reinstall.

## Common problems

**No hours appear in a note.** Check that this kind of note is switched on, that the note is in the folder you chose, and that its title matches the filename format (for a daily format such as `YYYY/MM/DD`, its folders must match too). A note gets a block only if at least one section that is on has something to show. A period with no tracked hours needs tasks done or focus sessions, with that section on.

**The phone shows no hours.** The snapshot file has not reached it. See [Sync and phones](#sync-and-phones).

**The weeks look shifted.** Set the same first day of the week here and in the tool that creates your weekly notes. Use `gggg` and `ww` in the weekly format, not `GGGG` and `WW`. [Filename formats](docs/filename-formats.md) explains why.

**The plugin says the hours markers need repair.** The block must have one start marker and one end marker, in that order. Fix the line named in the message, then refresh the note.

**The plugin says a code fence is not closed.** Everything after that fence counts as code, so an hours block there would not work. Close the fence on the line named in the message, then refresh the note.

**Backups are not found on Windows or macOS.** Automatic detection there is unverified. It has only been tested on Linux. Enter the folder under **Backups directory** instead.

## Safety

- In an existing note, the plugin changes only the text between `<!-- sp-hours:start -->` and `<!-- sp-hours:end -->`. If there is no block yet, it inserts one.
- If the markers are damaged or duplicated, it writes nothing and tells you why.
- It never changes Super Productivity's data or another plugin's settings.

## Development

```
npm install
npm run build       # type checks, then builds super-productive-time/main.js from src/
npm run dev         # rebuilds on every change, for trying things out
npm test            # type checks, then runs the tests
npm run acceptance  # tests the plugin in a throwaway vault
```

The tests load the TypeScript source directly, which needs Node 22.18 or later. Run `npm run build` after every change in `src/`, and before committing: `npm run dev` leaves a bundle with a source map in it. The design decisions are in [docs/adr](docs/adr).

## License

[MIT](LICENSE)
