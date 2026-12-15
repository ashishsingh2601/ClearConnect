import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWakeLock } from './useWakeLock';

interface FakeSentinel {
  released: boolean;
  release: ReturnType<typeof vi.fn>;
}

let sentinels: FakeSentinel[];
let request: ReturnType<typeof vi.fn>;
let visibility: DocumentVisibilityState;

function setVisibility(v: DocumentVisibilityState) {
  visibility = v;
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Let pending wakeLock.request promises settle. */
const flush = () => act(async () => {});

beforeEach(() => {
  sentinels = [];
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  request = vi.fn(async () => {
    const s: FakeSentinel = {
      released: false,
      release: vi.fn(async () => {
        s.released = true;
      }),
    };
    sentinels.push(s);
    return s;
  });
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (navigator as { wakeLock?: unknown }).wakeLock;
});

describe('useWakeLock', () => {
  it('requests a screen wake lock while active', async () => {
    renderHook(() => useWakeLock(true));
    await flush();
    expect(request).toHaveBeenCalledWith('screen');
    expect(sentinels).toHaveLength(1);
  });

  it('does nothing while inactive', async () => {
    renderHook(() => useWakeLock(false));
    await flush();
    expect(request).not.toHaveBeenCalled();
  });

  it('releases when it becomes inactive and on unmount', async () => {
    const { rerender, unmount } = renderHook(({ on }) => useWakeLock(on), {
      initialProps: { on: true },
    });
    await flush();
    rerender({ on: false });
    expect(sentinels[0]!.release).toHaveBeenCalled();
    rerender({ on: true });
    await flush();
    expect(sentinels).toHaveLength(2);
    unmount();
    expect(sentinels[1]!.release).toHaveBeenCalled();
  });

  it('re-requests when the page becomes visible again (the browser drops it when hidden)', async () => {
    renderHook(() => useWakeLock(true));
    await flush();
    sentinels[0]!.released = true; // what the browser does on hide
    setVisibility('hidden');
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not stack a second lock if the current one is still held', async () => {
    renderHook(() => useWakeLock(true));
    await flush();
    setVisibility('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('a lock granted after unmount is released straight away', async () => {
    let resolve: (s: FakeSentinel) => void = () => {};
    request.mockImplementationOnce(
      () =>
        new Promise<FakeSentinel>((r) => {
          resolve = r;
        }),
    );
    const { unmount } = renderHook(() => useWakeLock(true));
    unmount();
    const late: FakeSentinel = { released: false, release: vi.fn(async () => {}) };
    await act(async () => resolve(late));
    expect(late.release).toHaveBeenCalled();
  });

  it('unsupported (no navigator.wakeLock) → no throw', async () => {
    delete (navigator as { wakeLock?: unknown }).wakeLock;
    const { unmount } = renderHook(() => useWakeLock(true));
    await flush();
    setVisibility('visible');
    unmount();
  });

  it('a rejected request (e.g. low battery) is swallowed', async () => {
    request.mockRejectedValueOnce(new DOMException('nope', 'NotAllowedError'));
    renderHook(() => useWakeLock(true));
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
  });
});
