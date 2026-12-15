import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendNotification = vi.fn();
vi.mock('web-push', () => ({ sendNotification }));

const { createWebPushSender, isAllowedPushEndpoint } = await import('../src/push');

const CFG = { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:ops@example.com' };
const SUB = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  keys: { p256dh: 'p', auth: 'a' },
};

describe('createWebPushSender', () => {
  beforeEach(() => {
    sendNotification.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('sends with TTL 60, high urgency and the VAPID details', async () => {
    sendNotification.mockResolvedValue({ statusCode: 201, body: '', headers: {} });
    const sender = createWebPushSender(CFG);
    expect(await sender.send(SUB, 'payload')).toEqual({ gone: false });
    expect(sendNotification).toHaveBeenCalledTimes(1);
    const [sub, payload, opts] = sendNotification.mock.calls[0]!;
    expect(sub).toEqual(SUB);
    expect(payload).toBe('payload');
    expect(opts).toMatchObject({
      TTL: 60,
      urgency: 'high',
      vapidDetails: { subject: CFG.subject, publicKey: CFG.publicKey, privateKey: CFG.privateKey },
    });
  });

  it.each([404, 410])('maps status %i to gone', async (statusCode) => {
    sendNotification.mockRejectedValue({ statusCode });
    expect(await createWebPushSender(CFG).send(SUB, 'x')).toEqual({ gone: true });
  });

  it('swallows other errors as not gone', async () => {
    sendNotification.mockRejectedValue({ statusCode: 500 });
    expect(await createWebPushSender(CFG).send(SUB, 'x')).toEqual({ gone: false });
    sendNotification.mockRejectedValue(new Error('ECONNRESET'));
    expect(await createWebPushSender(CFG).send(SUB, 'x')).toEqual({ gone: false });
    sendNotification.mockImplementation(() => {
      throw new Error('sync');
    });
    expect(await createWebPushSender(CFG).send(SUB, 'x')).toEqual({ gone: false });
  });
});

describe('isAllowedPushEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
    'https://web.push.apple.com/abc',
    'https://api.push.apple.com/abc',
  ])('allows %s', (url) => {
    expect(isAllowedPushEndpoint(url)).toBe(true);
  });

  it.each([
    'https://localhost/x',
    'https://10.0.0.1/x',
    'https://evil.com/x',
    'https://fcm.googleapis.com.evil.com/x',
    'https://u:p@fcm.googleapis.com/x',
    'https://u@fcm.googleapis.com/x',
    'https://fcm.googleapis.com:8443/x',
    'http://fcm.googleapis.com/x',
    'https://push.services.mozilla.com.evil.com/x',
    'https://evilnotify.windows.com/x',
    'https://sub.fcm.googleapis.com/x',
    'not a url',
    '',
  ])('rejects %s', (url) => {
    expect(isAllowedPushEndpoint(url)).toBe(false);
  });
});
