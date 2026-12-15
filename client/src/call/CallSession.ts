import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  IceCandidate,
  JoinAck,
  MediaState,
  PeerInfo,
  PushSubscriptionData,
  ServerToClientEvents,
  SignalData,
} from '@clearconnect/shared';
import { SIGNALING_URL } from '../lib/config';
import { Emitter } from './emitter';

export type CallError =
  | 'room-full'
  | 'invalid-room'
  | 'invalid-name'
  | 'server-unreachable'
  | 'peer-connection-failed'
  | 'replaced'; // the same sessionId joined from elsewhere (e.g. a duplicated tab)
export type CallState =
  | { kind: 'idle' }
  | { kind: 'connecting' } // socket connecting
  | { kind: 'waking' } // not connected after 3 s (Render cold start)
  | { kind: 'waiting'; lastLeft?: string } // in room, alone; lastLeft = name of peer who left
  | { kind: 'connecting-peer'; peer: PeerInfo }
  | { kind: 'connected'; peer: PeerInfo }
  | { kind: 'reconnecting'; peer?: PeerInfo }
  | { kind: 'ended' }
  | { kind: 'error'; error: CallError };

type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export interface CallSessionOptions {
  roomId: string;
  name: string;
  sessionId: string;
  localStream: MediaStream;
  signalingUrl?: string; // default SIGNALING_URL
  createSocket?: (url: string) => AppSocket;
  createPeerConnection?: (cfg: RTCConfiguration) => RTCPeerConnection;
  fetchIceServers?: () => Promise<RTCIceServer[]>; // default GET `${url}/api/ice`, STUN fallback on any error
  timeouts?: { wakingMs?: number; unreachableMs?: number; iceFailMs?: number }; // 3000 / 90000 / 15000
}

type Events = {
  state: CallState;
  remoteStream: MediaStream | null;
  remoteMedia: MediaState;
};

const STUN_DEFAULT: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
const ICE_FETCH_TIMEOUT_MS = 5000;

/** One RTCPeerConnection and its perfect-negotiation bookkeeping. Discarded (never reused) on close. */
interface PeerCtx {
  peer: PeerInfo;
  polite: boolean;
  pc: RTCPeerConnection | null; // null until iceServers resolve
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  pendingCandidates: (IceCandidate | null)[];
  restartedIce: boolean;
  closed: boolean;
  /** Senders from addTrack with the kind they were created for (a sender's track may become null). */
  senders: { kind: string; sender: RTCRtpSender }[];
  /** Incoming signals are handled strictly in arrival order, after the pc exists. */
  chain: Promise<void>;
}

function isIceServerList(x: unknown): x is RTCIceServer[] {
  return (
    Array.isArray(x) &&
    x.length > 0 &&
    x.every(
      (s) =>
        typeof s === 'object' &&
        s !== null &&
        (typeof s.urls === 'string' ||
          (Array.isArray(s.urls) && s.urls.every((u: unknown) => typeof u === 'string'))),
    )
  );
}

async function defaultFetchIceServers(url: string, cancel: AbortSignal): Promise<RTCIceServer[]> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ICE_FETCH_TIMEOUT_MS);
  const onCancel = () => {
    clearTimeout(timer);
    ctl.abort();
  };
  if (cancel.aborted) onCancel();
  else cancel.addEventListener('abort', onCancel, { once: true });
  try {
    const res = await fetch(`${url}/api/ice`, { signal: ctl.signal });
    if (!res.ok) throw new Error(`ice ${res.status}`);
    const body: unknown = await res.json();
    const list = (body as { iceServers?: unknown } | null)?.iceServers;
    if (!isIceServerList(list)) throw new Error('bad ice body');
    return list;
  } finally {
    clearTimeout(timer);
    cancel.removeEventListener('abort', onCancel);
  }
}

function sameState(a: CallState, b: CallState): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Framework-free owner of the Socket.IO connection and the RTCPeerConnection.
 *
 * Peer identity rule: there is at most one current peer. `peer:joined` always replaces it (closing
 * any old pc). A `signal` from a different id while a pc exists is ignored; a `signal` when no pc
 * exists creates one for its sender (the joiner side, and after our own reconnect).
 */
