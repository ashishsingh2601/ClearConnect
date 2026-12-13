import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  generateRoomId,
  isValidRoomId,
  normalizeName,
  type MediaState,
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
import { PreJoin, type MediaProblem } from '../components/room/PreJoin';
import { RoomMessage } from '../components/room/RoomMessage';
import { getSavedName, saveName } from '../lib/storage';

type Kind = 'audio' | 'video';

function useStartNewCall() {
  const navigate = useNavigate();
  return () => void navigate(`/r/${generateRoomId()}`);
}

/** Route element for /r/:roomId. Keyed so a different room starts from a clean slate. */
export function Room() {
  const { roomId = '' } = useParams();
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

/** prejoin → call → ended. Owns the local stream; stops its tracks when the page unmounts. */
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

  async function enableMedia(opts: { video?: boolean } = {}) {
    setBusy(true);
    try {
      const s = await acquireMedia(opts.video === false ? { video: false } : {});
      if (!mountedRef.current) {
        stopStream(s);
        return;
      }
      if (streamRef.current && streamRef.current !== s) stopStream(streamRef.current);
      streamRef.current = s;
      setStream(s);
      setMedia(mediaOf(s));
      setProblem(null);
    } catch (err) {
      if (!mountedRef.current) return;
      const kind = err instanceof LocalMediaError ? err.kind : classifyMediaError(err);
      setProblem({ kind, audioOnly: opts.video === false });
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
    if (!n || !stream) return;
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
  // Stable so CallScreen's effect only re-runs when the call state changes.
  const onEnded = useCallback(() => setPhase('ended'), []);
  const onInvalidName = useCallback(() => {
    setNameRejected(true);
    backToPreJoin();
  }, [backToPreJoin]);
  const onRejoin = useCallback(() => setAttempt((a) => a + 1), []);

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
}

/** One call attempt: remounted (new key) for "Try again", which creates a fresh CallSession. */
function CallScreen(props: CallScreenProps) {
  const { onEnded, onInvalidName } = props;
  const startNew = useStartNewCall();
  const call = useCall({
    roomId: props.roomId,
    name: props.name,
    localStream: props.stream,
    enabled: true,
    initialMedia: props.media,
  });
  const { state } = call;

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
    />
  );
}
