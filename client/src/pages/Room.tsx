import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  generateRoomId,
  isValidRoomId,
  normalizeName,
  type MediaState,
  type PushSubscriptionData,
} from '@clearconnect/shared';
import {
  acquireMedia,
  classifyMediaError,
  isCallSupported,
  LocalMediaError,
  setTrackEnabled,
  stopStream,
} from '../call/media';
import { useCall } from '../call/useCall';
import { CallEnded } from '../components/room/CallEnded';
import { InCall } from '../components/room/InCall';
import { mediaProblemText } from '../components/room/mediaProblem';
import { PreJoin, type MediaProblem } from '../components/room/PreJoin';
import { RoomMessage } from '../components/room/RoomMessage';
import { prewarmSignaling } from '../lib/prewarm';
import { getSavedName, saveName } from '../lib/storage';
import { notifyJoinedFallback, primeJoinAlertAudio } from '../push/joinedFallback';
import { getPushKey, notificationPermission, pushSupported, subscribe } from '../push/push';
import { setCallActive } from '../pwa/callActivity';
import { OfflineBanner } from '../pwa/OfflineBanner';
import { useOnline } from '../pwa/useOnline';
import { useWakeLock } from '../pwa/useWakeLock';
import type { CallError, CallState } from '../call/CallSession';

type Kind = 'audio' | 'video';

/** Errors with no way back into this call attempt: camera and mic are turned off. */
const TERMINAL_ERRORS: readonly CallError[] = ['room-full', 'invalid-room', 'replaced'];

/** Call states that count as "in a call": the update toast waits, offline never interrupts. */
const ACTIVE_STATES: readonly CallState['kind'][] = [
  'connecting',
  'waking',
  'waiting',
  'connecting-peer',
  'connected',
  'reconnecting',
];

function useStartNewCall() {
  const navigate = useNavigate();
  return () => void navigate(`/r/${generateRoomId()}`);
}

/** Route element for /r/:roomId. Keyed so a different room starts from a clean slate. */
export function Room() {
  const { roomId = '' } = useParams();
  useEffect(() => prewarmSignaling(), []);
  return <RoomGate key={roomId} roomId={roomId} />;
}

function RoomGate({ roomId }: { roomId: string }) {
  const startNew = useStartNewCall();
  if (!isValidRoomId(roomId)) {
    return (
      <RoomMessage
        title="This link isn't valid"
        action={{ label: 'Start a new call', onClick: startNew }}
        focus={false}
      />
    );
  }
  if (!isCallSupported()) {
    return (
      <RoomMessage
        title="Your browser can't make video calls. Try the latest Chrome, Safari, Firefox or Edge."
        focus={false}
      />
    );
  }
  return <RoomFlow roomId={roomId} />;
}

function mediaOf(stream: MediaStream): MediaState {
  return {
    audio: stream.getAudioTracks().some((t) => t.enabled),
    video: stream.getVideoTracks().some((t) => t.enabled),
  };
}

function isLive(stream: MediaStream): boolean {
  const tracks = stream.getTracks();
  return tracks.length > 0 && tracks.every((t) => t.readyState === 'live');
}

/**
 * prejoin → call → ended. Owns the local stream; stops its tracks on hang up, on a terminal error
 * and when the page unmounts.
 */
