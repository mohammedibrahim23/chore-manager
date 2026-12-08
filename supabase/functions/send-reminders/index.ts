// Called every minute by pg_cron (only when a reminder is due). Claims due
// reminders atomically in Postgres, then delivers them over Web Push.
import { deliverReminders, type ClaimedReminder } from '../_shared/reminders.ts';
import { json, serviceClient, supabaseStore, webPushSender } from '../_shared/store.ts';

Deno.serve(async (req) => {
  const db = serviceClient();
  // The secret lives only in Supabase Vault; the database checks it for us.
  const { data: ok, error: authError } = await db.rpc('verify_cron_secret', {
    p_secret: req.headers.get('x-cron-secret') ?? '',
  });
  if (authError || ok !== true) return json({ error: 'unauthorized' }, 401);
  try {
    const send = webPushSender();
    const { data, error } = await db.rpc('claim_due_reminders', { p_limit: 200 });
    if (error) throw error;
    const result = await deliverReminders((data ?? []) as ClaimedReminder[], send, supabaseStore(db));
    console.log(JSON.stringify({ event: 'reminders', ...result }));
    return json(result);
  } catch (e) {
    console.error('send-reminders failed', e);
    return json({ error: (e as Error).message }, 500);
  }
});
