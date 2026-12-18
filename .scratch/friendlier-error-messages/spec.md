# Friendlier, actionable error messages

Status: completed
Type: spec
Created: 2026-12-16

## Problem Statement

When a person refreshes or creates a periodic note, the plugin sometimes refuses with a message that is technically true but does not tell them what to change. The triggering case was a daily note where Calendar Plus had Daily notes enabled but no Daily folder set. The Notice said:

> Super Productive Time: this note is not a recognised period note: no period is configured in Calendar Plus; nothing was written.

The person could not tell that the Daily folder was the missing setting, or where to set it. The same problem appears across the plugin:

- A generic reason masks the specific per-period reason, so the Notice does not name the setting to fix.
- Most failure messages state what happened but give no next step.
- The same cause is worded differently in single-note Notices, bulk refresh summaries, the settings status panel, backfill rows, and backup detection.
- Some catch-all failures say only that an operation failed, with no cause or next step.
- Raw internal reason codes can leak into user-facing text when a reason has no mapping.
- The term "period note" is used without explaining the concrete condition that failed.

The vault stays safe — failures are non-destructive — but a person is left guessing how to make the plugin work.

## Solution

Give every user-facing diagnostic message one clear structure: say what happened in plain language, name the specific cause, state whether anything was written, and give one concrete next step whenever the person can fix it.

Use **Periodic note** as the one canonical term everywhere: glossary, README, user-facing messages, and commands. When a note cannot be recognised, infer its period kind from its filename format when that is unambiguous and tell the person exactly which setting to fix, such as setting the Daily folder in Calendar Plus. When the period kind cannot be determined, fall back to a generic message that still tells the person to configure the period folders and enable the periods they use.

Drive all wording from one internal message catalog keyed by the existing stable reason codes, with each surface adding its context-specific consequence (`nothing was written`, `the note was left unchanged`, `nothing will be written`). Status panel rows, backfill warnings, detection failures, startup notices, and catch-all failures use the same cause and remediation text. Unknown reasons never expose raw codes.

Keep all existing non-destructive behaviour, marker contract, snapshot behaviour, settings shape, and internal reason codes unchanged. Update the troubleshooting documentation, tests, and committed plugin bundle to match.

## User Stories

