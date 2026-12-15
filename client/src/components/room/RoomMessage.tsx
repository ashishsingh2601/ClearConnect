import { Link } from 'react-router';
import { useFocusOnMount } from '../../hooks/useFocusOnMount';

interface RoomMessageProps {
  title: string;
  action?: { label: string; onClick: () => void };
  /** Focus the heading on mount (default true; off for the first screen of a page load). */
  focus?: boolean;
}

/** Full-screen message with an optional recovery action and a "Back to home" link. */
export function RoomMessage({ title, action, focus = true }: RoomMessageProps) {
  const headingRef = useFocusOnMount<HTMLHeadingElement>(focus);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-4 p-safe-6 text-center">
      <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
        {title}
      </h1>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="min-h-12 w-full rounded-lg bg-indigo-500 px-4 text-base font-medium text-white"
        >
          {action.label}
        </button>
      )}
      <Link to="/" className="inline-flex min-h-12 items-center px-4 underline">
        Back to home
      </Link>
    </main>
  );
}
