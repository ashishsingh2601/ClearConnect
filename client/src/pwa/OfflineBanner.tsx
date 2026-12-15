import { WifiOff } from 'lucide-react';

/**
 * blocking: before a call (Home, pre-join) — calls can't start.
 * in-call: small and non-blocking over the call UI; the call keeps running and reconnects by itself.
 */
export function OfflineBanner({ variant }: { variant: 'blocking' | 'in-call' }) {
  if (variant === 'blocking') {
    return (
      <p
        role="alert"
        className="flex items-center gap-2 rounded-lg border border-amber-500/60 bg-amber-950/60 px-3 py-2 text-sm text-amber-100"
      >
        <WifiOff aria-hidden className="size-4 shrink-0" />
        You're offline. Calls need an internet connection.
      </p>
    );
  }
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(max(1rem,env(safe-area-inset-bottom))+4.5rem)] z-40 flex justify-center px-4">
      <p
        role="status"
        className="flex items-center gap-2 rounded-full bg-black/75 px-3 py-1.5 text-sm text-amber-100"
      >
        <WifiOff aria-hidden className="size-4 shrink-0" />
        You're offline — trying to reconnect…
      </p>
    </div>
  );
}
