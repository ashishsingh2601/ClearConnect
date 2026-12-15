import { Camera, PhoneOff } from 'lucide-react';
import type { MediaState, PushSubscriptionData } from '@clearconnect/shared';
import type { CallState } from '../../call/CallSession';
import { useFocusOnMount } from '../../hooks/useFocusOnMount';
import { roomUrl } from '../../lib/roomInput';
import { ShareLink } from '../ShareLink';
import { Video } from '../Video';
import { NotifyButton } from '../../push/NotifyButton';
import { MediaToggles } from './MediaToggles';

interface InCallProps {
  roomId: string;
  state: CallState;
  localStream: MediaStream;
  remoteStream: MediaStream | null;
  remoteMedia: MediaState;
  media: MediaState;
  onToggle: (kind: 'audio' | 'video') => void;
  onHangUp: () => void;
  /** Offer "Notify me when someone joins" while waiting; omitted when push is already active. */
  onPushSubscribed?: (sub: PushSubscriptionData) => void;
  /** The local tracks were killed in the background: offer "Tap to resume camera". */
  resume?: { busy: boolean; error: string | null; onResume: () => void } | null;
}

function statusText(state: CallState): string | null {
  switch (state.kind) {
    case 'waiting':
      return 'Waiting for someone to join';
    case 'connecting-peer':
      return state.peer.name ? `Connecting to ${state.peer.name}…` : 'Connecting…';
    case 'reconnecting':
      return 'Reconnecting…';
    case 'waking':
      return 'Waking up the server… this can take up to a minute.';
    case 'connected':
      return null;
    default:
      return 'Connecting…';
  }
}

export function InCall(props: InCallProps) {
  const { state, remoteMedia } = props;
  const connected = state.kind === 'connected';
  const peerName = connected ? state.peer.name : '';
  const status = statusText(state);
  const hangUpRef = useFocusOnMount<HTMLButtonElement>();

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-black text-white">
      <Video
        stream={props.remoteStream}
        label={peerName ? `Video from ${peerName}` : 'Remote video'}
        className="absolute inset-0 h-full w-full"
      />

      {connected && (
        <div className="absolute top-[max(0.75rem,env(safe-area-inset-top))] left-3 flex max-w-[60%] items-center gap-2">
          <p className="truncate rounded bg-black/60 px-2 py-1 text-sm">{peerName}</p>
          {!remoteMedia.audio && (
            <span className="rounded bg-red-600 px-2 py-1 text-xs font-medium">muted</span>
          )}
        </div>
      )}

      <div className="absolute inset-x-0 top-1/4 mx-auto flex w-full max-w-md flex-col items-center gap-3 px-6 text-center">
        {/* Always mounted so screen readers announce every change. */}
        <div role="status" aria-live="polite" className="flex flex-col items-center gap-1">
          {state.kind === 'waiting' && state.lastLeft && (
            <p className="text-slate-300">{`${state.lastLeft} left`}</p>
          )}
          {status !== null && <p className="text-lg font-medium">{status}</p>}
        </div>
        {state.kind === 'waiting' && <ShareLink url={roomUrl(props.roomId)} />}
        {state.kind === 'waiting' && props.onPushSubscribed && (
          <NotifyButton onSubscribed={props.onPushSubscribed} />
        )}
        {props.resume && (
          <>
            <button
              type="button"
              onClick={props.resume.onResume}
              disabled={props.resume.busy}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-indigo-500 px-5 text-base font-medium text-white disabled:opacity-50"
            >
              <Camera aria-hidden className="size-5" />
              Tap to resume camera
            </button>
            {props.resume.error && (
              <p role="alert" className="rounded bg-black/60 px-3 py-2 text-sm">
                {props.resume.error}
              </p>
            )}
          </>
        )}
      </div>

      <Video
        stream={props.localStream}
        muted
        mirrored
        label="Your camera"
        className="absolute top-[max(0.75rem,env(safe-area-inset-top))] right-3 aspect-[3/4] w-1/4 max-w-40 rounded-lg bg-slate-900 shadow-lg"
      />

      <div className="absolute inset-x-0 bottom-0 flex justify-center gap-4 bg-gradient-to-t from-black/70 px-4 pt-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <MediaToggles
          media={props.media}
          hasVideo={props.localStream.getVideoTracks().length > 0}
          onToggle={props.onToggle}
        />
        <button
          ref={hangUpRef}
          type="button"
          onClick={props.onHangUp}
          className="inline-flex min-h-12 items-center gap-2 rounded-full bg-red-600 px-5 font-medium"
        >
          <PhoneOff aria-hidden />
          Hang up
        </button>
      </div>
    </main>
  );
}
