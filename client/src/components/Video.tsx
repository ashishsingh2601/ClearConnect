import { useEffect, useRef, useState } from 'react';

interface VideoProps {
  stream: MediaStream | null;
  label: string;
  muted?: boolean;
  mirrored?: boolean;
  className?: string;
}

/** A <video> bound to a MediaStream. srcObject is (re)set whenever `stream` changes. */
export function Video({
  stream,
  label,
  muted = false,
  mirrored = false,
  className = '',
}: VideoProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);
  // A new stream (or none) starts unblocked; reset during render, not in an effect.
  const [boundStream, setBoundStream] = useState(stream);
  if (boundStream !== stream) {
    setBoundStream(stream);
    setBlocked(false);
  }

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    if (!stream) return;
    let live = true;
    // autoPlay alone fails silently when sound is blocked; play() tells us.
    const p = el.play() as Promise<void> | undefined;
    p?.then(
      () => live && setBlocked(false),
      (err: unknown) => {
        if (live && !muted && err instanceof DOMException && err.name === 'NotAllowedError') {
          setBlocked(true);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [stream, muted]);

  function startAudio() {
    const p = ref.current?.play() as Promise<void> | undefined;
    p?.then(
      () => setBlocked(false),
      () => undefined,
    );
  }

  return (
    <div className={`relative overflow-hidden ${className}`}>
      <video
        ref={ref}
        aria-label={label}
        autoPlay
        playsInline
        muted={muted}
        className={`h-full w-full object-cover ${mirrored ? '-scale-x-100' : ''}`}
      >
        <track kind="captions" />
      </video>
      {blocked && (
        <button
          type="button"
          onClick={startAudio}
          className="absolute inset-0 m-auto h-fit min-h-11 w-fit rounded-lg bg-white px-4 font-medium text-black"
        >
          Tap to start audio
        </button>
      )}
    </div>
  );
}