export class CallSession {
  private readonly opts: CallSessionOptions;
  private readonly url: string;
  private readonly emitter = new Emitter<Events>();
  private readonly timeouts: { wakingMs: number; unreachableMs: number; iceFailMs: number };
  private _state: CallState = { kind: 'idle' };
  private socket: AppSocket | null = null;
  private selfId = '';
  private joined = false; // joined the room at least once (so a disconnect means 'reconnecting')
  private inRoom = false; // join acked on the current socket connection
  private readonly cancelFetch = new AbortController(); // aborted on teardown
  private peer: PeerInfo | null = null;
  private ctx: PeerCtx | null = null;
  private iceServers: Promise<RTCIceServer[]> | null = null;
  private media: MediaState | null = null;
  private localStream: MediaStream; // stream for new pcs; replaceLocalStream swaps it
  private pushSub: PushSubscriptionData | null = null;
  private wakingTimer: ReturnType<typeof setTimeout> | undefined;
  private unreachableTimer: ReturnType<typeof setTimeout> | undefined;
  private iceFailTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(opts: CallSessionOptions) {
    this.opts = opts;
    this.localStream = opts.localStream;
    this.url = opts.signalingUrl ?? SIGNALING_URL;
    this.timeouts = {
      wakingMs: opts.timeouts?.wakingMs ?? 3000,
      unreachableMs: opts.timeouts?.unreachableMs ?? 90000, // Render cold start can take ~1 min
      iceFailMs: opts.timeouts?.iceFailMs ?? 15000,
    };
  }

  get state(): CallState {
    return this._state;
  }

  on<K extends keyof Events>(event: K, cb: (v: Events[K]) => void): () => void {
    return this.emitter.on(event, cb);
  }

  /** Ended or a terminal error: every socket/pc event is ignored. */
  private get inert(): boolean {
    const s = this._state;
    return s.kind === 'ended' || (s.kind === 'error' && s.error !== 'server-unreachable');
  }

  start(): void {
    if (this._state.kind !== 'idle') return;
    const make =
      this.opts.createSocket ??
      ((url: string) =>
        io(url, {
          autoConnect: false,
          transports: ['websocket', 'polling'],
          tryAllTransports: true, // fall back to polling when WebSocket is blocked
        }) as AppSocket);
    const socket = make(this.url);
    this.socket = socket;
    socket.on('connect', () => this.onConnect());
    socket.on('disconnect', (reason) => this.onDisconnect(reason));
    socket.on('peer:joined', (p) => this.onPeerJoined(p));
    socket.on('peer:left', (p) => this.onPeerLeft(p.id));
    socket.on('signal', (m) => this.onSignal(m.from, m.data));
    socket.on('session:replaced', () => this.onReplaced());
    socket.on('peer:media', (m) => {
      if (this.inert || m.id !== this.peer?.id) return;
      this.emitter.emit('remoteMedia', { audio: m.audio, video: m.video });
    });
    this.beginConnect();
  }

  retry(): void {
    const s = this._state;
    if (s.kind !== 'error' || s.error !== 'server-unreachable') return;
    this.beginConnect();
  }

  setMediaState(m: MediaState): void {
    if (this.inert) return;
    this.media = { audio: m.audio, video: m.video };
    this.sendMedia();
  }

  /**
   * Remember the Web Push subscription and relay it to the server now (if in the room) and after
   * every successful join ack, since the server drops it whenever this socket goes away.
   * null clears the stored value; nothing is emitted (the protocol has no unsubscribe).
   */
  setPushSubscription(sub: PushSubscriptionData | null): void {
    if (this.inert) return;
    this.pushSub = sub;
    this.sendPush();
  }

  /**
   * Swap the local tracks in place on the current pc's senders (matched by kind; a kind missing
   * from `stream` gets replaceTrack(null), keeping the sender) and use `stream` for later pcs.
   * No renegotiation, no rejoin. Kinds with no existing sender are not added. Old tracks are not
   * stopped: the caller owns them.
   */
  async replaceLocalStream(stream: MediaStream): Promise<void> {
    if (this.inert) return;
    this.localStream = stream;
    const ctx = this.ctx;
    if (!ctx || !ctx.pc) return; // a pc still being created reads this.localStream
    const tracks = stream.getTracks();
    await Promise.all(
      ctx.senders.map(({ kind, sender }) =>
        sender.replaceTrack(tracks.find((t) => t.kind === kind) ?? null),
      ),
    );
  }

  hangUp(): void {
    if (this._state.kind === 'ended') return;
    this.teardown();
    this.setState({ kind: 'ended' });
  }

  /** Test hook (dev only via window.__ccDebug): simulate a network drop; reconnect re-joins. */
  debugDropSocket(): void {
    if (this.inert || this._state.kind === 'error' || !this.socket) return;
    this.socket.disconnect();
    this.socket.connect();
  }