function RoomFlow({ roomId }: { roomId: string }) {
  const [phase, setPhase] = useState<'prejoin' | 'call' | 'ended'>('prejoin');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [media, setMedia] = useState<MediaState>({ audio: true, video: true });
  const [problem, setProblem] = useState<MediaProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(getSavedName);
  const [joinedName, setJoinedName] = useState('');
  const [nameRejected, setNameRejected] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Push subscription handed to the session ("push active"); kept across call attempts.
  const [pushSub, setPushSub] = useState<PushSubscriptionData | null>(null);
  const online = useOnline();

  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopStream(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  async function enableMedia(opts: { video?: boolean } = {}): Promise<MediaStream | null> {
    setBusy(true);
    try {
      const s = await acquireMedia(opts.video === false ? { video: false } : {});
      if (!mountedRef.current) {
        stopStream(s);
        return null;
      }
      if (streamRef.current && streamRef.current !== s) stopStream(streamRef.current);
      streamRef.current = s;
      setStream(s);
      setMedia(mediaOf(s));
      setProblem(null);
      return s;
    } catch (err) {
      if (!mountedRef.current) return null;
      const kind = err instanceof LocalMediaError ? err.kind : classifyMediaError(err);
      setProblem({ kind, audioOnly: opts.video === false });
      return null;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }

  function toggle(kind: Kind): MediaState {
    if (!stream) return media;
    const next = { ...media, [kind]: !media[kind] };
    setTrackEnabled(stream, kind, next[kind]);
    setMedia(next);
    return next;
  }

  function join() {
    const n = normalizeName(name);
    if (!n || !stream || !online) return; // offline: never start connecting from pre-join
    primeJoinAlertAudio(); // in the tap, so the "joined" chime may play later while hidden
    saveName(n);
    setName(n);
    setJoinedName(n);
    setNameRejected(false);
    setAttempt((a) => a + 1);
    setPhase('call');
  }

  const backToPreJoin = useCallback(() => {
    if (stream && !isLive(stream)) {
      stopStream(stream);
      streamRef.current = null;
      setStream(null);
    }
    setPhase('prejoin');
  }, [stream]);
  /** Turn the camera and mic off. The stream object stays (CallScreen may still render). */
  const stopTracks = useCallback(() => stopStream(streamRef.current), []);
  const releaseStream = useCallback(() => {
    stopStream(streamRef.current);
    streamRef.current = null;
    setStream(null);
  }, []);
  // Stable so CallScreen's effect only re-runs when the call state changes.
  const onEnded = useCallback(() => {
    releaseStream(); // Rejoin goes to pre-join, where "Turn on camera & mic" re-acquires
    setPhase('ended');
  }, [releaseStream]);
  const onInvalidName = useCallback(() => {
    setNameRejected(true);
    backToPreJoin();
  }, [backToPreJoin]);
  const onRejoin = useCallback(() => setAttempt((a) => a + 1), []);
  /** "Tap to resume camera" swapped in fresh tracks: they become the owned stream, old ones stop. */
  const onStreamReplaced = useCallback((next: MediaStream) => {
    const old = streamRef.current;
    streamRef.current = next;
    setStream(next);
    if (old && old !== next) stopStream(old);
  }, []);
  /** "Use it here": take the seat back from the other tab with fresh media. */
  function onTakeOver() {
    releaseStream();
    setPhase('prejoin'); // shows progress, and the problem if media is now blocked
    void enableMedia().then((s) => {
      if (!s) return;
      setAttempt((a) => a + 1);
      setPhase('call');
    });
  }

  if (phase === 'call' && stream) {
    return (
      <CallScreen
        key={attempt}
        roomId={roomId}
        name={joinedName}
        stream={stream}
        media={media}
        onToggle={toggle}
        onEnded={onEnded}
        onInvalidName={onInvalidName}
        onRejoin={onRejoin}
        onTerminalError={stopTracks}
        onTakeOver={onTakeOver}
        pushSub={pushSub}
        onPushSubscribed={setPushSub}
        onStreamReplaced={onStreamReplaced}
      />
    );
  }
  if (phase === 'ended') return <CallEnded onRejoin={backToPreJoin} />;
  return (
    <PreJoin
      roomId={roomId}
      stream={stream}
      media={media}
      problem={problem}
      busy={busy}
      name={name}
      nameRejected={nameRejected}
      onNameChange={(n) => {
        setName(n);
        setNameRejected(false);
      }}
      onEnableMedia={(opts) => void enableMedia(opts)}
      onToggle={toggle}
      onJoin={join}
      focusHeading={attempt > 0}
      offline={!online}
    />
  );
}

interface CallScreenProps {
  roomId: string;
  name: string;
  stream: MediaStream;
  media: MediaState;
  onToggle: (kind: Kind) => MediaState;
  onEnded: () => void;
  onInvalidName: () => void;
  onRejoin: () => void;
  onTerminalError: () => void;
  onTakeOver: () => void;
  pushSub: PushSubscriptionData | null;
  onPushSubscribed: (sub: PushSubscriptionData) => void;
  onStreamReplaced: (stream: MediaStream) => void;
}

/** One call attempt: remounted (new key) for "Try again", which creates a fresh CallSession. */
function CallScreen(props: CallScreenProps) {
  const { onEnded, onInvalidName, onTerminalError, pushSub, onPushSubscribed, onStreamReplaced } =
    props;
  const startNew = useStartNewCall();
  // The session keeps the stream it started with: a resumed camera is swapped in with
  // replaceLocalStream (a new localStream here would recreate the session, i.e. a full rejoin).
  const [sessionStream] = useState(props.stream);
  const call = useCall({
    roomId: props.roomId,
    name: props.name,
    localStream: sessionStream,
    enabled: true,
    initialMedia: props.media,
  });
  const { state, setPushSubscription, replaceLocalStream } = call;
  const online = useOnline();

  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const active = ACTIVE_STATES.includes(state.kind);
  useEffect(() => {
    setCallActive(active);
    return () => setCallActive(false);
  }, [active]);
  useWakeLock(active);

  // ---- "<name> joined the call": push when we hold a subscription, in-page fallback otherwise.
  const pushActive = pushSub !== null;
  useEffect(() => setPushSubscription(pushSub), [setPushSubscription, pushSub]);

  // Permission already granted: subscribe silently once we're waiting in the room.
  const waiting = state.kind === 'waiting';
  const subscribingRef = useRef(false);
  useEffect(() => {
    if (!waiting || pushActive || subscribingRef.current) return;
    if (!pushSupported() || notificationPermission() !== 'granted') return;
    subscribingRef.current = true;
    void (async () => {
      const key = await getPushKey();
      const sub = key ? await subscribe(key) : null;
      subscribingRef.current = false;
      if (sub && mountedRef.current) onPushSubscribed(sub);
    })();
  }, [waiting, pushActive, onPushSubscribed]);

  const prevKindRef = useRef(state.kind);
  const restoreTitleRef = useRef<(() => void) | null>(null);
  const arrival =
    state.kind === 'connecting-peer' || state.kind === 'connected' ? state.peer.name : null;
  useEffect(() => {
    const prev = prevKindRef.current;
    prevKindRef.current = state.kind;
    if (prev !== 'waiting' || arrival === null) return; // only a new peer arriving while we wait
    if (pushActive || !document.hidden) return;
    restoreTitleRef.current?.();
    restoreTitleRef.current = notifyJoinedFallback(arrival || 'Someone');
  }, [state.kind, arrival, pushActive]);
  useEffect(() => {
    const restoreTitle = restoreTitleRef;
    return () => restoreTitle.current?.();
  }, []);

  // ---- Resume camera: iOS kills local tracks while the app is in the background.
  const streamRef = useRef(props.stream);
  useEffect(() => {
    streamRef.current = props.stream;
  });
  const [needsResume, setNeedsResume] = useState(false);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  useEffect(() => {
    if (!active) return;
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (streamRef.current.getTracks().some((t) => t.readyState === 'ended')) setNeedsResume(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [active]);

  async function resumeCamera() {
    if (resumeBusy) return;
    const audioOnly = props.stream.getVideoTracks().length === 0; // same choice as at join
    const fail = (err: unknown) => {
      const kind = err instanceof LocalMediaError ? err.kind : classifyMediaError(err);
      setResumeError(mediaProblemText({ kind, audioOnly }));
      setResumeBusy(false);
    };
    setResumeBusy(true);
    setResumeError(null);
    let next: MediaStream;
    try {
      next = await acquireMedia(audioOnly ? { video: false } : {});
    } catch (err) {
      if (mountedRef.current) fail(err);
      return;
    }
    if (!mountedRef.current) return stopStream(next);
    // Keep mute / camera-off as they were.
    setTrackEnabled(next, 'audio', props.media.audio);
    setTrackEnabled(next, 'video', props.media.video);
    try {
      await replaceLocalStream(next);
    } catch (err) {
      stopStream(next); // the old tracks stay with the call
      if (mountedRef.current) fail(err);
      return;
    }
    if (!mountedRef.current) return stopStream(next);
    onStreamReplaced(next); // stops the old tracks, updates the preview
    setNeedsResume(false);
    setResumeBusy(false);
  }

  // Remember the peer's name for the "Couldn't connect to <name>" message.
  const [peerName, setPeerName] = useState('');
  const currentPeer = 'peer' in state && state.peer?.name ? state.peer.name : '';
  if (currentPeer && currentPeer !== peerName) setPeerName(currentPeer);

  const invalidName = state.kind === 'error' && state.error === 'invalid-name';
  const ended = state.kind === 'ended';
  useEffect(() => {
    if (ended) onEnded();
    else if (invalidName) onInvalidName();
  }, [ended, invalidName, onEnded, onInvalidName]);
  const terminal = state.kind === 'error' && TERMINAL_ERRORS.includes(state.error);
  useEffect(() => {
    if (terminal) onTerminalError();
  }, [terminal, onTerminalError]);

  if (state.kind === 'error') {
    switch (state.error) {
      case 'room-full':
        return (
          <RoomMessage
            title="This call already has two people."
            action={{ label: 'Start a new call', onClick: startNew }}
          />
        );
      case 'invalid-room':
        return (
          <RoomMessage
            title="This link isn't valid"
            action={{ label: 'Start a new call', onClick: startNew }}
          />
        );
      case 'replaced':
        return (
          <RoomMessage
            title="This call is open in another tab."
            action={{ label: 'Use it here', onClick: props.onTakeOver }}
          />
        );
      case 'server-unreachable':
        return (
          <RoomMessage
            title="Can't reach the ClearConnect server."
            action={{ label: 'Try again', onClick: call.retry }}
          />
        );
      case 'peer-connection-failed':
        return (
          <RoomMessage
            title={`Couldn't connect to ${peerName || 'the other person'}. Your networks may be blocking the call.`}
            action={{ label: 'Try again', onClick: props.onRejoin }}
          />
        );
      case 'invalid-name':
        return null; // the effect above returns to pre-join
    }
  }

  return (
    <>
      <InCall
        roomId={props.roomId}
        state={state}
        localStream={props.stream}
        remoteStream={call.remoteStream}
        remoteMedia={call.remoteMedia}
        media={props.media}
        onToggle={(kind) => call.setMediaState(props.onToggle(kind))}
        onHangUp={() => {
          call.hangUp();
          onEnded();
        }}
        onPushSubscribed={pushActive ? undefined : onPushSubscribed}
        resume={
          active && needsResume
            ? { busy: resumeBusy, error: resumeError, onResume: () => void resumeCamera() }
            : null
        }
      />
      {/* Offline never ends or replaces the call: CallSession's own reconnect logic keeps running. */}
      {!online && <OfflineBanner variant="in-call" />}
    </>
  );
}
