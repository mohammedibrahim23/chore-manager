-- Write API. Every function checks who the caller is (auth.uid()) and what
-- they may do before touching data.

create or replace function public.new_invite_code()
returns text
language plpgsql volatile
set search_path = public
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- no 0/O/1/I
  v_code text;
begin
  loop
    v_code := '';
    for i in 1..8 loop
      v_code := v_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.household_invites i where i.code = v_code);
  end loop;
  return v_code;
end;
$$;

create or replace function public.require_member(p_household uuid)
returns public.household_members
language plpgsql stable
security definer
set search_path = public
as $$
declare m public.household_members;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  select * into m from public.household_members
   where household_id = p_household and user_id = auth.uid();
  if not found then
    raise exception 'You are not a member of this household' using errcode = '42501';
  end if;
  return m;
end;
$$;

create or replace function public.require_admin(p_household uuid)
returns public.household_members
language plpgsql stable
security definer
set search_path = public
as $$
declare m public.household_members := public.require_member(p_household);
begin
  if m.role <> 'admin' then
    raise exception 'Only household admins can do this' using errcode = '42501';
  end if;
  return m;
end;
$$;

-- ---------------------------------------------------------------------------
-- Household setup and invitations
-- ---------------------------------------------------------------------------

create or replace function public.create_household(
  p_name          text,
  p_my_position   int  default 1,
  p_member_count  int  default 5,
  p_start_monday  date default date '2026-12-07',
  p_timezone      text default 'America/Chicago')
returns uuid
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  uid   uuid := auth.uid();
  hid   uuid;
  mid   uuid;
  today date;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if exists (select 1 from public.household_members where user_id = uid) then
    raise exception 'You already belong to a household';
  end if;
  if p_member_count not between 2 and 12 then
    raise exception 'A household needs between 2 and 12 roommates';
  end if;
  if p_my_position not between 1 and p_member_count then
    raise exception 'Your rotation slot must be between 1 and %', p_member_count;
  end if;
  if extract(isodow from p_start_monday) <> 1 then
    raise exception 'The rotation must start on a Monday';
  end if;
  if not exists (select 1 from pg_timezone_names where name = p_timezone) then
    raise exception 'Unknown time zone %', p_timezone;
  end if;

  insert into public.households (name, timezone, created_by)
  values (btrim(p_name), p_timezone, uid)
  returning id into hid;

  insert into public.household_settings
    (household_id, rice_start_date, rice_start_position,
     cleaning_start_date, cleaning_start_position, updated_by)
  values (hid, p_start_monday, 1, p_start_monday, 1, uid);

  for i in 1..p_member_count loop
    if i = p_my_position then
      insert into public.household_members
        (household_id, user_id, display_name, rotation_position, role, joined_at)
      values (hid, uid, 'Person ' || i, i, 'admin', now());
    else
      insert into public.household_members (household_id, display_name, rotation_position)
      values (hid, 'Person ' || i, i)
      returning id into mid;
      insert into public.household_invites (member_id, household_id, code)
      values (mid, hid, public.new_invite_code());
    end if;
  end loop;

  insert into public.recurring_schedules
    (household_id, kind, title, rotation, period, days_of_week, reminder_time)
  values
    (hid, 'rice',    'Cook rice',           'rice',     'day',  array[1, 2, 3, 4, 5], time '17:00'),
    (hid, 'kitchen', 'Clean the kitchen',   'cleaning', 'week', array[6],             time '10:00'),
    (hid, 'hall',    'Clean the hall',      'cleaning', 'week', array[6],             time '10:00'),
    (hid, 'trash',   'Take out the trash',  'cleaning', 'day',  array[2, 5],          time '19:00');

  today := public.household_today(hid);
  perform public.generate_tasks(hid, today - 7, today + 21);
  return hid;
end;
$$;

create or replace function public.claim_invite(p_code text)
returns uuid
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  uid  uuid := auth.uid();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  inv  public.household_invites;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if exists (select 1 from public.household_members where user_id = uid) then
    raise exception 'You already belong to a household';
  end if;

  select * into inv from public.household_invites i where i.code = v_code
  for update;
  if not found then
    raise exception 'That invite code is not valid or was already used';
  end if;

  update public.household_members
     set user_id = uid, joined_at = now()
   where id = inv.member_id and user_id is null;
  if not found then
    raise exception 'That invite code was already used';
  end if;

  delete from public.household_invites where member_id = inv.member_id;
  return inv.household_id;
