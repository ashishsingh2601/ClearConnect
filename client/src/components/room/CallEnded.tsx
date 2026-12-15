import { Link } from 'react-router';
import { useFocusOnMount } from '../../hooks/useFocusOnMount';

export function CallEnded({ onRejoin }: { onRejoin: () => void }) {
  const headingRef = useFocusOnMount<HTMLHeadingElement>();
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-4 p-safe-6 text-center">
      <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none">
        Call ended
      </h1>
      <button
        type="button"
        onClick={onRejoin}
        className="min-h-12 w-full rounded-lg bg-indigo-500 px-4 text-base font-medium text-white"
      >
        Rejoin
      </button>
      <Link to="/" className="inline-flex min-h-12 items-center px-4 underline">
        Back to home
      </Link>
    </main>
  );
}
