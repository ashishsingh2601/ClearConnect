import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaState, SignalData } from '@clearconnect/shared';
import { CallSession, type CallSessionOptions, type CallState } from './CallSession';
import { FakePeerConnection, FakeSocket, fakeStream } from './testDoubles';
import type { PushSubscriptionData } from '@clearconnect/shared';

const ICE = [{ urls: 'turn:turn.example:3478', username: 'u', credential: 'c' }];
const STUN = [{ urls: 'stun:stun.l.google.com:19302' }];
const BOB = { id: 'zzz-bob', name: 'Bob' }; // self 'mmm-self' < 'zzz-bob' → self is polite
const AL = { id: 'aaa-al', name: 'Al' }; // 'mmm-self' > 'aaa-al' → self is impolite

async function flush() {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

function setup(over: Partial<CallSessionOptions> = {}) {
  const socket = new FakeSocket();
  const stream = fakeStream(2);
  const session = new CallSession({
    roomId: 'abc-defg-hjk',
    name: 'Me',
    sessionId: 'session-id-123456',
    localStream: stream,
    signalingUrl: 'https://sig.example',
    createSocket: () => socket.asSocket(),
    createPeerConnection: (cfg) => new FakePeerConnection(cfg).asPc(),
    fetchIceServers: () => Promise.resolve(ICE),
    ...over,
  });
  const states: CallState[] = [];
  const streams: (MediaStream | null)[] = [];
  const media: MediaState[] = [];
  session.on('state', (s) => states.push(s));
  session.on('remoteStream', (s) => streams.push(s));
  session.on('remoteMedia', (m) => media.push(m));
  return { session, socket, stream, states, streams, media };
}

/** start → connect → ack ok */
async function joined(peers: { id: string; name: string }[] = [], over = {}) {
  const t = setup(over);
  t.session.start();
  t.socket.fireConnect();
  t.socket.lastAck()({ ok: true, self: { id: 'mmm-self' }, peers });
  await flush();
  return t;
}

const pcs = () => FakePeerConnection.instances;
const lastPc = () => {
  const pc = pcs().at(-1);
  if (!pc) throw new Error('no pc');
  return pc;
};
const signals = (socket: FakeSocket) =>
  socket.emitted('signal').map((a) => a[0] as { to: string; data: SignalData });

beforeEach(() => {
  vi.useFakeTimers();
  FakePeerConnection.reset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('joining', () => {
  it('emits room:join on connect; no peers → waiting', async () => {
    const t = setup();
    expect(t.session.state).toEqual({ kind: 'idle' });
    t.session.start();
    expect(t.session.state).toEqual({ kind: 'connecting' });
    expect(t.socket.connectCalls).toBe(1);
    t.socket.fireConnect();
    expect(t.socket.emitted('room:join')[0]?.[0]).toEqual({
      roomId: 'abc-defg-hjk',
      name: 'Me',
      sessionId: 'session-id-123456',
      resume: false,
    });
    t.socket.lastAck()({ ok: true, self: { id: 'mmm-self' }, peers: [] });
    expect(t.session.state).toEqual({ kind: 'waiting' });
  });

  it('ack with peers → connecting-peer (joiner waits for the offer, no pc yet)', async () => {
    const t = await joined([BOB]);
    expect(t.session.state).toEqual({ kind: 'connecting-peer', peer: BOB });
    expect(pcs()).toHaveLength(0);
  });

  it('failed ack → error and socket disconnected', () => {
    const t = setup();
    t.session.start();
    t.socket.fireConnect();
    t.socket.lastAck()({ ok: false, error: 'room-full' });
    expect(t.session.state).toEqual({ kind: 'error', error: 'room-full' });
    expect(t.socket.disconnectCalls).toBe(1);
    expect(t.socket.connected).toBe(false);
  });
});

describe('join gating and server disconnects', () => {
  it('ignores signals until the join ack (per connection)', async () => {
    const t = setup();
    t.session.start();
    t.socket.fireConnect();
    const offer = { from: BOB.id, data: { description: { type: 'offer', sdp: 'o' } } };
    t.socket.serverEmit('signal', offer);
    await flush();
    expect(pcs()).toHaveLength(0);
    expect(t.session.state).toEqual({ kind: 'connecting' });
    t.socket.lastAck()({ ok: true, self: { id: 'mmm-self' }, peers: [BOB] });
    // reconnected but not yet re-acked → still ignored
    t.socket.fireDisconnect();
    t.socket.fireConnect();
    t.socket.serverEmit('signal', offer);
    await flush();
    expect(pcs()).toHaveLength(0);
    t.socket.lastAck()({ ok: true, self: { id: 'mmm-self2' }, peers: [BOB] });
    t.socket.serverEmit('signal', offer);
    await flush();
    expect(pcs()).toHaveLength(1);
  });

  it("'io server disconnect' after joining → terminal 'replaced', no reconnect", async () => {
    const t = await joined([BOB]);
    t.socket.fireDisconnect('io server disconnect');
    expect(t.session.state).toEqual({ kind: 'error', error: 'replaced' });
    expect(t.socket.connectCalls).toBe(1);
    vi.advanceTimersByTime(120000);
    expect(t.socket.connectCalls).toBe(1);
    // inert afterwards
    t.socket.fireConnect();
    expect(t.socket.emitted('room:join')).toHaveLength(1);
  });

  it("'session:replaced' → tears down and goes to terminal 'replaced'", async () => {
    const t = await joined([BOB]);
    t.socket.serverEmit('signal', {
      from: BOB.id,
      data: { description: { type: 'offer', sdp: 'o' } },
    });
    await flush();
    expect(pcs()).toHaveLength(1);
    t.socket.serverEmit('session:replaced');
    expect(t.session.state).toEqual({ kind: 'error', error: 'replaced' });
    expect(lastPc().close).toHaveBeenCalled();
    expect(t.socket.disconnectCalls).toBe(1);
    expect(t.socket.emitted('room:leave')).toHaveLength(0); // the server already removed us
    t.socket.fireDisconnect('io server disconnect');
    expect(t.socket.connectCalls).toBe(1);
    expect(t.session.state).toEqual({ kind: 'error', error: 'replaced' });
  });

  it("transport close still auto-reconnects (socket.io's own loop) → reconnecting", async () => {
    const t = await joined();
    t.socket.fireDisconnect('transport close');
    expect(t.socket.connectCalls).toBe(1);
    expect(t.session.state).toEqual({ kind: 'reconnecting' });
  });

  it("'io server disconnect' before ever joining → reconnects manually", () => {
    const t = setup();
    t.session.start();
    t.socket.fireConnect();
    t.socket.fireDisconnect('io server disconnect');
    expect(t.socket.connectCalls).toBe(2);
    expect(t.session.state).toEqual({ kind: 'connecting' });
  });
});

describe('connect timers', () => {
  it('waking at 3000 ms, server-unreachable at 90000 ms, retry → connecting', () => {
    const t = setup();
    t.session.start();
    vi.advanceTimersByTime(2999);
    expect(t.session.state.kind).toBe('connecting');
    vi.advanceTimersByTime(1);
    expect(t.session.state).toEqual({ kind: 'waking' });
    vi.advanceTimersByTime(90000 - 3000 - 1);
    expect(t.session.state).toEqual({ kind: 'waking' });
    vi.advanceTimersByTime(1);
    expect(t.session.state).toEqual({ kind: 'error', error: 'server-unreachable' });
    expect(t.socket.disconnectCalls).toBe(1);

    t.session.retry();
    expect(t.session.state).toEqual({ kind: 'connecting' });
    expect(t.socket.connectCalls).toBe(2);
    vi.advanceTimersByTime(3000);
    expect(t.session.state).toEqual({ kind: 'waking' });
    t.socket.fireConnect();
    t.socket.lastAck()({ ok: true, self: { id: 'mmm-self' }, peers: [] });
    expect(t.session.state).toEqual({ kind: 'waiting' });
    vi.advanceTimersByTime(120000);
    expect(t.session.state).toEqual({ kind: 'waiting' });
  });

  it('retry is a no-op unless in server-unreachable', async () => {
    const t = await joined();
    t.session.retry();
    expect(t.session.state).toEqual({ kind: 'waiting' });
    expect(t.socket.connectCalls).toBe(1);
  });
});

describe('offerer side (peer:joined)', () => {
  it('creates a pc with fetched iceServers, adds tracks, offers on negotiationneeded', async () => {
    const t = await joined();
    t.socket.serverEmit('peer:joined', BOB);
    expect(t.session.state).toEqual({ kind: 'connecting-peer', peer: BOB });
    await flush();
    const pc = lastPc();
    expect(pc.config.iceServers).toEqual(ICE);
    expect(pc.addTrack).toHaveBeenCalledTimes(2);
    for (const tr of t.stream.getTracks()) expect(pc.addTrack).toHaveBeenCalledWith(tr, t.stream);

    pc.fire('negotiationneeded');
    await flush();
    expect(signals(t.socket)).toEqual([
      { to: BOB.id, data: { description: { type: 'offer', sdp: 'offer-1' } } },
    ]);

    // answer comes back
    t.socket.serverEmit('signal', {
      from: BOB.id,
      data: { description: { type: 'answer', sdp: 'ans' } },
    });
    await flush();
    expect(pc.setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: 'ans' });
    expect(pc.signalingState).toBe('stable');
  });

  it('fetches iceServers once and caches them', async () => {
    const fetchIceServers = vi.fn(() => Promise.resolve(ICE));
    const t = await joined([], { fetchIceServers });
    t.socket.serverEmit('peer:joined', BOB);
    await flush();
    t.socket.serverEmit('peer:joined', { id: 'yyy-new', name: 'Bob' });
    await flush();
    expect(pcs()).toHaveLength(2);
    expect(fetchIceServers).toHaveBeenCalledTimes(1);
  });

  it('sends local ICE candidates, including end-of-candidates', async () => {
    const t = await joined();
    t.socket.serverEmit('peer:joined', BOB);
    await flush();
    const cand = { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'u' };
    lastPc().fire('icecandidate', { candidate: { ...cand, toJSON: () => cand } });
    lastPc().fire('icecandidate', { candidate: null });
    expect(signals(t.socket).map((s) => s.data)).toEqual([
      { candidate: cand },
      { candidate: null },
    ]);
  });

  it('peer:joined with a new id while a pc exists → old pc closed, new pc created', async () => {
    const t = await joined();
    t.socket.serverEmit('peer:joined', BOB);
    await flush();
    const old = lastPc();
    const bob2 = { id: 'yyy-bob2', name: 'Bob' };
    t.socket.serverEmit('peer:joined', bob2);
    expect(old.close).toHaveBeenCalled();
    await flush();
    expect(pcs()).toHaveLength(2);
    expect(lastPc()).not.toBe(old);
    expect(t.session.state).toEqual({ kind: 'connecting-peer', peer: bob2 });
    // signals from the stale id are ignored
    t.socket.serverEmit('signal', {
      from: BOB.id,
      data: { description: { type: 'offer', sdp: 'x' } },
    });
    await flush();
    expect(lastPc().setRemoteDescription).not.toHaveBeenCalled();
    expect(pcs()).toHaveLength(2);
  });

  it('fetchIceServers rejecting → pc created with the STUN default', async () => {
    const t = await joined([], { fetchIceServers: () => Promise.reject(new Error('nope')) });
    t.socket.serverEmit('peer:joined', BOB);
    await flush();
    expect(lastPc().config.iceServers).toEqual(STUN);
  });
});

describe('default fetchIceServers', () => {
  it('GETs ${url}/api/ice', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(() =>
      Promise.resolve(new Response(JSON.stringify({ iceServers: ICE }), { status: 200 })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const t = await joined([], { fetchIceServers: undefined });
    t.socket.serverEmit('peer:joined', BOB);
    await flush();
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://sig.example/api/ice');
    expect(lastPc().config.iceServers).toEqual(ICE);
  });

  it('falls back to STUN on HTTP error or bad body', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('{"x":1}', { status: 200 })));
    const t = await joined([], { fetchIceServers: undefined });
    t.socket.serverEmit('peer:joined', BOB);
    await flush();
    expect(lastPc().config.iceServers).toEqual(STUN);
  });
});

