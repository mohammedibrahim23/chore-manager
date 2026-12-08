import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { formatTime } from '../lib/dates';
import { deviceCheck, disablePush, enablePush, getPushState, isIos, sendTestPush, type DeviceCheck, type PushState } from '../lib/push';
import { supabase } from '../lib/supabase';
import { KIND_META, KINDS, type Kind, type NotificationLog } from '../lib/types';
import { useHousehold } from '../hooks/household';
import { Section, Spinner, useAction } from '../components/ui';

const DEFAULT_TIMES: Record<Kind, string> = {
  rice: 'Mon–Fri', kitchen: 'Saturday', hall: 'Saturday', trash: 'Tue & Fri',
};

export function Notifications() {
  const { me, schedules, reload } = useHousehold();
  const { busy, run } = useAction();
  const [state, setState] = useState<PushState | null>(null);
  const [logs, setLogs] = useState<NotificationLog[] | null>(null);
  const [checks, setChecks] = useState<DeviceCheck[] | null>(null);

  const refresh = useCallback(async () => {
    setState(await getPushState().catch(() => 'unsupported' as PushState));
    setChecks(await deviceCheck().catch(() => []));
    if (!me) return;
    const { data } = await supabase.from('notification_logs')
      .select('id, task_id, kind, status, devices_attempted, devices_succeeded, error, created_at, sent_at')
      .eq('member_id', me.id).order('created_at', { ascending: false }).limit(15);
    setLogs((data as NotificationLog[]) ?? []);
  }, [me]);
  useEffect(() => { void refresh(); }, [refresh]);

  if (!me) return null;
  const toggleKind = (k: Kind) => {
    const muted = me.muted_kinds.includes(k) ? me.muted_kinds.filter((x) => x !== k) : [...me.muted_kinds, k];
    void run(async () => { await api.setNotificationPrefs(me.notifications_enabled, muted); await reload(); });
  };

  return (
    <div className="screen">
      <header className="screen-head"><p className="eyebrow">Push only</p><h1>Notifications</h1></header>

      <Section title="This iPhone">
        <div className="card">
          {state === null ? <Spinner /> : <DeviceStatus state={state} />}
          {(state === 'prompt' || state === 'off') && (
            <button className="btn btn-primary btn-block" disabled={busy}
              onClick={() => run(async () => {
                try { await enablePush(); } finally { await refresh(); }
              }, 'Reminders are on for this device')}>
              Turn on reminders
            </button>
          )}
          {state === 'on' && (
            <div className="row gap wrap">
              <button className="btn btn-primary grow" disabled={busy}
                onClick={() => run(async () => {
                  const r = await sendTestPush();
                  if (r.sent === 0) throw new Error(`No device accepted the test (${r.attempted} tried)`);
                  await refresh();
                }, 'Test sent — check your notifications')}>
                Send test notification
              </button>
              <button className="btn btn-ghost" disabled={busy}
                onClick={() => run(async () => { await disablePush(); await refresh(); }, 'This device will no longer get reminders')}>
                Turn off here
              </button>
            </div>
          )}
        </div>
      </Section>

      <Section title="Device check">
        <div className="card">
          {!checks ? <Spinner /> : checks.map((c) => (
            <div key={c.label} className="row gap log-row">
              <span className={`dot ${c.ok === true ? 'dot-sent' : c.ok === false ? 'dot-failed' : ''}`} />
              <span className="grow">{c.label}</span>
              <span className="muted small">{c.value}</span>
            </div>
          ))}
          <p className="muted small">If the Allow prompt never appears, every row here should be green except "Notification permission".</p>
          <button className="btn btn-ghost btn-block" onClick={() => void refresh()}>Check again</button>
        </div>
      </Section>

      <Section title="My reminders">
        <div className="card">
          <label className="toggle-row">
            <span className="grow"><span className="strong">All reminders</span><br />
              <span className="muted small">Pause every reminder for you on all devices.</span></span>
            <input type="checkbox" className="switch" checked={me.notifications_enabled} disabled={busy}
              onChange={(e) => run(async () => { await api.setNotificationPrefs(e.target.checked, me.muted_kinds); await reload(); })} />
          </label>
          {KINDS.map((k) => {
            const sch = schedules.find((s) => s.kind === k);
            return (
              <label key={k} className="toggle-row">
                <span className="grow">{KIND_META[k].icon} {KIND_META[k].label}
                  <span className="muted small"> · {DEFAULT_TIMES[k]} {sch ? formatTime(sch.reminder_time) : ''}</span></span>
                <input type="checkbox" className="switch" checked={!me.muted_kinds.includes(k)}
                  disabled={busy || !me.notifications_enabled} onChange={() => toggleKind(k)} />
              </label>
            );
          })}
          <p className="muted small">You only get reminders for chores assigned to you. Times are Central Time.</p>
        </div>
      </Section>

      <Section title="Recent deliveries">
        <div className="card">
          {!logs ? <Spinner /> : logs.length === 0 ? <p className="muted small">No notifications sent yet.</p> : logs.map((l) => (
            <div key={l.id} className="row gap log-row">
              <span className={`dot dot-${l.status}`} />
              <span className="grow">{l.kind === 'test' ? 'Test' : 'Reminder'}
                <span className="muted small"> · {new Date(l.created_at).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span></span>
              <span className="muted small">{l.status === 'sent' ? `${l.devices_succeeded}/${l.devices_attempted} devices` : l.status}</span>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}

function DeviceStatus({ state }: { state: PushState }) {
  switch (state) {
    case 'on': return <p className="status ok">✓ Reminders are on for this device.</p>;
    case 'off': return <p className="status">Notifications are allowed, but this device isn't subscribed yet.</p>;
    case 'prompt': return <p className="status">Tap below and choose <b>Allow</b> when your iPhone asks.</p>;
    case 'needs-install': return (
      <div className="status">
        <p><b>Add Chores to your Home Screen first.</b> iPhones only deliver web push to installed apps.</p>
        <ol className="steps">
          <li>Open this page in <b>Safari</b>.</li>
          <li>Tap the <b>Share</b> button <span aria-hidden>⬆︎</span>.</li>
          <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
          <li>Open <b>Chores</b> from your Home Screen and come back here.</li>
        </ol>
      </div>
    );
    case 'ios-too-old': return <p className="status error">Push needs iOS 16.4 or later. Update in Settings → General → Software Update.</p>;
    case 'denied': return (
      <div className="status error">
        <p><b>Notifications are blocked for Chores.</b></p>
        {isIos()
          ? <p>Open the iPhone <b>Settings</b> app → <b>Notifications</b> → <b>Chores</b> → turn on <b>Allow Notifications</b>. Then reopen Chores.</p>
          : <p>Allow notifications for this site in your browser's site settings, then reload.</p>}
        <p className="small">Chores never falls back to email, so you won't get reminders until this is on.</p>
      </div>
    );
    case 'no-service-worker': return (
      <p className="status error">The app's background worker isn't running, so the iPhone can't ask for permission.
        Swipe Chores away in the app switcher and open it again from the Home Screen. If that doesn't help, delete the Home Screen icon and add it again from Safari.</p>
    );
    case 'not-configured': return <p className="status error">This build has no VAPID public key (VITE_VAPID_PUBLIC_KEY). Ask your admin to set it.</p>;
    default: return <p className="status error">This browser doesn't support web push. On iPhone, use Safari and add Chores to your Home Screen.</p>;
  }
}