  /**
   * Test hook (dev only via window.__ccDebug): open a second, signaling-only socket with the same
   * sessionId and join the same room while this one stays connected, like a duplicated tab. The
   * server evicts this session's socket. The duplicate never negotiates media; it closes itself
   * when it is replaced in turn (or its join is refused). Resolves with whether it joined.
   */
  debugOpenDuplicateSession(): Promise<boolean> {
    const dup = io(this.url, { forceNew: true }) as AppSocket;
    const close = () => {
      dup.off();
      dup.disconnect();
    };
    dup.on('session:replaced', close);
    const { roomId, name, sessionId } = this.opts;
    return new Promise((resolve) => {
      dup.on('connect', () => {
        dup.emit('room:join', { roomId, name, sessionId }, (ack: JoinAck) => {
          if (!ack.ok) close();
          resolve(ack.ok);
        });
      });
    });
  }

  // ---------------------------------------------------------------- socket

  private beginConnect(): void {
    this.setState({ kind: 'connecting' });
    this.clearConnectTimers();
    this.wakingTimer = setTimeout(() => {
      if (this._state.kind === 'connecting') this.setState({ kind: 'waking' });
    }, this.timeouts.wakingMs);
    this.unreachableTimer = setTimeout(() => {
      this.clearConnectTimers();
      this.setState({ kind: 'error', error: 'server-unreachable' });
      this.socket?.disconnect(); // stops Socket.IO's reconnection loop; retry() restarts it
    }, this.timeouts.unreachableMs);
    this.socket?.connect();
  }

  private onConnect(): void {
    if (this.inert || !this.socket) return;
    this.inRoom = false;
    const socket = this.socket;
    const { roomId, name, sessionId } = this.opts;
    const req = { roomId, name, sessionId, resume: this.joined };
    socket.emit('room:join', req, (ack: JoinAck) => {
      if (this.inert || this.socket !== socket || this._state.kind === 'error') return;
      this.onJoinAck(ack);
    });
  }

  private onJoinAck(ack: JoinAck): void {
    this.clearConnectTimers();
    if (!ack.ok) {
      // 'invalid-session' has no CallError of its own (the app generates sessionIds); see report.
      this.fail(ack.error === 'invalid-session' ? 'invalid-room' : ack.error);
      return;
    }
    this.selfId = ack.self.id;
    this.joined = true;
    this.inRoom = true;
    const previous = this.peer;
    // Our socket id changed, so the other side drops its pc and re-offers: drop ours too.
    this.closePeer();
    const peer = ack.peers[0];
    if (peer) {
      this.peer = { id: peer.id, name: peer.name };
      this.setState({ kind: 'connecting-peer', peer: this.peer });
    } else {
      this.peer = null;
      this.setState(previous ? { kind: 'waiting', lastLeft: previous.name } : { kind: 'waiting' });
    }
    this.sendMedia();
    this.sendPush();
  }

  private onDisconnect(reason: string): void {
    this.inRoom = false;
    if (this.inert || this._state.kind === 'error') return;
    if (reason === 'io server disconnect') {
      // The server only disconnects a joined socket when its sessionId rejoined elsewhere.
      // Reconnecting would evict the other tab, which would evict us, forever: stop here.
      if (this.joined) {
        this.fail('replaced');
        return;
      }
      // Socket.IO does not auto-reconnect after a server-side disconnect; do it ourselves.
      this.socket?.connect();
    }
    if (!this.joined) return;
    this.setState(this.peer ? { kind: 'reconnecting', peer: this.peer } : { kind: 'reconnecting' });
  }

  private onReplaced(): void {
    if (this.inert) return;
    this.inRoom = false; // the server already removed us: no room:leave
    this.fail('replaced');
  }

  private onPeerJoined(p: PeerInfo): void {
    if (this.inert) return;
    this.closePeer();
    this.peer = { id: p.id, name: p.name };
    this.setState({ kind: 'connecting-peer', peer: this.peer });
    this.createPeer(this.peer);
    this.sendMedia();
  }

  private onPeerLeft(id: string): void {
    if (this.inert || !this.peer || id !== this.peer.id) return;
    const lastLeft = this.peer.name;
    this.closePeer();
    this.peer = null;
    this.setState({ kind: 'waiting', lastLeft });
  }