describe('answerer side (joiner)', () => {
  it('first offer from an unknown peer → pc created, SRD(offer), answer sent', async () => {
    const t = await joined([BOB]);
    t.socket.serverEmit('signal', {
      from: BOB.id,
      data: { description: { type: 'offer', sdp: 'o1' } },
    });
    await flush();
    expect(pcs()).toHaveLength(1);
    const pc = lastPc();
    expect(pc.addTrack).toHaveBeenCalledTimes(2);
    expect(pc.setRemoteDescription).toHaveBeenCalledWith({ type: 'offer', sdp: 'o1' });
    expect(signals(t.socket)).toEqual([
      { to: BOB.id, data: { description: { type: 'answer', sdp: 'answer-1' } } },
    ]);
    expect(t.session.state).toEqual({ kind: 'connecting-peer', peer: BOB });
  });

  it('buffers candidates that arrive before the remote description, then flushes them', async () => {
    const t = await joined([BOB]);
    // candidate arrives first (before any pc / remote description)
    t.socket.serverEmit('signal', { from: BOB.id, data: { candidate: { candidate: 'c1' } } });
    await flush();
    const pc = lastPc();
    expect(pc.addIceCandidate).not.toHaveBeenCalled();
    t.socket.serverEmit('signal', {
      from: BOB.id,
      data: { description: { type: 'offer', sdp: 'o1' } },
    });
    t.socket.serverEmit('signal', { from: BOB.id, data: { candidate: { candidate: 'c2' } } });
    await flush();
    expect(pc.addIceCandidate.mock.calls.map((c) => c[0])).toEqual([
      { candidate: 'c1' },
      { candidate: 'c2' },
    ]);
  });
});

