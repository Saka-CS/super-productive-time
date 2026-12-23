# 0004 — The hours block is a strict, fail-closed marker contract

Status: accepted
Date: 2026-12-15

## Context

The hours block is ordinary Markdown delimited by two HTML comments:
`<!-- sp-hours:start -->` and `<!-- sp-hours:end -->`. The comment markers keep
the block readable in Obsidian, in a plain-text export, after Publish, and after
the plugin is removed. That readability is the reason the delimiter is not a
fenced code block.

The locator used to search the note for the first start marker and the first end
marker anywhere in the file. That is a substring guess, not proof that the plugin
owns the region between them. It produced silent wrong writes and silent stale
blocks:

- two complete pairs left the second pair stale forever while the plugin
  reported success;
- a second start marker was deleted;
- a marker inside a fenced code sample caused the sample to be rewritten;
- text after a marker disappeared;
- a marker inside YAML frontmatter caused properties to be overwritten;
- an indented marker was treated as a real block, and a quoted marker broke its
  container;
- a note with a byte-order mark received its block before the BOM, and a CRLF
  note received an LF block.

Separately, a refresh read the note, prepared a snapshot, and wrote later with no
check that the note had not changed in between, so a concurrent edit or a second
command could lose an update. The worst failure was invisible: a block that still
looked current while the plugin had stopped updating it.

## Decision

### One strict line grammar

The hours block module (`src/hours-block.ts`) owns the one parser, and every
operation finds and places the block through it. The renderer only produces the
block, marker strings included. A marker is accepted only when a line is exactly
the marker token at column zero, after trimming trailing spaces and tabs.
Leading whitespace, quote prefixes, list indentation, and any extra text
disqualify the line. This one rule excludes indented code, blockquotes,
callouts, and trailing-text false positives without proving Markdown block
structure.

The parser skips:

- an optional byte-order mark on the first line;
- a closed YAML frontmatter block, which opens on the first line at column zero
  and closes only on another `---` line (`...` is not an Obsidian frontmatter
  terminator);
- fenced code: a backtick or tilde run of three or more characters, indented at
  most three spaces, closed by a run of the same character and at least the same
  length with only spaces or tabs after it. A backtick fence whose info string
  contains a backtick is not a fence.

Indented code needs no separate state because the column-zero rule already
excludes it.

### Four states, counted to end of file

The parser scans the whole note and counts every start and end marker instead of
stopping at the first pair. The result is one of four states:

| State | Meaning |
| --- | --- |
| No markers | No valid marker line exists |
| Complete | Exactly one start and one end, in that order |
| Ambiguous | More than one start, more than one end, or nesting |
| Malformed | One side only, reversed order, unclosed frontmatter, or an unclosed fence in one of the cases below |

Marker-shaped lines that were skipped are recorded with their line number and
the region that caused the skip. They are reported only when they matter: a note
with a valid block stays silent, so a documentation sample does not nag on every
refresh. A note with no valid block inserts as before, and its Notice names the
first skipped line and region.

### An unclosed code fence

Everything after a fence that is never closed is code, markers included. A block
placed there is not found by the next refresh, which would add another one. A note
with an unclosed fence is therefore malformed, and refused, when:

- it has no valid marker, and a new block would go at the end of the note;
- the fence covers a marker that the note is otherwise missing, whatever the
  insertion point. It may be a sample or the real block, and the plugin cannot
  tell which. A second block would make the note ambiguous once the fence is
  closed.

The Notice names the line where the fence opens, because closing it is the repair.
A complete block above the fence is still refreshed. A note with no markers still
gets a block after the frontmatter, which is above the fence.

### Refusal is fail-closed

Ambiguous and malformed notes are refused by create, refresh, bulk refresh and
backfill. The plugin never chooses a winner, never rewrites every pair, and never
deletes a duplicate. A single-note Notice names the first conflicting or broken
line and the reason; bulk operations count the note as not refreshed, and
backfill counts it as skipped. A refusal leaves the note byte-identical and is
never reported as written. Only a periodic note is told about its markers. A note
with no valid markers is still decorated, and a refresh of such a note still
inserts a block, unless an unclosed fence makes it malformed.

