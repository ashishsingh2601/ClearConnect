export type MediaErrorKind =
  'denied' | 'no-device' | 'in-use' | 'insecure' | 'unsupported' | 'unknown';

export class LocalMediaError extends Error {
  readonly kind: MediaErrorKind;
  constructor(kind: MediaErrorKind, cause?: unknown) {
    super(`Local media unavailable: ${kind}`, { cause });
    this.name = 'LocalMediaError';
    this.kind = kind;
  }
}

export const MEDIA_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true },
  video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
};

export function isCallSupported(): boolean {
  return (
    typeof RTCPeerConnection !== 'undefined' &&
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}

export function classifyMediaError(err: unknown): MediaErrorKind {
  const name =
    typeof err === 'object' && err !== null && 'name' in err
      ? String((err as { name: unknown }).name)
      : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return typeof window !== 'undefined' && !window.isSecureContext ? 'insecure' : 'denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'no-device';
    case 'NotReadableError':
    case 'AbortError':
      return 'in-use';
    default:
      return 'unknown';
  }
}

export async function acquireMedia(opts: { video?: boolean } = {}): Promise<MediaStream> {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    throw new LocalMediaError(window.isSecureContext === false ? 'insecure' : 'unsupported');
  }
  const constraints: MediaStreamConstraints =
    opts.video === false ? { audio: MEDIA_CONSTRAINTS.audio, video: false } : MEDIA_CONSTRAINTS;
  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    throw new LocalMediaError(classifyMediaError(err), err);
  }
}

export function setTrackEnabled(
  stream: MediaStream,
  kind: 'audio' | 'video',
  enabled: boolean,
): void {
  const tracks = kind === 'audio' ? stream.getAudioTracks() : stream.getVideoTracks();
  for (const t of tracks) t.enabled = enabled;
}

export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((t) => t.stop());
}
