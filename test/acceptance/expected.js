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
  trackedDays: 3,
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
  trackedDays: 5,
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
  trackedDays: 5,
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
  trackedDays: 5,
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
  trackedDays: 1,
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

// ---------------------------------------------------------------------------
// Scenario M — activity values, from `fixture.activityBackup()`
// ---------------------------------------------------------------------------
//
// The activity backup is the base backup plus four older Draw A Box days
// (2026-08-05 5.5 h, 2026-10-20 5 h, 2026-11-10 4 h, 2026-12-07 2 h), focus
// sessions and completed tasks. Tracked days: Aug 5, Oct 20, Nov 10, Dec 7,
// 13, 14, 15, 20, 31 and Jan 1 = 10.
//
// Activity, by local day:
//   2026-12-11  tasks 1  (completion-only, no hours)
//   2026-12-12  focus 3  (focus-only, no hours)
//   2026-12-13  focus 2  (also tracked)
//   2026-12-14  focus 1, tasks 2  (01:30 local finish + the task stored twice
//               counted once; the won't-do record is excluded)
//   2026-12-09 has an empty focus array and 2026-12-10 a malformed one: neither
//   appears. Activity days = 10 tracked + Dec 11 + Dec 12 = 12.
//
// Every new section is switched on for every period (and `change` on yearly,
// `trackedDays` on daily, which the renderer must ignore). CLOCK is Monday
// 2026-12-14; weeks start on Sunday.

const projectTable = (rows) =>
  [
    '| Project | Hours | Share |',
    '| :--- | ---: | ---: |',
    ...rows.map(([title, hours, share]) => `| ${title} | ${hours} | ${share} |`),
  ].join('\n');

const W51_PROJECTS = projectTable([
  ['العمل', '3.50 h', '44%'],
  ['Draw A Box', '3.00 h', '38%'],
  ['Inbox', '1.00 h', '13%'],
  ['Client \\| Portal', '0.50 h', '6%'],
]);

