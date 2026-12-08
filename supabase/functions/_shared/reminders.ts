// Pure delivery logic shared by the Edge Functions. No Deno or npm imports here,
// so tests/reminders.test.ts can run it in Node with fakes.

export interface ClaimedReminder {
  log_id: string;
  task_id: string;
  member_id: string;
  kind: 'rice' | 'kitchen' | 'hall' | 'trash';
  title: string;
  due_date: string;
  period_end: string;
  household_name: string;
}

export interface Subscription {
  id: string;
  member_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushPayload { title: string; body: string; url: string; tag: string }

/** Sends one push. Throws an error with `statusCode` on HTTP failure (web-push's WebPushError shape). */
export type SendFn = (sub: Subscription, payload: string) => Promise<unknown>;

export interface Store {
  subscriptionsFor(memberIds: string[]): Promise<Subscription[]>;
  markSubscriptionOk(id: string): Promise<void>;
  /** gone = the push service says this subscription no longer exists (404/410). */
  markSubscriptionFailed(id: string, gone: boolean): Promise<void>;
  finishLog(logId: string, r: { status: 'sent' | 'failed' | 'no_subscription'; attempted: number; succeeded: number; error: string | null }): Promise<void>;
}

const COPY: Record<ClaimedReminder['kind'], (r: ClaimedReminder) => Omit<PushPayload, 'tag' | 'url'>> = {
  rice: () => ({ title: '🍚 Rice is on you tonight', body: "It's your turn to cook rice today." }),
  kitchen: () => ({ title: '🧽 Kitchen cleaning', body: 'Your cleaning week: please clean the kitchen by Sunday.' }),
  hall: () => ({ title: '🧹 Hall cleaning', body: 'Your cleaning week: please clean the hall by Sunday.' }),
  trash: () => ({ title: '🗑️ Trash night', body: 'Please take the trash out tonight.' }),
};

export function buildPayload(r: ClaimedReminder): PushPayload {
  return { ...COPY[r.kind](r), url: '/mine', tag: `task-${r.task_id}` };
}

function statusOf(e: unknown): number | undefined {
  return typeof e === 'object' && e !== null && 'statusCode' in e ? Number((e as { statusCode: unknown }).statusCode) : undefined;
}

export async function deliverToMember(
  payload: PushPayload, subs: Subscription[], send: SendFn, store: Store,
): Promise<{ attempted: number; succeeded: number; errors: string[] }> {
  let succeeded = 0;
  const errors: string[] = [];
  const body = JSON.stringify(payload);
  await Promise.all(subs.map(async (sub) => {
    try {
      await send(sub, body);
      succeeded++;
      await store.markSubscriptionOk(sub.id);
    } catch (e) {
      const code = statusOf(e);
      errors.push(`${code ?? 'error'}: ${(e as Error).message ?? e}`.slice(0, 200));
      await store.markSubscriptionFailed(sub.id, code === 404 || code === 410);
    }
  }));
  return { attempted: subs.length, succeeded, errors };
}

/** Deliver claimed reminders. Each claim is already unique per (task, roommate), so this never double-sends. */
export async function deliverReminders(claims: ClaimedReminder[], send: SendFn, store: Store) {
  const subs = await store.subscriptionsFor([...new Set(claims.map((c) => c.member_id))]);
  let sent = 0;
  for (const claim of claims) {
    const mine = subs.filter((s) => s.member_id === claim.member_id);
    if (mine.length === 0) {
      await store.finishLog(claim.log_id, { status: 'no_subscription', attempted: 0, succeeded: 0, error: null });
      continue;
    }
    const r = await deliverToMember(buildPayload(claim), mine, send, store);
    if (r.succeeded > 0) sent++;
    await store.finishLog(claim.log_id, {
      status: r.succeeded > 0 ? 'sent' : 'failed',
      attempted: r.attempted, succeeded: r.succeeded,
      error: r.errors.length ? r.errors.join('; ') : null,
    });
  }
  return { claimed: claims.length, sent };
}
