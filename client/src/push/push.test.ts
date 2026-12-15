import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getPushKey,
  isPushDeclined,
  notificationPermission,
  pushSupported,
  requestNotificationPermission,
  resetPushKeyForTests,
  subscribe,
} from './push';
import {
  fakeSubscription,
  installPushEnv,
  pretendIos,
  SUB_JSON,
  type PushEnv,
} from './testGlobals';

// 65-byte uncompressed P-256 point, base64url (what web-push generates).
const KEY =
  'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

let env: PushEnv;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  env = installPushEnv();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  resetPushKeyForTests();
  localStorage.clear();
});
afterEach(() => {
  env.restore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const json = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

describe('getPushKey', () => {
  it('enabled → the public key, fetched from /api/push-key without caching', async () => {
    fetchMock.mockResolvedValue(json({ enabled: true, publicKey: KEY }));
    expect(await getPushKey()).toBe(KEY);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toMatch(/\/api\/push-key$/);
    expect(init).toMatchObject({ cache: 'no-store' });
  });

  it('disabled → null', async () => {
    fetchMock.mockResolvedValue(json({ enabled: false }));
    expect(await getPushKey()).toBeNull();
  });

  it('network error, HTTP error or a malformed body → null', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    expect(await getPushKey()).toBeNull();
    fetchMock.mockResolvedValueOnce(json({}, false));
    expect(await getPushKey()).toBeNull();
    fetchMock.mockResolvedValueOnce(json({ enabled: true, publicKey: 42 }));
    expect(await getPushKey()).toBeNull();
  });

  it('a successful answer is reused (one request per page load); errors are retried', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    expect(await getPushKey()).toBeNull();
    fetchMock.mockResolvedValue(json({ enabled: true, publicKey: KEY }));
    expect(await getPushKey()).toBe(KEY);
    expect(await getPushKey()).toBe(KEY);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('pushSupported', () => {
  it('serviceWorker + PushManager + Notification → true', () => {
    expect(pushSupported()).toBe(true);
  });

  it('any of them missing → false', () => {
    delete (window as { PushManager?: unknown }).PushManager;
    expect(pushSupported()).toBe(false);
    env.restore();
    env = installPushEnv();
    delete (window as { Notification?: unknown }).Notification;
    expect(pushSupported()).toBe(false);
    env.restore();
    env = installPushEnv();
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    expect(pushSupported()).toBe(false);
  });

  it('iOS: only when running as the installed app', () => {
    let undo = pretendIos(false);
    expect(pushSupported()).toBe(false);
    undo();
    undo = pretendIos(true);
    expect(pushSupported()).toBe(true);
    undo();
  });
});

describe('subscribe', () => {
  it('subscribes through the SW registration with userVisibleOnly and the decoded key', async () => {
    const sub = await subscribe(KEY);
    expect(sub).toEqual(SUB_JSON);
    const [opts] = env.pushSubscribe.mock.calls[0] as [PushSubscriptionOptionsInit];
    expect(opts.userVisibleOnly).toBe(true);
    const key = opts.applicationServerKey as Uint8Array;
    expect(key).toBeInstanceOf(Uint8Array);
    expect(key).toHaveLength(65);
    expect(key[0]).toBe(0x04);
  });

  it('an old subscription made with another key is replaced', async () => {
    const old = fakeSubscription();
    env.getSubscription.mockResolvedValue(old);
    env.pushSubscribe
      .mockRejectedValueOnce(new DOMException('different key', 'InvalidStateError'))
      .mockResolvedValueOnce(fakeSubscription());
    expect(await subscribe(KEY)).toEqual(SUB_JSON);
    expect(old.unsubscribe).toHaveBeenCalled();
    expect(env.pushSubscribe).toHaveBeenCalledTimes(2);
  });

  it('failure → null (no throw)', async () => {
    env.pushSubscribe.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    expect(await subscribe(KEY)).toBeNull();
  });

  it('a subscription the server would reject (non-https endpoint) → null', async () => {
    env.pushSubscribe.mockResolvedValue(
      fakeSubscription({ endpoint: 'http://x.test/', keys: SUB_JSON.keys }),
    );
    expect(await subscribe(KEY)).toBeNull();
  });

  it('no active service worker (ready never settles) → null after a timeout', async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { ready: new Promise(() => {}) },
      configurable: true,
    });
    const p = subscribe(KEY);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await p).toBeNull();
  });
});

describe('permission', () => {
  it('notificationPermission reads Notification.permission; unsupported → "denied"', () => {
    env.permission = 'granted';
    expect(notificationPermission()).toBe('granted');
    delete (window as { Notification?: unknown }).Notification;
    expect(notificationPermission()).toBe('denied');
  });

  it('denied → remembered in localStorage cc.pushDeclined', async () => {
    env.permission = 'denied';
    expect(isPushDeclined()).toBe(false);
    expect(await requestNotificationPermission()).toBe('denied');
    expect(localStorage.getItem('cc.pushDeclined')).toBe('1');
    expect(isPushDeclined()).toBe(true);
  });

  it('dismissed (still default) or granted → not remembered as declined', async () => {
    expect(await requestNotificationPermission()).toBe('default');
    env.permission = 'granted';
    expect(await requestNotificationPermission()).toBe('granted');
    expect(isPushDeclined()).toBe(false);
  });

  it('a throwing requestPermission → "default"', async () => {
    env.requestPermission.mockRejectedValue(new Error('x'));
    expect(await requestNotificationPermission()).toBe('default');
  });
});
