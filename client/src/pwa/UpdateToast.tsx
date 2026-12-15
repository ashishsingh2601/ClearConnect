import { useRegisterSW } from 'virtual:pwa-register/react';
import { useCallActive } from './callActivity';

/**
 * Registers the service worker (prompt mode) and offers "Update available — Reload" when a new
 * one is waiting. Held while a call is active; never reloads on its own. Mounted once in App.
 */
export function UpdateToast() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  const callActive = useCallActive();
  if (!needRefresh || callActive) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 flex justify-center px-4">
      <div
        role="status"
        className="pointer-events-auto flex items-center gap-3 rounded-lg border border-slate-600 bg-slate-900 py-2 pr-2 pl-4 text-sm text-[#e8eaf0] shadow-lg"
      >
        <span>Update available</span>
        <button
          type="button"
          onClick={() => void updateServiceWorker(true)}
          className="min-h-12 rounded-lg bg-indigo-500 px-4 font-medium text-white"
        >
          Reload
        </button>
      </div>
    </div>
  );
}