1. As someone refreshing a daily note whose Daily folder is missing in Calendar Plus, I want the Notice to say that no Daily folder is set and tell me to set it in Calendar Plus settings, so that I know exactly how to fix the problem.
2. As someone refreshing a weekly note whose Weekly folder is missing, I want the Notice to name the Weekly folder setting, so that I do not have to infer which period is broken.
3. As someone refreshing a monthly, quarterly, or yearly note whose folder is missing, I want the Notice to name that period and its folder setting, so that the guidance is specific for every period kind.
4. As someone whose note title matches a period whose folder is set but which is disabled in Calendar Plus, I want the Notice to tell me to enable that period in Calendar Plus settings, so that I fix the actual blocker.
5. As someone whose note matches a period that is switched off in Super Productive Time settings, I want the Notice to tell me to turn that period back on in this plugin's settings, so that I look in the right app.
6. As someone whose Second daily series uses the same folder as Daily notes, I want the status and backfill text to say so and tell me to choose a different folder or turn Second daily off, so that I understand the conflict.
7. As someone with a period that has no filename format configured, I want the backfill row to name the missing format and the period, so that I can set the filename format in Calendar Plus.
8. As someone refreshing a note when multiple periods are unusable and the note type cannot be determined from its filename, I want a generic message that still tells me to configure the period folders I use and enable those periods, so that I am never left with only "no period is configured".
9. As someone refreshing a note with a uniquely recognisable filename format, I want the plugin to infer the period kind even when that period's folder is missing, so that the specific remedy is shown instead of the generic one.
10. As someone whose filename format matches more than one period kind, I want the plugin to fall back to the generic message rather than guess wrongly, so that I am not sent to the wrong setting.
11. As someone whose note is outside every configured periodic-notes folder, I want the Notice to explain that it is outside the configured folder and, when the filename identifies the period, name that folder, so that I know to move the note or update the folder setting.
12. As someone whose note lives in the right folder but has the wrong title format, I want the Notice to name the expected filename format when it is known, so that I can rename the note or change the format in Calendar Plus settings.
13. As someone trying to refresh a non-Markdown file, I want the Notice to explain that only Markdown notes can hold a tracked-hours block and tell me to open a Markdown note, so that I understand the limitation.
14. As someone without Calendar Plus installed or enabled, I want every affected surface to tell me to install and enable Calendar Plus and reload Obsidian, so that I have the same clear fix everywhere.
15. As someone whose note has duplicate start or end markers, I want the Notice to keep the line number and tell me to leave one marker pair before trying again, so that I preserve the strict marker contract.
16. As someone whose note has a start marker without an end marker, I want the Notice to say to add an end marker after it, so that I know how to repair the note.
17. As someone whose note has an end marker without a start marker, I want the Notice to say to add a start marker before it, so that I know how to repair the note.
18. As someone whose markers are in reverse order, I want the Notice to keep both line numbers and tell me to put the start marker before the end marker, so that the fix is obvious.
19. As someone with unclosed YAML frontmatter, I want the Notice to tell me to close it with `---`, so that I can repair the frontmatter.
20. As someone whose markers cannot be read safely, I want the Notice to tell me to check the markers and try again while still saying nothing was written.
21. As someone whose note changed while the hours block was being written, I want the Notice to tell me to refresh again, so that I know the retry is safe.
22. As someone whose note could not be read, I want the Notice to tell me to check that it still exists and try again, so that I know what to verify.
23. As someone with no readable Super Productivity backup on desktop, I want the Notice to tell me to choose the backup folder in Super Productive Time settings or use Detect, so that I can restore rendering.
24. As someone on mobile with no hours snapshot in the vault, I want the Notice to say to refresh on desktop or wait for sync, so that I know why the block was left unchanged.
25. As someone running bulk refresh when Calendar Plus is missing or no periods are ready, I want the summary Notice to give the same specific or generic fix as a single-note Notice, so that the command is not a dead end.
26. As someone running bulk refresh where some notes fail, I want the summary to keep naming the failed notes and tell me to refresh them individually for details, so that I can find the specific cause.
27. As someone reading bulk refresh successes, I want the summary to use "periodic note" consistently while keeping counts and snapshot age unchanged, so that terminology is stable.
28. As someone opening Super Productive Time settings, I want each unconfigured period row to show the specific cause and the setting to fix, so that the status panel is actionable rather than only diagnostic.
29. As someone whose snapshot is unavailable in settings, I want the row to say why and tell me how to rebuild it on desktop or wait for sync on mobile, so that I know how to make it available again.
30. As someone whose manual backups directory is invalid or unreadable, I want the status panel to tell me to use Detect or correct the folder in Super Productive Time settings, so that I am not left with only "could not be used".
31. As someone whose backups directory cannot be checked or whose settings cannot be saved, I want the failure to tell me to try again and report the message if it keeps happening, so that unexpected failures have a next step.
32. As someone using Detect on desktop when no backups are found, I want the Notice to keep the detection reason and tell me to check the backup folder or enter its path in Super Productive Time settings, so that the fallback is clear.
33. As someone whose backfill row is disabled, I want the row to show the specific cause, its fix, and that nothing will be written, so that I understand what to change before running backfill.
34. As someone running backfill with nothing selected, I want the Notice to tell me to select at least one period and try again, so that I know how to proceed.
35. As someone running backfill with no tracked hours, I want the Notice to tell me to track time in Super Productivity and refresh the snapshot, so that I know why there is nothing to backfill.
36. As someone whose backfill finishes with failed notes, I want the result to keep honest counts and tell me to run the backfill again to retry them, so that partial failures have a next step.
37. As someone whose backfill loses the snapshot between planning and execution, I want the Notice to say no snapshot is available and to refresh on desktop or wait for sync before trying again, so that I know what happened.
38. As someone encountering an unexpected failure in refresh, backfill, note creation, or settings, I want the message to state the failure and tell me to try again or report the message if it keeps happening, so that there is always a next step.
39. As someone creating a new note and seeing decoration fail, I want the Notice to tell me to run Refresh tracked hours (this note), so that I have an immediate recovery path.
40. As someone reading the troubleshooting section, I want it to use "Periodic note" terminology and document the new causes and fixes, so that the docs match what the plugin says.
41. As someone whose data is read-only, I want these changes to alter only wording and diagnostics, not write behaviour, marker handling, snapshot format, or settings shape, so that existing safety guarantees remain intact.
42. As a maintainer, I want one shared catalog keyed by stable reason codes so that the same cause cannot drift into different wording on different surfaces.
43. As a maintainer, I want raw reason codes never shown to people, so that adding a reason without prose falls back to understandable generic text.
44. As a maintainer, I want the full message catalog captured in this spec, so that implementation can change wording without re-deciding behaviour.
45. As a maintainer, I want tests at the existing engine and acceptance seams, with the regenerated bundle committed, so that wording, status panel, and packaged plugin behaviour are verified together.
46. As a person opening the command palette, I want the command name to say "periodic notes" rather than "period notes", so that the same vocabulary appears everywhere.