describe('glare (perfect negotiation)', () => {
  async function inGlare(peer: { id: string; name: string }) {
    const t = await joined();
    t.socket.serverEmit('peer:joined', peer);
    await flush();
    const pc = lastPc();
    const release = pc.holdSetLocalDescription();
    pc.fire('negotiationneeded'); // makingOffer = true, our SLD is pending
    await flush();
    t.socket.serverEmit('signal', {
      from: peer.id,
      data: { description: { type: 'offer', sdp: 'their-offer' } },
    });
    await flush();
    return { ...t, pc, release };
  }

  it('impolite side ignores the colliding offer (and its candidates)', async () => {
    const t = await inGlare(AL);
    expect(t.pc.setRemoteDescription).not.toHaveBeenCalled();
    t.socket.serverEmit('signal', { from: AL.id, data: { candidate: { candidate: 'c' } } });
    t.release();
    await flush();
    expect(t.pc.setRemoteDescription).not.toHaveBeenCalled();
    // only our own offer went out; the ignored-offer candidate error was swallowed
    expect(signals(t.socket).map((s) => s.data)).toEqual([
      { description: { type: 'offer', sdp: 'offer-1' } },
    ]);
    expect(t.pc.signalingState).toBe('have-local-offer');
  });

  it('polite side rolls back, accepts their offer and answers', async () => {
    const t = await inGlare(BOB);
    t.release();
    await flush();
    expect(t.pc.setRemoteDescription).toHaveBeenCalledWith({ type: 'offer', sdp: 'their-offer' });
    const sent = signals(t.socket).map((s) => s.data);
    expect(sent).toContainEqual({ description: { type: 'answer', sdp: 'answer-2' } });
    expect(t.pc.signalingState).toBe('stable');
  });

  it('crossed offers between two sessions → exactly one connection forms', async () => {
    // Wire two sessions together through their fake sockets.
    const a = await joined();
    const b = setup();
    b.session.start();
    b.socket.fireConnect();
    b.socket.lastAck()({
      ok: true,
      self: { id: 'zzz-b' },
      peers: [{ id: 'mmm-self', name: 'Me' }],
    });
    a.socket.serverEmit('peer:joined', { id: 'zzz-b', name: 'B' });
    await flush();
    const pcA = lastPc();
    // B gets a pc via an early candidate from A, so both have pcs and negotiate at once
    b.socket.serverEmit('signal', { from: 'mmm-self', data: { candidate: null } });
    await flush();
    const pcB = lastPc();
    expect(pcB).not.toBe(pcA);

    const relRelayA = pcA.holdSetLocalDescription();
    const relRelayB = pcB.holdSetLocalDescription();
    pcA.fire('negotiationneeded');
    pcB.fire('negotiationneeded');
    relRelayA();
    relRelayB();
    await flush();
    // relay everything until quiet
    let ai = 0;
    let bi = 0;
    for (let round = 0; round < 10; round++) {
      const sa = signals(a.socket).slice(ai);
      const sb = signals(b.socket).slice(bi);
      ai += sa.length;
      bi += sb.length;
      for (const s of sa) b.socket.serverEmit('signal', { from: 'mmm-self', data: s.data });
      for (const s of sb) a.socket.serverEmit('signal', { from: 'zzz-b', data: s.data });
      await flush();
    }
    expect(pcA.signalingState).toBe('stable');
    expect(pcB.signalingState).toBe('stable');
    // A (polite) accepted B's offer; B (impolite) ignored A's offer
    expect(pcA.setRemoteDescription).toHaveBeenCalledWith({ type: 'offer', sdp: 'offer-1' });
    expect(pcB.setRemoteDescription.mock.calls.map((c) => c[0].type)).toEqual(['answer']);
    expect(pcs()).toHaveLength(2);
  });
});

