// The Example snapshot (glossary: Example): a made-up hours snapshot shipped
// in the plugin, the same for everyone, so the note preview and the sample
// lines can show every section whatever the person's own hours hold.
//
// Two years of days, 2024-01-01 through 2025-12-31, from a fixed seed: weekdays
// carry four projects and activity, about a third of weekend days carry a
// little writing and learning. It is built with plain UTC date arithmetic, so
// it never depends on a date library, the clock, the time zone or the locale.
// Hours are whole quarter-hours.

import type { ActivityByDay, HoursByDay } from './backups.ts';
import type { Period } from './settings.ts';

/** The Example in the hours snapshot's own shape; no backup lies behind it. */
export interface ExampleSnapshot {
  generatedAt: string;
  sourceBackup: null;
  days: HoursByDay;
  activity: ActivityByDay;
}

const PROJECTS = ['Writing', 'Client work', 'Learning', 'Admin'] as const;
const QUARTER_HOUR_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The day each period's Example note stands for: a Wednesday in June 2025,
 * and for quarterly a day in the second quarter. Every Example period is long
 * over by the Example clock, so each shows a full period.
 */
export const EXAMPLE_REFERENCE_DATES: Record<Period, string> = {
  daily: '2025-06-18',
  weekly: '2025-06-18',
  monthly: '2025-06-18',
  quarterly: '2025-05-14',
  yearly: '2025-06-18',
};

/** The Example's clock: the end of its data, after every reference period. */
export const EXAMPLE_NOW = '2025-12-31T12:00:00';

const FIRST_DAY = Date.UTC(2024, 0, 1);
const LAST_DAY = Date.UTC(2025, 11, 31);

let cached: Readonly<ExampleSnapshot> | null = null;

/** Hours as milliseconds, rounded to whole quarter-hours, at least one. */
function quarterHours(hours: number): number {
  return Math.max(1, Math.round(hours * 4)) * QUARTER_HOUR_MS;
}

function dayKey(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** Builds the Example snapshot once; later calls share the same frozen object. */
export function exampleSnapshot(): Readonly<ExampleSnapshot> {
  if (cached) return cached;

  // Park–Miller minimal standard generator, seed 42.
  let seed = 42;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  const days: HoursByDay = {};
  const activity: ActivityByDay = {};
  for (let time = FIRST_DAY; time <= LAST_DAY; time += DAY_MS) {
    const key = dayKey(time);
    const weekday = new Date(time).getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      const hours = 5 + random() * 2.5;
      days[key] = {
        [PROJECTS[0]]: quarterHours(hours * 0.4),
        [PROJECTS[1]]: quarterHours(hours * 0.3),
        [PROJECTS[2]]: quarterHours(hours * 0.18),
        [PROJECTS[3]]: quarterHours(hours * 0.12),
      };
      activity[key] = {
        focusSessions: 3 + Math.floor(random() * 4),
        tasksDone: 2 + Math.floor(random() * 5),
        tasksCreated: 1 + Math.floor(random() * 4),
      };
    } else if (random() < 0.35) {
      days[key] = {
        [PROJECTS[0]]: quarterHours(0.75 + random()),
        [PROJECTS[2]]: quarterHours(0.5 + random() * 0.75),
      };
      activity[key] = {
        focusSessions: 1,
        tasksDone: Math.floor(random() * 2),
        tasksCreated: Math.floor(random() * 2),
      };
    }
  }

  cached = Object.freeze({ generatedAt: EXAMPLE_NOW, sourceBackup: null, days, activity });
  return cached;
}
