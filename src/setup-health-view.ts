// Setup health (#69): the DOM half of `engine.setupHealth()`, drawn first on
// the settings tab's General page.
// One headline with its icon, the snapshot's age and a Rebuild snapshot icon,
// then the backups, snapshot and notes facts, then every problem with the
// button that fixes it. Its look lives in styles.css (ADR-0003).
//
// Part of the Obsidian adapter: it uses Obsidian's DOM helpers and is handed
// `setIcon`, but it never imports `obsidian` itself. It never decides what an
// action does: every button hands its action to `run`.

import { PERIOD_SHORT_LABELS } from './engine.ts';
import type { Period } from './settings.ts';
import { addReadMore, navRow, rememberFocus, restoreFocus } from './settings-frame-view.ts';
import type { SetIcon } from './settings-frame-view.ts';
import type { HealthAction, HealthKind, HealthProblem, PeriodHealth, SetupHealth } from './setup-health.ts';

/** What a button asks for: an action, and the period it is about. */
export interface HealthRequest {
  id: HealthAction['id'];
  period?: Period;
}

interface SetupHealthOptions {
  run: (action: HealthRequest) => void;
  setIcon: SetIcon;
}

const KIND_ICONS: Record<HealthKind, string> = {
  ok: 'circle-check',
  warn: 'triangle-alert',
  error: 'circle-x',
};

const CHIP_ICONS: Record<PeriodHealth['kind'], string> = { ok: 'check', warn: 'alert-circle', off: 'minus' };

function icon(el: HTMLElement, name: string, setIcon: SetIcon, cls?: string): HTMLSpanElement {
  const span = el.createSpan({
    cls: cls ? ['spt-health-glyph', cls] : ['spt-health-glyph'],
    attr: { 'aria-hidden': 'true' },
  });
  setIcon(span, name);
  return span;
}

/** The focus keys of the headline's and the Notes line's rows. */
const HEAD_KEY = 'health:head';
const NOTES_KEY = 'health:notes';

/** A keyboard row (#74) under `el`, found again by `key` after a redraw. */
function healthRow(el: HTMLElement, key: string): HTMLDivElement {
  const row = navRow(el);
  row.setAttribute('data-spt-focus', key);
  return row;
}

/** Where a period's chip takes you: its switch while off, its format box when that cannot name a note, else its folder box. */
const CHIP_ACTIONS: Partial<Record<PeriodHealth['state'], HealthAction['id']>> = { off: 'turn-on', 'bad-format': 'set-format' };

function chipAction(entry: PeriodHealth): HealthRequest {
  return { id: CHIP_ACTIONS[entry.state] || 'set-folder', period: entry.period };
}

/**
 * Draws `health` into `host`, replacing what was there. Focus stays on the
 * control that had it, or moves to the headline's row when that is gone (the
 * Notes line's where the headline has nothing to click).
 */
export function drawSetupHealth(host: HTMLElement, health: SetupHealth, { run, setIcon }: SetupHealthOptions): void {
  const focus = rememberFocus(host);
  host.empty();
  const el = host.createDiv({ cls: ['spt-health', `is-${health.kind}`] });

  // A line with nothing to click is no keyboard row (#74).
  const headHost = health.canRebuild ? healthRow(el, HEAD_KEY) : el;
  const head = headHost.createDiv({ cls: 'spt-health-head' });
  icon(head, KIND_ICONS[health.kind], setIcon, 'spt-health-icon');
  const title = head.createDiv({ cls: 'spt-health-title' });
  title.createDiv({ cls: 'spt-health-headline', text: health.headline });
  title.createDiv({ cls: 'spt-health-sub', text: health.snapshot.built });
  // Rebuilding needs a filesystem; where there is none the control is hidden.
  if (health.canRebuild) {
    const rebuild = head.createEl('button', {
      cls: ['clickable-icon', 'spt-health-rebuild'],
      attr: { type: 'button', 'aria-label': 'Rebuild snapshot' },
    });
    setIcon(rebuild, 'refresh-cw');
    rebuild.addEventListener('click', () => run({ id: 'rebuild' }));
  }

  const facts = el.createDiv({ cls: 'spt-health-facts' });
  const fact = (glyph: string, label: string, kind: HealthKind, under: HTMLElement = facts) => {
    const row = under.createDiv({ cls: ['spt-health-fact', `is-${kind}`] });
    icon(row, glyph, setIcon);
    row.createSpan({ cls: 'spt-health-fact-label', text: label });
    return row;
  };
  fact('archive', 'Backups', health.backups.kind).createSpan({
    cls: 'spt-health-fact-value',
    text: `${health.backups.value} · ${health.backups.detail}`,
  });
  fact('database', 'Snapshot', health.snapshot.kind).createSpan({
    cls: 'spt-health-fact-value',
    text: `${health.snapshot.trackedDays} tracked days · ${health.snapshot.activityDays} activity days`,
  });
  const notes = health.periods.length > 0 ? healthRow(facts, NOTES_KEY) : facts;
  const chips = fact('notebook-pen', 'Notes', 'ok', notes).createDiv({ cls: 'spt-health-chips' });
  for (const entry of health.periods) {
    const chip = chips.createEl('button', {
      cls: ['spt-health-chip', `is-${entry.kind}`],
      attr: { type: 'button', 'aria-label': `${entry.label}: ${entry.text}. Edit.` },
    });
    icon(chip, CHIP_ICONS[entry.kind] || CHIP_ICONS.warn, setIcon);
    chip.createSpan({ text: PERIOD_SHORT_LABELS[entry.period] || entry.period });
    chip.addEventListener('click', () => run(chipAction(entry)));
  }

  drawProblems(el, health.problems, { run, setIcon });

  restoreFocus(host, focus, health.canRebuild ? HEAD_KEY : NOTES_KEY);
}

function drawProblems(el: HTMLElement, problems: readonly HealthProblem[], { run, setIcon }: SetupHealthOptions): void {
  if (problems.length === 0) return;
  const list = el.createDiv({ cls: 'spt-health-problems' });
  for (const problem of problems) {
    const { action }: { action: (HealthRequest & { label: string }) | null } = problem;
    const under = action ? healthRow(list, `health:problem:${action.id}:${action.period || ''}`) : list;
    const row = under.createDiv({ cls: ['spt-health-problem', `is-${problem.kind}`] });
    icon(row, KIND_ICONS[problem.kind], setIcon);
    const textEl = row.createSpan({ cls: 'spt-health-problem-text', text: problem.text });
    if (problem.readMore) addReadMore(textEl, problem.readMore);
    if (action) {
      const button = row.createEl('button', {
        cls: 'spt-health-problem-button',
        text: action.label,
        attr: { type: 'button' },
      });
      button.addEventListener('click', () => run(action));
    }
  }
}

/**
 * Fills General's tab badge with setup health's problem count, coloured by
 * its kind; it stays empty (and hidden) when nothing needs attention.
 */
export function drawHealthBadge(badge: HTMLElement, health: SetupHealth | null): void {
  const count = health ? health.problems.length : 0;
  badge.setText(count ? String(count) : '');
  badge.toggleClass('is-warn', count > 0 && health!.kind === 'warn');
  badge.toggleClass('is-error', count > 0 && health!.kind === 'error');
}
