import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useFocusOnMount } from '../../hooks/useFocusOnMount';

interface RoomMessageProps {
  title: string;
  children?: ReactNode;
  action?: { label: string; onClick: () => void };
  /** Show a "Back to home" link (default true). */
  home?: boolean;
  /** Focus the heading on mount (default true; off for the first screen of a page load). */
  focus?: boolean;
}

/** Full-screen message with an optional recovery action (errors, invalid links). */
export function RoomMessage({
  title,
  children,
  action,
  home = true,
  focus = true,
}: RoomMessageProps) {
  const headingRef = useFocusOnMount<HTMLHeadingElement>(focus);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
        {title}
      </h1>
      {children}
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="min-h-12 w-full rounded-lg bg-indigo-500 px-4 text-base font-medium text-white"
        >
          {action.label}
        </button>
      )}
      {home && (
        <Link to="/" className="inline-flex min-h-12 items-center px-4 underline">
          Back to home
        </Link>
      )}
    </main>
  );
}