describe('connection lifecycle', () => {
  async function inCall() {
    const t = await joined();
    t.socket.serverEmit('peer:joined', BOB);
    await flush();
    return { ...t, pc: lastPc() };
  }

  it('connectionState connected → connected; ontrack → remoteStream', async () => {
    const t = await inCall();
    const remote = { id: 'remote' } as unknown as MediaStream;
    t.pc.fire('track', { streams: [remote] });
    expect(t.streams).toEqual([remote]);
    t.pc.setConnectionState('connected');
    expect(t.session.state).toEqual({ kind: 'connected', peer: BOB });
  });

  it('peer:left → pc closed, remoteStream(null), waiting {lastLeft}', async () => {
    const t = await inCall();
    t.pc.setConnectionState('connected');
    t.socket.serverEmit('peer:left', { id: 'someone-else' });
    expect(t.session.state.kind).toBe('connected');
    t.socket.serverEmit('peer:left', { id: BOB.id });
    expect(t.pc.close).toHaveBeenCalled();
    expect(t.streams.at(-1)).toBeNull();
    expect(t.session.state).toEqual({ kind: 'waiting', lastLeft: 'Bob' });
    // late pc events from the closed pc are ignored
    t.pc.setConnectionState('connected');
    expect(t.session.state).toEqual({ kind: 'waiting', lastLeft: 'Bob' });
  });

  it('peer:media for the current peer → remoteMedia', async () => {
    const t = await inCall();
    t.socket.serverEmit('peer:media', { id: 'other', audio: false, video: false });
    t.socket.serverEmit('peer:media', { id: BOB.id, audio: false, video: true });
    expect(t.media).toEqual([{ audio: false, video: true }]);
  });

  it('setMediaState emits media:state and re-sends it to a new peer', async () => {
    const t = await joined();
    t.session.setMediaState({ audio: false, video: true });
    expect(t.socket.emitted('media:state')).toEqual([[{ audio: false, video: true }]]);
    t.socket.serverEmit('peer:joined', BOB);
    expect(t.socket.emitted('media:state')).toHaveLength(2);
  });

  it('socket disconnect mid-call → reconnecting; reconnect re-joins with the same sessionId', async () => {
    const t = await inCall();
    t.pc.setConnectionState('connected');
    t.socket.fireDisconnect();
    expect(t.session.state).toEqual({ kind: 'reconnecting', peer: BOB });
    expect(t.pc.close).not.toHaveBeenCalled();
    t.socket.fireConnect();
    const joins = t.socket.emitted('room:join');
    expect(joins).toHaveLength(2);
    expect((joins[1]?.[0] as { sessionId: string }).sessionId).toBe('session-id-123456');
    // new self id; peer still there → old pc closed, wait for their fresh offer
    t.socket.lastAck()({ ok: true, self: { id: 'nnn-self2' }, peers: [BOB] });
    expect(t.pc.close).toHaveBeenCalled();
    expect(t.session.state).toEqual({ kind: 'connecting-peer', peer: BOB });
    t.socket.serverEmit('signal', {
      from: BOB.id,
      data: { description: { type: 'offer', sdp: 'o' } },
    });
    await flush();
    expect(pcs()).toHaveLength(2);
  });

  it('debugDropSocket → disconnect + connect; re-joins on reconnect', async () => {
    const t = await inCall();
    t.session.debugDropSocket();
    expect(t.socket.disconnectCalls).toBe(1);
    expect(t.socket.connectCalls).toBe(2);
    expect(t.session.state).toEqual({ kind: 'reconnecting', peer: BOB });
    t.socket.fireConnect();
    expect(t.socket.emitted('room:join')).toHaveLength(2);
    t.session.hangUp();
    t.session.debugDropSocket(); // no-op once ended
    expect(t.socket.connectCalls).toBe(2);
  });

  it('reconnect ack with no peers → waiting {lastLeft}', async () => {
    const t = await inCall();
    t.socket.fireDisconnect();
    t.socket.fireConnect();
    t.socket.lastAck()({ ok: true, self: { id: 'nnn-self2' }, peers: [] });
    expect(t.session.state).toEqual({ kind: 'waiting', lastLeft: 'Bob' });
  });

  it('ice disconnected → reconnecting; back to connected', async () => {
    const t = await inCall();
    t.pc.setConnectionState('connected');
    t.pc.setIceConnectionState('disconnected');
    expect(t.session.state).toEqual({ kind: 'reconnecting', peer: BOB });
    t.pc.setIceConnectionState('connected');
    t.pc.setConnectionState('connected');
    expect(t.session.state).toEqual({ kind: 'connected', peer: BOB });
  });

  it('ice failed → restartIce once; not connected after 15000 ms → peer-connection-failed', async () => {
    const t = await inCall();
    t.pc.setIceConnectionState('failed');
    t.pc.setIceConnectionState('failed');
    expect(t.pc.restartIce).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(14999);
    expect(t.session.state.kind).toBe('connecting-peer');
    vi.advanceTimersByTime(1);
    expect(t.session.state).toEqual({ kind: 'error', error: 'peer-connection-failed' });
    expect(t.pc.close).toHaveBeenCalled();
    expect(t.socket.emitted('room:leave')).toHaveLength(1);
    expect(t.socket.connected).toBe(false);
  });

  it('each ICE failure episode gets its own restartIce', async () => {
    const t = await inCall();
    t.pc.setIceConnectionState('failed');
    expect(t.pc.restartIce).toHaveBeenCalledTimes(1);
    t.pc.setIceConnectionState('connected');
    t.pc.setConnectionState('connected');
    t.pc.setIceConnectionState('failed');
    expect(t.pc.restartIce).toHaveBeenCalledTimes(2);
  });

  it('ice failed then recovered within 15000 ms → stays connected', async () => {
    const t = await inCall();
    t.pc.setIceConnectionState('failed');
    t.pc.setConnectionState('connected');
    vi.advanceTimersByTime(20000);
    expect(t.session.state).toEqual({ kind: 'connected', peer: BOB });
  });
});

