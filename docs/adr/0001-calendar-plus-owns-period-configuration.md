# 0001 — Calendar Plus owns period configuration

Status: superseded by ADR-0009
Date: 2026-12-14

## Context

A periodic note is recognised by its folder and its filename format. Calendar
Plus already holds those values for daily, weekly, monthly, quarterly and
yearly notes, together with the template and enabled flag for each period. It
also mutates Obsidian's global moment locale so that its week numbering matches
what the calendar shows.

Super Productive Time needs the same five answers. It could ask the person to
configure them a second time, copy them once, or read them from Calendar Plus
at use time. The vault already has Calendar Plus configured, and a second copy
of the configuration is free to drift — a renamed folder or a changed weekly
format would silently stop decoration.

## Decision

Calendar Plus is the single source of truth for period configuration.

- The engine reads `app.plugins.plugins['calendar-plus'].options` through the
  injected `calendarPlus()` getter on every operation. Nothing is cached.
- Folder, filename format, template and enabled flag come only from that
  object. The plugin's own settings contain display choices and a per-period
  on/off switch, never a duplicate folder or format.
- Period keys are produced with the configured format and the app's moment
  instance: `moment(date).format(config.format)`. No week number or week-year
  token is hardcoded, because Calendar Plus may override only moment's `dow`
  and the configured format is the only correct convention.
- A period disabled in Calendar Plus, or whose folder is empty, is skipped and
  reported. The plugin deliberately does not reproduce Calendar Plus's
  "empty folder means the whole vault" rule: a decorator must never claim
  unrelated notes.
- When Calendar Plus is absent or disabled the plugin registers its commands,
  reports the dependency, and writes nothing.

## Consequences

- One place to configure periods; changing Calendar Plus takes effect on the
  next operation with no reload.
- The plugin is unusable without Calendar Plus. That is an explicit
  dependency, not a fallback.
- Recognition must cope with arbitrary user formats, including locale week
  conventions and digit localisation, because it uses the format verbatim.
- Calendar Plus has no public API. The plugin depends on its settings object
  (`options`) and on the global moment convention it configures. Both are
  stable in the installed version but are not contractual; a change there is a
  known integration risk.
- Relative folder nesting is resolved by longest matching folder, so a period
  folder nested inside another is unambiguous.

## Alternatives considered

- **Configure periods in this plugin too.** Rejected: duplicates the folders,
  formats and week convention, and guarantees eventual disagreement.
- **Copy Calendar Plus settings once.** Rejected: stale after any later change,
  with no signal that decoration has stopped matching the calendar.
- **Call Calendar Plus's private creation/parsing helpers.** Rejected: they are
  module-private, and the required pieces (path, key, period span) are a few
  lines once the format and moment convention are known.
- **Adopt "empty folder means the whole vault".** Rejected: it would let a
  decorator write into unrelated notes, which the spec forbids.
