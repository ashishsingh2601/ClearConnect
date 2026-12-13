import { Mic, MicOff, Video as VideoIcon, VideoOff } from 'lucide-react';
import type { MediaState } from '@clearconnect/shared';

interface MediaTogglesProps {
  media: MediaState;
  /** False when the stream has no camera track (audio-only). */
  hasVideo: boolean;
  onToggle: (kind: 'audio' | 'video') => void;
}

const base = 'inline-flex size-12 items-center justify-center rounded-full';

/** Mic and camera toggles; aria-pressed = the device is off. */
export function MediaToggles({ media, hasVideo, onToggle }: MediaTogglesProps) {
  return (
    <>
      <button
        type="button"
        aria-pressed={!media.audio}
        aria-label={media.audio ? 'Mute microphone' : 'Unmute microphone'}
        onClick={() => onToggle('audio')}
        className={`${base} ${media.audio ? 'bg-slate-700' : 'bg-white text-black'}`}
      >
        {media.audio ? <Mic aria-hidden /> : <MicOff aria-hidden />}
      </button>
      <button
        type="button"
        aria-pressed={!media.video}
        aria-label={media.video ? 'Turn camera off' : 'Turn camera on'}
        onClick={() => onToggle('video')}
        disabled={!hasVideo}
        className={`${base} ${media.video ? 'bg-slate-700' : 'bg-white text-black'} disabled:opacity-40`}
      >
        {media.video ? <VideoIcon aria-hidden /> : <VideoOff aria-hidden />}
      </button>
    </>
  );
}