const activity = {
  snapshotActivity: {
    // Every fixture task shares one creation instant: a created-only day.
    '2026-09-21': { focusSessions: 0, tasksDone: 0, tasksCreated: 19 },
    '2026-12-11': { focusSessions: 0, tasksDone: 1, tasksCreated: 0 },
    '2026-12-12': { focusSessions: 3, tasksDone: 0, tasksCreated: 0 },
    '2026-12-13': { focusSessions: 2, tasksDone: 0, tasksCreated: 0 },
    '2026-12-14': { focusSessions: 1, tasksDone: 2, tasksCreated: 0 },
  },
  // The snapshot's activity sibling as serialised text, ending the document.
  snapshotActivityText: [
    '  "activity": {',
    '    "2026-09-21": {',
    '      "focusSessions": 0,',
    '      "tasksDone": 0,',
    '      "tasksCreated": 19',
    '    },',
    '    "2026-12-11": {',
    '      "focusSessions": 0,',
    '      "tasksDone": 1,',
    '      "tasksCreated": 0',
    '    },',
    '    "2026-12-12": {',
    '      "focusSessions": 3,',
    '      "tasksDone": 0,',
    '      "tasksCreated": 0',
    '    },',
    '    "2026-12-13": {',
    '      "focusSessions": 2,',
    '      "tasksDone": 0,',
    '      "tasksCreated": 0',
    '    },',
    '    "2026-12-14": {',
    '      "focusSessions": 1,',
    '      "tasksDone": 2,',
    '      "tasksCreated": 0',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n'),
  trackedDays: 10,
  activityDays: 12,

  blocks: {
    // Base daily totals (3.5 h); one focus session, two tasks; one line.
    daily: {
      period: 'daily',
      key: '2026-12-14',
      body: `## Tracked hours

**Total: 3.50 h** - **Focus: 1 session** - **Tasks done: 2**

${daily.body.split('\n\n').slice(2).join('\n\n')}`,
    },
    // Fresh-install sections: tasks done is on, focus is off.
    dailyDefaults: {
      period: 'daily',
      key: '2026-12-14',
      body: `## Tracked hours

**Total: 3.50 h** - **Tasks done: 2**

${daily.body.split('\n\n').slice(2).join('\n\n')}`,
    },
    // Zero hours, focus only: Total plus Focus, no zero Tasks done, no table.
    dailyFocusOnly: {
      period: 'daily',
      key: '2026-12-12',
      body: '## Tracked hours\n\n**Total: 0.00 h** - **Focus: 3 sessions**',
    },
    // Zero hours, completion only.
    dailyDoneOnly: {
      period: 'daily',
      key: '2026-12-11',
      body: '## Tracked hours\n\n**Total: 0.00 h** - **Tasks done: 1**',
    },
    // W51 = Dec 13–19, partial: elapsed Dec 13–14 = 2. Tracked 13, 14, 15 = 3,
    // 1.5 + 3.5 + 3 = 8 h, average 8 / 3 = 2.666… → 2.67 h. Focus 2 + 1 = 3,
    // tasks 2. Change K = 2: Dec 13–14 = 5 h / 2 = 2.50 h/day against Dec 6–7
    // = 2 h / 2 = 1.00 h/day → +1.50 h/day, +150%, as of Monday.
    weekly: {
      period: 'weekly',
      key: '2026-W51',
      body: `## Tracked hours

**Total: 8.00 h** - **Tracked days: 3 / 2** - **Average: 2.67 h**
**Focus: 3 sessions** - **Tasks done: 2** - **vs last week: +1.50 h/day (+150%) (As of Monday)**

${W51_PROJECTS}`,
    },
    // W50 = Dec 6–12, complete. Tracked Dec 7 = 2 h, 1 / 7, average 2.00 h.
    // Focus 3 (Dec 12), tasks 1 (Dec 11). Prior week Nov 29–Dec 5 has no
    // tracked day, so the change is suppressed.
    weeklyPriorEmpty: {
      period: 'weekly',
      key: '2026-W50',
      body: `## Tracked hours

**Total: 2.00 h** - **Tracked days: 1 / 7** - **Average: 2.00 h**
**Focus: 3 sessions** - **Tasks done: 1**

${projectTable([['Draw A Box', '2.00 h', '100%']])}`,
    },
    // W52 = Dec 20–26, not started: 0 elapsed days, so no change; no activity,
    // so no secondary line at all.
    weeklyFuture: {
      period: 'weekly',
      key: '2026-W52',
      body: `## Tracked hours

**Total: 1.00 h** - **Tracked days: 1 / 0** - **Average: 1.00 h**

${projectTable([['Draw A Box', '1.00 h', '100%']])}`,
    },
    // December: Dec 7 2, 13 1.5, 14 3.5, 15 3, 20 1, 31 2 = 13 h over 6 tracked
    // days of 14 elapsed; average 13 / 6 = 2.1666… → 2.17 h. Focus 3 + 2 + 1 =
    // 6, tasks 1 + 2 = 3. Change K = min(14, 30) = 14: Dec 1–14 = 7 h / 14 =
    // 0.5 against Nov 1–14 = 4 h / 14 = 0.2857… → +0.2142… → +0.21 h/day,
    // 0.2142… / 0.2857… = 75%; window 14 of December's 31 days.
    // Projects: Draw 6 (46.2%), العمل 3.5 (26.9%), Inbox 3 (23.1%), Pipe 0.5 (3.8%).
    monthly: {
      period: 'monthly',
      key: '2026-12',
      body: `## Tracked hours

**Total: 13.00 h** - **Tracked days: 6 / 14** - **Average: 2.17 h**
**Focus: 6 sessions** - **Tasks done: 3** - **vs Nov: +0.21 h/day (+75%) (14 / 31)**

${projectTable([
  ['Draw A Box', '6.00 h', '46%'],
  ['العمل', '3.50 h', '27%'],
  ['Inbox', '3.00 h', '23%'],
  ['Client \\| Portal', '0.50 h', '4%'],
])}

| Week | Hours |
| :--- | ---: |
| Dec 6–12 | 2.00 h |
| Dec 13–19 | 8.00 h |
| Dec 20–26 | 1.00 h |
| Dec 27–31 | 2.00 h |`,
    },
    // November, complete: 4 h on one day of 30, average 4.00 h. No activity.
    // Change compares the full months: 4 / 30 = 0.1333… against October's
    // 5 / 31 = 0.1612… → −0.0279… → -0.03 h/day, −17.3% → -17%; no suffix.
    monthlyComplete: {
      period: 'monthly',
      key: '2026-11',
      body: `## Tracked hours

**Total: 4.00 h** - **Tracked days: 1 / 30** - **Average: 4.00 h**
**vs Oct: -0.03 h/day (-17%)**

${projectTable([['Draw A Box', '4.00 h', '100%']])}

| Week | Hours |
| :--- | ---: |
| Nov 8–14 | 4.00 h |`,
    },
    // Q4: Oct 5 + Nov 4 + Dec 13 = 22 h over 8 tracked days; elapsed 31 + 30 +
    // 14 = 75; average 22 / 8 = 2.75 h. Change K = min(75, 92) = 75: Oct 1–Dec
    // 14 = 5 + 4 + 2 + 1.5 + 3.5 = 16 h / 75 = 0.2133… against Jul 1–Sep 13 =
    // 5.5 h / 75 = 0.0733… → +0.14 h/day, 0.14 / 0.0733… = 190.9% → +191%;
    // window 75 of Q4's 92 days.
    // Projects: Draw 15 (68.2%), العمل 3.5 (15.9%), Inbox 3 (13.6%), Pipe 0.5 (2.3%).
    quarterly: {
      period: 'quarterly',
      key: '2026-Q4',
      body: `## Tracked hours

**Total: 22.00 h** - **Tracked days: 8 / 75** - **Average: 2.75 h**
**Focus: 6 sessions** - **Tasks done: 3** - **vs Q3: +0.14 h/day (+191%) (75 / 92)**

${projectTable([
  ['Draw A Box', '15.00 h', '68%'],
  ['العمل', '3.50 h', '16%'],
  ['Inbox', '3.00 h', '14%'],
  ['Client \\| Portal', '0.50 h', '2%'],
])}

| Month | Hours |
| :--- | ---: |
| Oct | 5.00 h |
| Nov | 4.00 h |
| Dec | 13.00 h |`,
    },
    // 2026: Aug 5.5 + Q4 22 = 27.5 h over 9 tracked days of 348 elapsed;
    // average 27.5 / 9 = 3.0555… → 3.06 h. Focus 6, tasks 3, and the 19 created
    // on 21 September, which no other note here covers. Yearly never
    // carries a change item, even when the settings file asks for one.
    // Projects: Draw 20.5 (74.5%), العمل 3.5 (12.7%), Inbox 3 (10.9%), Pipe 0.5 (1.8%).
    yearly: {
      period: 'yearly',
      key: '2026',
      body: `## Tracked hours

**Total: 27.50 h** - **Tracked days: 9 / 348** - **Average: 3.06 h**
**Focus: 6 sessions** - **Tasks done: 3 (19 created)**

${projectTable([
  ['Draw A Box', '20.50 h', '75%'],
  ['العمل', '3.50 h', '13%'],
  ['Inbox', '3.00 h', '11%'],
  ['Client \\| Portal', '0.50 h', '2%'],
])}

| Month | Hours |
| :--- | ---: |
| Aug | 5.50 h |
| Oct | 5.00 h |
| Nov | 4.00 h |
| Dec | 13.00 h |`,
    },
  },

  // Backfill rows with only daily focus and tasks switched on. Daily keys:
  // the 10 tracked days plus Dec 11 and Dec 12 = 12. Weekly keys stay the 7
  // weeks with tracked hours (Aug 2–8, Oct 18–24, Nov 8–14, Dec 6–12, W51, W52,
  // 2027-W01): Dec 11–12 fall in a week that already has hours, and weekly
  // activity sections are off. Monthly: Aug, Oct, Nov, Dec, 2027-01 = 5.
  // Quarterly: Q3, Q4, 2027-Q1 = 3. Yearly: 2026, 2027 = 2.
  backfillDailyActivityOn: { daily: 12, weekly: 7, monthly: 5, quarterly: 3, yearly: 2 },
  // Daily focus on, tasks off: Dec 12 qualifies, Dec 11 does not.
  backfillDailyFocusOnly: { daily: 11, weekly: 7, monthly: 5, quarterly: 3, yearly: 2 },
  // Default sections: tasks on and focus off everywhere, so Dec 11 qualifies.
  backfillDefaults: { daily: 11, weekly: 7, monthly: 5, quarterly: 3, yearly: 2 },
  // Both off: hours only.
  backfillHoursOnly: { daily: 10, weekly: 7, monthly: 5, quarterly: 3, yearly: 2 },
};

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
  activity,
};
