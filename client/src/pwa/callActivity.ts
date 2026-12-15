import { useSyncExternalStore } from 'react';

// Whether the user is in (or connecting to) a call. Room writes it; the update toast reads it so an
// update never interrupts a call.
let active = false;
const listeners = new Set<() => void>();

export function setCallActive(next: boolean): void {
  if (next === active) return;
  active = next;
  listeners.forEach((l) => l());
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

const getSnapshot = () => active;

/** Current value, read outside React (e.g. from a service-worker callback). */
export function isCallActive(): boolean {
  return active;
}

export function useCallActive(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