## Implementation Decisions

**Message contract.** Every diagnostic message after the existing `Super Productive Time: ` prefix states, in order where applicable:

1. what happened, in plain language;
2. the specific cause, including line numbers, period labels, or filename formats when known;
3. the consequence for the vault (`nothing was written`, `the note was left unchanged`, `nothing will be written`, `no notes were changed`);
4. one concrete next step when the person can act.

Tone stays direct, plain, and conversational, matching the README. No emoji, no exclamation marks, no blame. Success summaries keep their existing factual style.

**One shared internal message catalog.** A single internal module owns reason prose, remediation hints, period labels, and the standard unexpected-failure sentence. Single-note decoration, bulk refresh, periodic status, backup detection, settings panel, backfill rows/results, startup notices, and adapter catch blocks consume it. Existing reason codes remain the keys and keep their current values. The catalog is internal, not a new public engine API.

**Remediation fragments.** The catalog supplies a cause and a hint per reason code, parameterised by the period label (`Daily`, `Second daily`, `Weekly`, `Monthly`, `Quarterly`, `Yearly`):

| Reason code | Cause text | Hint |
| --- | --- | --- |
| `calendar-plus-missing` | Calendar Plus is not installed or enabled | Install and enable Calendar Plus, then reload Obsidian. |
| `disabled-in-calendar-plus` | `{Period}` is disabled in Calendar Plus | Enable `{period}` in Calendar Plus settings. |
| `empty-folder` | no `{period}` folder is set in Calendar Plus | Set the `{period}` folder in Calendar Plus settings. |
| `same-folder-as-daily` | Second daily uses the same folder as Daily | Choose a different folder for Second daily in Calendar Plus settings, or turn it off. |
| `disabled-in-settings` | `{Period}` is switched off in Super Productive Time | Turn `{period}` back on in Super Productive Time settings. |
| `empty-format` | no `{period}` filename format is set in Calendar Plus | Set a filename format for `{period}` in Calendar Plus settings. |
| `not-configured` | `{Period}` is not configured | Choose a folder for `{period}` in Calendar Plus settings. |
| unknown/unmapped | `{Period}` is not configured as expected | Check the period in Calendar Plus settings and in Super Productive Time settings. |

Raw reason codes never appear in any user-facing string. Any missing mapping uses the unknown row.

**Period-note type inference.** When a note cannot be recognised and its period kind is not already known from its folder, match the note's basename without `.md` against every Calendar Plus series' configured filename format, using the same effective-format and weekly-format rules already used for recognition. Collapse `secondDaily` into the `daily` period kind.

- Exactly one period kind matches: use that kind's specific reason and hint.
- Zero or several period kinds match: use the generic message.
- For `no-configured-period`, select the matching kind's series in series order, preferring an enabled series, and show that series' blocking reason.
- For `not-in-period-folder`, match by basename to name the period kind and its folder setting when unambiguous.
- For `title-does-not-match-format`, the folder already identifies the candidate series; if exactly one series is involved, include its configured format in the message. If several are involved, stay generic.
- Recognition outcomes and reason codes keep their current shape; diagnostic metadata may be added to carry the inferred period kind/series and format without changing the recognised/not-recognised contract.

