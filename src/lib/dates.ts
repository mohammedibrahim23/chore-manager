// Calendar-day helpers. A "day" is an ISO date string (YYYY-MM-DD) in the
// household time zone. Arithmetic is done in UTC so DST never shifts a day.

export type ISODate = string;

const DAY_MS = 86_400_000;

export function parseDay(day: ISODate): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function formatDay(ms: number): ISODate {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(day: ISODate, n: number): ISODate {
  return formatDay(parseDay(day) + n * DAY_MS);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((parseDay(a) - parseDay(b)) / DAY_MS);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(day: ISODate): number {
  const js = new Date(parseDay(day)).getUTCDay();
  return js === 0 ? 7 : js;
}

export function mondayOf(day: ISODate): ISODate {
  return addDays(day, 1 - isoWeekday(day));
}

/** Today's date in a time zone, e.g. America/Chicago. */
export function todayIn(timeZone: string, now: Date = new Date()): ISODate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function rangeDays(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export function formatDayLabel(day: ISODate, opts: Intl.DateTimeFormatOptions = {
  weekday: 'short', month: 'short', day: 'numeric',
}): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts }).format(new Date(parseDay(day)));
}

export function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** "4:33 PM" for a UTC timestamp, shown in the household time zone. */
export function formatClock(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}
