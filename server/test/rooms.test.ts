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
      notify: [],
    });
    expect(m.join('s2', req(A, 'Bob', S2))).toEqual({
      ok: true,
      roomId: A,
      name: 'Bob',
      peers: [{ id: 's1', name: 'Ann' }],
      notify: ['s1'],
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
      notify: [],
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
    expect(r).toEqual({ ok: true, roomId: B, name: 'Ann', peers: [], notify: [], leftRoom: A });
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

describe('notify', () => {
  const notifyOf = (r: ReturnType<RoomManager['join']>) => (r.ok ? r.notify : 'error');

  it('notifies the waiting member only when a new session arrives', () => {
    const m = new RoomManager();
    expect(notifyOf(m.join('a', req(A, 'Ann', S1)))).toEqual([]);
    expect(notifyOf(m.join('b', req(A, 'Bob', S2)))).toEqual(['a']);
  });

  it('does not notify when a seen session leaves and rejoins', () => {
    const m = new RoomManager();
    m.join('a', req(A, 'Ann', S1));
    m.join('b', req(A, 'Bob', S2));
    m.leave('b');
    expect(notifyOf(m.join('b2', req(A, 'Bob', S2)))).toEqual([]);
  });

  it('does not notify a resume join after a server reset', () => {
    const m = new RoomManager();
    expect(notifyOf(m.join('a', { ...req(A, 'Ann', S1), resume: true }))).toEqual([]);
    expect(notifyOf(m.join('b', { ...req(A, 'Bob', S2), resume: true }))).toEqual([]);
  });

  it('treats only boolean true as resume', () => {
    for (const resume of ['true', 1, {}, false, null]) {
      const m = new RoomManager();
      m.join('a', req(A, 'Ann', S1));
      expect(notifyOf(m.join('b', { ...req(A, 'Bob', S2), resume }))).toEqual(['a']);
    }
  });

  it('does not notify on duplicate-tab eviction', () => {
    const m = new RoomManager();
    m.join('a', req(A, 'Ann', S1));
    m.join('b', req(A, 'Bob', S2));
    const r = m.join('a2', req(A, 'Ann', S1));
    expect(r).toMatchObject({ ok: true, evicted: 'a', notify: [] });
  });

  it('room-full third joiner gets an error and notifies nobody', () => {
    const m = new RoomManager();
    m.join('a', req(A, 'Ann', S1));
    m.join('b', req(A, 'Bob', S2));
    expect(m.join('c', req(A, 'Cy', S3))).toEqual({ ok: false, error: 'room-full' });
  });

  it('forgets seen sessions once the room empties', () => {
    const m = new RoomManager();
    m.join('a', req(A, 'Ann', S1));
    m.join('b', req(A, 'Bob', S2));
    m.leave('a');
    m.leave('b');
    expect(notifyOf(m.join('c', req(A, 'Cy', S3)))).toEqual([]);
    expect(notifyOf(m.join('d', req(A, 'Bob', S2)))).toEqual(['c']);
  });

  it('does not notify the joiner itself when it is alone', () => {
    const m = new RoomManager();
    m.join('a', req(A, 'Ann', S1));
    expect(notifyOf(m.join('a', req(A, 'Ann', S1)))).toEqual([]);
  });

  it('keeps seen sessions per room', () => {
    const m = new RoomManager();
    m.join('a', req(A, 'Ann', S1));
    m.join('b', req(A, 'Bob', S2));
    m.join('x', req(B, 'Xi', S3));
    // S2 is seen in room A, but is new to room B.
    expect(notifyOf(m.join('b2', req(B, 'Bob', S2)))).toEqual(['x']);
  });

  it('forgets the oldest seen session after 100 others', () => {
    const rejoinAfter = (others: number) => {
      const m = new RoomManager();
      m.join('w', req(A, 'Wes', S1));
      m.join('x', req(A, 'Xi', S2));
      m.leave('x');
      for (let i = 0; i < others; i++) {
        m.join(`o${i}`, req(A, 'Oz', `session-other-${String(i).padStart(6, '0')}`));
        m.leave(`o${i}`);
      }
      return notifyOf(m.join('x2', req(A, 'Xi', S2)));
    };
    expect(rejoinAfter(99)).toEqual([]);
    expect(rejoinAfter(100)).toEqual(['w']);
  });
});