describe('hangUp', () => {
  it('leaves, closes, disconnects, ends; later events ignored; idempotent', async () => {
    const t = await joined();
    t.socket.serverEmit('peer:joined', BOB);
    await flush();
    const pc = lastPc();
    t.session.hangUp();
    expect(t.socket.emitted('room:leave')).toHaveLength(1);
    expect(pc.close).toHaveBeenCalled();
    expect(t.socket.disconnectCalls).toBe(1);
    expect(t.session.state).toEqual({ kind: 'ended' });
    const n = t.states.length;

    t.socket.serverEmit('peer:joined', { id: 'yyy', name: 'X' });
    t.socket.fireConnect();
    pc.setConnectionState('connected');
    await flush();
    expect(pcs()).toHaveLength(1);
    expect(t.session.state).toEqual({ kind: 'ended' });

    t.session.hangUp();
    expect(t.socket.emitted('room:leave')).toHaveLength(1);
    expect(t.socket.disconnectCalls).toBe(1);
    expect(t.states.length).toBe(n);
  });

  it('pending async work after hangUp is inert (no pc, no timers fire)', async () => {
    let resolveIce!: (v: RTCIceServer[]) => void;
    const t = await joined([], {
      fetchIceServers: () => new Promise<RTCIceServer[]>((r) => (resolveIce = r)),
    });
    t.socket.serverEmit('peer:joined', BOB);
    await flush(); // ice fetch in flight
    t.session.hangUp();
    resolveIce(ICE);
    await flush();
    vi.advanceTimersByTime(120000);
    expect(pcs()).toHaveLength(0);
    expect(t.session.state).toEqual({ kind: 'ended' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('hangUp aborts an in-flight default ICE fetch and clears its timer', async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise((_res, rej) =>
        signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))),
      );
    });
    const t = await joined([], { fetchIceServers: undefined });
    t.socket.serverEmit('peer:joined', BOB);
    await flush();
    expect(signal?.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(1);
    t.session.hangUp();
    await flush();
    expect(signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(pcs()).toHaveLength(0);
  });

  it('hangUp while connecting clears the connect timers', () => {
    const t = setup();
    t.session.start();
    t.session.hangUp();
    expect(vi.getTimerCount()).toBe(0);
    t.socket.fireConnect();
    expect(t.socket.emitted('room:join')).toHaveLength(0);
  });
});

