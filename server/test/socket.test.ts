import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { io as ioc, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  JoinAck,
  PushSubscriptionData,
  ServerToClientEvents,
} from '@clearconnect/shared';
import { createApp } from '../src/app';
import { loadConfig, type Config } from '../src/config';
import type { PushSender } from '../src/push';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

const R1 = 'abc-defg-hjk';
const R2 = 'mnp-qrst-uvw';
const S = (n: number) => `session-${String(n).padStart(10, '0')}`;
const DESC = { description: { type: 'offer', sdp: 'v=0' } } as const;

let app: ReturnType<typeof createApp>;
let url: string;
let clients: Client[] = [];

async function start(cfg: Config, deps?: Parameters<typeof createApp>[1]) {
  app = createApp(cfg, deps);
  await new Promise<void>((r) => app.httpServer.listen(0, r));
  url = `http://localhost:${(app.httpServer.address() as AddressInfo).port}`;
}

async function stop() {
  for (const c of clients) c.disconnect();
  clients = [];
  await app.io.close();
  if (app.httpServer.listening) await new Promise((r) => app.httpServer.close(r));
}

beforeEach(async () => {
  await start(loadConfig({}));
});

afterEach(stop);

async function connect(): Promise<Client> {
  const c: Client = ioc(url, { transports: ['websocket'], forceNew: true });
  clients.push(c);
  await new Promise<void>((r) => c.on('connect', r));
  return c;
}

function join(sock: Client, roomId: string, name: string, sessionId: string): Promise<JoinAck> {
  return new Promise((r) => sock.emit('room:join', { roomId, name, sessionId }, r));
}

function next<K extends keyof ServerToClientEvents>(sock: Client, ev: K) {
  return new Promise<Parameters<ServerToClientEvents[K]>[0]>((resolve) => {
    (sock as Socket).once(ev as string, resolve as (a: unknown) => void);
  });
}

function nothing(sock: Client, ev: keyof ServerToClientEvents) {
  return new Promise<void>((resolve, reject) => {
    const h = () => reject(new Error(`unexpected ${ev}`));
    (sock as Socket).once(ev as string, h);
    setTimeout(() => {
      (sock as Socket).off(ev as string, h);
      resolve();
    }, 200);
  });
}

