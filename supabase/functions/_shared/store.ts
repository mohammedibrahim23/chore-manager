// Supabase-backed Store and web-push sender for the Edge Functions (Deno runtime).
import webpush from 'npm:web-push@3.6.7';
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import type { SendFn, Store, Subscription } from './reminders.ts';

export function serviceClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Read a secret as typed into the dashboard, forgiving common paste slips:
 * surrounding spaces/newlines, quotes, or the whole `NAME=value` line.
 */
function secret(name: string): string | undefined {
  let v = Deno.env.get(name)?.trim();
  if (!v) return undefined;
  if (v.startsWith(`${name}=`)) v = v.slice(name.length + 1).trim();
  v = v.replace(/^["']|["']$/g, '').trim();
  return v || undefined;
}

function checkKey(name: string, value: string, bytes: number): void {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error(`${name} has characters that don't belong in a key. Paste only the text after "${name}=" from .env.vapid.local.`);
  }
  const decoded = Math.floor((value.length * 3) / 4);
  if (decoded !== bytes) {
    throw new Error(`${name} is ${value.length} characters long, which isn't a ${name === 'VAPID_PUBLIC_KEY' ? 'public' : 'private'} key. Check that the public and private keys weren't swapped.`);
  }
}

export function webPushSender(): SendFn {
  const pub = secret('VAPID_PUBLIC_KEY');
  const priv = secret('VAPID_PRIVATE_KEY');
  const subject = secret('VAPID_SUBJECT');
  if (!pub || !priv || !subject) throw new Error('VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT must be set');
  checkKey('VAPID_PUBLIC_KEY', pub, 65);
  checkKey('VAPID_PRIVATE_KEY', priv, 32);
  if (!/^(mailto:|https:\/\/)/.test(subject)) {
    throw new Error('VAPID_SUBJECT must start with mailto: or https://');
  }
  webpush.setVapidDetails(subject, pub, priv);
  return (sub: Subscription, payload: string) => webpush.sendNotification(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    payload,
    { TTL: 60 * 60 * 6, urgency: 'high' },
  );
}

export function supabaseStore(db: SupabaseClient): Store {
  return {
    async subscriptionsFor(memberIds) {
      if (memberIds.length === 0) return [];
      const { data, error } = await db.from('push_subscriptions')
        .select('id, member_id, endpoint, p256dh, auth')
        .in('member_id', memberIds).is('disabled_at', null);
      if (error) throw error;
      return data as Subscription[];
    },
    async markSubscriptionOk(id) {
      await db.from('push_subscriptions').update({ last_success_at: new Date().toISOString(), failure_count: 0 }).eq('id', id);
    },
    async markSubscriptionFailed(id, gone) {
      if (gone) {
        // Expired or unsubscribed on the device: stop using it for good.
        await db.from('push_subscriptions').update({ disabled_at: new Date().toISOString() }).eq('id', id);
        return;
      }
      const { data } = await db.from('push_subscriptions').select('failure_count').eq('id', id).single();
      const failures = (data?.failure_count ?? 0) + 1;
      await db.from('push_subscriptions').update({
        failure_count: failures,
        ...(failures >= 5 ? { disabled_at: new Date().toISOString() } : {}),
      }).eq('id', id);
    },
    async finishLog(logId, r) {
      await db.from('notification_logs').update({
        status: r.status, devices_attempted: r.attempted, devices_succeeded: r.succeeded,
        error: r.error, sent_at: r.status === 'sent' ? new Date().toISOString() : null,
      }).eq('id', logId);
    },
  };
}

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}
