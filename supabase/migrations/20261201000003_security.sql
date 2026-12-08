-- Row Level Security. Clients may only READ their own household's data.
-- Every write goes through the security-definer RPCs in the next migration,
-- which enforce membership and admin rules.

create or replace function public.is_household_member(p_household uuid)
returns boolean
language sql stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.household_members
     where household_id = p_household and user_id = auth.uid());
$$;

create or replace function public.is_household_admin(p_household uuid)
returns boolean
language sql stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.household_members
     where household_id = p_household and user_id = auth.uid() and role = 'admin');
$$;

alter table public.households          enable row level security;
alter table public.household_members   enable row level security;
alter table public.household_invites   enable row level security;
alter table public.household_settings  enable row level security;
alter table public.recurring_schedules enable row level security;
alter table public.tasks               enable row level security;
alter table public.task_assignments    enable row level security;
alter table public.task_completions    enable row level security;
alter table public.push_subscriptions  enable row level security;
alter table public.notification_logs   enable row level security;

create policy "members read household" on public.households
  for select to authenticated using (public.is_household_member(id));

create policy "members read roommates" on public.household_members
  for select to authenticated using (public.is_household_member(household_id));

create policy "admins read invites" on public.household_invites
  for select to authenticated using (public.is_household_admin(household_id));

create policy "members read settings" on public.household_settings
  for select to authenticated using (public.is_household_member(household_id));

create policy "members read schedules" on public.recurring_schedules
  for select to authenticated using (public.is_household_member(household_id));

create policy "members read tasks" on public.tasks
  for select to authenticated using (public.is_household_member(household_id));

create policy "members read assignments" on public.task_assignments
  for select to authenticated using (public.is_household_member(household_id));

create policy "members read completions" on public.task_completions
  for select to authenticated using (public.is_household_member(household_id));

-- Push keys are visible only to the device owner (and the service role).
create policy "owner reads own subscriptions" on public.push_subscriptions
  for select to authenticated using (user_id = auth.uid());

create policy "own or admin reads notification logs" on public.notification_logs
  for select to authenticated using (
    public.is_household_admin(household_id)
    or member_id in (select id from public.household_members where user_id = auth.uid()));

-- Defense in depth: no direct writes from browsers at all.
revoke insert, update, delete, truncate on
  public.households, public.household_members, public.household_invites,
  public.household_settings, public.recurring_schedules, public.tasks,
  public.task_assignments, public.task_completions, public.push_subscriptions,
  public.notification_logs
from anon, authenticated;

revoke all on
  public.households, public.household_members, public.household_invites,
  public.household_settings, public.recurring_schedules, public.tasks,
  public.task_assignments, public.task_completions, public.push_subscriptions,
  public.notification_logs
from anon;

grant select on
  public.households, public.household_members, public.household_invites,
  public.household_settings, public.recurring_schedules, public.tasks,
  public.task_assignments, public.task_completions, public.push_subscriptions,
  public.notification_logs
to authenticated;

-- Internal engine functions are not callable from browsers.
revoke execute on function
  public.weekdays_between(date, date),
  public.rice_position(date, int, int, date),
  public.cleaning_position(date, int, int, date),
  public.rotation_member_id(uuid, text, date),
  public.generate_tasks(uuid, date, date),
  public.household_today(uuid),
  public.realign_future_assignments(uuid),
  public.run_scheduler()
from public, anon, authenticated;

revoke execute on function
  public.is_household_member(uuid), public.is_household_admin(uuid)
from public, anon;
grant execute on function
  public.is_household_member(uuid), public.is_household_admin(uuid)
to authenticated;
