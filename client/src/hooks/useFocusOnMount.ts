import { useEffect, useRef } from 'react';

/** Focus the returned element once when the component mounts (if `enabled`). */
export function useFocusOnMount<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (enabled) ref.current?.focus();
    // Mount only: later prop changes must not steal focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ref;
}