### Whole-line span, preserved surroundings

A complete block is replaced from the start of its start-marker line through the
end of its end-marker line, excluding that line's terminator. Trailing spaces and
tabs on marker lines are consumed, so a stale indented fragment cannot survive.
The BOM stays at byte zero, every byte outside the span is preserved, and
insertion after frontmatter or at the end of the note never normalises, trims or
re-serialises the tail.

Generated text uses the note's dominant line ending among CRLF, LF and lone CR;
ties and empty content use LF. Only the generated block and newly inserted
separators use that ending. New notes created from a template use the template's
convention, and block-only creations use LF.

### Replace or keep a complete block

Every write must state whether a complete block is replaced or kept; there is no
default, and a write without a valid rule throws. Refresh replaces a complete
block. Backfill and create keep it, at every point up to the write: when a note
is planned, when it is read, and in the latest text inside the atomic write. The
block may have just synced in from another device, so it is never overwritten by
an operation that only adds missing blocks. Backfill counts a kept note as
skipped, never as modified. Create is silent about a kept block whenever it
arrived: the note is already fine, so there is nothing to ask the person to do.

### Atomic existing-note writes

An existing note is written only when the outer comparison says a write is
needed. The write goes through Obsidian's atomic process operation, whose callback
re-reads the latest content, re-parses it, re-renders with the latest line ending,
and re-applies the block:

- if the latest note is ambiguous or malformed, the callback returns it unchanged;
- if it has a complete block and the operation is create or backfill, the callback
  returns it unchanged;
- if it is already up to date, the callback returns it unchanged;
- if it still needs the write, the callback returns the new content.

Race outcomes are honest. When the latest note is ambiguous or malformed, create
and refresh report it as skipped with a changed-during-write Notice, and backfill
counts it as skipped; an already-current race is reported as unchanged; a vanished
note is reported as not found. The plugin never reports a write that the callback
did not make.

The marker strings, the Markdown body, the plain-text readability, and the
existing commands and settings are unchanged. Block provenance, versions, a force
command and a remove-block command are deliberately deferred.

## Consequences

- A duplicate or damaged pair now stops the plugin instead of being guessed at.
  The person gets a line number and must fix the note, which is the only safe
  outcome when ownership is unclear.
- Notes with fenced, quoted, indented or frontmatter marker-shaped text are no
  longer rewritten there. If such text is the only marker-shaped content, the
  block is inserted and the Notice explains what was ignored. Markers in an
  unclosed fence are the exception: that note is refused.
- Every outside byte, the BOM and the note's own line-ending convention survive a
  refresh. A mixed-line-ending note is edited only where the block lives.
- Concurrent edits and simultaneous commands cannot lose an update, at the cost
  of a possible "changed while writing" Notice and a rerun.
- Because the parser counts to the end of the file, a note is never made to look
  uncomplicated by an early pair. The cost is that a stray marker anywhere in the
  body must be cleaned up before the note can be refreshed.
- The acceptance run proves the contract through the installed plugin, and the
  unit suite pins each failure and preservation case table by table. A later
  change cannot quietly reintroduce first-match behaviour without failing both.

## Alternatives considered

- **Keep the first-match substring search.** Rejected: it cannot tell an owned
  block from a code sample, a frontmatter property, a quote, or a second pair. It
  silently leaves stale blocks and silently deletes duplicate markers, which is
  the defect this decision exists to remove.
- **Rewrite every pair found in the note.** Rejected: it treats every marker as
  owned, multiplies writes and can clobber a block the plugin did not create. It
  also hides the real problem — an ambiguous note — instead of asking the person
  to resolve it. Ambiguity is refused rather than resolved.
- **Switch to a fenced hours block.** Rejected: a fence fixes the grammar but
  costs Publish, plain-Markdown export and post-uninstall readability. The
  delimiter is sound; the locator was the defect.
- **Add attributes or a version to the markers.** Rejected: it changes the
  marker bytes and the contract every existing note already carries, for
  provenance this change does not need. The marker strings stay byte-identical.
