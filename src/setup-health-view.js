'use strict';

// The setup health card (#69): the DOM half of `engine.setupHealth()`, drawn
// first on the settings tab's General page as the lab's refined health card.
// One headline with its icon, the snapshot's age and a Rebuild snapshot icon,
// then the backups, snapshot and notes facts, then every problem with the
// button that fixes it. Its look lives in styles.css (ADR-0003).
//
// Part of the Obsidian adapter: it uses Obsidian's DOM helpers and is handed
// `setIcon`, but it never imports `obsidian` itself. It never decides what an
// action does: every button hands its action to `run`.

const KIND_ICONS = {
  ok: 'circle-check',
  warn: 'triangle-alert',
  error: 'circle-x',
};

const CHIP_ICONS = { ok: 'check', warn: 'alert-circle', off: 'minus' };

const SHORT_LABELS = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

function icon(el, name, setIcon, cls) {
  const span = el.createSpan({
    cls: cls ? ['spt-health-glyph', cls] : ['spt-health-glyph'],
    attr: { 'aria-hidden': 'true' },
  });
  setIcon(span, name);
  return span;
}

/** Where a period's chip takes you: its folder box, or its switch while it is off. */
function chipAction(entry) {
  return entry.state === 'off'
    ? { id: 'turn-on', period: entry.period }
    : { id: 'set-folder', period: entry.period };
}

/**
 * Draws `health` into `host`, replacing what was there.
 *
 * @param {HTMLElement} host
 * @param {object} health  what `engine.setupHealth()` resolved to
 * @param {object} options
 * @param {(action: {id: string, period?: string}) => void} options.run
 * @param {(el: HTMLElement, icon: string) => void} options.setIcon  Obsidian's `setIcon`
 */
function drawSetupHealth(host, health, { run, setIcon }) {
  host.empty();
  const el = host.createDiv({ cls: ['spt-health', `is-${health.kind}`] });

  const head = el.createDiv({ cls: 'spt-health-head' });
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
  const fact = (glyph, label, kind) => {
    const row = facts.createDiv({ cls: ['spt-health-fact', `is-${kind}`] });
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
  const chips = fact('notebook-pen', 'Notes', 'ok').createDiv({ cls: 'spt-health-chips' });
  for (const entry of health.periods) {
    const chip = chips.createEl('button', {
      cls: ['spt-health-chip', `is-${entry.kind}`],
      attr: { type: 'button', 'aria-label': `${entry.label}: ${entry.text}. Edit.` },
    });
    icon(chip, CHIP_ICONS[entry.kind] || CHIP_ICONS.warn, setIcon);
    chip.createSpan({ text: SHORT_LABELS[entry.period] || entry.period });
    chip.addEventListener('click', () => run(chipAction(entry)));
  }

  if (health.problems.length === 0) return;
  const list = el.createDiv({ cls: 'spt-health-problems' });
  for (const problem of health.problems) {
    const row = list.createDiv({ cls: ['spt-health-problem', `is-${problem.kind}`] });
    icon(row, KIND_ICONS[problem.kind], setIcon);
    row.createSpan({ cls: 'spt-health-problem-text', text: problem.text });
    if (problem.action) {
      const button = row.createEl('button', {
        cls: 'spt-health-problem-button',
        text: problem.action.label,
        attr: { type: 'button' },
      });
      button.addEventListener('click', () => run(problem.action));
    }
  }
}

/**
 * Fills General's tab badge with setup health's problem count, coloured by
 * its kind; it stays empty (and hidden) when nothing needs attention.
 */
function drawHealthBadge(badge, health) {
  const count = health ? health.problems.length : 0;
  badge.setText(count ? String(count) : '');
  badge.toggleClass('is-warn', count > 0 && health.kind === 'warn');
  badge.toggleClass('is-error', count > 0 && health.kind === 'error');
}

module.exports = { drawSetupHealth, drawHealthBadge };
