import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCall } from './useCall';

const h = vi.hoisted(() => {
  class FakeSession {
    static instances: FakeSession[] = [];
    start = vi.fn();
    hangUp = vi.fn();
    setMediaState = vi.fn();
    setPushSubscription = vi.fn();
    replaceLocalStream = vi.fn(async () => {});
    state = { kind: 'idle' };
    constructor(public opts: Record<string, unknown>) {
      FakeSession.instances.push(this);
    }
    on() {
      return () => {};
    }
  }
  return { FakeSession };
});
vi.mock('./CallSession', () => ({ CallSession: h.FakeSession }));

const SUB = { endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' } };
function inst(i: number) {
  const s = h.FakeSession.instances[i];
  if (!s) throw new Error(`no session ${i}`);
  return s;
}
const stream = (id: string) => ({ id }) as unknown as MediaStream;

beforeEach(() => {
  h.FakeSession.instances = [];
});

describe('useCall: push subscription', () => {
  it('relays to the live session and re-applies the latest one to every new session', () => {
    const { result, rerender } = renderHook(
      ({ roomId }) => useCall({ roomId, name: 'Ann', localStream: stream('a'), enabled: true }),
      { initialProps: { roomId: 'abc-defg-hjk' } },
    );
    const first = inst(0);
    result.current.setPushSubscription(SUB);
    expect(first.setPushSubscription).toHaveBeenCalledWith(SUB);

    rerender({ roomId: 'xyz-defg-hjk' }); // session recreated
    const second = inst(1);
    expect(second).not.toBe(first);
    expect(second.setPushSubscription).toHaveBeenCalledWith(SUB);
    // Applied before start, so the first join ack already carries it.
    const [pushAt] = second.setPushSubscription.mock.invocationCallOrder;
    const [startAt] = second.start.mock.invocationCallOrder;
    expect(pushAt).toBeLessThan(startAt ?? 0);
  });

  it('a subscription set while no session exists is applied once one starts', () => {
    const { result, rerender } = renderHook(
      ({ enabled }) =>
        useCall({ roomId: 'abc-defg-hjk', name: 'Ann', localStream: stream('a'), enabled }),
      { initialProps: { enabled: false } },
    );
    result.current.setPushSubscription(SUB);
    rerender({ enabled: true });
    expect(inst(0).setPushSubscription).toHaveBeenCalledWith(SUB);
  });

  it('cleared (null) → new sessions start without one', () => {
    const { result, rerender } = renderHook(
      ({ roomId }) => useCall({ roomId, name: 'Ann', localStream: stream('a'), enabled: true }),
      { initialProps: { roomId: 'abc-defg-hjk' } },
    );
    result.current.setPushSubscription(SUB);
    result.current.setPushSubscription(null);
    rerender({ roomId: 'xyz-defg-hjk' });
    expect(inst(1).setPushSubscription).not.toHaveBeenCalled();
  });
});

describe('useCall: replaceLocalStream', () => {
  it('passes through to the live session and keeps the same session', async () => {
    const { result } = renderHook(() =>
      useCall({ roomId: 'abc-defg-hjk', name: 'Ann', localStream: stream('a'), enabled: true }),
    );
    await result.current.replaceLocalStream(stream('b'));
    expect(h.FakeSession.instances).toHaveLength(1);
    expect(inst(0).replaceLocalStream).toHaveBeenCalledWith(stream('b'));
  });

  it('rejects when the session does', async () => {
    const { result } = renderHook(() =>
      useCall({ roomId: 'abc-defg-hjk', name: 'Ann', localStream: stream('a'), enabled: true }),
    );
    inst(0).replaceLocalStream.mockRejectedValueOnce(new Error('boom'));
    await expect(result.current.replaceLocalStream(stream('b'))).rejects.toThrow('boom');
  });
});
