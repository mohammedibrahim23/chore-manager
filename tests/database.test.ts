import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, createDb, createUser, one } from './helpers/db';
import { cleaningPosition, ricePosition } from '../src/lib/rotation';
import { addDays, rangeDays } from '../src/lib/dates';

let db: PGlite;
let admin: string;
let roommates: string[]; // users for Person 2..5
let outsider: string;
let hid: string;
let memberIds: Record<number, string>; // rotation_position → member id

type Row = { due_date: string; kind: string; position: number; member_id: string; task_id: string };

async function assignments(from: string, to: string): Promise<Row[]> {
  const r = await db.query<Row>(`
    select t.id as task_id, t.due_date::text, t.kind, m.rotation_position as position, m.id as member_id
      from tasks t
      join task_assignments a on a.task_id = t.id and a.is_current
      join household_members m on m.id = a.member_id
     where t.household_id = $1 and t.due_date between $2 and $3
     order by t.due_date, t.kind`, [hid, from, to]);
  return r.rows;
}
const who = (rows: Row[], day: string, kind: string) =>
  rows.filter((r) => r.due_date === day && r.kind === kind).map((r) => r.position);

beforeAll(async () => {
  db = await createDb();
  admin = await createUser(db, 'admin');
  outsider = await createUser(db, 'outsider');
  roommates = [];
  for (let i = 0; i < 4; i++) roommates.push(await createUser(db, 'roommate'));

  // Admin creates the household and takes slot 1; the others join with invite codes.
  hid = await asUser(db, admin, async (tx) =>
    (await one<{ id: string }>(tx, `select public.create_household('Maple St', 1) as id`)).id);

  const codes = await asUser(db, admin, async (tx) => (await tx.query<{ code: string; rotation_position: number }>(`
    select i.code, m.rotation_position from household_invites i
      join household_members m on m.id = i.member_id order by m.rotation_position`)).rows);
  expect(codes.map((c) => c.rotation_position)).toEqual([2, 3, 4, 5]);
  for (let i = 0; i < 4; i++) {
    await asUser(db, roommates[i], (tx) => tx.query('select public.claim_invite($1)', [codes[i].code.toLowerCase()]));
  }

  const members = await db.query<{ id: string; rotation_position: number }>(
    'select id, rotation_position from household_members where household_id = $1', [hid]);
  memberIds = Object.fromEntries(members.rows.map((m) => [m.rotation_position, m.id]));

  // Generate through Week 6 (Jan 11–17, 2027) regardless of today's date.
  await db.query(`select public.generate_tasks($1, '2026-12-07', '2027-01-17')`, [hid]);
});

describe('household setup', () => {
  it('creates five slots named Person 1–5, all claimed', async () => {
    const r = await db.query<{ display_name: string; claimed: boolean; role: string }>(`
      select display_name, user_id is not null as claimed, role from household_members
       where household_id = $1 order by rotation_position`, [hid]);
    expect(r.rows.map((m) => m.display_name)).toEqual(['Person 1', 'Person 2', 'Person 3', 'Person 4', 'Person 5']);
    expect(r.rows.every((m) => m.claimed)).toBe(true);
    expect(r.rows[0].role).toBe('admin');
  });

  it('uses America/Chicago and starts both rotations on Dec 7, 2026', async () => {
    const s = await one<Record<string, unknown>>(db, `
      select h.timezone, s.rice_start_date::text, s.cleaning_start_date::text,
             s.rice_start_position, s.cleaning_start_position
        from households h join household_settings s on s.household_id = h.id where h.id = $1`, [hid]);
    expect(s).toEqual({
      timezone: 'America/Chicago', rice_start_date: '2026-12-07', cleaning_start_date: '2026-12-07',
      rice_start_position: 1, cleaning_start_position: 1,
    });
  });

  it('invite codes are single-use', async () => {
    const extra = await createUser(db, 'late');
    await expect(asUser(db, extra, (tx) => tx.query(`select public.claim_invite('ABCDEFGH')`)))
      .rejects.toThrow(/not valid/);
    const left = await one<{ n: number }>(db, 'select count(*)::int as n from household_invites where household_id = $1', [hid]);
    expect(left.n).toBe(0);
  });

  it('creates no tasks before the Dec 7 start', async () => {
    const r = await one<{ n: number }>(db, `select count(*)::int as n from tasks where household_id = $1 and due_date < '2026-12-07'`, [hid]);
    expect(r.n).toBe(0);
  });
});

