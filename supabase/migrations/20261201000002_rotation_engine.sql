-- Rotation engines and idempotent task generation.
-- Both rotations are pure functions of the calendar date and the household
-- settings. Completing, missing, or reassigning a task never changes them.
-- src/lib/rotation.ts mirrors these functions for the client-side calendar.

-- Number of weekdays (Mon–Fri) in the half-open range [p_start, p_day).
create or replace function public.weekdays_between(p_start date, p_day date)
returns int
language sql immutable strict
set search_path = public
as $$
  select ((p_day - p_start) / 7) * 5
       + (select count(*)::int
            from generate_series(0, ((p_day - p_start) % 7) - 1) as g
           where extract(isodow from p_start + g) < 6);
$$;

-- Rice: one roommate per weekday, advancing across weekdays only.
-- Returns NULL on weekends and before the start date.
create or replace function public.rice_position(
  p_start date, p_start_position int, p_member_count int, p_day date)
returns int
language sql immutable strict
set search_path = public
as $$
  select case
    when p_member_count < 1 or p_day < p_start or extract(isodow from p_day) > 5 then null
    else ((p_start_position - 1 + public.weekdays_between(p_start, p_day)) % p_member_count) + 1
  end;
$$;

-- Cleaning: one roommate per Monday–Sunday week, advancing every Monday.
create or replace function public.cleaning_position(
  p_start_monday date, p_start_position int, p_member_count int, p_day date)
returns int
language sql immutable strict
set search_path = public
as $$
  select case
    when p_member_count < 1 or p_day < p_start_monday then null
    else ((p_start_position - 1
           + ((p_day - (extract(isodow from p_day)::int - 1)) - p_start_monday) / 7)
          % p_member_count) + 1
  end;
$$;

-- The rotation slot for a schedule kind on a day, using a household's settings.
create or replace function public.rotation_member_id(p_household uuid, p_rotation text, p_day date)
returns uuid
language plpgsql stable
security definer
set search_path = public
as $$
declare
  s   public.household_settings;
  n   int;
  pos int;
  mid uuid;
begin
  select * into s from public.household_settings where household_id = p_household;
  if not found then return null; end if;
  select count(*) into n from public.household_members where household_id = p_household;
  pos := case p_rotation
    when 'rice'     then public.rice_position(s.rice_start_date, s.rice_start_position, n, p_day)
    when 'cleaning' then public.cleaning_position(s.cleaning_start_date, s.cleaning_start_position, n, p_day)
  end;
  if pos is null then return null; end if;
  select id into mid from public.household_members
   where household_id = p_household and rotation_position = pos;
  return mid;
end;
$$;

-- Create tasks (and their rotation assignment) for every active schedule in
-- [p_from, p_to]. Safe to run any number of times, including concurrently:
-- the (schedule_id, due_date) unique key makes each insert happen once.
create or replace function public.generate_tasks(p_household uuid, p_from date, p_to date)
returns int
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  tz      text;
  sch     public.recurring_schedules;
  d       date;
  mid     uuid;
  tid     uuid;
  p_start date;
  p_end   date;
  created int := 0;
begin
  select timezone into tz from public.households where id = p_household;
  if tz is null then return 0; end if;

  for sch in
    select * from public.recurring_schedules
     where household_id = p_household and active
     order by kind
  loop
    for d in select g::date from generate_series(p_from, p_to, interval '1 day') as g loop
      continue when not (extract(isodow from d)::int = any (sch.days_of_week));

      mid := public.rotation_member_id(p_household, sch.rotation, d);
      continue when mid is null;

      if sch.period = 'week' then
        p_start := d - (extract(isodow from d)::int - 1);
        p_end   := p_start + 6;
      else
        p_start := d;
        p_end   := d;
      end if;

      tid := null;
      insert into public.tasks
        (household_id, schedule_id, kind, title, due_date, period_start, period_end, remind_at)
      values
        (p_household, sch.id, sch.kind, sch.title, d, p_start, p_end,
         (d + sch.reminder_time) at time zone tz)
      on conflict on constraint tasks_schedule_day_unique do nothing
      returning id into tid;

      if tid is not null then
        insert into public.task_assignments (task_id, household_id, member_id, source)
        values (tid, p_household, mid, 'rotation');
        created := created + 1;
      end if;
    end loop;
  end loop;

  return created;
end;
$$;

-- Today's calendar date in the household's time zone.
create or replace function public.household_today(p_household uuid)
returns date
language sql stable
security definer
set search_path = public
as $$
  select (now() at time zone timezone)::date from public.households where id = p_household;
$$;

-- After an admin changes the rotation settings, re-point upcoming, unfinished,
-- rotation-sourced tasks at the new rotation. Manual reassignments, completed
-- tasks, and anything in the past are left alone, so history is preserved.
create or replace function public.realign_future_assignments(p_household uuid)
returns int
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  today   date := public.household_today(p_household);
  r       record;
  mid     uuid;
  changed int := 0;
begin
  for r in
    select t.id as task_id, t.due_date, rs.rotation, a.id as assignment_id, a.member_id
      from public.tasks t
      join public.recurring_schedules rs on rs.id = t.schedule_id
      join public.task_assignments a on a.task_id = t.id and a.is_current
     where t.household_id = p_household
       and t.due_date >= today
       and a.source = 'rotation'
       and not exists (select 1 from public.task_completions c where c.task_id = t.id)
  loop
    mid := public.rotation_member_id(p_household, r.rotation, r.due_date);
    if mid is null then
      -- The new settings put this day before the rotation starts.
      delete from public.tasks where id = r.task_id;
      changed := changed + 1;
    elsif mid <> r.member_id then
      update public.task_assignments
         set is_current = false, replaced_at = now()
       where id = r.assignment_id;
      insert into public.task_assignments (task_id, household_id, member_id, source, assigned_by)
      values (r.task_id, p_household, mid, 'rotation', auth.uid());
      changed := changed + 1;
    end if;
  end loop;

  perform public.generate_tasks(
    p_household, today,
    today + (select generation_horizon_days from public.household_settings where household_id = p_household));
  return changed;
end;
$$;

-- Entry point for the scheduler (pg_cron). Backfills the last 7 days in case
-- the scheduler was down, and generates ahead through the horizon.
create or replace function public.run_scheduler()
returns int
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  h       record;
  created int := 0;
  today   date;
begin
  for h in
    select hh.id, s.generation_horizon_days
      from public.households hh
      join public.household_settings s on s.household_id = hh.id
  loop
    today := public.household_today(h.id);
    created := created + public.generate_tasks(h.id, today - 7, today + h.generation_horizon_days);
  end loop;
  return created;
end;
$$;
