import type { FormEvent } from 'react';
import { NAME_MAX, normalizeName, type MediaState } from '@clearconnect/shared';
import type { MediaErrorKind } from '../../call/media';
import { roomUrl } from '../../lib/roomInput';
import { useFocusOnMount } from '../../hooks/useFocusOnMount';
import { OfflineBanner } from '../../pwa/OfflineBanner';
import { ShareLink } from '../ShareLink';
import { Video } from '../Video';
import { MediaToggles } from './MediaToggles';

export interface MediaProblem {
  kind: MediaErrorKind;
  /** The failed attempt was already audio-only. */
  audioOnly: boolean;
}

interface PreJoinProps {
  roomId: string;
  stream: MediaStream | null;
  media: MediaState;
  problem: MediaProblem | null;
  busy: boolean;
  name: string;
  nameRejected: boolean;
  onNameChange: (name: string) => void;
  onEnableMedia: (opts?: { video?: boolean }) => void;
  onToggle: (kind: 'audio' | 'video') => void;
  onJoin: () => void;
  /** Focus the heading on mount (when returning here, not on first page load). */
  focusHeading?: boolean;
  /** No network: show the offline banner and keep Join disabled (camera preview still works). */
  offline?: boolean;
}

const primary =
  'min-h-12 w-full rounded-lg bg-indigo-500 px-4 text-base font-medium text-white disabled:opacity-50';
const secondary = 'min-h-12 w-full rounded-lg border border-slate-500 px-4 text-base font-medium';

function problemText(p: MediaProblem): string {
  switch (p.kind) {
    case 'denied':
      return "Camera and microphone are blocked. Allow them in your browser's site settings, then try again.";
    case 'no-device':
      return p.audioOnly ? 'No microphone found.' : 'No camera found.';
    case 'in-use':
      return 'Your camera is being used by another app. Close it and try again.';
    default:
      return "Couldn't turn on your camera and microphone.";
  }
}

export function PreJoin(props: PreJoinProps) {
  const { stream, media, problem, busy, name } = props;
  const canJoin = !props.offline && !!stream && normalizeName(name) !== null;
  const headingRef = useFocusOnMount<HTMLHeadingElement>(props.focusHeading ?? false);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (canJoin) props.onJoin();
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-5 p-safe-6">
      <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none">
        Ready to join?
      </h1>
      <p className="text-slate-300">ClearConnect needs your camera and microphone for the call.</p>
      {props.offline && <OfflineBanner variant="blocking" />}

      {stream ? (
        <>
          <Video
            stream={stream}
            muted
            mirrored
            label="Your camera preview"
            className="aspect-video w-full rounded-lg bg-slate-900"
          />
          <div className="flex justify-center gap-4">
            <MediaToggles
              media={media}
              hasVideo={stream.getVideoTracks().length > 0}
              onToggle={props.onToggle}
            />
          </div>
        </>
      ) : problem ? (
        <div className="flex flex-col gap-3">
          <p role="alert" className="text-red-300">
            {problemText(problem)}
          </p>
          {problem.kind === 'no-device' && !problem.audioOnly && (
            <button
              type="button"
              disabled={busy}
              onClick={() => props.onEnableMedia({ video: false })}
              className={primary}
            >
              Join with audio only
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => props.onEnableMedia()}
            className={secondary}
          >
            Try again
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => props.onEnableMedia()}
          className={primary}
        >
          Turn on camera & mic
        </button>
      )}

      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <label htmlFor="name-input" className="text-sm text-slate-300">
          Your name
        </label>
        <input
          id="name-input"
          value={name}
          maxLength={NAME_MAX}
          autoComplete="name"
          aria-invalid={props.nameRejected}
          aria-describedby={props.nameRejected ? 'name-error' : undefined}
          onChange={(e) => props.onNameChange(e.target.value)}
          className="min-h-12 w-full rounded-lg border border-slate-600 bg-slate-900 px-3 text-base text-white"
        />
        {props.nameRejected && (
          <p id="name-error" role="alert" className="text-sm text-red-300">
            That name can't be used. Try a different one.
          </p>
        )}
        <button type="submit" disabled={!canJoin} className={primary}>
          Join
        </button>
      </form>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm text-slate-300">Invite someone</h2>
        <ShareLink url={roomUrl(props.roomId)} />
      </section>
    </main>
  );
}
