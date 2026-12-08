import { describe, expect, it } from 'vitest';
import { addDays, isoWeekday, todayIn } from '../src/lib/dates';
import { cleaningPosition, cleaningWeekNumber, ricePosition, type RotationSettings } from '../src/lib/rotation';

const S: RotationSettings = {
  rice_start_date: '2026-12-07',
  rice_start_position: 1,
  cleaning_start_date: '2026-12-07',
  cleaning_start_position: 1,
};
const N = 5;

describe('rice rotation', () => {
  it('AT1: Person 1 cooks on Mon Dec 7, 2026', () => {
    expect(isoWeekday('2026-12-07')).toBe(1);
    expect(ricePosition(S, N, '2026-12-07')).toBe(1);
  });

  it('runs Person 1–5 across the first week', () => {
    expect(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']
      .map((d) => ricePosition(S, N, d))).toEqual([1, 2, 3, 4, 5]);
  });

  it('AT2: Person 5 cooks on Fri Dec 11', () => {
    expect(ricePosition(S, N, '2026-12-11')).toBe(5);
  });

  it('AT3: skips Saturday and Sunday', () => {
    expect(ricePosition(S, N, '2026-12-12')).toBeNull();
    expect(ricePosition(S, N, '2026-12-13')).toBeNull();
  });

  it('AT4: Person 1 cooks again on Mon Dec 14', () => {
    expect(ricePosition(S, N, '2026-12-14')).toBe(1);
  });

  it('every Monday for two years is Person 1, every Friday is Person 5', () => {
    for (let w = 0; w < 104; w++) {
      expect(ricePosition(S, N, addDays('2026-12-07', w * 7))).toBe(1);
      expect(ricePosition(S, N, addDays('2026-12-11', w * 7))).toBe(5);
    }
  });

  it('has no assignment before the start date', () => {
    expect(ricePosition(S, N, '2026-12-04')).toBeNull();
  });

  it('honours a different start date and starting roommate', () => {
    const s = { ...S, rice_start_date: '2026-12-09', rice_start_position: 3 }; // Wed, Person 3
    expect(ricePosition(s, N, '2026-12-09')).toBe(3);
    expect(ricePosition(s, N, '2026-12-10')).toBe(4);
    expect(ricePosition(s, N, '2026-12-11')).toBe(5);
    expect(ricePosition(s, N, '2026-12-14')).toBe(1);
  });
});

describe('weekly cleaning rotation', () => {
  const weekStart = (n: number) => addDays('2026-12-07', (n - 1) * 7);

  it.each([
    [1, 1], // AT5
    [2, 2], // AT6
    [3, 3],
    [4, 4],
    [5, 5], // AT7
    [6, 1], // AT8
  ])('Week %i → Person %i', (week, person) => {
    for (let d = 0; d < 7; d++) {
      expect(cleaningPosition(S, N, addDays(weekStart(week), d))).toBe(person);
    }
    expect(cleaningWeekNumber(S, weekStart(week))).toBe(week);
  });

  it('advances on Monday, not Sunday', () => {
    expect(cleaningPosition(S, N, '2026-12-13')).toBe(1); // Sunday of week 1
    expect(cleaningPosition(S, N, '2026-12-14')).toBe(2); // Monday of week 2
  });

  it('AT9: Tuesday and Friday trash always match that week\'s cleaner', () => {
    for (let w = 0; w < 60; w++) {
      const mon = addDays('2026-12-07', w * 7);
      const cleaner = cleaningPosition(S, N, mon);
      expect(cleaningPosition(S, N, addDays(mon, 1))).toBe(cleaner); // Tuesday
      expect(cleaningPosition(S, N, addDays(mon, 4))).toBe(cleaner); // Friday
      expect(cleaningPosition(S, N, addDays(mon, 5))).toBe(cleaner); // Saturday
    }
  });

  it('is independent of the rice rotation', () => {
    // Week 2: cleaning is Person 2 all week while rice restarts at Person 1.
    expect(cleaningPosition(S, N, '2026-12-14')).toBe(2);
    expect(ricePosition(S, N, '2026-12-14')).toBe(1);
  });
});

describe('time zone', () => {
  it('uses the Chicago calendar day, not UTC', () => {
    // 2026-12-08 03:00 UTC is still Dec 7 at 9 PM CST.
    expect(todayIn('America/Chicago', new Date('2026-12-08T03:00:00Z'))).toBe('2026-12-07');
    // Summer (CDT, UTC-5): 04:30 UTC on Jul 1 is Jun 30 at 11:30 PM.
    expect(todayIn('America/Chicago', new Date('2027-07-01T04:30:00Z'))).toBe('2027-06-30');
  });

  it('rotation is unaffected by the DST change on Mar 14, 2027', () => {
    expect(ricePosition(S, N, '2027-03-12')).toBe(5);
    expect(ricePosition(S, N, '2027-03-15')).toBe(1);
  });
});
