import { describe, expect, it } from 'vitest';
import { buildPayload, deliverReminders, type ClaimedReminder, type Store, type Subscription } from '../supabase/functions/_shared/reminders';

const claim = (o: Partial<ClaimedReminder>): ClaimedReminder => ({
  log_id: 'log-1', task_id: 't1', member_id: 'm1', kind: 'rice', title: 'Cook rice',
  due_date: '2026-12-07', period_end: '2026-12-07', household_name: 'Maple', ...o,
});
const sub = (id: string, member_id: string): Subscription => ({ id, member_id, endpoint: `https://push/${id}`, p256dh: 'k', auth: 'a' });

function fakeStore(subs: Subscription[]) {
  const log: Record<string, unknown> = {};
  const ok: string[] = [];
  const failed: [string, boolean][] = [];
  const store: Store = {
    subscriptionsFor: async (ids) => subs.filter((s) => ids.includes(s.member_id)),
    markSubscriptionOk: async (id) => { ok.push(id); },
    markSubscriptionFailed: async (id, gone) => { failed.push([id, gone]); },
    finishLog: async (id, r) => { log[id] = r; },
  };
  return { store, log, ok, failed };
}

describe('reminder delivery', () => {
  it('sends only to the assigned roommate\'s devices', async () => {
    const f = fakeStore([sub('s1', 'm1'), sub('s2', 'm1'), sub('s3', 'm2')]);
    const sentTo: string[] = [];
    const r = await deliverReminders([claim({})], async (s) => { sentTo.push(s.id); }, f.store);
    expect(sentTo.sort()).toEqual(['s1', 's2']);
    expect(r).toEqual({ claimed: 1, sent: 1 });
    expect(f.log['log-1']).toEqual({ status: 'sent', attempted: 2, succeeded: 2, error: null });
  });

  it('disables expired subscriptions (410/404) but keeps others after transient errors', async () => {
    const f = fakeStore([sub('gone', 'm1'), sub('flaky', 'm1'), sub('good', 'm1')]);
    await deliverReminders([claim({})], async (s) => {
      if (s.id === 'gone') throw Object.assign(new Error('Gone'), { statusCode: 410 });
      if (s.id === 'flaky') throw Object.assign(new Error('Server error'), { statusCode: 503 });
    }, f.store);
    expect(f.failed).toEqual(expect.arrayContaining([['gone', true], ['flaky', false]]));
    expect(f.ok).toEqual(['good']);
    expect(f.log['log-1']).toMatchObject({ status: 'sent', attempted: 3, succeeded: 1 });
  });

  it('marks the log failed when no device accepts the push', async () => {
    const f = fakeStore([sub('s1', 'm1')]);
    await deliverReminders([claim({})], async () => { throw Object.assign(new Error('bad'), { statusCode: 400 }); }, f.store);
    expect(f.log['log-1']).toMatchObject({ status: 'failed', succeeded: 0 });
  });

  it('records no_subscription when the roommate removed every device', async () => {
    const f = fakeStore([]);
    let calls = 0;
    await deliverReminders([claim({})], async () => { calls++; }, f.store);
    expect(calls).toBe(0);
    expect(f.log['log-1']).toMatchObject({ status: 'no_subscription' });
  });

  it('builds a payload that collapses repeats of the same task on the phone', () => {
    expect(buildPayload(claim({ kind: 'trash', task_id: 'abc' }))).toEqual({
      title: '🗑️ Trash night', body: 'Please take the trash out tonight.', url: '/mine', tag: 'task-abc',
    });
  });
});

describe('web-push with real VAPID keys', () => {
  it('encrypts a payload and signs a VAPID request for an Apple push endpoint', async () => {
    const webpush = (await import('web-push')).default;
    const { createECDH, randomBytes } = await import('node:crypto');
    const vapid = webpush.generateVAPIDKeys();
    const device = createECDH('prime256v1');
    device.generateKeys();
    const req = webpush.generateRequestDetails(
      { endpoint: 'https://web.push.apple.com/QGz-example', keys: {
        p256dh: device.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } },
      JSON.stringify(buildPayload(claim({}))),
      { vapidDetails: { subject: 'mailto:admin@example.test', publicKey: vapid.publicKey, privateKey: vapid.privateKey }, TTL: 60 },
    );
    expect(req.headers['Content-Encoding']).toBe('aes128gcm');
    expect(String(req.headers.Authorization)).toMatch(/^vapid t=.+, k=/);
    expect((req.body as Buffer).length).toBeGreaterThan(100);
  });
});