  private onSignal(from: string, data: SignalData): void {
    if (this.inert || !this.inRoom) return; // nothing is valid before our join ack
    let ctx = this.ctx;
    if (ctx) {
      if (ctx.peer.id !== from) return; // stale/unknown sender while we have a pc: ignore
    } else {
      const peer = this.peer?.id === from ? this.peer : { id: from, name: '' };
      this.peer = peer;
      if (this._state.kind !== 'reconnecting') this.setState({ kind: 'connecting-peer', peer });
      ctx = this.createPeer(peer);
    }
    const c = ctx;
    c.chain = c.chain
      .then(() => this.handleSignal(c, data))
      .catch((err: unknown) => {
        if (this.isCurrent(c)) console.error('signal handling failed', err);
      });
  }

  private emitSignal(ctx: PeerCtx, data: SignalData): void {
    if (!this.isCurrent(ctx)) return;
    this.socket?.emit('signal', { to: ctx.peer.id, data });
  }

  private sendMedia(): void {
    if (this.media && this.inRoom && this.socket?.connected) {
      this.socket.emit('media:state', this.media);
    }
  }

  private sendPush(): void {
    if (this.pushSub && this.inRoom && this.socket?.connected) {
      this.socket.emit('push:subscribe', this.pushSub);
    }
  }

  // ---------------------------------------------------------------- peer connection

  private getIceServers(): Promise<RTCIceServer[]> {
    if (!this.iceServers) {
      const fetchFn =
        this.opts.fetchIceServers ??
        (() => defaultFetchIceServers(this.url, this.cancelFetch.signal));
      const p = Promise.resolve()
        .then(fetchFn)
        .then((list) => (isIceServerList(list) ? list : STUN_DEFAULT))
        .catch(() => {
          if (this.iceServers === p) this.iceServers = null; // try again for the next pc
          return STUN_DEFAULT;
        });
      this.iceServers = p;
    }
    return this.iceServers;
  }

  private isCurrent(ctx: PeerCtx): boolean {
    return !ctx.closed && this.ctx === ctx && !this.inert;
  }

  private createPeer(peer: PeerInfo): PeerCtx {
    const ctx: PeerCtx = {
      peer,
      polite: this.selfId < peer.id,
      pc: null,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingCandidates: [],
      restartedIce: false,
      closed: false,
      senders: [],
      chain: Promise.resolve(),
    };
    this.ctx = ctx;
    ctx.chain = this.getIceServers().then((iceServers) => {
      if (!this.isCurrent(ctx)) return;
      const make = this.opts.createPeerConnection ?? ((cfg) => new RTCPeerConnection(cfg));
      const pc = make({ iceServers });
      ctx.pc = pc;
      this.wirePeer(ctx, pc);
      const stream = this.localStream;
      for (const track of stream.getTracks()) {
        ctx.senders.push({ kind: track.kind, sender: pc.addTrack(track, stream) });
      }
    });
    ctx.chain.catch((err: unknown) => {
      if (!this.isCurrent(ctx)) return;
      console.error('could not create peer connection', err);
      this.fail('peer-connection-failed');
    });
    return ctx;
  }

  private wirePeer(ctx: PeerCtx, pc: RTCPeerConnection): void {
    pc.onnegotiationneeded = async () => {
      if (!this.isCurrent(ctx)) return;
      try {
        ctx.makingOffer = true;
        await pc.setLocalDescription();
        const d = pc.localDescription;
        if (d) this.emitSignal(ctx, { description: { type: d.type, sdp: d.sdp } });
      } catch (err) {
        if (this.isCurrent(ctx)) console.error('negotiation failed', err);
      } finally {
        ctx.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate: c }) => {
      this.emitSignal(ctx, {
        candidate: c
          ? {
              candidate: c.candidate,
              sdpMid: c.sdpMid,
              sdpMLineIndex: c.sdpMLineIndex,
              usernameFragment: c.usernameFragment,
            }
          : null,
      });
    };
    pc.ontrack = ({ streams }) => {
      if (!this.isCurrent(ctx)) return;
      const s = streams[0];
      if (s) this.emitter.emit('remoteStream', s);
    };
    pc.onconnectionstatechange = () => {
      if (!this.isCurrent(ctx)) return;
      if (pc.connectionState === 'connected') this.markConnected(ctx);
      else if (pc.connectionState === 'failed') this.onIceFailed(ctx, pc);
    };
    pc.oniceconnectionstatechange = () => {
      if (!this.isCurrent(ctx)) return;
      const s = pc.iceConnectionState;
      if (s === 'disconnected') {
        this.setState({ kind: 'reconnecting', peer: ctx.peer });
      } else if (s === 'failed') {
        this.onIceFailed(ctx, pc);
      } else if ((s === 'connected' || s === 'completed') && pc.connectionState === 'connected') {
        this.markConnected(ctx);
      }
    };
  }