describe('resume flag', () => {
  const joinReq = (socket: FakeSocket, i: number) =>
    socket.emitted('room:join')[i]?.[0] as { resume?: boolean };

  it('first join → resume: false; join after a socket drop + reconnect → resume: true', async () => {
    const t = await joined([BOB]);
    expect(joinReq(t.socket, 0).resume).toBe(false);
    t.socket.fireDisconnect();
    t.socket.fireConnect();
    expect(joinReq(t.socket, 1).resume).toBe(true);
    t.socket.lastAck()({ ok: true, self: { id: 'nnn-self2' }, peers: [BOB] });
    t.socket.fireDisconnect();
    t.socket.fireConnect();
    expect(joinReq(t.socket, 2).resume).toBe(true);
  });

  it('reconnect before the first ack still sends resume: false', () => {
    const t = setup();
    t.session.start();
    t.socket.fireConnect();
    t.socket.fireDisconnect();
    t.socket.fireConnect();
    expect(joinReq(t.socket, 1).resume).toBe(false);
  });

  it('retry after server-unreachable without ever joining → resume: false', () => {
    const t = setup();
    t.session.start();
    vi.advanceTimersByTime(90000);
    expect(t.session.state).toEqual({ kind: 'error', error: 'server-unreachable' });
    t.session.retry();
    t.socket.fireConnect();
    expect(joinReq(t.socket, 0).resume).toBe(false);
  });
});

