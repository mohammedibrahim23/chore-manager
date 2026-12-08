// Sends a test notification to every registered device of the signed-in roommate.
import { deliverToMember } from '../_shared/reminders.ts';
import { cors, json, serviceClient, supabaseStore, webPushSender } from '../_shared/store.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const db = serviceClient();
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: userData, error: authError } = await db.auth.getUser(token);
  if (authError || !userData.user) return json({ error: 'Please sign in again' }, 401);

  const { data: member } = await db.from('household_members')
    .select('id, household_id, display_name').eq('user_id', userData.user.id).maybeSingle();
  if (!member) return json({ error: 'Join a household first' }, 400);

  try {
    const store = supabaseStore(db);
    const subs = await store.subscriptionsFor([member.id]);
    if (subs.length === 0) return json({ error: 'No device is registered. Turn on reminders on this iPhone first.' }, 400);

    const r = await deliverToMember(
      { title: '🔔 Test from Chores', body: `Push works on this device, ${member.display_name}.`, url: '/notifications', tag: 'chores-test' },
      subs, webPushSender(), store);
    await db.from('notification_logs').insert({
      household_id: member.household_id, member_id: member.id, kind: 'test',
      status: r.succeeded > 0 ? 'sent' : 'failed',
      devices_attempted: r.attempted, devices_succeeded: r.succeeded,
      error: r.errors.length ? r.errors.join('; ') : null,
      sent_at: r.succeeded > 0 ? new Date().toISOString() : null,
    });
    return json({ attempted: r.attempted, sent: r.succeeded, errors: r.errors });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
