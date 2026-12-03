import { api } from "./api";

/* Web push on this device: register the service worker and subscribe with
   the VAPID public key, then save the subscription on the server so due
   reminders can reach this phone even when the hub is closed. The public
   key is public by design — it must match VAPID_PUBLIC_KEY on the server.
   Turning push off is per device: the choice is kept in localStorage so
   the app doesn't silently re-subscribe, and the server forgets this
   device's subscription. */

export const VAPID_PUBLIC_KEY =
  "BGKQC3vfVpUKxe5Zmqkgc-PiJ8LbKY-sC_ICAOjJWdVHXwBBzCt5HqSh7h2wG4Ttd32-ExYDb5l8xGOqIqFjRtY";

const OPT_OUT_KEY = "hearth-push-opt-out";

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    typeof Notification !== "undefined"
  );
}

export function pushOptedOut(): boolean {
  try {
    return localStorage.getItem(OPT_OUT_KEY) === "1";
  } catch {
    return false;
  }
}

export function setPushOptedOut(value: boolean): void {
  try {
    if (value) localStorage.setItem(OPT_OUT_KEY, "1");
    else localStorage.removeItem(OPT_OUT_KEY);
  } catch {
    /* storage unavailable — the choice just won't stick */
  }
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const base64Std = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64Std);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a) return false;
  const av = new Uint8Array(a);
  if (av.length !== b.length) return false;
  for (let i = 0; i < av.length; i++) if (av[i] !== b[i]) return false;
  return true;
}

export async function getPushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return null;
  return reg.pushManager.getSubscription();
}

/** Subscribe this device for push. Notification permission is asked by
    the app's existing permission flow (see App) — this never prompts a
    second time; without granted permission it reports "denied". */
export async function enablePush(): Promise<"on" | "denied" | "unavailable"> {
  if (!pushSupported()) return "unavailable";
  if (Notification.permission !== "granted") return "denied";
  const reg = await navigator.serviceWorker.register("/sw.js");
  const appKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
  let sub = await reg.pushManager.getSubscription();
  // A subscription made under a different VAPID key is useless to this
  // server — drop it and subscribe fresh.
  if (sub && !sameKey(sub.options.applicationServerKey, appKey)) {
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: appKey,
  });
  const keys = sub.toJSON().keys ?? {};
  await api.savePushSubscription({
    endpoint: sub.endpoint,
    p256dh: keys.p256dh ?? "",
    auth: keys.auth ?? "",
  });
  setPushOptedOut(false);
  return "on";
}

/** Unsubscribe this device and tell the server to forget it. Only this
    device's subscription is removed — other devices on the same account
    keep theirs. */
export async function disablePush(): Promise<void> {
  setPushOptedOut(true);
  try {
    const sub = await getPushSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    await api.removePushSubscription({ endpoint }).catch(() => {});
  } catch {
    /* already off */
  }
}
