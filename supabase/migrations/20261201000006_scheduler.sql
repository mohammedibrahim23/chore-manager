-- Server-side scheduler (Supabase pg_cron + pg_net).
--
-- 1. Every 15 minutes: generate upcoming tasks idempotently.
-- 2. Every minute: if any reminder is due, call the `send-reminders` Edge
--    Function, which claims due reminders and sends Web Push messages.
--
-- The Edge Function URL and shared secret live in Supabase Vault. The secret is
-- generated here, inside the database, so it never appears in code or chat.
-- Set the URL once per project (see README):
--   select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cron_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'cron_secret',
      'Shared secret pg_cron sends to the send-reminders Edge Function');
  end if;
end;
$$;

-- Lets the Edge Function check the secret without holding its own copy.
create or replace function public.verify_cron_secret(p_secret text)
returns boolean
language sql stable
security definer
set search_path = public
as $$
  select coalesce(length(p_secret) >= 32, false) and exists (
    select 1 from vault.decrypted_secrets
     where name = 'cron_secret' and decrypted_secret = p_secret);
$$;
revoke execute on function public.verify_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_cron_secret(text) to service_role;

select cron.unschedule(jobid) from cron.job
 where jobname in ('chores-generate-tasks', 'chores-send-reminders');

select cron.schedule(
  'chores-generate-tasks',
  '*/15 * * * *',
  $$ select public.run_scheduler(); $$
);

select cron.schedule(
  'chores-send-reminders',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
  where public.has_due_reminders();
  $$
);