describe('signaling server', () => {
  it('B joining gets A as peer and A sees peer:joined', async () => {
    const a = await connect();
    const b = await connect();
    const ackA = await join(a, R1, 'Ann', S(1));
    expect(ackA.ok).toBe(true);
    const joined = next(a, 'peer:joined');
    const ackB = await join(b, R1, 'Bob', S(2));
    expect(ackB).toEqual({ ok: true, self: { id: b.id }, peers: [{ id: a.id, name: 'Ann' }] });
    expect(await joined).toEqual({ id: b.id, name: 'Bob' });
  });

  it('rejects a third socket with room-full', async () => {
    const [a, b, c] = [await connect(), await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await join(b, R1, 'Bob', S(2));
    expect(await join(c, R1, 'Cy', S(3))).toEqual({ ok: false, error: 'room-full' });
  });

  it('rejects a blank name with invalid-name', async () => {
    const a = await connect();
    expect(await join(a, R1, '   ', S(1))).toEqual({ ok: false, error: 'invalid-name' });
  });

  it('ignores room:join without an ack function', async () => {
    const a = await connect();
    (a as Socket).emit('room:join', { roomId: R1, name: 'Ann', sessionId: S(1) });
    const b = await connect();
    const ack = await join(b, R1, 'Bob', S(2));
    expect(ack).toMatchObject({ ok: true, peers: [] });
  });

  it('relays signals within a room only, and drops invalid data', async () => {
    const [a, b, c] = [await connect(), await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await join(b, R1, 'Bob', S(2));
    await join(c, R2, 'Cy', S(3));
    const got = next(b, 'signal');
    a.emit('signal', { to: b.id!, data: DESC });
    expect(await got).toEqual({ from: a.id, data: DESC });

    const none = nothing(c, 'signal');
    a.emit('signal', { to: c.id!, data: DESC });
    await none;

    const bad = nothing(b, 'signal');
    a.emit('signal', { to: b.id!, data: { description: { type: 'bogus', sdp: 1 } } } as never);
    await bad;
  });

  it('drops a signal addressed to a room id', async () => {
    const [a, b] = [await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await join(b, R1, 'Bob', S(2));
    const none = nothing(b, 'signal');
    a.emit('signal', { to: R1, data: DESC });
    await none;
  });

  it('survives non-object signal payloads', async () => {
    const [a, b] = [await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await join(b, R1, 'Bob', S(2));
    const none = nothing(b, 'signal');
    for (const bad of [null, 'str', { to: 5 }]) (a as Socket).emit('signal', bad);
    await none;
    const got = next(b, 'signal');
    a.emit('signal', { to: b.id!, data: DESC });
    expect(await got).toEqual({ from: a.id, data: DESC });
  });

  it('moving to another room sends peer:left to the old room', async () => {
    const [a, b] = [await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await join(b, R1, 'Bob', S(2));
    const left = next(b, 'peer:left');
    expect((await join(a, R2, 'Ann', S(1))).ok).toBe(true);
    expect(await left).toEqual({ id: a.id });
  });

  it('disconnect sends peer:left to the room only', async () => {
    const [a, b, c] = [await connect(), await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await join(b, R1, 'Bob', S(2));
    await join(c, R2, 'Cy', S(3));
    const left = next(a, 'peer:left');
    const none = nothing(c, 'peer:left');
    const bId = b.id;
    b.disconnect();
    expect(await left).toEqual({ id: bId });
    await none;
  });

  it('room:leave sends peer:left', async () => {
    const [a, b] = [await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await join(b, R1, 'Bob', S(2));
    const left = next(a, 'peer:left');
    b.emit('room:leave');
    expect(await left).toEqual({ id: b.id });
  });

  it('rejoin with same session evicts the old socket', async () => {
    const a = await connect();
    const old = await connect();
    await join(a, R1, 'Ann', S(1));
    await join(old, R1, 'Bob', S(2));
    const oldId = old.id;
    const events: string[] = [];
    a.on('peer:left', (p) => events.push(`left:${p.id}`));
    a.on('peer:joined', (p) => events.push(`joined:${p.id}`));
    const oldEvents: string[] = [];
    old.on('session:replaced', () => oldEvents.push('session:replaced'));
    const disconnected = new Promise<void>((r) =>
      old.on('disconnect', (reason) => {
        oldEvents.push(`disconnect:${reason}`);
        r();
      }),
    );
    const fresh = await connect();
    const freshLeft: string[] = [];
    fresh.on('peer:left', (p) => freshLeft.push(p.id));
    const ack = await join(fresh, R1, 'Bob', S(2));
    expect(ack.ok).toBe(true);
    await disconnected;
    await new Promise((r) => setTimeout(r, 50));
    expect(events).toEqual([`left:${oldId}`, `joined:${fresh.id}`]);
    expect(freshLeft).toEqual([]);
    expect(oldEvents).toEqual(['session:replaced', 'disconnect:io server disconnect']);
  });

  it('broadcasts media:state as peer:media', async () => {
    const [a, b] = [await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await join(b, R1, 'Bob', S(2));
    const got = next(b, 'peer:media');
    a.emit('media:state', { audio: false, video: true });
    expect(await got).toEqual({ id: a.id, audio: false, video: true });
  });
});

describe('heartbeat', () => {
  it('detects a dead peer within ~15 s (pingInterval 10 s + pingTimeout 5 s)', () => {
    const opts = (app.io.engine as unknown as { opts: Record<string, unknown> }).opts;
    expect(opts.pingInterval).toBe(10000);
    expect(opts.pingTimeout).toBe(5000);
  });
});

describe('http', () => {
  it('GET /healthz', async () => {
    const res = await fetch(`${url}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('GET /api/ice', async () => {
    const res = await fetch(`${url}/api/ice`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
  });

  it('does not allow foreign origins', async () => {
    const res = await fetch(`${url}/healthz`, { headers: { Origin: 'https://evil.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    const ok = await fetch(`${url}/healthz`, { headers: { Origin: 'http://localhost:5173' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });
});

const PUSH = {
  publicKey: 'test-public-key',
  privateKey: 'test-private-key',
  subject: 'mailto:a@b.c',
};
const sub = (id: string): PushSubscriptionData => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  keys: { p256dh: `p256dh-${id}`, auth: `auth-${id}` },
});
const settle = () => new Promise((r) => setTimeout(r, 80));

type Call = { sub: PushSubscriptionData; payload: string };

function fakeSender(result: () => Promise<{ gone: boolean }> = async () => ({ gone: false })) {
  const calls: Call[] = [];
  const sender: PushSender = {
    send(s, payload) {
      calls.push({ sub: s, payload });
      return result();
    },
  };
  return { calls, sender };
}

async function withPush(sender: PushSender, push: Config['push'] = PUSH) {
  await stop();
  await start({ ...loadConfig({}), push }, { pushSender: sender });
}

async function subscribe(sock: Client, s: unknown) {
  (sock as Socket).emit('push:subscribe', s);
  await settle();
}

describe('push', () => {
  it('pushes "joined" to the waiting member only', async () => {
    const { calls, sender } = fakeSender();
    await withPush(sender);
    const [a, b] = [await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await subscribe(a, sub('a'));
    await subscribe(b, sub('b')); // not in a room yet: ignored
    expect((await join(b, R1, '  Bob ', S(2))).ok).toBe(true);
    await settle();
    expect(calls).toEqual([
      { sub: sub('a'), payload: JSON.stringify({ type: 'joined', roomId: R1, name: 'Bob' }) },
    ]);
    expect(JSON.parse(calls[0]!.payload)).toEqual({ type: 'joined', roomId: R1, name: 'Bob' });
  });

  it('ignores invalid or non-allowlisted subscriptions without crashing', async () => {
    const { calls, sender } = fakeSender();
    await withPush(sender);
    const [a, b] = [await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    for (const bad of [
      null,
      'str',
      { endpoint: 'http://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' } },
      { endpoint: 'https://evil.com/x', keys: { p256dh: 'p', auth: 'a' } },
      { endpoint: 'https://10.0.0.1/x', keys: { p256dh: 'p', auth: 'a' } },
      { endpoint: 'https://fcm.googleapis.com/x' },
    ]) {
      await subscribe(a, bad);
    }
    expect((await join(b, R1, 'Bob', S(2))).ok).toBe(true);
    await settle();
    expect(calls).toEqual([]);
  });

  it('latest subscription wins', async () => {
    const { calls, sender } = fakeSender();
    await withPush(sender);
    const [a, b] = [await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await subscribe(a, sub('a1'));
    await subscribe(a, sub('a2'));
    await join(b, R1, 'Bob', S(2));
    await settle();
    expect(calls.map((c) => c.sub)).toEqual([sub('a2')]);
  });

  it('sends nothing to a member who disconnected while someone else was in the room', async () => {
    const { calls, sender } = fakeSender();
    await withPush(sender);
    const [a, b, c] = [await connect(), await connect(), await connect()];
    await join(b, R1, 'Bob', S(2));
    await join(a, R1, 'Ann', S(1));
    await subscribe(a, sub('a'));
    a.disconnect();
    b.emit('room:leave');
    await settle();
    expect((await join(c, R1, 'Cy', S(3))).ok).toBe(true);
    await settle();
    expect(calls).toEqual([]);
  });

  it('drops the subscription on room:leave', async () => {
    const { calls, sender } = fakeSender();
    await withPush(sender);
    const [a, b] = [await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await subscribe(a, sub('a'));
    a.emit('room:leave');
    await settle();
    await join(a, R1, 'Ann', S(1));
    await join(b, R1, 'Bob', S(2));
    await settle();
    expect(calls).toEqual([]);
  });

  it('a gone subscription is removed', async () => {
    const { calls, sender } = fakeSender(async () => ({ gone: true }));
    await withPush(sender);
    const [a, b, c] = [await connect(), await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await subscribe(a, sub('a'));
    await join(b, R1, 'Bob', S(2));
    await settle();
    expect(calls).toHaveLength(1);
    b.emit('room:leave');
    await settle();
    await join(c, R1, 'Cy', S(3));
    await settle();
    expect(calls).toHaveLength(1);
  });

  it('does not notify on rejoin of a seen session or a resume join', async () => {
    const { calls, sender } = fakeSender();
    await withPush(sender);
    const [a, b, b2, c] = [await connect(), await connect(), await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await subscribe(a, sub('a'));
    await join(b, R1, 'Bob', S(2));
    await settle();
    expect(calls).toHaveLength(1);
    b.disconnect();
    await settle();
    await join(b2, R1, 'Bob', S(2));
    await settle();
    b2.emit('room:leave');
    await settle();
    await new Promise((r) =>
      c.emit('room:join', { roomId: R1, name: 'Cy', sessionId: S(3), resume: true }, r),
    );
    await settle();
    expect(calls).toHaveLength(1);
  });

  it('sends nothing when push is disabled', async () => {
    const { calls, sender } = fakeSender();
    await withPush(sender, null);
    const [a, b] = [await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await subscribe(a, sub('a'));
    await join(b, R1, 'Bob', S(2));
    await settle();
    expect(calls).toEqual([]);
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('boom'))],
    [
      'throws',
      () => {
        throw new Error('boom');
      },
    ],
  ])('a sender that %s does not break the join or the server', async (_label, fail) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { calls, sender } = fakeSender(fail as () => Promise<{ gone: boolean }>);
      await withPush(sender);
      const [a, b, c] = [await connect(), await connect(), await connect()];
      await join(a, R1, 'Ann', S(1));
      await subscribe(a, sub('a'));
      expect(await join(b, R1, 'Bob', S(2))).toMatchObject({ ok: true });
      await settle();
      expect(calls).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith('push send failed:', 'boom');
      expect(await join(c, R2, 'Cy', S(3))).toMatchObject({ ok: true });
      expect((await fetch(`${url}/healthz`)).status).toBe(200);
    } finally {
      warn.mockRestore();
    }
  });

  it('GET /api/push-key when enabled', async () => {
    await withPush(fakeSender().sender);
    const res = await fetch(`${url}/api/push-key`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ enabled: true, publicKey: PUSH.publicKey });
  });

  it('GET /api/push-key when disabled', async () => {
    const res = await fetch(`${url}/api/push-key`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ enabled: false });
  });
});

// Phones: the waiter backgrounds the app to share the link, the OS suspends it and the server
// drops the socket — the room is empty when the peer arrives. The waiter is "parked" for 10 min.
describe('push: parked waiter', () => {
  let t = 0;
  const now = () => t;
  const joined = (name: string) => JSON.stringify({ type: 'joined', roomId: R1, name });

  async function parkWaiter() {
    const { calls, sender } = fakeSender();
    await stop();
    t = 5_000_000;
    await start({ ...loadConfig({}), push: PUSH }, { pushSender: sender, now });
    const a = await connect();
    await join(a, R1, 'Ann', S(1));
    await subscribe(a, sub('a'));
    a.disconnect();
    await settle();
    return calls;
  }

  function joinResume(sock: Client, roomId: string, name: string, sessionId: string) {
    return new Promise<JoinAck>((r) =>
      sock.emit('room:join', { roomId, name, sessionId, resume: true }, r),
    );
  }

  it('a new peer joining within 10 min notifies the disconnected waiter once', async () => {
    const calls = await parkWaiter();
    t += 9 * 60 * 1000;
    const [b, c] = [await connect(), await connect()];
    expect((await join(b, R1, 'Bob', S(2))).ok).toBe(true);
    await settle();
    expect(calls).toEqual([{ sub: sub('a'), payload: joined('Bob') }]);
    b.emit('room:leave');
    await settle();
    expect((await join(c, R1, 'Cy', S(3))).ok).toBe(true);
    await settle();
    expect(calls).toHaveLength(1); // entry used up
  });

  it('nothing after the window', async () => {
    const calls = await parkWaiter();
    t += 10 * 60 * 1000;
    const b = await connect();
    await join(b, R1, 'Bob', S(2));
    await settle();
    expect(calls).toEqual([]);
  });

  it('nothing if the waiter left explicitly (room:leave / hang-up)', async () => {
    const { calls, sender } = fakeSender();
    await withPush(sender);
    const [a, b] = [await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await subscribe(a, sub('a'));
    a.emit('room:leave');
    await settle();
    a.disconnect();
    await settle();
    await join(b, R1, 'Bob', S(2));
    await settle();
    expect(calls).toEqual([]);
  });

  it('the waiter resuming clears the entry; then only the present rule applies', async () => {
    const calls = await parkWaiter();
    const [a2, b] = [await connect(), await connect()];
    expect((await joinResume(a2, R1, 'Ann', S(1))).ok).toBe(true);
    await settle();
    a2.emit('room:leave'); // explicit: not parked again
    await settle();
    await join(b, R1, 'Bob', S(2));
    await settle();
    expect(calls).toEqual([]);

    // Present + subscribed again: the normal rule notifies the new socket's subscription.
    const [a3, c] = [await connect(), await connect()];
    b.emit('room:leave');
    await settle();
    await joinResume(a3, R1, 'Ann', S(1));
    await subscribe(a3, sub('a3'));
    await join(c, R1, 'Cy', S(3));
    await settle();
    expect(calls).toEqual([{ sub: sub('a3'), payload: joined('Cy') }]);
  });

  it('a resume join by another session does not notify', async () => {
    const calls = await parkWaiter();
    const b = await connect();
    expect((await joinResume(b, R1, 'Bob', S(2))).ok).toBe(true);
    await settle();
    expect(calls).toEqual([]);
  });

  it('is not parked when the socket was evicted by the same session in another tab', async () => {
    const { calls, sender } = fakeSender();
    await stop();
    t = 5_000_000;
    await start({ ...loadConfig({}), push: PUSH }, { pushSender: sender, now });
    const [a, a2, b] = [await connect(), await connect(), await connect()];
    await join(a, R1, 'Ann', S(1));
    await subscribe(a, sub('a'));
    await join(a2, R1, 'Ann', S(1)); // evicts a
    await settle();
    a2.disconnect(); // no subscription: not parked, and clears nothing
    await settle();
    await join(b, R1, 'Bob', S(2));
    await settle();
    expect(calls).toEqual([]);
  });
});
