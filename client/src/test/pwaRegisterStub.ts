// Vitest stand-in for `virtual:pwa-register/react` (the virtual module only exists inside the
// vite-plugin-pwa build). Aliased in vitest.config.ts; tests that care mock it with vi.mock.
import { useState } from 'react';

export function useRegisterSW() {
  const needRefresh = useState(false);
  const offlineReady = useState(false);
  return { needRefresh, offlineReady, updateServiceWorker: async () => {} };
}