**Terminology.** **Periodic note** replaces **Period note** as the canonical term in `GLOSSARY.md`, README, code comments, user-facing messages, and the user-facing command name for refreshing all periodic notes. Internal identifiers and reason codes stay unchanged. User-facing plural/singular summaries say "periodic note(s)".

**Full message catalog (before → after).** All messages below are shown after the existing `Super Productive Time: ` Notice prefix unless marked as panel/modal copy.

### Single-note recognition and decoration

| Surface / trigger | Before | After |
| --- | --- | --- |
| Not recognised, inferred period has a missing folder | `this note is not a recognised period note: no period is configured in Calendar Plus; nothing was written.` | `this note isn't a periodic note: no Daily folder is set in Calendar Plus. Set the Daily folder in Calendar Plus settings; nothing was written.` |
| Not recognised, inferred period is disabled in Calendar Plus | Same generic before text | `this note isn't a periodic note: Daily is disabled in Calendar Plus. Enable Daily in Calendar Plus settings; nothing was written.` |
| Not recognised, inferred period is disabled in this plugin | Same generic before text | `this note isn't a periodic note: Daily is switched off in Super Productive Time. Turn Daily back on in Super Productive Time settings; nothing was written.` |
| Not recognised, no periods ready and type cannot be inferred | `this note is not a recognised period note: no period is configured in Calendar Plus; nothing was written.` | `this note isn't a periodic note because no periodic notes are ready in Calendar Plus. Enable the periods you use and set their Daily, Weekly, Monthly, Quarterly and Yearly folders in Calendar Plus settings, and check they are on in Super Productive Time settings; nothing was written.` |
| Not recognised, Calendar Plus missing | `this note is not a recognised period note: Calendar Plus is not installed or enabled; nothing was written.` | `this note isn't a periodic note: Calendar Plus is not installed or enabled. Install and enable Calendar Plus, then reload Obsidian; nothing was written.` |
| Not recognised, outside configured folders, period inferred | `this note is not a recognised period note: it is not inside a configured period folder; nothing was written.` | `this note isn't a periodic note: it isn't inside a configured Daily folder. Move it into the Daily folder or change the Daily folder in Calendar Plus settings; nothing was written.` |
| Not recognised, outside configured folders, type unknown | Same before text | `this note isn't a periodic note: it isn't inside a configured periodic-notes folder. Move it into a configured folder or set its folder in Calendar Plus settings; nothing was written.` |
| Not recognised, title format mismatch with known series | `this note is not a recognised period note: its title does not match the configured period format; nothing was written.` | `this note isn't a periodic note: its title doesn't match the Daily filename format (YYYY-MM-DD). Rename the note to match that format or change the format in Calendar Plus settings; nothing was written.` |
| Not recognised, title format mismatch with unknown/several series | Same before text | `this note isn't a periodic note: its title doesn't match the configured filename format. Rename the note to match the format or change it in Calendar Plus settings; nothing was written.` |
| Not recognised, not Markdown | `this note is not a recognised period note: it is not a Markdown note; nothing was written.` | `this note isn't a periodic note because it isn't a Markdown (.md) file. Open a Markdown note and try again; nothing was written.` |
| Already up to date | `{key} is already up to date ({age}).` | Unchanged |
| Note changed during write | `{key} changed while the hours block was being written; nothing was written.` | `{key} changed while the hours block was being written. Refresh it again; nothing was written.` |
| Note could not be read | `the note could not be read; nothing was written.` | `the note could not be read. Check that it still exists and try again; nothing was written.` |
| Decoration catch-all | `the hours block could not be written; nothing was changed.` | `the hours block could not be written; nothing was changed. Try again; if this keeps happening, report this message.` |
| Desktop no readable backup (create) | `no readable Super Productivity backup was found; the note was left unchanged.` | `no readable Super Productivity backup was found; the note was left unchanged. Choose your backup folder in Super Productive Time settings or use Detect, then try again.` |
| Desktop no snapshot (refresh/create) | `no hours snapshot is available; the note was left unchanged.` | `no hours snapshot is available; the note was left unchanged. Refresh on desktop after choosing your Super Productivity backup folder, or wait for sync on mobile.` |
| Mobile no snapshot with existing block | `no hours snapshot is available; left the existing block in {key} unchanged.` | `no hours snapshot is available; left the existing block in {key} unchanged. Refresh on desktop or wait for sync.` |
| Success create/refresh | `added hours block to {key} ({age}).` / `refreshed hours block in {key} ({age}).` | Unchanged (including optional ignored-marker-shaped-text sentence) |

