# Glossary

The vocabulary this project uses. One meaning per term; if a word is not here, don't assume it.

## Time

**Tracked hours** — Time recorded against work, attributed to a single calendar day. Never
"worked hours", "logged time" or "spent time".

**Tracked day** — A day with at least one non-zero tracked-hours entry. "Days worked" counts
tracked days, not calendar days.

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
`2026-Q4`, `2026`. A key is unambiguous only together with its period.

**Work week** — The seven-day span a weekly period covers. Which day starts it, and which week
is numbered first in a year, come from the calendar's convention; both are read from that one
convention rather than chosen per note.

## Rendered output

**Hours block** — The region of a periodic note holding that period's tracked hours. It is
delimited by markers so it can be rewritten in place without touching the note around it.

**Hours snapshot** — A derived, compact record of tracked hours per day and per project, shared
by every device and rendered into periodic notes. It is the only thing rendering reads.

**Period total** — The sum of tracked hours inside one period.
