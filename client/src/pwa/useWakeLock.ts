import { useEffect } from 'react';

/**
 * Keeps the screen on while `active` (Screen Wake Lock API). The browser drops the lock whenever
 * the page is hidden, so it is re-requested when the page becomes visible again. Released when
 * `active` turns false or on unmount. Silent no-op where unsupported or refused.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const wakeLock = typeof navigator !== 'undefined' ? navigator.wakeLock : undefined;
    if (!wakeLock || typeof wakeLock.request !== 'function') return;

    let disposed = false;
    let sentinel: WakeLockSentinel | null = null;
    let pending = false;

    const release = (s: WakeLockSentinel) => {
      try {
        void s.release().catch(() => undefined);
      } catch {
        // already released
      }
    };

    const acquire = () => {
      if (disposed || pending) return;
      if (document.visibilityState !== 'visible') return; // requests from a hidden page reject
      if (sentinel && !sentinel.released) return;
      pending = true;
      let req: Promise<WakeLockSentinel>;
      try {
        req = wakeLock.request('screen');
      } catch {
        pending = false;
        return;
      }
      req.then(
        (s) => {
          pending = false;
          if (disposed) release(s);
          else sentinel = s;
        },
        () => {
          pending = false; // e.g. battery saver: just keep going without it
        },
      );
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') acquire();
    };
    acquire();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinel) release(sentinel);
      sentinel = null;
    };
  }, [active]);
}
