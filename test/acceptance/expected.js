'use strict';

// Hand-computed expectations for the acceptance run.
//
// Every number and every line of markdown below was worked out by hand from the
// synthetic backup in `fixture.js` — not produced by the renderer. The run
// compares the plugin's output against these literals, which is what makes the
// acceptance check able to disagree with the code.
//
// Worked example for the daily note of 2026-12-14 (snapshot milliseconds):
//   Draw A Box      2.0 h = 7_200_000 ms  → 7.2 / 12.6 = 57.1% → 57%
//   Inbox           1.0 h = 3_600_000 ms  → 3.6 / 12.6 = 28.6% → 29%
//   Client | Portal 0.5 h = 1_800_000 ms  → 1.8 / 12.6 = 14.3% → 14%
//   total           3.5 h = 12_600_000 ms

const CLOCK = '2026-12-14T10:00:00+03:00';

// The synthetic backup's hours, by the day and project they belong to.
const HOURS = {
  drawOnSunday: 1, // 2026-12-13, a leaf of the parent task
  arabicOnSunday: 0.5, // 2026-12-13, العمل
  drawOnMonday: 2, // 2026-12-14, Draw A Box
  inboxOnMonday: 1, // 2026-12-14, a task with no project at all
  pipeOnMonday: 0.5, // 2026-12-14, Client | Portal
  arabicOnMonday: 1.5, // 2026-12-14, only in the later-on-that-day backup
  arabicOnTuesday: 3, // 2026-12-15, the parent task's other leaf
  drawOnSixteenth: 2, // 2026-12-16, only in the later backup
  drawOnTwentieth: 1, // 2026-12-20, archived in archiveYoung
  inboxOnNewYearsEve: 2, // 2026-12-31, archived in archiveYoung
  drawOnNewYear: 1, // 2027-01-01, archived in archiveOld
};

const daily = {
  period: 'daily',
  key: '2026-12-14',
  totalHours: 3.5,
  projects: [
    { title: 'Draw A Box', hours: 2, share: 57 },
    { title: 'Inbox', hours: 1, share: 29 },
    { title: 'Client | Portal', hours: 0.5, share: 14 },
  ],
  body: `## Tracked hours

**Total: 3.50 h**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 2.00 h | 57% |
| Inbox | 1.00 h | 29% |
| Client \\| Portal | 0.50 h | 14% |`,
};

// The refreshed daily note in scenario B: the same day gained 1.5 h of
// "العمل" in a later backup. The note's own day changes; the later tracking day
// in the other fixture version belongs to other periods.
const dailyAfterMoreTime = {
  period: 'daily',
  key: '2026-12-14',
  totalHours: 5,
  projects: [
    { title: 'Draw A Box', hours: 2, share: 40 },
    { title: 'العمل', hours: 1.5, share: 30 },
    { title: 'Inbox', hours: 1, share: 20 },
    { title: 'Client | Portal', hours: 0.5, share: 10 },
  ],
  body: `## Tracked hours

**Total: 5.00 h**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 2.00 h | 40% |
| العمل | 1.50 h | 30% |
| Inbox | 1.00 h | 20% |
| Client \\| Portal | 0.50 h | 10% |`,
};

// Tracked days are shown over elapsed days at CLOCK (2026-12-14): week 51
// started on 13 December (2 days), December has 14, Q4 has 31 + 30 + 14 = 75,
// and 2027-01 has not started (0).
const weekly = {
  period: 'weekly',
  key: '2026-W51',
  days: ['2026-12-13', '2026-12-14', '2026-12-15'],
  totalHours: 8,
  daysWorked: 3,
  projects: [
    { title: 'العمل', hours: 3.5, share: 44 },
    { title: 'Draw A Box', hours: 3, share: 38 },
    { title: 'Inbox', hours: 1, share: 13 },
    { title: 'Client | Portal', hours: 0.5, share: 6 },
  ],
  body: `## Tracked hours

**Total: 8.00 h** - **Tracked days: 3 / 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| العمل | 3.50 h | 44% |
| Draw A Box | 3.00 h | 38% |
| Inbox | 1.00 h | 13% |
| Client \\| Portal | 0.50 h | 6% |`,
};

const monthly = {
  period: 'monthly',
  key: '2026-12',
  totalHours: 11,
  daysWorked: 5,
  projects: [
    { title: 'Draw A Box', hours: 4, share: 36 },
    { title: 'العمل', hours: 3.5, share: 32 },
    { title: 'Inbox', hours: 3, share: 27 },
    { title: 'Client | Portal', hours: 0.5, share: 5 },
  ],
  body: `## Tracked hours

**Total: 11.00 h** - **Tracked days: 5 / 14**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 4.00 h | 36% |
| العمل | 3.50 h | 32% |
| Inbox | 3.00 h | 27% |
| Client \\| Portal | 0.50 h | 5% |

| Week | Hours |
| :--- | ---: |
| Dec 13–19 | 8.00 h |
| Dec 20–26 | 1.00 h |
| Dec 27–31 | 2.00 h |`,
};

const quarterly = {
  period: 'quarterly',
  key: '2026-Q4',
  totalHours: 11,
  daysWorked: 5,
  projects: monthly.projects,
  body: `## Tracked hours

**Total: 11.00 h** - **Tracked days: 5 / 75**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 4.00 h | 36% |
| العمل | 3.50 h | 32% |
| Inbox | 3.00 h | 27% |
| Client \\| Portal | 0.50 h | 5% |

| Month | Hours |
| :--- | ---: |
| Dec | 11.00 h |`,
};

// The year boundary week is 2027-W01, so 2027-01-01 is not in the 2026 note.
// With nothing tracked before December, the 2026 yearly note looks like Q4.
const yearly = {
  period: 'yearly',
  key: '2026',
  totalHours: 11,
  daysWorked: 5,
  projects: monthly.projects,
  // 1 January to 14 December 2026: 334 + 14 = 348 elapsed days.
  body: quarterly.body.replace('Tracked days: 5 / 75', 'Tracked days: 5 / 348'),
};

// Scenario D adds 2026-12-16 (2 h Draw A Box) after the notes exist. These are
// the totals its refresh must produce.
const afterLaterDay = {
  week: { key: '2026-W51', totalHours: 10 },
  month: { key: '2026-12', totalHours: 13 },
  quarter: { key: '2026-Q4', totalHours: 13 },
  year: { key: '2026', totalHours: 13 },
};

// The one tracked day of January 2027 is in 2027-W01, which starts on
// 2026-12-27. A monthly note for 2027-01 therefore has a single clipped week.
const monthlyJanuary2027 = {
  period: 'monthly',
  key: '2027-01',
  totalHours: 1,
  daysWorked: 1,
  body: `## Tracked hours

**Total: 1.00 h** - **Tracked days: 1 / 0**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.00 h | 100% |

| Week | Hours |
| :--- | ---: |
| Jan 1–2 | 1.00 h |`,
};

const periodsA = { daily, weekly, monthly, quarterly, yearly };

module.exports = {
  CLOCK,
  HOURS,
  daily,
  dailyAfterMoreTime,
  weekly,
  monthly,
  quarterly,
  yearly,
  periodsA,
  afterLaterDay,
  monthlyJanuary2027,
};
