// The hours block in an existing note: finding it and placing it.
//
// The block is the only part of a note this plugin may write; every byte
// outside it is preserved. This module owns the marker contract (ADR-0004) and
// the rules for a note that changes while it is being written. It exposes two
// operations: `inspect` says what a note's markers are, and `write` puts a
// rendered block into the note. Callers turn the results into their own
// Notices, outcomes and tallies.

import type { VaultAdapter } from './env.ts';
import { MARKERS } from './render.ts';
import type { Insertion } from './settings.ts';

/** `ambiguous` and `malformed` markers are never written to. */
type MarkerState = 'none' | 'complete' | 'ambiguous' | 'malformed';

/** What is wrong with a note's markers. */
export type MarkerReason =
  | 'ambiguous-markers'
  | 'missing-end-marker'
  | 'missing-start-marker'
  | 'reversed-markers'
  | 'unclosed-frontmatter'
  | 'unclosed-fence';

/** Why a marker-shaped line is not a marker. */
export type SkippedRegion = 'frontmatter' | 'fence' | 'quote' | 'indentation' | 'trailing text';

/** A marker-shaped line that is not a marker. */
interface SkippedLine {
  /** 1-based */
  line: number;
  region: SkippedRegion;
}

/** What `inspect` says about a note's markers. Line numbers are 1-based. */
export interface NoteMarkers {
  state: MarkerState;
  /** whether `write` would refuse this text because of its markers */
  refused: boolean;
  /** null when the markers are not refused */
  reason: MarkerReason | null;
  line: number | null;
  /** the line of every start marker */
  starts: number[];
  ambiguity: 'multiple-start' | 'multiple-end' | null;
  skipped: SkippedLine[];
}

/** The full parse. The span is set only when the state is `complete`. */
interface ParsedMarkers extends NoteMarkers {
  ends: number[];
  spanStart: number | null;
  spanEnd: number | null;
}

/** One line's text and offsets; `end` is past its terminator. */
interface Line {
  start: number;
  textEnd: number;
  end: number;
  text: string;
}

/** The run of backticks or tildes that opens a code fence. */
interface Fence {
  char: string;
  length: number;
}

/** A fence with no closing line so far: everything after `line` is code. */
interface OpenFence extends Fence {
  /** 1-based */
  line: number;
  /** whether a start or end marker line is inside it */
  coversStart: boolean;
  coversEnd: boolean;
}

/** How `write` places a block. */
interface WriteOptions {
  /** where a note without a block gets one */
  insertion: Insertion;
  /** what happens to a complete block already in the note */
  existing: 'replace' | 'keep';
  /** renders the block with the given line ending; runs again for the latest text */
  render: (eol: string) => string;
}

/** What `write` did; its comment explains each status. */
type WriteResult =
  | { status: 'written'; markers: NoteMarkers }
  | { status: 'unchanged' }
  | { status: 'kept' }
  | { status: 'refused' }
  | { status: 'not-found' };

const BOM = '\uFEFF';

// ---------------------------------------------------------------------------
// The strict hours-block locator
// ---------------------------------------------------------------------------
//
// A marker is a contract, not a substring guess. The note is read as lines; an
// optional BOM, a closed YAML frontmatter block and fenced code are skipped,
// and a marker line is accepted only when it is exactly the token at column
// zero after trailing spaces and tabs. Every marker line is counted, so a
// duplicate or a nested pair can never be silently ignored.

/** Splits content into lines, keeping the byte offsets of text and terminators. */
function splitLines(content: string): Line[] {
  const lines: Line[] = [];
  let cursor = 0;

  while (cursor < content.length) {
    const start = cursor;
    let textEnd = cursor;
    while (textEnd < content.length && content[textEnd] !== '\n' && content[textEnd] !== '\r') {
      textEnd += 1;
    }

    let end = textEnd;
    if (end < content.length) {
      if (content[end] === '\r' && content[end + 1] === '\n') end += 2;
      else end += 1;
    }

    lines.push({ start, textEnd, end, text: content.slice(start, textEnd) });
    cursor = end;
  }

  return lines;
}

function trimTrailingSpace(text: string): string {
  return text.replace(/[ \t]+$/, '');
}

/**
 * The note's dominant line ending among CRLF, LF and lone CR. A tie, a note
 * with no line ending and empty content all use LF.
 */