### Marker contract

| Trigger | Before | After |
| --- | --- | --- |
| More than one start marker | `the hours markers are ambiguous: more than one start marker was found (line N); nothing was written.` | `the hours markers are ambiguous: more than one start marker was found (line N). Leave one start marker and one end marker, then try again; nothing was written.` |
| More than one end marker | `the hours markers are ambiguous: more than one end marker was found (line N); nothing was written.` | `the hours markers are ambiguous: more than one end marker was found (line N). Leave one start marker and one end marker, then try again; nothing was written.` |
| Start marker without end | `the hours markers are incomplete: the start marker on line N has no end marker; nothing was written.` | `the hours markers are incomplete: the start marker on line N has no end marker. Add an end marker after it, then try again; nothing was written.` |
| End marker without start | `the hours markers are incomplete: the end marker on line N has no start marker; nothing was written.` | `the hours markers are incomplete: the end marker on line N has no start marker. Add a start marker before it, then try again; nothing was written.` |
| Reversed order | `the hours markers are out of order: the end marker on line N comes before the start marker on line M; nothing was written.` | `the hours markers are out of order: the end marker on line N comes before the start marker on line M. Put the start marker before the end marker, then try again; nothing was written.` |
| Unclosed YAML frontmatter | `the YAML frontmatter starting on line 1 is not closed; nothing was written.` | `the YAML frontmatter starting on line 1 is not closed. Close it with ---, then try again; nothing was written.` |
| Parser fallback | `the hours markers could not be read safely; nothing was written.` | `the hours markers could not be read safely. Check the markers and try again; nothing was written.` |
| Ignored marker-shaped text | `Marker-shaped text on line N was ignored ({region}).` | Unchanged |

### Bulk refresh

| Surface / trigger | Before | After |
| --- | --- | --- |
| Calendar Plus missing | `Calendar Plus is not installed or enabled; nothing was written.` | `Calendar Plus is not installed or enabled. Install and enable Calendar Plus, then reload Obsidian; nothing was written.` |
| No periods ready | `no period is configured in Calendar Plus; nothing was written.` | `no periodic notes are ready in Calendar Plus. Enable the periods you use and set their Daily, Weekly, Monthly, Quarterly and Yearly folders in Calendar Plus settings, and check they are on in Super Productive Time settings; nothing was written.` |
| Success summary | `refreshed 5 period notes for today (snapshot just now).` | `refreshed 5 periodic notes for today (snapshot just now).` |
| Summary with failures | `refreshed 3 period notes (snapshot 2 hours old); 1 note could not be refreshed: 2026-W51.` | `refreshed 3 periodic notes (snapshot 2 hours old); 1 note could not be refreshed: 2026-W51. Refresh those notes individually for details.` |

### Adapter notices, startup, detect, and catch-alls

