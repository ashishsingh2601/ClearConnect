import http from 'node:http';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { Server } from 'socket.io';
import {
  parseMediaState,
  parseSignalData,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@clearconnect/shared';
import type { Config } from './config';
import { RoomManager } from './rooms';

export function createApp(cfg: Config): {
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

  const httpServer = http.createServer(app);
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: cfg.allowedOrigins },
    maxHttpBufferSize: 65536,
    // A vanished peer (phone died, network gone) is noticed within ~15 s, so "<name> left" shows.
    pingInterval: 10000,
    pingTimeout: 5000,
  });
  const rooms = new RoomManager();

  io.on('connection', (socket) => {
    const leave = () => {
      const left = rooms.leave(socket.id);
      if (left) {
        socket.to(left.roomId).emit('peer:left', { id: socket.id });
        void socket.leave(left.roomId);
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
        socket.to(res.leftRoom).emit('peer:left', { id: socket.id });
        void socket.leave(res.leftRoom);
      }
      void socket.join(res.roomId);
      if (res.evicted) {
        socket.to(res.roomId).emit('peer:left', { id: res.evicted });
        // Terminal for the evicted socket: the client shows "open in another tab" instead of
        // reconnecting (which would evict this socket in turn, forever).
        io.to(res.evicted).emit('session:replaced');
        io.in(res.evicted).disconnectSockets(true);
      }
      socket.to(res.roomId).emit('peer:joined', { id: socket.id, name: res.name });
      ack({ ok: true, self: { id: socket.id }, peers: res.peers });
    });

    socket.on('room:leave', leave);
    socket.on('disconnect', leave);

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