describe('acceptance: rotations from the database', () => {
  it('AT1: Person 1 cooks rice on Dec 7, 2026', async () => {
    expect(who(await assignments('2026-12-07', '2026-12-07'), '2026-12-07', 'rice')).toEqual([1]);
  });

  it('AT2: Person 5 cooks rice on Dec 11', async () => {
    expect(who(await assignments('2026-12-11', '2026-12-11'), '2026-12-11', 'rice')).toEqual([5]);
  });

  it('AT3: no rice tasks on Saturday or Sunday', async () => {
    const rows = await assignments('2026-12-07', '2027-01-17');
    const weekendRice = rows.filter((r) => r.kind === 'rice' && [0, 6].includes(new Date(r.due_date).getUTCDay()));
    expect(weekendRice).toEqual([]);
    expect(rows.filter((r) => r.kind === 'rice')).toHaveLength(30); // 6 weeks × 5 weekdays
  });

  it('AT4: Person 1 cooks rice again on Dec 14', async () => {
    expect(who(await assignments('2026-12-14', '2026-12-14'), '2026-12-14', 'rice')).toEqual([1]);
  });

  it.each([
    [1, '2026-12-07', 1], // AT5
    [2, '2026-12-14', 2], // AT6
    [3, '2026-12-21', 3],
    [4, '2026-12-28', 4],
    [5, '2027-01-04', 5], // AT7
    [6, '2027-01-11', 1], // AT8
  ])('Week %i (from %s): Person %i cleans kitchen and hall and takes out trash', async (_w, monday, person) => {
    const rows = await assignments(monday, addDays(monday, 6));
    const sat = addDays(monday, 5);
    expect(who(rows, sat, 'kitchen')).toEqual([person]);
    expect(who(rows, sat, 'hall')).toEqual([person]);
    // AT9: Tuesday and Friday trash match that week's cleaner.
    expect(who(rows, addDays(monday, 1), 'trash')).toEqual([person]);
    expect(who(rows, addDays(monday, 4), 'trash')).toEqual([person]);
    expect(rows.filter((r) => r.kind === 'trash')).toHaveLength(2);
  });

  it('weekly tasks span Monday–Sunday', async () => {
    const t = await one<{ period_start: string; period_end: string }>(db, `
      select period_start::text, period_end::text from tasks
       where household_id = $1 and kind = 'kitchen' and due_date = '2026-12-12'`, [hid]);
    expect(t).toEqual({ period_start: '2026-12-07', period_end: '2026-12-13' });
  });

  it('SQL engine and the TypeScript mirror agree for 400 days with odd settings', async () => {
    const s = {
      rice_start_date: '2027-02-17', rice_start_position: 4,
      cleaning_start_date: '2027-02-15', cleaning_start_position: 3,
    };
    const r = await db.query<{ d: string; rice: number | null; clean: number | null }>(`
      select d::date::text as d,
             public.rice_position($1, $2, 5, d::date) as rice,
             public.cleaning_position($3, $4, 5, d::date) as clean
        from generate_series('2027-02-10'::date, '2028-03-20'::date, interval '1 day') d`,
      [s.rice_start_date, s.rice_start_position, s.cleaning_start_date, s.cleaning_start_position]);
    const days = rangeDays('2027-02-10', '2028-03-20');
    expect(r.rows.map((x) => x.d)).toEqual(days);
    for (const row of r.rows) {
      expect(row.rice).toBe(ricePosition(s, 5, row.d));
      expect(row.clean).toBe(cleaningPosition(s, 5, row.d));
    }
  });
});

describe('time zone and DST', () => {
  async function remindAt(kind: string, day: string): Promise<string> {
    await db.query(`select public.generate_tasks($1, $2, $2)`, [hid, day]);
    const r = await one<{ at: string }>(db, `
      select to_char(remind_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') as at
        from tasks where household_id = $1 and kind = $2 and due_date = $3`, [hid, kind, day]);
    return r.at;
  }

  it('stores 5 PM CST rice reminders as 23:00 UTC in winter', async () => {
    expect(await remindAt('rice', '2026-12-07')).toBe('2026-12-07T23:00Z');
    expect(await remindAt('rice', '2027-03-12')).toBe('2027-03-12T23:00Z');
  });

  it('stores 5 PM CDT rice reminders as 22:00 UTC after Mar 14, 2027', async () => {
    expect(await remindAt('rice', '2027-03-15')).toBe('2027-03-15T22:00Z');
  });

  it('moves back to CST after Nov 7, 2027', async () => {
    expect(await remindAt('trash', '2027-11-05')).toBe('2027-11-06T00:00Z'); // 7 PM CDT
    expect(await remindAt('trash', '2027-11-09')).toBe('2027-11-10T01:00Z'); // 7 PM CST
  });

  it('Saturday cleaning reminder is 10 AM local', async () => {
    expect(await remindAt('kitchen', '2026-12-12')).toBe('2026-12-12T16:00Z');
  });
});

