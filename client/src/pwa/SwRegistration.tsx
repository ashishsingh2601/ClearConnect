import { useRegisterSW } from 'virtual:pwa-register/react';

/** Registers the service worker (prompt mode: never auto-reloads). Renders nothing. */
export function SwRegistration() {
  useRegisterSW();
  return null;
}
