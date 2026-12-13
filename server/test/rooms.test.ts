import { describe, expect, it } from 'vitest';
import { RoomManager } from '../src/rooms';

const A = 'abc-defg-hjk';
const B = 'mnp-qrst-uvw';
const S1 = 'session-aaaaaaaaaa1';
const S2 = 'session-bbbbbbbbbb2';
const S3 = 'session-cccccccccc3';
const req = (roomId: string, name: string, sessionId: string) => ({ roomId, name, sessionId });

/** Who a newcomer would see in `roomId` ('full' if refused); the probe leaves again. */
function probe(m: RoomManager, roomId: string): string[] | 'full' {
  const r = m.join('probe', req(roomId, 'Probe', 'session-probe-000000'));
  if (!r.ok) return 'full';
  m.leave('probe');
  return r.peers.map((p) => p.id);
}

describe('RoomManager', () => {
  it('admits two members and rejects a third', () => {
    const m = new RoomManager();
    expect(m.join('s1', req(A, 'Ann', S1))).toEqual({
      ok: true,
      roomId: A,
      name: 'Ann',
      peers: [],
    });
    expect(m.join('s2', req(A, 'Bob', S2))).toEqual({
      ok: true,
      roomId: A,
      name: 'Bob',
      peers: [{ id: 's1', name: 'Ann' }],
    });
    expect(m.join('s3', req(A, 'Cy', S3))).toEqual({ ok: false, error: 'room-full' });
    expect(probe(m, A)).toBe('full');
    expect(m.roomOf('s3')).toBeUndefined();
  });

  it('stores and returns normalized names', () => {
    const m = new RoomManager();
    m.join('s1', req(A, '  Ann   Lee ', S1));
    const r = m.join('s2', req(A, 'Bob', S2));
    expect(r).toMatchObject({ ok: true, peers: [{ id: 's1', name: 'Ann Lee' }] });
  });

  it('evicts same session on rejoin even when full', () => {
    const m = new RoomManager();
    m.join('s1', req(A, 'Ann', S1));
    m.join('s2', req(A, 'Bob', S2));
    const r = m.join('s9', req(A, 'Ann', S1));
    expect(r).toEqual({
      ok: true,
      roomId: A,
      name: 'Ann',
      peers: [{ id: 's2', name: 'Bob' }],
      evicted: 's1',
    });
    expect(probe(m, A)).toBe('full');
    expect(m.roomOf('s1')).toBeUndefined();
    expect(m.roomOf('s9')).toBe(A);
  });

  it('rejects invalid input and stores nothing', () => {
    const m = new RoomManager();
    expect(m.join('s1', req('bad', 'Ann', S1))).toEqual({ ok: false, error: 'invalid-room' });
    expect(m.join('s1', req(A, '   ', S1))).toEqual({ ok: false, error: 'invalid-name' });
    expect(m.join('s1', req(A, 'Ann', 'short'))).toEqual({ ok: false, error: 'invalid-session' });
    expect(m.join('s1', null)).toEqual({ ok: false, error: 'invalid-room' });
    expect(m.join('s1', 'x')).toEqual({ ok: false, error: 'invalid-room' });
    expect(probe(m, A)).toEqual([]);
    expect(m.roomOf('s1')).toBeUndefined();
  });

  it('validates in order room, name, session', () => {
    const m = new RoomManager();
    expect(m.join('s1', req('bad', '', 'x'))).toEqual({ ok: false, error: 'invalid-room' });
    expect(m.join('s1', req(A, '', 'x'))).toEqual({ ok: false, error: 'invalid-name' });
  });

  it('leaves the previous room when joining another', () => {
    const m = new RoomManager();
    m.join('s1', req(A, 'Ann', S1));
    const r = m.join('s1', req(B, 'Ann', S1));
    expect(r).toEqual({ ok: true, roomId: B, name: 'Ann', peers: [], leftRoom: A });
    expect(probe(m, A)).toEqual([]);
    expect(probe(m, B)).toEqual(['s1']);
    expect(m.roomOf('s1')).toBe(B);
  });

  it('does not leave the old room when the new join is invalid or full', () => {
    const m = new RoomManager();
    m.join('s1', req(A, 'Ann', S1));
    m.join('s2', req(B, 'Bob', S2));
    m.join('s3', req(B, 'Cy', S3));
    expect(m.join('s1', req(B, 'Ann', S1))).toEqual({ ok: false, error: 'room-full' });
    expect(m.roomOf('s1')).toBe(A);
    expect(m.join('s1', req('bad', 'Ann', S1))).toEqual({ ok: false, error: 'invalid-room' });
    expect(m.roomOf('s1')).toBe(A);
  });

  it('canRelay only between distinct members of the same room', () => {
    const m = new RoomManager();
    m.join('s1', req(A, 'Ann', S1));
    m.join('s2', req(A, 'Bob', S2));
    m.join('s3', req(B, 'Cy', S3));
    expect(m.canRelay('s1', 's2')).toBe(true);
    expect(m.canRelay('s1', 's3')).toBe(false);
    expect(m.canRelay('s1', 'nobody')).toBe(false);
    expect(m.canRelay('nobody', 's1')).toBe(false);
    expect(m.canRelay('s1', 's1')).toBe(false);
  });

  it('leave returns the room once, then null, and removes empty rooms', () => {
    const m = new RoomManager();
    m.join('s1', req(A, 'Ann', S1));
    expect(m.leave('s1')).toEqual({ roomId: A });
    expect(m.leave('s1')).toBeNull();
    expect(probe(m, A)).toEqual([]);
    expect(m.roomOf('s1')).toBeUndefined();
  });

  it('after eviction the evicted id cannot leave and the replacement stays', () => {
    const m = new RoomManager();
    m.join('s1', req(A, 'Ann', S1));
    m.join('s2', req(A, 'Bob', 'session-bbbbbbbbbb2'));
    const r = m.join('s3', req(A, 'Ann', S1));
    expect(r).toMatchObject({ ok: true, evicted: 's1' });
    expect(m.leave('s1')).toBeNull();
    expect(probe(m, A)).toBe('full');
    expect(m.roomOf('s3')).toBe(A);
  });
});
