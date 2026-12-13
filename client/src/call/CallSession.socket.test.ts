import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket, fakeStream } from './testDoubles';

const h = vi.hoisted(() => ({ io: vi.fn() }));
vi.mock('socket.io-client', () => ({ io: h.io }));

import { CallSession } from './CallSession';

let sockets: FakeSocket[] = [];
beforeEach(() => {
  sockets = [];
  h.io.mockReset().mockImplementation(() => {
    const s = new FakeSocket();
    sockets.push(s);
    return s.asSocket();
  });
});
afterEach(() => vi.useRealTimers());

const opts = {
  roomId: 'abc-defg-hjk',
  name: 'Me',
  sessionId: 'session-id-123456',
  localStream: fakeStream(2),
  signalingUrl: 'https://sig.example',
};

describe('default socket', () => {
  it('uses WebSocket with a polling fallback when WebSocket is blocked', () => {
    new CallSession(opts).start();
    expect(h.io).toHaveBeenCalledWith('https://sig.example', {
      autoConnect: false,
      transports: ['websocket', 'polling'],
      tryAllTransports: true,
    });
  });
});

describe('debugOpenDuplicateSession', () => {
  it('opens a second socket that joins with the same sessionId, independent of the session', async () => {
    const session = new CallSession(opts);
    session.start();
    const main = sockets[0]!;
    const done = session.debugOpenDuplicateSession();
    const dup = sockets[1]!;
    expect(dup).not.toBe(main);
    expect(h.io).toHaveBeenLastCalledWith('https://sig.example', { forceNew: true });
    dup.fireConnect();
    expect(dup.emitted('room:join')[0]?.[0]).toEqual({
      roomId: 'abc-defg-hjk',
      name: 'Me',
      sessionId: 'session-id-123456',
    });
    dup.lastAck()({ ok: true, self: { id: 'dup' }, peers: [] });
    await expect(done).resolves.toBe(true);
    // Hanging up the session leaves the duplicate connected (it is a separate "tab").
    session.hangUp();
    expect(dup.disconnectCalls).toBe(0);
    // When it is replaced in turn it closes itself.
    dup.serverEmit('session:replaced');
    expect(dup.disconnectCalls).toBe(1);
  });

  it('closes itself and resolves false when the join is refused', async () => {
    const session = new CallSession(opts);
    const done = session.debugOpenDuplicateSession();
    const dup = sockets[0]!;
    dup.fireConnect();
    dup.lastAck()({ ok: false, error: 'room-full' });
    await expect(done).resolves.toBe(false);
    expect(dup.disconnectCalls).toBe(1);
  });
});