describe('AT15: idempotent generation', () => {
  it('running the generator and scheduler again creates nothing new', async () => {
    const before = await one<{ t: number; a: number }>(db,
      `select (select count(*)::int from tasks) as t, (select count(*)::int from task_assignments) as a`);
    const again = await one<{ n: number }>(db, `select public.generate_tasks($1, '2026-12-07', '2027-01-17') as n`, [hid]);
    await db.query('select public.run_scheduler()');
    await db.query('select public.run_scheduler()');
    await db.query(`select public.generate_tasks($1, '2026-12-07', '2027-01-17')`, [hid]);
    const after = await one<{ t: number; a: number }>(db,
      `select (select count(*)::int from tasks) as t, (select count(*)::int from task_assignments) as a`);
    expect(again.n).toBe(0);
    expect(after.t).toBe(before.t);
    expect(after.a).toBe(before.a);
  });

  it('the database itself rejects a duplicate task for the same schedule and day', async () => {
    await expect(db.query(`
      insert into tasks (household_id, schedule_id, kind, title, due_date, period_start, period_end, remind_at)
      select household_id, schedule_id, kind, title, due_date, period_start, period_end, remind_at
        from tasks where household_id = $1 and kind = 'rice' and due_date = '2026-12-07'`, [hid]))
      .rejects.toThrow(/tasks_schedule_day_unique/);
  });

  it('every task has exactly one current assignment', async () => {
    const r = await one<{ bad: number }>(db, `
      select count(*)::int as bad from tasks t
       where (select count(*) from task_assignments a where a.task_id = t.id and a.is_current) <> 1`);
    expect(r.bad).toBe(0);
  });
});

describe('AT14: every roommate sees the same data; outsiders see nothing', () => {
  it('all five members read identical task lists', async () => {
    const snapshots: string[] = [];
    for (const u of [admin, ...roommates]) {
      const rows = await asUser(db, u, async (tx) => (await tx.query(`
        select t.id, a.member_id from tasks t join task_assignments a on a.task_id = t.id and a.is_current
         order by t.id`)).rows);
      expect(rows.length).toBeGreaterThan(50);
      snapshots.push(JSON.stringify(rows));
    }
    expect(new Set(snapshots).size).toBe(1);
  });

  it('a non-member sees no households, tasks, or members', async () => {
    const counts = await asUser(db, outsider, async (tx) => one<Record<string, number>>(tx, `
      select (select count(*)::int from households) as h,
             (select count(*)::int from household_members) as m,
             (select count(*)::int from tasks) as t,
             (select count(*)::int from task_assignments) as a`));
    expect(counts).toEqual({ h: 0, m: 0, t: 0, a: 0 });
  });

  it('only admins can read invite codes', async () => {
    const extra = await asUser(db, admin, (tx) => one<{ code: string }>(tx,
      'select public.release_member($1) as code', [memberIds[5]]));
    expect(extra.code).toMatch(/^[A-Z0-9]{8}$/);
    const asMember = await asUser(db, roommates[0], async (tx) => (await tx.query('select * from household_invites')).rows);
    const asAdmin = await asUser(db, admin, async (tx) => (await tx.query('select * from household_invites')).rows);
    expect(asMember).toEqual([]);
    expect(asAdmin).toHaveLength(1);
    // Person 5 rejoins with the new code.
    await asUser(db, roommates[3], (tx) => tx.query('select public.claim_invite($1)', [extra.code]));
  });

  it('browsers cannot write tables directly or call engine internals', async () => {
    await expect(asUser(db, admin, (tx) => tx.query(`delete from tasks`))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, admin, (tx) => tx.query(`update household_settings set rice_start_position = 2`)))
      .rejects.toThrow(/permission denied/);
    await expect(asUser(db, admin, (tx) => tx.query(`select public.generate_tasks($1, '2027-01-01', '2027-01-02')`, [hid])))
      .rejects.toThrow(/permission denied/);
    await expect(asUser(db, admin, (tx) => tx.query(`select * from public.claim_due_reminders()`)))
      .rejects.toThrow(/permission denied/);
  });

  it('non-admins cannot change rotation settings', async () => {
    await expect(asUser(db, roommates[0], (tx) => tx.query(
      `select public.update_rotation_settings($1, '2026-12-07', 2, '2026-12-07', 2)`, [hid])))
      .rejects.toThrow(/Only household admins/);
  });
});

