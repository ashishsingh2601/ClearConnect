import { sendNotification } from 'web-push';
import type { PushSubscriptionData } from '@clearconnect/shared';
import type { Config } from './config';

export interface PushSender {
  /** Resolves `{ gone: true }` when the push service says the subscription no longer exists. */
  send(sub: PushSubscriptionData, payload: string): Promise<{ gone: boolean }>;
}

const EXACT_HOSTS = new Set(['fcm.googleapis.com', 'web.push.apple.com']);
const HOST_SUFFIXES = ['push.services.mozilla.com', 'notify.windows.com', 'push.apple.com'];

/**
 * SSRF guard: the server only ever POSTs to known browser push services, never to an
 * arbitrary (internal) host a client names as its "endpoint".
 */
export function isAllowedPushEndpoint(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.port !== '' || u.username !== '' || u.password !== '') {
    return false;
  }
  const host = u.hostname.toLowerCase();
  return EXACT_HOSTS.has(host) || HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}

export function createWebPushSender(cfg: NonNullable<Config['push']>): PushSender {
  const vapidDetails = {
    subject: cfg.subject,
    publicKey: cfg.publicKey,
    privateKey: cfg.privateKey,
  };
  return {
    async send(sub, payload) {
      try {
        await sendNotification(sub, payload, {
          TTL: 60,
          urgency: 'high',
          vapidDetails,
          timeout: 10000,
        });
        return { gone: false };
      } catch (e) {
        const status = (e as { statusCode?: unknown } | null)?.statusCode;
        if (status === 404 || status === 410) return { gone: true };
        console.warn('push send failed:', status ?? (e as Error)?.message ?? e);
        return { gone: false };
      }
    },
  };
}