end;
$$;

create or replace function public.regenerate_invite(p_member uuid)
returns text
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  m      public.household_members;
  v_code text;
begin
  select * into m from public.household_members where id = p_member;
  if not found then raise exception 'Roommate not found'; end if;
  perform public.require_admin(m.household_id);
  if m.user_id is not null then
    raise exception 'This slot is already claimed';
  end if;
  v_code := public.new_invite_code();
  insert into public.household_invites as hi (member_id, household_id, code)
  values (m.id, m.household_id, v_code)
  on conflict (member_id) do update set code = excluded.code, created_at = now();
  return v_code;
end;
$$;

create or replace function public.update_member(
  p_member uuid, p_display_name text default null, p_role text default null)
returns void
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  target public.household_members;
  me     public.household_members;
begin
  select * into target from public.household_members where id = p_member;
  if not found then raise exception 'Roommate not found'; end if;
  me := public.require_member(target.household_id);

  if me.role <> 'admin' and (me.id <> target.id or p_role is not null) then
    raise exception 'Only household admins can do this' using errcode = '42501';
  end if;

  if p_role is not null then
    if p_role not in ('admin', 'member') then raise exception 'Invalid role'; end if;
    if p_role = 'member' and target.role = 'admin' and not exists (
        select 1 from public.household_members
         where household_id = target.household_id and role = 'admin' and id <> target.id
           and user_id is not null) then
      raise exception 'The household needs at least one admin';
    end if;
    if p_role = 'admin' and target.user_id is null then
      raise exception 'Only a roommate who has joined can be an admin';
    end if;
  end if;

  update public.household_members
     set display_name = coalesce(nullif(btrim(p_display_name), ''), display_name),
         role = coalesce(p_role, role)
   where id = target.id;
end;
$$;

