// Client mirror of the SQL rotation engine (supabase/migrations/*_rotation_engine.sql).
// Used to preview the rotation calendar beyond the tasks already generated.
// tests/rotation.test.ts and tests/database.test.ts check that both agree.
import { addDays, diffDays, isoWeekday, mondayOf, type ISODate } from './dates';

export interface RotationSettings {
  rice_start_date: ISODate;
  rice_start_position: number;
  cleaning_start_date: ISODate; // a Monday
  cleaning_start_position: number;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Weekdays (Mon–Fri) in the half-open range [start, day). */
export function weekdaysBetween(start: ISODate, day: ISODate): number {
  const days = diffDays(day, start);
  let count = Math.floor(days / 7) * 5;
  for (let g = 0; g < days % 7; g++) {
    if (isoWeekday(addDays(start, g)) < 6) count++;
  }
  return count;
}

/** Rotation slot (1-based) cooking rice on `day`, or null on weekends / before the start. */
export function ricePosition(s: RotationSettings, memberCount: number, day: ISODate): number | null {
  if (memberCount < 1 || day < s.rice_start_date || isoWeekday(day) > 5) return null;
  return mod(s.rice_start_position - 1 + weekdaysBetween(s.rice_start_date, day), memberCount) + 1;
}

/** Rotation slot (1-based) responsible for cleaning in the week containing `day`. */
export function cleaningPosition(s: RotationSettings, memberCount: number, day: ISODate): number | null {
  if (memberCount < 1 || day < s.cleaning_start_date) return null;
  const weeks = diffDays(mondayOf(day), s.cleaning_start_date) / 7;
  return mod(s.cleaning_start_position - 1 + weeks, memberCount) + 1;
}

/** 1-based week number since the cleaning rotation began. */
export function cleaningWeekNumber(s: RotationSettings, day: ISODate): number | null {
  if (day < s.cleaning_start_date) return null;
  return diffDays(mondayOf(day), s.cleaning_start_date) / 7 + 1;
}
