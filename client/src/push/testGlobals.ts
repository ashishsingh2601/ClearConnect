import { vi, type Mock } from 'vitest';

type AsyncMock = Mock<(...a: unknown[]) => Promise<unknown>>;

/** Browser push stand-ins for jsdom (which has none of them). */
export interface PushEnv {
  permission: NotificationPermission;
  requestPermission: AsyncMock;
  pushSubscribe: AsyncMock;
  getSubscription: AsyncMock;
  restore(): void;
}

export const SUB_JSON = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  keys: { p256dh: 'BPk3x_p256dh-key', auth: 'auth_key-1' },
};

export function fakeSubscription(json: object = SUB_JSON) {
  return { toJSON: () => json, unsubscribe: vi.fn(async () => true) };
}

/** Installs Notification, PushManager and navigator.serviceWorker (with a ready registration). */
export function installPushEnv(opts: { permission?: NotificationPermission } = {}): PushEnv {
  const env: PushEnv = {
    permission: opts.permission ?? 'default',
    requestPermission: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => env.permission),
    pushSubscribe: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => fakeSubscription()),
    getSubscription: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => null),
    restore() {
      delete (window as { Notification?: unknown }).Notification;
      delete (window as { PushManager?: unknown }).PushManager;
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    },
  };
  const Notification = {
    get permission() {
      return env.permission;
    },
    requestPermission: (...a: unknown[]) => env.requestPermission(...a),
  };
  Object.defineProperty(window, 'Notification', { value: Notification, configurable: true });
  Object.defineProperty(window, 'PushManager', {
    value: function PushManager() {},
    configurable: true,
  });
  const registration = {
    pushManager: {
      subscribe: (...a: unknown[]) => env.pushSubscribe(...a),
      getSubscription: () => env.getSubscription(),
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    value: { ready: Promise.resolve(registration) },
    configurable: true,
  });
  return env;
}

/** Pretends to be an iPhone, optionally running as an installed (standalone) app. */
export function pretendIos(standalone: boolean): () => void {
  const ua = vi
    .spyOn(navigator, 'userAgent', 'get')
    .mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    );
  Object.defineProperty(navigator, 'standalone', { value: standalone, configurable: true });
  return () => {
    ua.mockRestore();
    delete (navigator as { standalone?: unknown }).standalone;
  };
}