-- Unlink a roommate's account from their slot. The slot (and the rotation)
-- stays; a fresh invite code is issued for whoever takes it over.
create or replace function public.release_member(p_member uuid)
returns text
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  target public.household_members;
begin
  select * into target from public.household_members where id = p_member;
  if not found then raise exception 'Roommate not found'; end if;
  perform public.require_admin(target.household_id);
  if target.user_id is null then raise exception 'This slot is already open'; end if;
  if target.role = 'admin' and not exists (
      select 1 from public.household_members
       where household_id = target.household_id and role = 'admin' and id <> target.id
         and user_id is not null) then
    raise exception 'Promote another admin first';
  end if;

  delete from public.push_subscriptions where member_id = target.id;
  update public.household_members
     set user_id = null, joined_at = null, role = 'member'
   where id = target.id;
  return public.regenerate_invite(target.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Tasks
-- ---------------------------------------------------------------------------

create or replace function public.complete_task(p_task uuid, p_note text default null)
returns void
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  t   public.tasks;
  me  public.household_members;
  cur public.task_assignments;
begin
  select * into t from public.tasks where id = p_task;
  if not found then raise exception 'Task not found'; end if;
  me := public.require_member(t.household_id);
  select * into cur from public.task_assignments where task_id = t.id and is_current;

  if me.role <> 'admin' and cur.member_id <> me.id then
    raise exception 'Only the assigned roommate or an admin can complete this task'
      using errcode = '42501';
  end if;
  if t.period_start > public.household_today(t.household_id) then
    raise exception 'This task has not started yet';
  end if;

  insert into public.task_completions (task_id, household_id, member_id, completed_by, note)
  values (t.id, t.household_id, cur.member_id, auth.uid(), nullif(btrim(p_note), ''))
  on conflict (task_id) do nothing;
end;
$$;

create or replace function public.undo_completion(p_task uuid)
returns void
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  c  public.task_completions;
  me public.household_members;
begin
  select * into c from public.task_completions where task_id = p_task;
  if not found then return; end if;
  me := public.require_member(c.household_id);
  if me.role <> 'admin' and c.completed_by is distinct from auth.uid() then
    raise exception 'Only the person who completed it or an admin can undo this'
      using errcode = '42501';
  end if;
  delete from public.task_completions where id = c.id;
end;
$$;

-- Hand one task to someone else. Only this task changes: the rotation is a
-- function of the date, so every future assignment stays exactly as it was.
create or replace function public.reassign_task(p_task uuid, p_member uuid)
returns void
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  t      public.tasks;
  me     public.household_members;
  cur    public.task_assignments;
  target public.household_members;
begin
  select * into t from public.tasks where id = p_task;
  if not found then raise exception 'Task not found'; end if;
  me := public.require_member(t.household_id);

  select * into target from public.household_members where id = p_member;
  if not found or target.household_id <> t.household_id then
    raise exception 'That roommate is not in this household';
  end if;

  select * into cur from public.task_assignments where task_id = t.id and is_current for update;
  if me.role <> 'admin' and cur.member_id <> me.id then
    raise exception 'Only the assigned roommate or an admin can reassign this task'
      using errcode = '42501';
  end if;
  if exists (select 1 from public.task_completions where task_id = t.id) then
    raise exception 'This task is already done';
  end if;
  if cur.member_id = target.id then return; end if;

  update public.task_assignments set is_current = false, replaced_at = now() where id = cur.id;
  insert into public.task_assignments (task_id, household_id, member_id, source, assigned_by)
  values (t.id, t.household_id, target.id, 'manual', auth.uid());
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin settings
-- ---------------------------------------------------------------------------

create or replace function public.update_rotation_settings(
  p_household               uuid,
  p_rice_start_date         date,
  p_rice_start_position     int,
  p_cleaning_start_date     date,
  p_cleaning_start_position int,
  p_generation_horizon_days int default null)
returns int
language plpgsql volatile
security definer
set search_path = public
as $$
declare n int;
begin
  perform public.require_admin(p_household);
  select count(*) into n from public.household_members where household_id = p_household;
  if p_rice_start_position not between 1 and n or p_cleaning_start_position not between 1 and n then
    raise exception 'Starting roommate must be between 1 and %', n;
  end if;
  if extract(isodow from p_rice_start_date) > 5 then
    raise exception 'Rice rotation must start on a weekday';
  end if;
  if extract(isodow from p_cleaning_start_date) <> 1 then
    raise exception 'Cleaning weeks must start on a Monday';
  end if;

  update public.household_settings
     set rice_start_date = p_rice_start_date,
         rice_start_position = p_rice_start_position,
         cleaning_start_date = p_cleaning_start_date,
         cleaning_start_position = p_cleaning_start_position,
         generation_horizon_days = coalesce(p_generation_horizon_days, generation_horizon_days),
         updated_at = now(),
         updated_by = auth.uid()
   where household_id = p_household;

  return public.realign_future_assignments(p_household);
end;
$$;

create or replace function public.update_schedule(
  p_schedule uuid, p_reminder_time time, p_active boolean)
returns void
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  sch   public.recurring_schedules;
  tz    text;
  today date;
begin
  select * into sch from public.recurring_schedules where id = p_schedule;
  if not found then raise exception 'Schedule not found'; end if;
  perform public.require_admin(sch.household_id);
  select timezone into tz from public.households where id = sch.household_id;
  today := public.household_today(sch.household_id);

  update public.recurring_schedules
     set reminder_time = p_reminder_time, active = p_active
   where id = sch.id;

  if p_active then
    -- Move reminders that have not fired yet to the new local time.
    update public.tasks t
       set remind_at = (t.due_date + p_reminder_time) at time zone tz
     where t.schedule_id = sch.id
       and t.due_date >= today
       and not exists (select 1 from public.notification_logs l
                        where l.task_id = t.id and l.kind = 'reminder');
    perform public.generate_tasks(
      sch.household_id, today,
      today + (select generation_horizon_days from public.household_settings
                where household_id = sch.household_id));
  else
    -- Pausing a chore removes its upcoming, unfinished tasks. Past ones stay.
    delete from public.tasks t
     where t.schedule_id = sch.id
       and t.due_date >= today
       and not exists (select 1 from public.task_completions c where c.task_id = t.id);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------

create or replace function public.set_notification_prefs(p_enabled boolean, p_muted_kinds text[])
returns void
language plpgsql volatile
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  update public.household_members
     set notifications_enabled = p_enabled,
         muted_kinds = coalesce(p_muted_kinds, '{}')
   where user_id = auth.uid();
  if not found then raise exception 'Join a household first'; end if;
end;
$$;

create or replace function public.register_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns uuid
language plpgsql volatile
security definer
set search_path = public
as $$
declare
  mid uuid;
  sid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  select id into mid from public.household_members where user_id = auth.uid();
  if mid is null then raise exception 'Join a household first'; end if;

  -- A browser endpoint belongs to whoever registered it most recently
  -- (for example, after signing out and in as someone else on the same phone).
  insert into public.push_subscriptions (user_id, member_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), mid, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
     set user_id = excluded.user_id,
         member_id = excluded.member_id,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         user_agent = excluded.user_agent,
         failure_count = 0,
         disabled_at = null
  returning id into sid;
  return sid;
end;
$$;

create or replace function public.unregister_push_subscription(p_endpoint text)
returns void
language sql volatile
security definer
set search_path = public
as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- Cheap check used by pg_cron so the Edge Function is only called when needed.
create or replace function public.has_due_reminders()
returns boolean
language sql stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.tasks t
      join public.task_assignments a on a.task_id = t.id and a.is_current
     where t.remind_at <= now()
       and t.remind_at > now() - interval '3 hours'
       and not exists (select 1 from public.task_completions c where c.task_id = t.id)
       and not exists (select 1 from public.notification_logs l
                        where l.task_id = t.id and l.member_id = a.member_id
                          and l.kind = 'reminder'));