describe('push subscription', () => {
  const SUB: PushSubscriptionData = {
    endpoint: 'https://push.example/abc',
    keys: { p256dh: 'p', auth: 'a' },
  };

  it('set before join → emitted right after the join ack, not before', () => {
    const t = setup();
    t.session.setPushSubscription(SUB);
    t.session.start();
    t.socket.fireConnect();
    expect(t.socket.emitted('push:subscribe')).toHaveLength(0);
    t.socket.lastAck()({ ok: true, self: { id: 'mmm-self' }, peers: [] });
    expect(t.socket.emitted('push:subscribe')).toEqual([[SUB]]);
  });

  it('set while in room → emitted immediately', async () => {
    const t = await joined();
    t.session.setPushSubscription(SUB);
    expect(t.socket.emitted('push:subscribe')).toEqual([[SUB]]);
  });

  it('re-emitted after every reconnect ack', async () => {
    const t = await joined();
    t.session.setPushSubscription(SUB);
    t.socket.fireDisconnect();
    t.session.setPushSubscription(SUB); // not in room: stored only
    expect(t.socket.emitted('push:subscribe')).toHaveLength(1);
    t.socket.fireConnect();
    expect(t.socket.emitted('push:subscribe')).toHaveLength(1);
    t.socket.lastAck()({ ok: true, self: { id: 'nnn-self2' }, peers: [] });
    expect(t.socket.emitted('push:subscribe')).toEqual([[SUB], [SUB]]);
  });

  it('null → stored only, nothing emitted (now or after a later ack)', async () => {
    const t = await joined();
    t.session.setPushSubscription(SUB);
    t.session.setPushSubscription(null);
    expect(t.socket.emitted('push:subscribe')).toHaveLength(1);
    t.socket.fireDisconnect();
    t.socket.fireConnect();
    t.socket.lastAck()({ ok: true, self: { id: 'nnn-self2' }, peers: [] });
    expect(t.socket.emitted('push:subscribe')).toHaveLength(1);
  });

  it('not emitted after a failed ack or once ended', async () => {
    const t = setup();
    t.session.setPushSubscription(SUB);
    t.session.start();
    t.socket.fireConnect();
    t.socket.lastAck()({ ok: false, error: 'room-full' });
    expect(t.socket.emitted('push:subscribe')).toHaveLength(0);
    const u = await joined();
    u.session.hangUp();
    u.session.setPushSubscription(SUB);
    expect(u.socket.emitted('push:subscribe')).toHaveLength(0);
  });
});

