import { parsePushSubscription, type PushSubscriptionData } from '@clearconnect/shared';
import { SIGNALING_URL } from '../lib/config';
import { isIos, isStandalone } from '../pwa/platform';

const DECLINED_KEY = 'cc.pushDeclined';
/** How long to wait for an active service worker before giving up (dev has none). */
const SW_READY_TIMEOUT_MS = 10_000;

// One /api/push-key request per page load; a failed request is retried next time.
let keyPromise: Promise<string | null> | null = null;

/** Test-only: forget the cached key. */
export function resetPushKeyForTests(): void {
  keyPromise = null;
}

async function fetchPushKey(): Promise<string | null> {
  const res = await fetch(`${SIGNALING_URL}/api/push-key`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`push-key HTTP ${res.status}`);
  const body: unknown = await res.json();
  if (typeof body !== 'object' || body === null) throw new Error('push-key: bad body');
  const { enabled, publicKey } = body as { enabled?: unknown; publicKey?: unknown };
  if (enabled === false) return null;
  if (enabled !== true || typeof publicKey !== 'string' || !publicKey) {
    throw new Error('push-key: bad body');
  }
  return publicKey;
}

/** The server's VAPID public key; null when push is disabled there or the request failed. */
export function getPushKey(): Promise<string | null> {
  if (!keyPromise) {
    const p = fetchPushKey().catch(() => {
      if (keyPromise === p) keyPromise = null; // retry on the next call
      return null;
    });
    keyPromise = p;
  }
  return keyPromise;
}

/** Web Push can work here. On iOS only the installed (Home Screen) app gets push. */
export function pushSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const apis = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!apis) return false;
  return !isIos() || isStandalone();
}

/** Current notification permission; 'denied' where notifications don't exist. */
export function notificationPermission(): NotificationPermission {
  return 'Notification' in window ? window.Notification.permission : 'denied';
}

export function isPushDeclined(): boolean {
  try {
    return localStorage.getItem(DECLINED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Asks for notification permission. A "Block" is remembered so the button never comes back. */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  let result: NotificationPermission;
  try {
    result = await window.Notification.requestPermission();
  } catch {
    return 'default';
  }
  if (result === 'denied') {
    try {
      localStorage.setItem(DECLINED_KEY, '1');
    } catch {
      // storage blocked: the permission itself still keeps the button hidden
    }
  }
  return result;
}

function base64UrlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(s.length / 4) * 4, '=');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/**
 * Subscribes via the service worker's push manager. A leftover subscription made with an older
 * server key is replaced. Returns the subscription in wire form, or null on any failure.
 */
export async function subscribe(publicKey: string): Promise<PushSubscriptionData | null> {
  try {
    const reg = await withTimeout(navigator.serviceWorker.ready, SW_READY_TIMEOUT_MS);
    const opts: PushSubscriptionOptionsInit = {
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(publicKey),
    };
    let sub: PushSubscription;
    try {
      sub = await reg.pushManager.subscribe(opts);
    } catch (err) {
      const old = await reg.pushManager.getSubscription();
      if (!old || !(err instanceof DOMException) || err.name !== 'InvalidStateError') throw err;
      await old.unsubscribe();
      sub = await reg.pushManager.subscribe(opts);
    }
    return parsePushSubscription(sub.toJSON());
  } catch {
    return null;
  }
}
