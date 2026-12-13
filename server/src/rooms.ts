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
      evicted?: string;
      leftRoom?: string;
    }
  | { ok: false; error: JoinError };

type Member = { name: string; sessionId: string };

export class RoomManager {
  private rooms = new Map<string, Map<string, Member>>();
  private memberOf = new Map<string, string>();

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
    let others = 0;
    if (target) {
      for (const [id, m] of target) {
        if (id === socketId) continue;
        if (m.sessionId === sessionId) evicted = id;
        else others++;
      }
    }
    if (evicted === undefined && others >= MAX_ROOM_SIZE) {
      return { ok: false, error: 'room-full' };
    }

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

    const result: JoinResult = { ok: true, roomId, name, peers };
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

  canRelay(from: string, to: string): boolean {
    if (from === to) return false;
    const room = this.memberOf.get(from);
    return room !== undefined && this.memberOf.get(to) === room;
  }

  size(roomId: string): number {
    return this.rooms.get(roomId)?.size ?? 0;
  }

  private remove(socketId: string): { roomId: string } | null {
    const roomId = this.memberOf.get(socketId);
    if (roomId === undefined) return null;
    this.memberOf.delete(socketId);
    const room = this.rooms.get(roomId);
    if (room) {
      room.delete(socketId);
      if (room.size === 0) this.rooms.delete(roomId);
    }
    return { roomId };
  }
}
