-- Live sync: stream task, assignment, completion and roommate changes to every
-- signed-in roommate. Realtime respects the RLS policies above, so a client only
-- receives rows from its own household.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.tasks,
      public.task_assignments,
      public.task_completions,
      public.household_members,
      public.household_settings,
      public.recurring_schedules;
  end if;
end;
$$;
