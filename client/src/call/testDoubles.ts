import { vi } from 'vitest';
import type { Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@clearconnect/shared';

type Handler = (...args: unknown[]) => void;

/** Minimal stand-in for a socket.io-client Socket. */
export class FakeSocket {
  connected = false;
  connectCalls = 0;
  disconnectCalls = 0;
  readonly emits: { event: string; args: unknown[] }[] = [];
  private handlers = new Map<string, Set<Handler>>();

  on(event: string, fn: Handler): this {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(fn);
    return this;
  }
  off(event?: string, fn?: Handler): this {
    if (!event) this.handlers.clear();
    else if (!fn) this.handlers.delete(event);
    else this.handlers.get(event)?.delete(fn);
    return this;
  }
  removeAllListeners(): this {
    this.handlers.clear();
    return this;
  }
  emit(event: string, ...args: unknown[]): this {
    this.emits.push({ event, args });
    return this;
  }
  connect(): this {
    this.connectCalls++;
    return this;
  }
  /** Like socket.io: a client-side disconnect fires 'disconnect' synchronously if connected. */
  disconnect(): this {
    this.disconnectCalls++;
    if (this.connected) this.fireDisconnect('io client disconnect');
    return this;
  }

  // ---- test helpers ----
  serverEmit(event: string, payload?: unknown): void {
    this.fire(event, payload);
  }
  fireConnect(): void {
    this.connected = true;
    this.fire('connect');
  }
  fireDisconnect(reason = 'transport close'): void {
    this.connected = false;
    this.fire('disconnect', reason);
  }
  emitted(event: string): unknown[][] {
    return this.emits.filter((e) => e.event === event).map((e) => e.args);
  }
  /** The ack callback of the latest emit of `event`. */
  lastAck(event = 'room:join'): (a: unknown) => void {
    const args = this.emitted(event).at(-1);
    const ack = args?.at(-1);
    if (typeof ack !== 'function') throw new Error(`no ack for ${event}`);
    return ack as (a: unknown) => void;
  }
  asSocket(): Socket<ServerToClientEvents, ClientToServerEvents> {
    return this as unknown as Socket<ServerToClientEvents, ClientToServerEvents>;
  }
  private fire(event: string, ...args: unknown[]): void {
    for (const fn of [...(this.handlers.get(event) ?? [])]) fn(...args);
  }
}

type Desc = { type: RTCSdpType; sdp?: string };

/** RTCRtpSender stand-in: replaceTrack swaps `track` in place (no renegotiation). */
export class FakeSender {
  constructor(
    public track: MediaStreamTrack | null,
    readonly streams: MediaStream[],
  ) {}
  replaceTrack = vi.fn((t: MediaStreamTrack | null): Promise<void> => {
    this.track = t;
    return Promise.resolve();
  });
}

/**
 * Minimal RTCPeerConnection: on* handlers, an operations chain (SLD/SRD/addIceCandidate run in
 * order, like the real thing), argument-less setLocalDescription, and implicit rollback.
 */
export class FakePeerConnection {
  static instances: FakePeerConnection[] = [];
  static reset(): void {
    FakePeerConnection.instances = [];
  }

  connectionState: RTCPeerConnectionState = 'new';
  iceConnectionState: RTCIceConnectionState = 'new';
  signalingState: RTCSignalingState = 'stable';
  localDescription: Desc | null = null;
  remoteDescription: Desc | null = null;

  onnegotiationneeded: ((ev: Event) => void) | null = null;
  onicecandidate: ((ev: { candidate: RTCIceCandidate | null }) => void) | null = null;
  ontrack: ((ev: { streams: MediaStream[] }) => void) | null = null;
  onconnectionstatechange: ((ev: Event) => void) | null = null;
  oniceconnectionstatechange: ((ev: Event) => void) | null = null;

  private ops: Promise<unknown> = Promise.resolve();
  private sldGate: Promise<void> | null = null;
  private seq = 0;

  constructor(readonly config: RTCConfiguration) {
    FakePeerConnection.instances.push(this);
  }

  readonly senders: FakeSender[] = [];
  addTrack = vi.fn((track: MediaStreamTrack, ...streams: MediaStream[]) => {
    const sender = new FakeSender(track, streams);
    this.senders.push(sender);
    return sender;
  });
  getSenders = vi.fn(() => [...this.senders]);
  restartIce = vi.fn();
  close = vi.fn(() => {
    this.signalingState = 'closed';
    this.connectionState = 'closed';
  });

  setLocalDescription = vi.fn((): Promise<void> => {
    const gate = this.sldGate;
    this.sldGate = null;
    return this.chain(async () => {
      if (gate) await gate;
      if (this.signalingState === 'have-remote-offer') {
        this.localDescription = { type: 'answer', sdp: `answer-${++this.seq}` };
        this.signalingState = 'stable';
      } else if (this.signalingState === 'stable' || this.signalingState === 'have-local-offer') {
        this.localDescription = { type: 'offer', sdp: `offer-${++this.seq}` };
        this.signalingState = 'have-local-offer';
      } else {
        throw new DOMException('bad state', 'InvalidStateError');
      }
    });
  });

  setRemoteDescription = vi.fn((d: Desc): Promise<void> =>
    this.chain(async () => {
      if (d.type === 'offer') {
        // stable, or have-local-offer → implicit rollback
        this.signalingState = 'have-remote-offer';
      } else if (d.type === 'answer') {
        if (this.signalingState !== 'have-local-offer')
          throw new DOMException('bad state', 'InvalidStateError');
        this.signalingState = 'stable';
      }
      this.remoteDescription = { ...d };
    }),
  );

  addIceCandidate = vi.fn((c?: RTCIceCandidateInit | null): Promise<void> => {
    void c;
    return this.chain(async () => {
      if (!this.remoteDescription) throw new DOMException('no remote desc', 'InvalidStateError');
    });
  });

  // ---- test helpers ----
  /** The next setLocalDescription() blocks (and blocks the op chain) until release() is called. */
  holdSetLocalDescription(): () => void {
    let release!: () => void;
    this.sldGate = new Promise<void>((r) => (release = r));
    return release;
  }
  fire(event: string, init: object = {}): void {
    const h = (this as unknown as Record<string, unknown>)[`on${event}`];
    if (typeof h === 'function') h.call(this, init);
  }
  setConnectionState(s: RTCPeerConnectionState): void {
    this.connectionState = s;
    this.fire('connectionstatechange');
  }
  setIceConnectionState(s: RTCIceConnectionState): void {
    this.iceConnectionState = s;
    this.fire('iceconnectionstatechange');
  }
  asPc(): RTCPeerConnection {
    return this as unknown as RTCPeerConnection;
  }
  private chain<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.ops.then(fn);
    this.ops = p.catch(() => undefined);
    return p;
  }
}

export function fakeStream(trackCount = 2, id = 'local'): MediaStream {
  const tracks = Array.from({ length: trackCount }, (_, i) => ({
    id: `${id === 'local' ? '' : `${id}-`}t${i}`,
    kind: i ? 'video' : 'audio',
  }));
  return { id, getTracks: () => tracks } as unknown as MediaStream;
}