function detectEol(content: string): string {
  const text = typeof content === 'string' ? content : '';
  let crlf = 0;
  let lf = 0;
  let cr = 0;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\r') {
      if (text[index + 1] === '\n') {
        crlf += 1;
        index += 1;
      } else {
        cr += 1;
      }
    } else if (char === '\n') {
      lf += 1;
    }
  }

  if (crlf > lf && crlf > cr) return '\r\n';
  if (cr > lf && cr > crlf) return '\r';
  return '\n';
}

function endsWithLineTerminator(text: string): boolean {
  return /(?:\r\n|\n|\r)$/.test(text);
}

function convertEol(text: string, eol: string): string {
  return text.replace(/\r\n|\r|\n/g, eol);
}

function containsMarkerToken(text: string): boolean {
  return text.includes(MARKERS.start) || text.includes(MARKERS.end);
}

/** Which marker a line is: exactly the token, after trailing spaces and tabs. */
function markerKind(text: string): 'start' | 'end' | null {
  const trimmed = trimTrailingSpace(text);
  if (trimmed === MARKERS.start) return 'start';
  if (trimmed === MARKERS.end) return 'end';
  return null;
}

function stripBom(text: string): string {
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}

function skippedRegion(text: string): SkippedRegion {
  const line = stripBom(text);
  if (/^[ \t]*>/.test(line)) return 'quote';
  if (/^[ \t]+/.test(line)) return 'indentation';
  return 'trailing text';
}

/** A backtick/tilde run of three or more, indented at most three spaces. */
function openingFence(text: string): Fence | null {
  const match = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(text);
  if (!match) return null;

  const run = match[2]!;
  const info = match[3]!;
  // A backtick fence info string containing a backtick is not a fence.
  if (run[0] === '`' && info.includes('`')) return null;

  return { char: run[0]!, length: run.length };
}

