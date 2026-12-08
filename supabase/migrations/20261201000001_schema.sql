-- Roommate Chore Manager — core schema
-- All instants are timestamptz (stored as UTC). All calendar days are `date`
-- values computed in the household time zone (America/Chicago by default).

create table public.households (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  timezone    text not null default 'America/Chicago',
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);

-- One row per rotation slot ("Person 1" … "Person 5"). A slot exists before a
-- roommate claims it, so the rotation is fixed even while invitations are pending.
create table public.household_members (
  id                    uuid primary key default gen_random_uuid(),
  household_id          uuid not null references public.households (id) on delete cascade,
  user_id               uuid references auth.users (id) on delete set null,
  display_name          text not null check (char_length(btrim(display_name)) between 1 and 40),
  rotation_position     int  not null check (rotation_position >= 1),
  role                  text not null default 'member' check (role in ('admin', 'member')),
  notifications_enabled boolean not null default true,
  muted_kinds           text[] not null default '{}'
                        check (muted_kinds <@ array['rice', 'kitchen', 'hall', 'trash']),
  joined_at             timestamptz,
  created_at            timestamptz not null default now(),
  constraint household_members_position_unique
    unique (household_id, rotation_position) deferrable initially deferred
);
-- A user belongs to at most one household.
create unique index household_members_one_household_per_user
  on public.household_members (user_id) where user_id is not null;
create index household_members_household_idx on public.household_members (household_id);

-- Invitation codes live apart from members so only admins can read them.
create table public.household_invites (
  member_id    uuid primary key references public.household_members (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  code         text not null unique check (code ~ '^[A-Z0-9]{8}$'),
  created_at   timestamptz not null default now()
);
create index household_invites_household_idx on public.household_invites (household_id);

create table public.household_settings (
  household_id            uuid primary key references public.households (id) on delete cascade,
  rice_start_date         date not null default date '2026-12-07',
  rice_start_position     int  not null default 1 check (rice_start_position >= 1),
  cleaning_start_date     date not null default date '2026-12-07',
  cleaning_start_position int  not null default 1 check (cleaning_start_position >= 1),
  generation_horizon_days int  not null default 21 check (generation_horizon_days between 7 and 60),
  updated_at              timestamptz not null default now(),
  updated_by              uuid references auth.users (id) on delete set null,
  -- Rice rotation starts on a weekday; cleaning weeks start on a Monday.
  constraint rice_start_is_weekday   check (extract(isodow from rice_start_date) between 1 and 5),
  constraint cleaning_start_is_monday check (extract(isodow from cleaning_start_date) = 1)
);

-- Templates that generate tasks. days_of_week uses ISO numbering (1 = Mon … 7 = Sun).
create table public.recurring_schedules (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households (id) on delete cascade,
  kind          text not null check (kind in ('rice', 'kitchen', 'hall', 'trash')),
  title         text not null,
  rotation      text not null check (rotation in ('rice', 'cleaning')),
  period        text not null check (period in ('day', 'week')),
  days_of_week  int[] not null check (array_length(days_of_week, 1) >= 1
                                      and days_of_week <@ array[1, 2, 3, 4, 5, 6, 7]),
  reminder_time time not null,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (household_id, kind)
);

create table public.tasks (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  schedule_id  uuid not null references public.recurring_schedules (id) on delete restrict,
  kind         text not null check (kind in ('rice', 'kitchen', 'hall', 'trash')),
  title        text not null,
  due_date     date not null,          -- household-local calendar day
  period_start date not null,          -- week tasks: Monday; day tasks: = due_date
  period_end   date not null,          -- week tasks: Sunday; day tasks: = due_date
  remind_at    timestamptz not null,   -- UTC instant of the local reminder time
  created_at   timestamptz not null default now(),
  -- Idempotency key: one task per schedule per day, however often the generator runs.
  constraint tasks_schedule_day_unique unique (schedule_id, due_date),
  constraint tasks_period_valid check (period_start <= due_date and due_date <= period_end)
);
create index tasks_household_due_idx on public.tasks (household_id, due_date);
create index tasks_remind_at_idx on public.tasks (remind_at);

-- Assignment history. Exactly one row per task is current; reassignment
-- closes the old row and adds a new one, so history is never lost.
create table public.task_assignments (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid not null references public.tasks (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  member_id    uuid not null references public.household_members (id) on delete restrict,
  source       text not null check (source in ('rotation', 'manual')),
  is_current   boolean not null default true,
  assigned_by  uuid references auth.users (id) on delete set null,
  assigned_at  timestamptz not null default now(),
  replaced_at  timestamptz,
  constraint task_assignments_replaced_consistent check (is_current = (replaced_at is null))
);
create unique index task_assignments_one_current on public.task_assignments (task_id) where is_current;
create index task_assignments_member_current_idx on public.task_assignments (member_id) where is_current;
create index task_assignments_household_idx on public.task_assignments (household_id);

create table public.task_completions (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid not null unique references public.tasks (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  member_id    uuid not null references public.household_members (id) on delete restrict,
  completed_by uuid references auth.users (id) on delete set null,
  completed_at timestamptz not null default now(),
  note         text check (note is null or char_length(note) <= 280)
);
create index task_completions_household_idx on public.task_completions (household_id, completed_at desc);

create table public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  member_id       uuid not null references public.household_members (id) on delete cascade,
  endpoint        text not null unique check (endpoint like 'https://%'),
  p256dh          text not null,
  auth            text not null,
  user_agent      text,
  created_at      timestamptz not null default now(),
  last_success_at timestamptz,
  failure_count   int not null default 0,
  disabled_at     timestamptz
);
create index push_subscriptions_member_active_idx
  on public.push_subscriptions (member_id) where disabled_at is null;

create table public.notification_logs (
  id                uuid primary key default gen_random_uuid(),
  household_id      uuid not null references public.households (id) on delete cascade,
  task_id           uuid references public.tasks (id) on delete set null,
  member_id         uuid references public.household_members (id) on delete set null,
  kind              text not null check (kind in ('reminder', 'test')),
  -- Push is the only delivery channel. There is no email path.
  channel           text not null default 'web_push' check (channel = 'web_push'),
  status            text not null default 'claimed'
                    check (status in ('claimed', 'sent', 'failed', 'no_subscription')),
  devices_attempted int not null default 0,
  devices_succeeded int not null default 0,
  error             text,
  created_at        timestamptz not null default now(),
  sent_at           timestamptz
);
-- One reminder per task per roommate, even if the sender runs twice at once.
create unique index notification_logs_one_reminder
  on public.notification_logs (task_id, member_id) where kind = 'reminder';
create index notification_logs_member_idx on public.notification_logs (member_id, created_at desc);
