import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { io as ioc, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, JoinAck, ServerToClientEvents } from '@clearconnect/shared';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

const R1 = 'abc-defg-hjk';
const R2 = 'mnp-qrst-uvw';
const S = (n: number) => `session-${String(n).padStart(10, '0')}`;
const DESC = { description: { type: 'offer', sdp: 'v=0' } } as const;

let app: ReturnType<typeof createApp>;
let url: string;
let clients: Client[] = [];

beforeEach(async () => {
  app = createApp(loadConfig({}));
  await new Promise<void>((r) => app.httpServer.listen(0, r));
  url = `http://localhost:${(app.httpServer.address() as AddressInfo).port}`;
});

afterEach(async () => {
  for (const c of clients) c.disconnect();
  clients = [];
  await app.io.close();
  if (app.httpServer.listening) await new Promise((r) => app.httpServer.close(r));
});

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