describe('replaceLocalStream', () => {
  async function withPc() {
    const t = await joined();
    t.socket.serverEmit('peer:joined', BOB);
    await flush();
    return { ...t, pc: lastPc() };
  }

  it('replaceTrack on the audio and video senders, no renegotiation, no rejoin', async () => {
    const t = await withPc();
    const [audio, video] = t.pc.senders;
    const next = fakeStream(2, 'next');
    const [na, nv] = next.getTracks();
    const offersBefore = t.pc.setLocalDescription.mock.calls.length;
    await t.session.replaceLocalStream(next);
    expect(audio?.replaceTrack).toHaveBeenCalledWith(na);
    expect(video?.replaceTrack).toHaveBeenCalledWith(nv);
    expect(t.pc.addTrack).toHaveBeenCalledTimes(2);
    expect(t.pc.setLocalDescription.mock.calls.length).toBe(offersBefore);
    expect(t.socket.emitted('room:join')).toHaveLength(1);
    expect(pcs()).toHaveLength(1);
  });

  it('a missing kind (audio-only stream) → replaceTrack(null) on that sender, sender kept', async () => {
    const t = await withPc();
    const [audio, video] = t.pc.senders;
    const next = fakeStream(1, 'next'); // audio only
    await t.session.replaceLocalStream(next);
    expect(audio?.replaceTrack).toHaveBeenCalledWith(next.getTracks()[0]);
    expect(video?.replaceTrack).toHaveBeenCalledWith(null);
    // a later full stream restores video on the same sender
    const full = fakeStream(2, 'full');
    await t.session.replaceLocalStream(full);
    expect(video?.replaceTrack).toHaveBeenLastCalledWith(full.getTracks()[1]);
  });

  it('a later new peer connection uses the new stream', async () => {
    const t = await withPc();
    const next = fakeStream(2, 'next');
    await t.session.replaceLocalStream(next);
    t.socket.serverEmit('peer:left', { id: BOB.id });
    t.socket.serverEmit('peer:joined', AL);
    await flush();
    const pc2 = lastPc();
    expect(pc2).not.toBe(t.pc);
    expect(pc2.addTrack).toHaveBeenCalledTimes(2);
    for (const tr of next.getTracks()) expect(pc2.addTrack).toHaveBeenCalledWith(tr, next);
  });

  it('with no peer connection yet → only stored for the next one', async () => {
    const t = await joined();
    const next = fakeStream(2, 'next');
    await t.session.replaceLocalStream(next);
    t.socket.serverEmit('peer:joined', BOB);
    await flush();
    for (const tr of next.getTracks()) expect(lastPc().addTrack).toHaveBeenCalledWith(tr, next);
  });
});