/** A closing run matches the opener's character and is at least as long. */
function closesFence(text: string, fence: Fence): boolean {
  const match = /^( {0,3})(`{3,}|~{3,})[ \t]*$/.exec(text);
  return Boolean(
    match && match[2]![0] === fence.char && match[2]!.length >= fence.length,
  );
}

/**
 * The single frontmatter-closing rule. YAML frontmatter opens on the first
 * line at column zero after an optional BOM and closes only on another `---`
 * line at column zero; `...` is not an Obsidian frontmatter terminator.
 * `close` is the closing line index or -1.
 */
function frontmatterBounds(lines: readonly Line[], bom: number): { opened: boolean; close: number } {
  if (lines.length === 0) return { opened: false, close: -1 };
  if (trimTrailingSpace(lines[0]!.text.slice(bom)) !== '---') {
    return { opened: false, close: -1 };
  }
  for (let index = 1; index < lines.length; index += 1) {
    if (trimTrailingSpace(lines[index]!.text) === '---') {
      return { opened: true, close: index };
    }
  }
  return { opened: true, close: -1 };
}

/**
 * Locates the hours block.
 *
 * States are `none`, `complete`, `ambiguous` and `malformed`. Ambiguous means
 * more than one start or end marker; malformed means one side only, reversed
 * order, unclosed frontmatter, or an unclosed fence that covers a missing
 * marker or the place where a new block would go. `skipped` records
 * marker-shaped lines that were not accepted, with their 1-based line number
 * and region. `refused` is the one place that decides which states are never
 * written to.
 */
function parseMarkers(content: string, insertion: Insertion): ParsedMarkers {
  const text = typeof content === 'string' ? content : '';
  const bom = text.startsWith(BOM) ? BOM.length : 0;
  const lines = splitLines(text);
  const skipped: SkippedLine[] = [];
  const starts: { line: number; index: number }[] = [];
  const ends: { line: number; index: number }[] = [];

  const at = (index: number) => (index === 0 ? lines[index]!.text.slice(bom) : lines[index]!.text);

  // One BOM-aware frontmatter rule shared with `frontmatterEnd`: frontmatter
  // opens on the first line at column zero and closes only on another `---`
  // line; `...` is not an Obsidian frontmatter terminator.
  const frontmatter = frontmatterBounds(lines, bom);

  const done = (state: MarkerState, extra: Partial<ParsedMarkers> = {}): ParsedMarkers => ({
    state,
    // Fail closed: no pair is guessed at and no duplicate is deleted.
    refused: state === 'ambiguous' || state === 'malformed',
    reason: null,
    line: null,
    starts: starts.map((entry) => entry.line),
    ends: ends.map((entry) => entry.line),
    spanStart: null,
    spanEnd: null,
    ambiguity: null,
    skipped,
    ...extra,
  });

  if (frontmatter.opened) {
    if (frontmatter.close === -1) {
      for (let index = 0; index < lines.length; index += 1) {
        if (containsMarkerToken(at(index))) {
          skipped.push({ line: index + 1, region: 'frontmatter' });
        }
      }
      return done('malformed', { reason: 'unclosed-frontmatter', line: 1 });
    }

    for (let index = 0; index <= frontmatter.close; index += 1) {
      if (containsMarkerToken(at(index))) {
        skipped.push({ line: index + 1, region: 'frontmatter' });
      }
    }
  }

  const bodyStart = frontmatter.opened ? frontmatter.close + 1 : 0;
  let fence: OpenFence | null = null;

  for (let index = bodyStart; index < lines.length; index += 1) {
    const candidate = at(index);

    if (fence) {
      if (closesFence(candidate, fence)) {
        fence = null;
      } else if (containsMarkerToken(candidate)) {
        skipped.push({ line: index + 1, region: 'fence' });
        const marker = markerKind(candidate);
        if (marker === 'start') fence.coversStart = true;
        if (marker === 'end') fence.coversEnd = true;
      }
      continue;
    }

    const opened = openingFence(candidate);
    if (opened) {
      // Marker-shaped text on the fence opener line is still inside the fence
      // and must be reported like any other skipped fence line.
      if (containsMarkerToken(candidate)) {
        skipped.push({ line: index + 1, region: 'fence' });
      }
      fence = { ...opened, line: index + 1, coversStart: false, coversEnd: false };
      continue;
    }

    const marker = markerKind(candidate);
    if (marker === 'start') {
      starts.push({ line: index + 1, index });
      continue;
    }
    if (marker === 'end') {
      ends.push({ line: index + 1, index });
      continue;
    }
    if (containsMarkerToken(candidate)) {
      skipped.push({ line: index + 1, region: skippedRegion(candidate) });
    }
  }

  // Count every marker before deciding. A second start or end is never made
  // to look like the only pair.
  if (starts.length > 1 || ends.length > 1) {
    // The first conflicting line is the earlier of the first duplicate start
    // and the first duplicate end, which also covers nesting.
    const secondStart = starts.length > 1 ? starts[1]!.line : Infinity;
    const secondEnd = ends.length > 1 ? ends[1]!.line : Infinity;
    const multipleStart = secondStart < secondEnd;
    return done('ambiguous', {
      reason: 'ambiguous-markers',
      line: multipleStart ? secondStart : secondEnd,
      ambiguity: multipleStart ? 'multiple-start' : 'multiple-end',
    });
  }

  if (starts.length === 1 && ends.length === 1) {
    if (starts[0]!.line < ends[0]!.line) {
      const startLine = lines[starts[0]!.index]!;
      const endLine = lines[ends[0]!.index]!;
      // The span starts at the first character after the BOM but otherwise at
      // the start of the marker line, and ends after the end marker's text,
      // consuming its trailing spaces and tabs but not its terminator.
      const spanStart = startLine.start + (starts[0]!.index === 0 ? bom : 0);
      return done('complete', {
        line: starts[0]!.line,
        spanStart,
        spanEnd: endLine.textEnd,
      });
    }
    return done('malformed', {
      reason: 'reversed-markers',
      line: ends[0]!.line,
    });
  }

  // The fence is still open at the end of the note.
  if (fence) {
    // The covered marker may be the real block's. A second block would make the
    // note ambiguous once the fence is closed.
    const coversMissingMarker =
      (starts.length === 0 && fence.coversStart) || (ends.length === 0 && fence.coversEnd);
    // The next refresh would not find such a block and would add another.
    const newBlockWouldBeCode =
      starts.length === 0 && ends.length === 0 && insertion === 'end';
    if (coversMissingMarker || newBlockWouldBeCode) {
      return done('malformed', { reason: 'unclosed-fence', line: fence.line });
    }
  }

  if (starts.length === 1) {
    return done('malformed', { reason: 'missing-end-marker', line: starts[0]!.line });
  }
  if (ends.length === 1) {
    return done('malformed', { reason: 'missing-start-marker', line: ends[0]!.line });
  }

  return done('none');
}

/** The byte offset after a closed frontmatter, or after the BOM when there is none. */
function frontmatterEnd(content: string): number {
  const bom = content.startsWith(BOM) ? BOM.length : 0;
  const lines = splitLines(content);
  const frontmatter = frontmatterBounds(lines, bom);
  if (!frontmatter.opened || frontmatter.close === -1) return bom;
  return lines[frontmatter.close]!.end;
}

function insertBlock(content: string, block: string, insertion: Insertion, eol: string): string {
  if (insertion === 'end') {
    // Preserve every original byte: append rather than trimming the tail.
    if (content.length === 0) return `${block}${eol}`;
    if (endsWithLineTerminator(content)) return `${content}${eol}${block}${eol}`;
    return `${content}${eol}${eol}${block}`;
  }

  const split = frontmatterEnd(content);
  let before = content.slice(0, split);
  const after = content.slice(split);
  const bomOnly = before === BOM;
  // A BOM by itself is not a line; never put a newline between it and the block.
  if (before.length > 0 && !bomOnly && !endsWithLineTerminator(before)) before += eol;

  if (after) return `${before}${block}${eol}${eol}${after}`;
  if (content.length === 0) return `${block}${eol}`;
  if (bomOnly) return `${BOM}${block}`;
  if (endsWithLineTerminator(content)) return `${before}${block}${eol}`;
  return `${before}${block}`;
}

/**
 * What one version of a note needs: its new content, and the result to report
 * once that content is what the note holds. The content is `current` itself
 * for every status but `written`.
 */
function place(
  current: string,
  { insertion, existing, render }: WriteOptions,
): { content: string; result: WriteResult } {
  const parsed = parseMarkers(current, insertion);

  if (parsed.refused) {
    return { content: current, result: { status: 'refused' } };
  }
  if (parsed.state === 'complete' && existing === 'keep') {
    return { content: current, result: { status: 'kept' } };
  }

  const eol = detectEol(current);
  const block = convertEol(render(eol), eol);
  const content =
    parsed.state === 'complete'
      ? `${current.slice(0, parsed.spanStart!)}${block}${current.slice(parsed.spanEnd!)}`
      : insertBlock(current, block, insertion, eol);

  if (content === current) return { content, result: { status: 'unchanged' } };
  return { content, result: { status: 'written', markers: markerDetail(parsed) } };
}

/** The parse without its byte offsets, which mean nothing outside this module. */
function markerDetail({ state, refused, reason, line, starts, ambiguity, skipped }: ParsedMarkers): NoteMarkers {
  return { state, refused, reason, line, starts, ambiguity, skipped };
}

/**
 * The marker state of a note's text, for a block that would go in at
 * `insertion`. Reads and writes nothing.
 *
 * `state` is `none`, `complete`, `ambiguous` or `malformed`. `refused` says
 * whether `write` would refuse this text because of its markers; `reason`,
 * `line`, `starts` and `ambiguity` say what is wrong and where. `skipped` lists
 * the marker-shaped lines that are not markers, with their line number and
 * region.
 */
export function inspect(content: string, insertion: Insertion): NoteMarkers {
  return markerDetail(parseMarkers(content, insertion));
}

/**
 * Puts the hours block into an existing note.
 *
 * The same rules apply to the note as first read and to its latest text inside
 * the atomic write, so a block that arrives in between is treated exactly like
 * one that was always there. A note that needs no write is never handed to the
 * atomic operation. Vault errors reach the caller.
 *
 * Statuses:
 * - `written`: the note really changed; `markers` is what `inspect` says about
 *   the text the block went into
 * - `unchanged`: the note already holds exactly this block
 * - `kept`: the note has a complete block and the rule is `keep`
 * - `refused`: the markers are ambiguous or malformed
 * - `not-found`: the note does not exist, or vanished during the write
 */
export async function write(
  vault: VaultAdapter,
  path: string,
  { insertion, existing, render }: WriteOptions,
): Promise<WriteResult> {
  if (existing !== 'replace' && existing !== 'keep') {
    throw new Error(`the existing-block rule must be 'replace' or 'keep', not ${String(existing)}`);
  }
  const options: WriteOptions = { insertion, existing, render };

  const content = await vault.read(path);
  if (typeof content !== 'string') return { status: 'not-found' };

  const first = place(content, options);
  if (first.result.status !== 'written') return first.result;

  // Only what the callback decided is reported. If it never runs, nothing was
  // written.
  let result: WriteResult = { status: 'refused' };
  const latest = await vault.process(path, (current) => {
    const placed = place(current, options);
    result = placed.result;
    return placed.content;
  });

  return latest === null ? { status: 'not-found' } : result;
}