describe('completion, reassignment and missed tasks', () => {
  // A second household whose rotation started this week, so "today" is in range.
  let h2: string;
  let u: string[];
  let m2: Record<number, string>;

  beforeAll(async () => {
    u = [];
    for (let i = 0; i < 5; i++) u.push(await createUser(db, 'h2-'));
    h2 = await asUser(db, u[0], async (tx) => (await one<{ id: string }>(tx, `
      select public.create_household('Oak Ave', 1, 5,
        (now() at time zone 'America/Chicago')::date
          - (extract(isodow from (now() at time zone 'America/Chicago'))::int - 1) - 7) as id`)).id);
    const codes = await asUser(db, u[0], async (tx) => (await tx.query<{ code: string }>(`
      select i.code from household_invites i join household_members m on m.id = i.member_id
       where i.household_id = $1 order by m.rotation_position`, [h2])).rows);
    for (let i = 1; i < 5; i++) await asUser(db, u[i], (tx) => tx.query('select public.claim_invite($1)', [codes[i - 1].code]));
    const r = await db.query<{ id: string; rotation_position: number }>(
      'select id, rotation_position from household_members where household_id = $1', [h2]);
    m2 = Object.fromEntries(r.rows.map((x) => [x.rotation_position, x.id]));
  });

  async function future(): Promise<string> {
    const r = await db.query<{ task_id: string; member_id: string; source: string }>(`
      select t.id as task_id, a.member_id, a.source from tasks t
        join task_assignments a on a.task_id = t.id and a.is_current
       where t.household_id = $1 and t.due_date > public.household_today($1) order by t.id`, [h2]);
    return JSON.stringify(r.rows);
  }

  async function pastTask(kind: string) {
    return one<{ id: string; member_id: string; position: number }>(db, `
      select t.id, a.member_id, m.rotation_position as position from tasks t
        join task_assignments a on a.task_id = t.id and a.is_current
        join household_members m on m.id = a.member_id
       where t.household_id = $1 and t.kind = $2 and t.period_end < public.household_today($1)
       order by t.due_date limit 1`, [h2, kind]);
  }

  it('AT11: missed tasks from last week stay visible to everyone', async () => {
    const missed = await asUser(db, u[3], async (tx) => (await tx.query<{ id: string }>(`
      select t.id from tasks t
       where t.period_end < (now() at time zone 'America/Chicago')::date
         and not exists (select 1 from task_completions c where c.task_id = t.id)`)).rows);
    expect(missed.length).toBeGreaterThan(0);
    await db.query('select public.run_scheduler()');
    const still = await one<{ n: number }>(db, `select count(*)::int as n from tasks where id = $1`, [missed[0].id]);
    expect(still.n).toBe(1);
  });

  it('AT10: completing a task does not change any future assignment', async () => {
    const before = await future();
    const t = await pastTask('rice');
    const assignee = u[t.position - 1];
    await asUser(db, assignee, (tx) => tx.query(`select public.complete_task($1, 'done late')`, [t.id]));
    const c = await one<{ member_id: string; note: string }>(db, 'select member_id, note from task_completions where task_id = $1', [t.id]);
    expect(c).toEqual({ member_id: t.member_id, note: 'done late' });
    expect(await future()).toBe(before);
    // Completing twice is harmless.
    await asUser(db, assignee, (tx) => tx.query(`select public.complete_task($1)`, [t.id]));
  });

  it('only the assignee or an admin can complete a task', async () => {
    const t = await pastTask('trash');
    const notAssignee = u.find((_, i) => i + 1 !== t.position && i !== 0)!;
    await expect(asUser(db, notAssignee, (tx) => tx.query('select public.complete_task($1)', [t.id])))
      .rejects.toThrow(/Only the assigned roommate/);
  });

  it('future tasks cannot be completed early', async () => {
    const f = await one<{ id: string; position: number }>(db, `
      select t.id, m.rotation_position as position from tasks t
        join task_assignments a on a.task_id = t.id and a.is_current
        join household_members m on m.id = a.member_id
       where t.household_id = $1 and t.period_start > public.household_today($1) limit 1`, [h2]);
    await expect(asUser(db, u[f.position - 1], (tx) => tx.query('select public.complete_task($1)', [f.id])))
      .rejects.toThrow(/not started/);
  });

  it('manual reassignment changes one task only and keeps history', async () => {
    const before = JSON.parse(await future()) as { task_id: string; member_id: string }[];
    const target = before[0];
    const newMember = Object.values(m2).find((id) => id !== target.member_id)!;
    await asUser(db, u[0], (tx) => tx.query('select public.reassign_task($1, $2)', [target.task_id, newMember]));
    const after = JSON.parse(await future()) as { task_id: string; member_id: string; source: string }[];
    for (const row of after) {
      const old = before.find((b) => b.task_id === row.task_id)!;
      if (row.task_id === target.task_id) {
        expect(row.member_id).toBe(newMember);
        expect(row.source).toBe('manual');
      } else {
        expect(row.member_id).toBe(old.member_id);
      }
    }
    const history = await db.query('select is_current from task_assignments where task_id = $1 order by assigned_at', [target.task_id]);
    expect(history.rows).toEqual([{ is_current: false }, { is_current: true }]);
  });

  it('changing the starting roommate re-points upcoming rotation tasks but keeps manual ones and history', async () => {
    const manual = await one<{ task_id: string; member_id: string }>(db, `
      select a.task_id, a.member_id from task_assignments a join tasks t on t.id = a.task_id
       where t.household_id = $1 and a.is_current and a.source = 'manual'`, [h2]);
    const pastBefore = await db.query(`
      select t.id, a.member_id from tasks t join task_assignments a on a.task_id = t.id and a.is_current
       where t.household_id = $1 and t.due_date < public.household_today($1) order by t.id`, [h2]);
    const s = await one<{ r: string; c: string }>(db,
      'select rice_start_date::text as r, cleaning_start_date::text as c from household_settings where household_id = $1', [h2]);

    await asUser(db, u[0], (tx) => tx.query(
      'select public.update_rotation_settings($1, $2, 3, $3, 4)', [h2, s.r, s.c]));

    const settings = { rice_start_date: s.r, rice_start_position: 3, cleaning_start_date: s.c, cleaning_start_position: 4 };
    const upcoming = await db.query<{ due_date: string; kind: string; position: number; source: string; task_id: string }>(`
      select t.id as task_id, t.due_date::text, t.kind, m.rotation_position as position, a.source from tasks t
        join task_assignments a on a.task_id = t.id and a.is_current
        join household_members m on m.id = a.member_id
       where t.household_id = $1 and t.due_date >= public.household_today($1)`, [h2]);
    for (const row of upcoming.rows) {
      if (row.task_id === manual.task_id) continue;
      const expected = row.kind === 'rice' ? ricePosition(settings, 5, row.due_date) : cleaningPosition(settings, 5, row.due_date);
      expect(row.position, `${row.kind} ${row.due_date}`).toBe(expected);
    }
    const manualAfter = await one<{ member_id: string }>(db,
      'select member_id from task_assignments where task_id = $1 and is_current', [manual.task_id]);
    expect(manualAfter.member_id).toBe(manual.member_id);
    const pastAfter = await db.query(`
      select t.id, a.member_id from tasks t join task_assignments a on a.task_id = t.id and a.is_current
       where t.household_id = $1 and t.due_date < public.household_today($1) order by t.id`, [h2]);
    expect(pastAfter.rows).toEqual(pastBefore.rows);
  });
});

