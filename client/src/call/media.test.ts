import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LocalMediaError,
  MEDIA_CONSTRAINTS,
  acquireMedia,
  classifyMediaError,
  isCallSupported,
  setTrackEnabled,
  stopStream,
} from './media';

type FakeTrack = { kind: 'audio' | 'video'; enabled: boolean; stop: ReturnType<typeof vi.fn> };

function fakeStream(): MediaStream {
  const tracks: FakeTrack[] = [
    { kind: 'audio', enabled: true, stop: vi.fn() },
    { kind: 'video', enabled: true, stop: vi.fn() },
  ];
  return {
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
  } as unknown as MediaStream;
}

function stubMediaDevices(getUserMedia: unknown) {
  Object.defineProperty(navigator, 'mediaDevices', {
    value: getUserMedia === undefined ? undefined : { getUserMedia },
    configurable: true,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('classifyMediaError', () => {
  const cases: [string, string][] = [
    ['NotAllowedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'no-device'],
    ['OverconstrainedError', 'no-device'],
    ['NotReadableError', 'in-use'],
    ['AbortError', 'in-use'],
    ['WeirdError', 'unknown'],
  ];
  it.each(cases)('%s -> %s', (name, kind) => {
    vi.stubGlobal('isSecureContext', true);
    expect(classifyMediaError(new DOMException('x', name))).toBe(kind);
  });

  it('reports insecure when denied outside a secure context', () => {
    vi.stubGlobal('isSecureContext', false);
    expect(classifyMediaError(new DOMException('x', 'NotAllowedError'))).toBe('insecure');
  });

  it('non-errors are unknown', () => {
    expect(classifyMediaError(null)).toBe('unknown');
    expect(classifyMediaError('boom')).toBe('unknown');
  });
});

describe('isCallSupported', () => {
  it('needs RTCPeerConnection and getUserMedia', () => {
    stubMediaDevices(vi.fn());
    vi.stubGlobal('RTCPeerConnection', undefined);
    expect(isCallSupported()).toBe(false);
    vi.stubGlobal('RTCPeerConnection', class {});
    expect(isCallSupported()).toBe(true);
    stubMediaDevices(undefined);
    expect(isCallSupported()).toBe(false);
  });
});

describe('MEDIA_CONSTRAINTS', () => {
  it('uses the specified values', () => {
    expect(MEDIA_CONSTRAINTS).toEqual({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
  });
});

describe('acquireMedia', () => {
  it('throws LocalMediaError(denied) on NotAllowedError', async () => {
    vi.stubGlobal('isSecureContext', true);
    stubMediaDevices(vi.fn().mockRejectedValue(new DOMException('x', 'NotAllowedError')));
    const err = await acquireMedia().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LocalMediaError);
    expect((err as LocalMediaError).kind).toBe('denied');
  });

  it('throws unsupported when mediaDevices is missing', async () => {
    stubMediaDevices(undefined);
    const err = await acquireMedia().catch((e: unknown) => e);
    expect((err as LocalMediaError).kind).toBe('unsupported');
  });

  it('requests audio only with video:false', async () => {
    const gum = vi.fn().mockResolvedValue(fakeStream());
    stubMediaDevices(gum);
    await acquireMedia({ video: false });
    expect(gum).toHaveBeenCalledWith({ audio: MEDIA_CONSTRAINTS.audio, video: false });
  });

  it('requests full constraints by default', async () => {
    const gum = vi.fn().mockResolvedValue(fakeStream());
    stubMediaDevices(gum);
    await acquireMedia();
    expect(gum).toHaveBeenCalledWith(MEDIA_CONSTRAINTS);
  });
});

describe('setTrackEnabled', () => {
  it('flips only the matching kind', () => {
    const s = fakeStream();
    setTrackEnabled(s, 'video', false);
    expect(s.getVideoTracks()[0]?.enabled).toBe(false);
    expect(s.getAudioTracks()[0]?.enabled).toBe(true);
  });
});

describe('stopStream', () => {
  it('tolerates null/undefined and stops every track', () => {
    expect(() => stopStream(undefined)).not.toThrow();
    expect(() => stopStream(null)).not.toThrow();
    const s = fakeStream();
    stopStream(s);
    for (const t of s.getTracks()) expect(t.stop).toHaveBeenCalled();
  });
});
