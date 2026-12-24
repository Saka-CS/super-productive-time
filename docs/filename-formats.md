# Filename formats

The plugin reads the date of a weekly, monthly, quarterly or yearly note from its filename. If a format can give the wrong date, the plugin writes no hours for that kind of note until you change the format.

## Formats that work

| Note | Format | Example |
| --- | --- | --- |
| Weekly | `gggg-[W]ww` | `2026-W51` |
| Monthly | `YYYY-MM` | `2026-12` |
| Quarterly | `YYYY-[Q]Q` | `2026-Q4` |
| Yearly | `YYYY` | `2026` |

Set the same format in the tool that creates your notes. Otherwise the plugin will not recognize the notes that tool creates.

## Why `YYYY-[W]ww` fails

`YYYY` is the calendar year. `gggg` is the year the week belongs to. They differ in a week that spans New Year.

With weeks starting on Monday, the week of 30 December 2024 is week 1 of 2025. `YYYY-[W]ww` names it `2024-W01` on 30 December. The week of 1 January 2024 has the same name. `gggg-[W]ww` names them `2025-W01` and `2024-W01`.

Use `gggg` only in weekly formats. The other formats need `YYYY`.

## Why `GGGG`, `WW`, `W` and `E` fail

These are ISO week tokens. The plugin does not support ISO week numbers, for two reasons:

- ISO weeks always start on Monday. They ignore the first day of the week you chose in the settings.
- ISO numbers weeks differently. Its week 1 contains the year's first Thursday. The plugin's week 1 contains 1 January.

The numbers can differ even if your weeks start on Monday. The week of 4 January 2027 is `2027-W01` in ISO and `2027-W02` in the plugin.

## Why the year must be in the filename

The plugin does not read the year from a folder for these notes. With `gggg/[W]ww` or `YYYY/MM`, the filename is only `W51` or `12`, which fits every year. You can keep the year folder if the filename has the year too, as in `gggg/gggg-[W]ww` or `YYYY/YYYY-MM`.

## Notes you already have

The plugin never renames notes. Back up your vault before you rename them.

**From `YYYY-[W]ww`.** Check your `W01` notes. A note for a week that spans New Year may have the old year in its name. It may also hold text from two different weeks, which you must split by hand.

**From ISO tokens.** If your weeks start on Monday, compare each note's week with the plugin's number. In some years, such as 2027, every number is one higher in the plugin. Start with the newest note, so that a new name is never already taken. If your weeks start on another day, the note will cover slightly different days after the change.

**From a year that is only in the folder.** Add the year to each filename.