  private markConnected(ctx: PeerCtx): void {
    ctx.restartedIce = false; // a later failure episode gets its own restartIce()
    clearTimeout(this.iceFailTimer);
    this.iceFailTimer = undefined;
    this.setState({ kind: 'connected', peer: ctx.peer });
  }

  private onIceFailed(ctx: PeerCtx, pc: RTCPeerConnection): void {
    if (!ctx.restartedIce) {
      ctx.restartedIce = true;
      pc.restartIce();
    }
    if (this.iceFailTimer === undefined) {
      this.iceFailTimer = setTimeout(() => {
        this.iceFailTimer = undefined;
        if (this.isCurrent(ctx) && pc.connectionState !== 'connected') {
          this.fail('peer-connection-failed');
        }
      }, this.timeouts.iceFailMs);
    }
  }

  /** MDN perfect negotiation, plus buffering of candidates that precede the remote description. */
  private async handleSignal(ctx: PeerCtx, data: SignalData): Promise<void> {
    const pc = ctx.pc;
    if (!pc || !this.isCurrent(ctx)) return;
    if ('description' in data) {
      const description = data.description;
      const readyForOffer =
        !ctx.makingOffer && (pc.signalingState === 'stable' || ctx.isSettingRemoteAnswerPending);
      const offerCollision = description.type === 'offer' && !readyForOffer;
      ctx.ignoreOffer = !ctx.polite && offerCollision;
      if (ctx.ignoreOffer) return;
      ctx.isSettingRemoteAnswerPending = description.type === 'answer';
      await pc.setRemoteDescription(description);
      ctx.isSettingRemoteAnswerPending = false;
      if (!this.isCurrent(ctx)) return;
      if (description.type === 'offer') {
        await pc.setLocalDescription();
        const d = pc.localDescription;
        if (d) this.emitSignal(ctx, { description: { type: d.type, sdp: d.sdp } });
      }
      await this.flushCandidates(ctx, pc);
    } else {
      const candidate = data.candidate;
      if (!pc.remoteDescription && !ctx.ignoreOffer) {
        ctx.pendingCandidates.push(candidate);
        return;
      }
      try {
        await pc.addIceCandidate(candidate);
      } catch (err) {
        if (!ctx.ignoreOffer) throw err;
      }
    }
  }

  private async flushCandidates(ctx: PeerCtx, pc: RTCPeerConnection): Promise<void> {
    const queued = ctx.pendingCandidates.splice(0);
    for (const c of queued) {
      if (!this.isCurrent(ctx)) return;
      try {
        await pc.addIceCandidate(c);
      } catch (err) {
        console.error('buffered candidate rejected', err);
      }
    }
  }

  private closePeer(): void {
    const ctx = this.ctx;
    clearTimeout(this.iceFailTimer);
    this.iceFailTimer = undefined;
    if (!ctx) return;
    ctx.closed = true;
    this.ctx = null;
    const pc = ctx.pc;
    if (pc) {
      pc.onnegotiationneeded = null;
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.close();
    }
    this.emitter.emit('remoteStream', null);
  }

  // ---------------------------------------------------------------- lifecycle

  /** Terminal error (all but server-unreachable): leave, close, disconnect. */
  private fail(error: Exclude<CallError, 'server-unreachable'>): void {
    this.teardown();
    this.setState({ kind: 'error', error });
  }

  private teardown(): void {
    this.clearConnectTimers();
    this.closePeer();
    const socket = this.socket;
    const wasInRoom = this.inRoom;
    // Cleared before disconnect(), which fires 'disconnect' synchronously.
    this.joined = false;
    this.inRoom = false;
    this.cancelFetch.abort();
    if (socket) {
      if (wasInRoom && socket.connected) socket.emit('room:leave');
      socket.off();
      socket.disconnect();
    }
  }

  private clearConnectTimers(): void {
    clearTimeout(this.wakingTimer);
    clearTimeout(this.unreachableTimer);
    this.wakingTimer = undefined;
    this.unreachableTimer = undefined;
  }

  private setState(s: CallState): void {
    if (sameState(this._state, s)) return;
    this._state = s;
    this.emitter.emit('state', s);
  }
}