$$;

-- Atomically claim reminders that are due now. The unique index on
-- notification_logs means two overlapping sender runs can never both claim the
-- same (task, roommate) pair, so nobody is notified twice. Only the roommate
-- currently assigned to the task is ever returned.
create or replace function public.claim_due_reminders(p_limit int default 200)
returns table (
  log_id         uuid,
  task_id        uuid,
  member_id      uuid,
  kind           text,
  title          text,
  due_date       date,
  period_end     date,
  household_name text)
language sql volatile
security definer
set search_path = public
as $$
  with due as (
    select t.id as task_id, t.household_id, a.member_id
      from public.tasks t
      join public.task_assignments a on a.task_id = t.id and a.is_current
      join public.household_members m on m.id = a.member_id
     where t.remind_at <= now()
       and t.remind_at > now() - interval '3 hours'
       and not exists (select 1 from public.task_completions c where c.task_id = t.id)
       and m.user_id is not null
       and m.notifications_enabled
       and not (t.kind = any (m.muted_kinds))
       and exists (select 1 from public.push_subscriptions s
                    where s.member_id = m.id and s.user_id = m.user_id and s.disabled_at is null)
     order by t.remind_at
     limit p_limit
  ), claimed as (
    insert into public.notification_logs (household_id, task_id, member_id, kind, status)
    select household_id, task_id, member_id, 'reminder', 'claimed' from due
    on conflict (task_id, member_id) where kind = 'reminder' do nothing
    returning id, notification_logs.task_id, notification_logs.member_id
  )
  select c.id, c.task_id, c.member_id, t.kind, t.title, t.due_date, t.period_end, h.name
    from claimed c
    join public.tasks t on t.id = c.task_id
    join public.households h on h.id = t.household_id;
$$;

-- ---------------------------------------------------------------------------
-- Grants: browsers may call only the user-facing RPCs.
-- ---------------------------------------------------------------------------

revoke execute on function
  public.new_invite_code(),
  public.require_member(uuid),
  public.require_admin(uuid),
  public.create_household(text, int, int, date, text),
  public.claim_invite(text),
  public.regenerate_invite(uuid),
  public.update_member(uuid, text, text),
  public.release_member(uuid),
  public.complete_task(uuid, text),
  public.undo_completion(uuid),
  public.reassign_task(uuid, uuid),
  public.update_rotation_settings(uuid, date, int, date, int, int),
  public.update_schedule(uuid, time, boolean),
  public.set_notification_prefs(boolean, text[]),
  public.register_push_subscription(text, text, text, text),
  public.unregister_push_subscription(text),
  public.has_due_reminders(),
  public.claim_due_reminders(int)
from public, anon;

grant execute on function
  public.create_household(text, int, int, date, text),
  public.claim_invite(text),
  public.regenerate_invite(uuid),
  public.update_member(uuid, text, text),
  public.release_member(uuid),
  public.complete_task(uuid, text),
  public.undo_completion(uuid),
  public.reassign_task(uuid, uuid),
  public.update_rotation_settings(uuid, date, int, date, int, int),
  public.update_schedule(uuid, time, boolean),
  public.set_notification_prefs(boolean, text[]),
  public.register_push_subscription(text, text, text, text),
  public.unregister_push_subscription(text)
to authenticated;

revoke execute on function
  public.new_invite_code(), public.require_member(uuid), public.require_admin(uuid),
  public.has_due_reminders(), public.claim_due_reminders(int)
from authenticated;

grant execute on function
  public.run_scheduler(), public.has_due_reminders(), public.claim_due_reminders(int)
to service_role;
