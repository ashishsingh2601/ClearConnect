import {
  MAX_ROOM_SIZE,
  isValidRoomId,
  isValidSessionId,
  normalizeName,
  type JoinError,
  type PeerInfo,
} from '@clearconnect/shared';

export type JoinResult =
  | {
      ok: true;
      roomId: string;
      name: string;
      peers: PeerInfo[];
      /** Socket ids that should get a "joined" push for this join (real arrivals only). */
      notify: string[];
      evicted?: string;
      leftRoom?: string;
    }
  | { ok: false; error: JoinError };

// Caps memory per room: a long-lived room with many short visits would otherwise grow forever.
const MAX_SEEN_SESSIONS = 100;

type Member = { name: string; sessionId: string };

export class RoomManager {
  private rooms = new Map<string, Map<string, Member>>();
  private memberOf = new Map<string, string>();
  /** Per room: sessionIds that have been in it. Dropped when the room empties. */
  private seen = new Map<string, Set<string>>();

  join(socketId: string, req: unknown): JoinResult {
    const r = (typeof req === 'object' && req !== null ? req : {}) as Record<string, unknown>;
    const roomId = r.roomId;
    if (!isValidRoomId(roomId)) return { ok: false, error: 'invalid-room' };
    const name = normalizeName(r.name);
    if (name === null) return { ok: false, error: 'invalid-name' };
    const sessionId = r.sessionId;
    if (!isValidSessionId(sessionId)) return { ok: false, error: 'invalid-session' };

    const target = this.rooms.get(roomId);
    let evicted: string | undefined;
    const otherIds: string[] = [];
    if (target) {
      for (const [id, m] of target) {
        if (id === socketId) continue;
        if (m.sessionId === sessionId) evicted = id;
        else otherIds.push(id);
      }
    }
    const others = otherIds.length;
    if (evicted === undefined && others >= MAX_ROOM_SIZE) {
      return { ok: false, error: 'room-full' };
    }

    // Only a real arrival notifies: the other member was waiting alone, this is not a
    // duplicate tab, not a re-join after a reconnect/restart, and this session is new here.
    const notify =
      others === 1 &&
      evicted === undefined &&
      r.resume !== true &&
      !(this.seen.get(roomId)?.has(sessionId) ?? false)
        ? otherIds
        : [];

    // All checks passed: mutate.
    const current = this.memberOf.get(socketId);
    let leftRoom: string | undefined;
    if (current !== undefined) {
      this.remove(socketId);
      if (current !== roomId) leftRoom = current;
    }
    if (evicted !== undefined) this.remove(evicted);

    let room = this.rooms.get(roomId);
    if (!room) {
      room = new Map();
      this.rooms.set(roomId, room);
    }
    const peers: PeerInfo[] = [...room].map(([id, m]) => ({ id, name: m.name }));
    room.set(socketId, { name, sessionId });
    this.memberOf.set(socketId, roomId);
    let seen = this.seen.get(roomId);
    if (!seen) {
      seen = new Set();
      this.seen.set(roomId, seen);
    }
    seen.delete(sessionId);
    seen.add(sessionId);
    // Bound memory in a long-lived room with many short visits: forget the oldest sessions.
    if (seen.size > MAX_SEEN_SESSIONS) seen.delete(seen.values().next().value!);

    const result: JoinResult = { ok: true, roomId, name, peers, notify };
    if (evicted !== undefined) result.evicted = evicted;
    if (leftRoom !== undefined) result.leftRoom = leftRoom;
    return result;
  }

  leave(socketId: string): { roomId: string } | null {
    return this.remove(socketId);
  }

  roomOf(socketId: string): string | undefined {
    return this.memberOf.get(socketId);
  }

  sessionOf(socketId: string): string | undefined {
    const roomId = this.memberOf.get(socketId);
    return roomId === undefined ? undefined : this.rooms.get(roomId)?.get(socketId)?.sessionId;
  }

  /** Number of members currently in `roomId` (0 if it does not exist). */
  sizeOf(roomId: string): number {
    return this.rooms.get(roomId)?.size ?? 0;
  }

  canRelay(from: string, to: string): boolean {
    if (from === to) return false;
    const room = this.memberOf.get(from);
    return room !== undefined && this.memberOf.get(to) === room;
  }

  private remove(socketId: string): { roomId: string } | null {
    const roomId = this.memberOf.get(socketId);
    if (roomId === undefined) return null;
    this.memberOf.delete(socketId);
    const room = this.rooms.get(roomId);
    if (room) {
      room.delete(socketId);
      if (room.size === 0) {
        this.rooms.delete(roomId);
        this.seen.delete(roomId);
      }
    }
    return { roomId };
  }
}
