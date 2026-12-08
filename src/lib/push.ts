// Web Push on the client: permission, subscription, and registration with Supabase.
import { api } from './api';
import { supabase } from './supabase';

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;

export type PushState =
  | 'unsupported'      // browser has no Push API
  | 'needs-install'    // iPhone Safari: must be added to the Home Screen first
  | 'ios-too-old'      // iOS earlier than 16.4
  | 'not-configured'   // VAPID key missing from the build
  | 'no-service-worker' // the background worker did not start
  | 'denied'           // user blocked notifications
  | 'prompt'           // permission not asked yet
  | 'off'              // permission granted, this device not subscribed
  | 'on';              // subscribed and registered

export function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function iosVersion(): number | null {
  const m = navigator.userAgent.match(/OS (\d+)[._](\d+)/);
  return m ? Number(m[1]) + Number(m[2]) / 100 : null;
}

export function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function hasPushApi(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** navigator.serviceWorker.ready never settles if the worker failed, so give up after a while. */
async function swReady(timeoutMs = 8000): Promise<ServiceWorkerRegistration> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => setTimeout(
      () => reject(new Error('The app\'s background worker did not start. Close Chores completely (swipe it away) and open it again from the Home Screen.')),
      timeoutMs)),
  ]);
}

export interface DeviceCheck { label: string; value: string; ok: boolean | null }

/** Plain facts about this device, shown on the Notifications screen to explain a missing prompt. */
export async function deviceCheck(): Promise<DeviceCheck[]> {
  const v = iosVersion();
  const rows: DeviceCheck[] = [];
  if (isIos()) {
    rows.push({ label: 'iOS version', value: v === null ? 'unknown' : v.toFixed(2).replace(/\.?0+$/, ''), ok: v === null ? null : v >= 16.04 });
    rows.push({ label: 'Opened from Home Screen', value: isStandalone() ? 'Yes' : 'No — opened in Safari', ok: isStandalone() });
  }
  rows.push({ label: 'Push supported here', value: hasPushApi() ? 'Yes' : 'No', ok: hasPushApi() });
  rows.push({
    label: 'Notification permission',
    value: 'Notification' in window ? { default: 'Not asked yet', granted: 'Allowed', denied: 'Blocked' }[Notification.permission] : 'Unavailable',
    ok: 'Notification' in window ? (Notification.permission === 'denied' ? false : Notification.permission === 'granted' ? true : null) : false,
  });
  let sw = 'Not supported';
  let swOk: boolean | null = false;
  if ('serviceWorker' in navigator) {
    try { await swReady(4000); sw = 'Running'; swOk = true; } catch { sw = 'Not running'; }
  }
  rows.push({ label: 'Background worker', value: sw, ok: swOk });
  if (swOk) {
    const reg = await swReady(1000);
    const sub = 'pushManager' in reg ? await reg.pushManager.getSubscription() : null;
    rows.push({ label: 'This device subscribed', value: sub ? 'Yes' : 'No', ok: sub ? true : null });
  }
  rows.push({ label: 'Server push key in app', value: VAPID_PUBLIC_KEY ? 'Present' : 'Missing', ok: !!VAPID_PUBLIC_KEY });
  return rows;
}

export async function getPushState(): Promise<PushState> {
  if (isIos()) {
    const v = iosVersion();
    if (v !== null && v < 16.04) return 'ios-too-old';
    if (!isStandalone()) return 'needs-install';
  }
  if (!hasPushApi()) return 'unsupported';
  if (!VAPID_PUBLIC_KEY) return 'not-configured';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission === 'default') return 'prompt';
  const reg = await swReady().catch(() => null);
  if (!reg) return 'no-service-worker';
  return (await reg.pushManager.getSubscription()) ? 'on' : 'off';
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function register(sub: PushSubscription): Promise<void> {
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) throw new Error('The browser returned an incomplete subscription');
  await api.registerPush(json.endpoint, json.keys.p256dh, json.keys.auth);
}

/**
 * Must be called directly from a tap handler: iOS only shows the prompt for a user gesture.
 * Throws a plain-language error unless this device ends up subscribed.
 */
export async function enablePush(): Promise<void> {
  if (!VAPID_PUBLIC_KEY) throw new Error('This build has no push key (VITE_VAPID_PUBLIC_KEY).');
  if (isIos() && !isStandalone()) {
    throw new Error('Open Chores from its Home Screen icon first. iPhones only ask about notifications inside the installed app.');
  }
  // Call requestPermission before any other await so iOS still sees the tap.
  const permission = await Notification.requestPermission();
  if (permission === 'denied') {
    throw new Error('Notifications are blocked. Open iPhone Settings → Notifications → Chores and turn on Allow Notifications.');
  }
  if (permission !== 'granted') {
    throw new Error('The iPhone did not show the Allow prompt (or it was dismissed). Tap the button again; if nothing appears, see Device check below.');
  }
  const reg = await swReady();
  const sub = (await reg.pushManager.getSubscription())
    ?? (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    }));
  await register(sub);
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await api.unregisterPush(sub.endpoint).catch(() => undefined);
  await sub.unsubscribe();
}

/** Re-register this device's subscription on launch (keys can rotate; accounts can switch). */
export async function syncPushSubscription(): Promise<void> {
  if (!hasPushApi() || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) await register(sub);
}

export async function sendTestPush(): Promise<{ sent: number; attempted: number }> {
  const { data, error } = await supabase.functions.invoke('send-test-push', { body: {} });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const detail = ctx ? await ctx.json().catch(() => null) : null;
    throw new Error(detail?.error ?? error.message);
  }
  return data as { sent: number; attempted: number };
}