| Surface / trigger | Before | After |
| --- | --- | --- |
| Missing Calendar Plus at load | `Calendar Plus is not installed or enabled. Period notes cannot be decorated until it is configured.` | `Calendar Plus is not installed or enabled. Install and enable it, then reload Obsidian; periodic notes won't be updated until then.` |
| Refresh active with no Markdown note | `open a note to refresh its hours block.` | Unchanged |
| Missing dependency notice command catch-all | `the hours block could not be refreshed.` | `the hours block could not be refreshed. Try again; if this keeps happening, report this message.` |
| Bulk command catch-all | `the period notes could not be refreshed.` | `the periodic notes could not be refreshed. Try again; if this keeps happening, report this message.` |
| Backfill plan catch-all | `the backfill plan could not be prepared.` | `the backfill plan could not be prepared. Try again; if this keeps happening, report this message.` |
| Backfill execution catch-all | `the backfill could not be completed.` | `the backfill could not be completed. Try again; if this keeps happening, report this message.` |
| New note decoration catch-all | `the new note could not be decorated.` | `the new note could not be decorated. Run "Refresh tracked hours (this note)" to try again; if it keeps failing, report this message.` |
| Settings save catch-all | `the settings could not be saved.` | `the settings could not be saved. Try again; if this keeps happening, report this message.` |
| Detect off desktop | `backup detection is only available on desktop.` | Unchanged |
| Detect success | `found Super Productivity backups in {directory}.` | Unchanged |
| Detect failure | `no Super Productivity backups were found ({why}). Enter the directory manually.` | `no Super Productivity backups were found ({cause}). Check the backup folder or enter its path in Super Productive Time settings.` |
| Load-time snapshot rebuild failure | `{cause}.` (no hint) | Append the matching specific hint: unreadable backups directory → `Choose your backup folder in Super Productive Time settings or use Detect.`; no readable backup → `Choose your backup folder in Super Productive Time settings or use Detect.`; snapshot write failed → `Check that the vault is writable, then refresh a periodic note; if this keeps happening, report this message.`; discovery failed → `Enter your backup folder in Super Productive Time settings, then refresh a periodic note.` |

### Settings status panel and backfill

| Surface / trigger | Before | After |
| --- | --- | --- |
| Status unavailable | `The status is unavailable.` | `The status is unavailable. Try again; if this keeps happening, report this message.` |
| Snapshot unavailable: no snapshot yet | `Snapshot age: not available (no snapshot has been written yet).` | `Snapshot age: not available (no snapshot has been written yet). Refresh a periodic note on desktop to create a snapshot.` |
| Snapshot unavailable: unreadable | `Snapshot age: not available (the snapshot file could not be read).` | `Snapshot age: not available (the snapshot file could not be read). Refresh a periodic note on desktop to rebuild it; on mobile, wait for sync.` |
| Backups check failure | `Backups: the backups directory could not be checked.` | `Backups: the backups directory could not be checked. Try again; if this keeps happening, report this message.` |
| Backups valid | `Backups: {directory} (set manually/detected automatically).` | Unchanged |
| Backups unavailable on device | `Backups: not available on this device; rendering uses the snapshot in the vault.` | Unchanged |
| Backups directory invalid/unreadable | `Backups: {directory} could not be used ({reason}).` | `Backups: {directory} could not be used ({cause}). Use Detect or correct the backup folder in Super Productive Time settings.` |
| Backups not found | `Backups: not found ({reason}). Use Detect.` | `Backups: not found ({cause}). Use Detect or enter the backup folder in Super Productive Time settings.` |
| Period row configured | `Daily: configured` | Unchanged |
| Period row unconfigured | `Daily: not configured (no folder is set in Calendar Plus).` | `Daily: not configured — no Daily folder is set in Calendar Plus. Set the Daily folder in Calendar Plus settings.` |
| Backfill row disabled | `{reasonText} — nothing will be written.` | `{Label}: {cause}. {hint} Nothing will be written.` |
| Backfill with no tracked hours | `there are no tracked hours to backfill.` | `there are no tracked hours to backfill. Track time in Super Productivity and refresh the snapshot, then try again.` |
| Backfill with nothing selected | `nothing was selected; no notes were written.` | `nothing was selected; no notes were written. Select at least one period and try again.` |
| Backfill snapshot missing at run | `no hours snapshot is available; nothing was written.` | `no hours snapshot is available; nothing was written. Refresh on desktop or wait for sync, then try again.` |
| Backfill outer catch | `the backfill could not be completed; nothing else was written.` | `the backfill could not be completed; nothing else was written. Try again; if this keeps happening, report this message.` |
| Backfill result | `backfill created 6 notes, modified 2 notes, skipped 0 notes (snapshot just now).` | Unchanged |
| Backfill result with failed notes | `backfill created 6 notes, modified 2 notes, skipped 0 notes (snapshot just now); 1 note could not be written.` | `backfill created 6 notes, modified 2 notes, skipped 0 notes (snapshot just now); 1 note could not be written. Run the backfill again to retry failed notes.` |

