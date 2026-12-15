import { describe, expect, it } from 'vitest';
import type { PushSubscriptionData } from '@clearconnect/shared';
import { PARKED_TTL_MS, ParkedWaiters } from '../src/parked';

const R1 = 'abc-defg-hjk';
const R2 = 'mnp-qrst-uvw';
const sub = (id: string): PushSubscriptionData => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  keys: { p256dh: `p-${id}`, auth: `a-${id}` },
});

function clock() {
  let t = 1_000_000;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('ParkedWaiters', () => {
  it('a new session claims the parked subscription once', () => {
    const c = clock();
    const p = new ParkedWaiters({ now: c.now });
    p.park(R1, 'waiter', sub('w'));
    expect(p.claim(R1, 'other', false)).toEqual(sub('w'));
    expect(p.claim(R1, 'third', false)).toBeNull();
    expect(p.size).toBe(0);
  });

  it('is ten minutes long; expired entries are ignored and pruned', () => {
    const c = clock();
    const p = new ParkedWaiters({ now: c.now });
    p.park(R1, 'waiter', sub('w'));
    c.advance(PARKED_TTL_MS - 1);
    p.park(R2, 'w2', sub('w2'));
    c.advance(1);
    expect(p.claim(R1, 'other', false)).toBeNull();
    expect(p.size).toBe(1);
    expect(PARKED_TTL_MS).toBe(10 * 60 * 1000);
    c.advance(PARKED_TTL_MS);
    p.park(R1, 'waiter', sub('w'));
    expect(p.size).toBe(1); // R2 pruned on park
  });

  it('the parked session rejoining clears its entry, even as a resume', () => {
    const p = new ParkedWaiters({ now: clock().now });
    p.park(R1, 'waiter', sub('w'));
    expect(p.claim(R1, 'waiter', true)).toBeNull();
    expect(p.claim(R1, 'other', false)).toBeNull();
  });

  it('a resume join by another session neither notifies nor clears', () => {
    const p = new ParkedWaiters({ now: clock().now });
    p.park(R1, 'waiter', sub('w'));
    expect(p.claim(R1, 'other', true)).toBeNull();
    expect(p.size).toBe(1);
  });

  it('clearSession drops entries for that session wherever parked', () => {
    const p = new ParkedWaiters({ now: clock().now });
    p.park(R1, 'waiter', sub('w'));
    p.park(R2, 'someone', sub('s'));
    p.clearSession('waiter');
    expect(p.claim(R1, 'other', false)).toBeNull();
    expect(p.claim(R2, 'other', false)).toEqual(sub('s'));
  });

  it('caps entries, dropping the oldest', () => {
    const p = new ParkedWaiters({ now: clock().now, max: 2 });
    p.park('room-1', 'a', sub('a'));
    p.park('room-2', 'b', sub('b'));
    p.park('room-3', 'c', sub('c'));
    expect(p.size).toBe(2);
    expect(p.claim('room-1', 'x', false)).toBeNull();
    expect(p.claim('room-2', 'x', false)).toEqual(sub('b'));
    expect(p.claim('room-3', 'x', false)).toEqual(sub('c'));
  });

  it('re-parking a room replaces its entry', () => {
    const p = new ParkedWaiters({ now: clock().now });
    p.park(R1, 'a', sub('a'));
    p.park(R1, 'b', sub('b'));
    expect(p.size).toBe(1);
    expect(p.claim(R1, 'x', false)).toEqual(sub('b'));
  });
});
