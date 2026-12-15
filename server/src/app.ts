import http from 'node:http';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { Server } from 'socket.io';
import {
  parseMediaState,
  parsePushSubscription,
  parseSignalData,
  type ClientToServerEvents,
  type PushSubscriptionData,
  type ServerToClientEvents,
} from '@clearconnect/shared';
import type { Config } from './config';
import { RoomManager } from './rooms';
import { createWebPushSender, isAllowedPushEndpoint, type PushSender } from './push';
import { ParkedWaiters } from './parked';

export function createApp(
  cfg: Config,
  deps: { pushSender?: PushSender; now?: () => number } = {},
): {
  httpServer: http.Server;
  io: Server<ClientToServerEvents, ServerToClientEvents>;
} {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: cfg.allowedOrigins }));
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });
  app.get('/api/ice', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ iceServers: cfg.iceServers });
  });
  app.get('/api/push-key', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(cfg.push ? { enabled: true, publicKey: cfg.push.publicKey } : { enabled: false });
  });

  const httpServer = http.createServer(app);
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: cfg.allowedOrigins },
    maxHttpBufferSize: 65536,
    // A vanished peer (phone died, network gone) is noticed within ~15 s, so "<name> left" shows.
    pingInterval: 10000,
    pingTimeout: 5000,
  });
  const rooms = new RoomManager();

  const pushSender = cfg.push ? (deps.pushSender ?? createWebPushSender(cfg.push)) : null;
  // One subscription per socket (latest wins), only while that socket is in a room. Memory only.
  const subs = new Map<string, PushSubscriptionData>();
  // Last member of a room whose socket dropped while subscribed (phone app backgrounded). Memory only.
  const parked = new ParkedWaiters({ now: deps.now });
  const send = (s: PushSubscriptionData, payload: string, onGone?: () => void) => {
    if (!pushSender) return;
    // Fire-and-forget: never delays the join, and a failing sender never crashes the server.
    void (async () => {
      try {
        const { gone } = await pushSender.send(s, payload);
        if (gone) onGone?.();
      } catch (e) {
        console.warn('push send failed:', (e as Error)?.message ?? e);
      }
    })();
  };
  const joinedPayload = (roomId: string, name: string) =>
    JSON.stringify({ type: 'joined', roomId, name });
  const notifyJoined = (targets: string[], roomId: string, name: string) => {
    if (!pushSender) return;
    const payload = joinedPayload(roomId, name);
    for (const id of targets) {
      const s = subs.get(id);
      if (!s) continue;
      send(s, payload, () => {
        if (subs.get(id) === s) subs.delete(id);
      });
    }
  };

  io.on('connection', (socket) => {
    const leave = (dropped: boolean) => {
      const sessionId = rooms.sessionOf(socket.id);
      const sub = subs.get(socket.id);
      subs.delete(socket.id);
      // Explicit leave / hang-up: this session is not waiting for anyone any more.
      if (!dropped && sessionId !== undefined) parked.clearSession(sessionId);
      const left = rooms.leave(socket.id);
      if (left) {
        socket.to(left.roomId).emit('peer:left', { id: socket.id });
        void socket.leave(left.roomId);
        // Dropped while alone and subscribed: keep them reachable for a while. (An evicted socket
        // was already removed from its room, so `left` is null and it is never parked.)
        if (dropped && sub && sessionId !== undefined && rooms.sizeOf(left.roomId) === 0) {
          parked.park(left.roomId, sessionId, sub);
        }
      }
    };

    socket.on('room:join', (req, ack) => {
      if (typeof ack !== 'function') return;
      const res = rooms.join(socket.id, req);
      if (!res.ok) {
        ack({ ok: false, error: res.error });
        return;
      }
      if (res.leftRoom) {
        subs.delete(socket.id);
        socket.to(res.leftRoom).emit('peer:left', { id: socket.id });
        void socket.leave(res.leftRoom);
      }
      void socket.join(res.roomId);
      if (res.evicted) {
        subs.delete(res.evicted);
        socket.to(res.roomId).emit('peer:left', { id: res.evicted });
        // Terminal for the evicted socket: the client shows "open in another tab" instead of
        // reconnecting (which would evict this socket in turn, forever).
        io.to(res.evicted).emit('session:replaced');
        io.in(res.evicted).disconnectSockets(true);
      }
      socket.to(res.roomId).emit('peer:joined', { id: socket.id, name: res.name });
      ack({ ok: true, self: { id: socket.id }, peers: res.peers });
      notifyJoined(res.notify, res.roomId, res.name);

      const sessionId = rooms.sessionOf(socket.id)!;
      const resume = (req as { resume?: unknown } | null)?.resume === true;
      // Into an empty room: a waiter who dropped (phone backgrounded) may be parked here.
      const parkedSub = res.peers.length === 0 ? parked.claim(res.roomId, sessionId, resume) : null;
      // This session is in a room now: it is not parked anywhere else either.
      parked.clearSession(sessionId);
      if (parkedSub) send(parkedSub, joinedPayload(res.roomId, res.name));
    });

    socket.on('push:subscribe', (raw) => {
      if (!pushSender || rooms.roomOf(socket.id) === undefined) return;
      const s = parsePushSubscription(raw);
      if (!s || !isAllowedPushEndpoint(s.endpoint)) return;
      subs.set(socket.id, s);
    });

    socket.on('room:leave', () => leave(false));
    socket.on('disconnect', () => leave(true));

    socket.on('signal', (msg) => {
      const to = (msg as { to?: unknown } | null)?.to;
      if (typeof to !== 'string' || !rooms.canRelay(socket.id, to)) return;
      const data = parseSignalData((msg as { data?: unknown }).data);
      if (!data) return;
      io.to(to).emit('signal', { from: socket.id, data });
    });

    socket.on('media:state', (s) => {
      const m = parseMediaState(s);
      const roomId = rooms.roomOf(socket.id);
      if (!m || roomId === undefined) return;
      socket.to(roomId).emit('peer:media', { id: socket.id, ...m });
    });
  });

  return { httpServer, io };
}