**Documentation and bundle.** Update README troubleshooting and all example Notices to match the new contract and **Periodic note** terminology. Regenerate the committed single-file plugin bundle from source. The glossary updates to **Periodic note**. The standard unexpected-failure sentence is exactly: `Try again; if this keeps happening, report this message.`

**No behavioural change.** No change to marker parsing, write atomicity, snapshot schema, Calendar Plus reading, vault safety, backfill selection semantics, or settings shape. Type inference affects diagnostics only. The plugin still never writes to a real vault during tests.

## Testing Decisions

A good test asserts observable behaviour at a public seam: the Notice text a person sees, the outcome/reason returned for an operation, the status row text, the backfill row text, and the unchanged bytes of notes. Tests should not assert that a particular private function or message-catalog structure exists, nor pin object properties that are implementation details. Existing behavioural guarantees (silent successful create, byte preservation, non-destructive refusals, reason codes) remain asserted.

Two existing seams cover this, with no new public seams:

1. **Engine public-operation seam** (`refresh-all-periods.test.js`, `creation-and-failures.test.js`, `atomic-writes.test.js`, `hours-block-marker-contract.test.js`, `backfill.test.js`, `status.test.js`, `discovery.test.js`): drive single-note refresh/create, bulk refresh, backfill plan/execute, periodic status, and backup detection, asserting the exact Notice/reasonText and consequence text. Cover the specific type-inference cases (daily folder missing, disabled in Calendar Plus, disabled in settings, format ambiguity → generic), every per-period remediation, marker repairs, snapshot/backup messages, catch-all wording, and that no raw reason code leaks when a reason is unknown.
2. **Acceptance harness seam** (`test/acceptance/run.js` with the stubbed Obsidian adapter and disposable vault): drive the real bundled plugin through settings panel, Notices, Detect, startup, and catch-all paths, asserting panel prose and exact Notice strings including the standard retry/report sentence. Add a focused case matching the triggering scenario (Daily enabled, empty folder, other periods disabled, daily filename note) and a settings-panel case whose period rows show specific fixes.

Update the existing regex and exact-equality assertions in `refresh-all-periods.test.js`, `creation-and-failures.test.js`, `atomic-writes.test.js`, `mobile-sync-safety.test.js`, `weekly-block.test.js`, `hours-block-marker-contract.test.js`, `backfill.test.js`, `discovery.test.js`, `status.test.js`, `settings-shape.test.js`, and the acceptance run to the new wording. Add table-driven cases where one exists (marker contract fixtures, period repair cases) rather than duplicating setup. Run unit tests and the acceptance suite, and run the plugin-package bundle freshness test after rebuilding.

## Out of Scope

- Changing write behaviour, marker parsing rules, snapshot derivation/schema, rendering, settings shape, Calendar Plus ownership of period configuration, or the mobile safety model.
- Interactive Notices, buttons, deep links, or new commands to open settings.
- Localisation/i18n infrastructure; the shared catalog should make it easier later, but this change is English-only.
- Changing success summaries, rendered hours-block content, or command semantics beyond the terminology change from "period notes" to "periodic notes".
- Fixing the user's real Obsidian vault or Calendar Plus configuration; the plugin only reports the problem.
- Creating numbered ticket files under this feature directory.

## Further Notes

- The triggering real-vault setup was Calendar Plus Daily enabled with an empty folder, other periods disabled, and a daily note at `99 - Meta/01 - Periodic Notes/Daily/2026-12-15.md`. The planned message for that case names the Daily folder and tells the person to set it in Calendar Plus settings.
- The repository's existing safety rule applies throughout: never write to a real Obsidian vault or Super Productivity data directory; use disposable vaults under `/tmp/opencode/` or the repo fixtures.
- The committed bundle must be rebuilt after source changes because a test fails when it is stale.
- No ADR is needed: the shared catalog and wording contract are easy to reverse and do not change an architectural boundary or hard-to-reverse safety decision.
- Related handoff context: `/tmp/opencode/handoff-spt-error-messages.md`.