describe('AT12/AT13: push reminders', () => {
  const sub = (n: number) => [`https://web.push.apple.com/test-${n}`, 'p256dh-key', 'auth-secret', 'iPhone'];

  beforeAll(async () => {
    // Person 1 and Person 2 have iPhones registered; others do not.
    await asUser(db, admin, (tx) => tx.query('select public.register_push_subscription($1, $2, $3, $4)', sub(1)));
    await asUser(db, roommates[0], (tx) => tx.query('select public.register_push_subscription($1, $2, $3, $4)', sub(2)));
  });

  async function makeDue(kind: string, day: string) {
    await db.query(`update tasks set remind_at = now() - interval '1 minute'
                     where household_id = $1 and kind = $2 and due_date = $3`, [hid, kind, day]);
  }

  it('subscriptions are private to their owner', async () => {
    const mine = await asUser(db, admin, async (tx) => (await tx.query('select endpoint from push_subscriptions')).rows);
    expect(mine).toEqual([{ endpoint: sub(1)[0] }]);
  });

  it('claims a due reminder only for the assigned roommate, exactly once', async () => {
    await makeDue('rice', '2026-12-07'); // Person 1
    await makeDue('rice', '2026-12-08'); // Person 2
    await makeDue('rice', '2026-12-09'); // Person 3 has no device → skipped

    const first = await asService(db, async (tx) => (await tx.query<{ member_id: string; kind: string }>(
      'select * from public.claim_due_reminders()')).rows);
    expect(first.map((r) => r.member_id).sort()).toEqual([memberIds[1], memberIds[2]].sort());

    // A second (or overlapping) scheduler run claims nothing.
    const second = await asService(db, async (tx) => (await tx.query('select * from public.claim_due_reminders()')).rows);
    expect(second).toEqual([]);
    const has = await asService(db, (tx) => one<{ v: boolean }>(tx, 'select public.has_due_reminders() as v'));
    expect(has.v).toBe(true); // Person 3's reminder is still unclaimed (no device yet)
  });

  it('after reassignment the reminder goes to the new assignee only', async () => {
    const t = await one<{ id: string }>(db, `select id from tasks where household_id = $1 and kind = 'rice' and due_date = '2026-12-10'`, [hid]);
    await asUser(db, admin, (tx) => tx.query('select public.reassign_task($1, $2)', [t.id, memberIds[2]]));
    await makeDue('rice', '2026-12-10');
    const claimed = await asService(db, async (tx) => (await tx.query<{ member_id: string; task_id: string }>(
      'select * from public.claim_due_reminders()')).rows);
    expect(claimed).toEqual([expect.objectContaining({ task_id: t.id, member_id: memberIds[2] })]);
  });

  it('respects a roommate turning notifications off or muting a chore', async () => {
    await asUser(db, roommates[0], (tx) => tx.query(`select public.set_notification_prefs(true, array['trash'])`));
    await asUser(db, admin, (tx) => tx.query(`select public.set_notification_prefs(false, '{}')`));
    await makeDue('trash', '2026-12-15'); // week 2 → Person 2 (muted trash)
    await makeDue('rice', '2026-12-14');  // Person 1 (all off)
    const claimed = await asService(db, async (tx) => (await tx.query('select * from public.claim_due_reminders()')).rows);
    expect(claimed).toEqual([]);
    // Turning notifications back on delivers the reminder that is still due.
    await asUser(db, admin, (tx) => tx.query(`select public.set_notification_prefs(true, '{}')`));
    const resumed = await asService(db, async (tx) => (await tx.query<{ member_id: string }>(
      'select * from public.claim_due_reminders()')).rows);
    expect(resumed.map((r) => r.member_id)).toEqual([memberIds[1]]);
  });

  it('does not remind about completed tasks', async () => {
    const t = await one<{ id: string }>(db, `select id from tasks where household_id = $1 and kind = 'rice' and due_date = '2026-12-21'`, [hid]);
    await db.query(`insert into task_completions (task_id, household_id, member_id) values ($1, $2, $3)`, [t.id, hid, memberIds[1]]);
    await makeDue('rice', '2026-12-21');
    const claimed = await asService(db, async (tx) => (await tx.query('select * from public.claim_due_reminders()')).rows);
    expect(claimed).toEqual([]);
  });

  it('AT13: the only notification channel is web push — email is rejected by the schema', async () => {
    await expect(db.query(
      `insert into notification_logs (household_id, kind, channel) values ($1, 'test', 'email')`, [hid]))
      .rejects.toThrow(/notification_logs_channel_check/);
    const channels = await db.query('select distinct channel from notification_logs');
    expect(channels.rows).toEqual([{ channel: 'web_push' }]);
    const emailish = await db.query(`
      select table_name, column_name from information_schema.columns
       where table_schema = 'public' and column_name ilike '%email%'`);
    expect(emailish.rows).toEqual([]);
  });

  it('a phone that switches accounts moves its subscription to the new user', async () => {
    await asUser(db, roommates[1], (tx) => tx.query('select public.register_push_subscription($1, $2, $3, $4)', sub(2)));
    const owner = await one<{ member_id: string }>(db, 'select member_id from push_subscriptions where endpoint = $1', [sub(2)[0]]);
    expect(owner.member_id).toBe(memberIds[3]);
  });
});
