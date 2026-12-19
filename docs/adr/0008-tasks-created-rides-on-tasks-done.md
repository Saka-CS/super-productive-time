# 0008 — Tasks created is a third activity count that only annotates tasks done

Status: accepted
Date: 2026-12-19
Amends: ADR-0005

Each `activity` day now carries three counts in the order `focusSessions`, `tasksDone`,
`tasksCreated`, and a day is present when any of them is positive (ADR-0005 said exactly two). A
task created is one task record counted on the local day of its `created` timestamp, by the same
raw-record rule as tasks done. It is shown only as a `(N created)` parenthetical on a rendered Tasks
done line, never as its own line or series, and it never makes a period renderable.

## Considered Options

- **A separate "created vs done" or net line.** Rejected: deleted tasks vanish from both counts,
  and one bulk-completion day swamps any series built from them, so the net number looks precise
  while it isn't. As a footnote on tasks done, the same lower-bound caveat covers both.
- **Letting created counts make a period renderable.** Rejected: a day when tasks were only
  captured would get an hours block whose only content is a parenthetical with no line to attach to.
