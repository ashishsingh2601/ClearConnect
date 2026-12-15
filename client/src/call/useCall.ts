import { useCallback, useEffect, useRef, useState } from 'react';
import type { MediaState, PushSubscriptionData } from '@clearconnect/shared';
import { getSessionId } from '../lib/storage';
import { CallSession, type CallState } from './CallSession';

declare global {
  interface Window {
    __ccDebug?: { dropSocket(): void; openDuplicateSession(): Promise<boolean> };
  }
}

export interface UseCallOptions {
  roomId: string;
  name: string;
  localStream: MediaStream | null;
  enabled: boolean;
  /** Media state announced to the peer as soon as the session starts. */
  initialMedia?: MediaState;
}

export interface UseCall {
  state: CallState;
  remoteStream: MediaStream | null;
  remoteMedia: MediaState;
  hangUp(): void;
  retry(): void;
  setMediaState(m: MediaState): void;
  /**
   * Relayed to the live session (sent now if in the room, and after every join ack). The latest
   * value is kept and applied to any session created later.
   */
  setPushSubscription(sub: PushSubscriptionData | null): void;
  /** Swaps local tracks in place on the live session; the caller still owns (and stops) old tracks. */
  replaceLocalStream(stream: MediaStream): Promise<void>;
}

const IDLE: CallState = { kind: 'idle' };
const MEDIA_ON: MediaState = { audio: true, video: true };

interface Snapshot {
  session: CallSession;
  state: CallState;
  remoteStream: MediaStream | null;
  remoteMedia: MediaState;
}

/**
 * Owns one CallSession while `enabled` and a local stream are present. The session is created in
 * an effect and hung up in its cleanup, so StrictMode's mount → unmount → mount yields one live
 * session. It never stops local tracks (the caller owns the stream).
 */
export function useCall({
  roomId,
  name,
  localStream,
  enabled,
  initialMedia,
}: UseCallOptions): UseCall {
  // Snapshot of the live session; null when there is none.
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const sessionRef = useRef<CallSession | null>(null);
  const initialMediaRef = useRef(initialMedia);
  useEffect(() => {
    initialMediaRef.current = initialMedia;
  });
  // Latest push subscription: a session can be recreated (or not exist yet) when it's set, and
  // each new session starts without one, so it's applied to every session as it starts.
  const pushSubRef = useRef<PushSubscriptionData | null>(null);

  useEffect(() => {
    if (!enabled || !localStream) return;
    const s = new CallSession({ roomId, name, sessionId: getSessionId(), localStream });
    sessionRef.current = s;
    const update = (patch: Partial<Snapshot>) =>
      setSnap((prev) => ({
        ...(prev?.session === s
          ? prev
          : { session: s, state: s.state, remoteStream: null, remoteMedia: MEDIA_ON }),
        ...patch,
      }));
    const offs = [
      s.on('state', (state) => update({ state })),
      s.on('remoteStream', (remoteStream) => update({ remoteStream })),
      s.on('remoteMedia', (remoteMedia) => update({ remoteMedia })),
    ];
    if (initialMediaRef.current) s.setMediaState(initialMediaRef.current);
    if (pushSubRef.current) s.setPushSubscription(pushSubRef.current);
    s.start();

    const onPageHide = () => s.hangUp();
    window.addEventListener('pagehide', onPageHide);
    const debug = import.meta.env.DEV
      ? {
          dropSocket: () => s.debugDropSocket(),
          openDuplicateSession: () => s.debugOpenDuplicateSession(),
        }
      : null;
    if (debug) window.__ccDebug = debug;

    return () => {
      window.removeEventListener('pagehide', onPageHide);
      if (debug && window.__ccDebug === debug) delete window.__ccDebug;
      offs.forEach((off) => off());
      s.hangUp();
      if (sessionRef.current === s) sessionRef.current = null;
      setSnap((prev) => (prev?.session === s ? null : prev));
    };
  }, [enabled, localStream, roomId, name]);

  const hangUp = useCallback(() => sessionRef.current?.hangUp(), []);
  const retry = useCallback(() => sessionRef.current?.retry(), []);
  const setMediaState = useCallback((m: MediaState) => sessionRef.current?.setMediaState(m), []);
  const setPushSubscription = useCallback((sub: PushSubscriptionData | null) => {
    pushSubRef.current = sub;
    sessionRef.current?.setPushSubscription(sub);
  }, []);
  const replaceLocalStream = useCallback(
    async (stream: MediaStream) => sessionRef.current?.replaceLocalStream(stream),
    [],
  );

  const live = enabled && localStream ? snap : null;
  return {
    state: live?.state ?? IDLE,
    remoteStream: live?.remoteStream ?? null,
    remoteMedia: live?.remoteMedia ?? MEDIA_ON,
    hangUp,
    retry,
    setMediaState,
    setPushSubscription,
    replaceLocalStream,
  };
}
