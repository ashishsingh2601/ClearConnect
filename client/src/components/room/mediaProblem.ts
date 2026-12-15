import type { MediaErrorKind } from '../../call/media';

export interface MediaProblem {
  kind: MediaErrorKind;
  /** The failed attempt was already audio-only. */
  audioOnly: boolean;
}

/** User-facing copy for a camera/microphone failure (pre-join and "Tap to resume camera"). */
export function mediaProblemText(p: MediaProblem): string {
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
