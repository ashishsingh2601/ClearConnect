import { useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { isCallActive, useCallActive } from './callActivity';

/**
 * Registers the service worker (prompt mode) and offers "Update available — Reload" when a new
 * one is waiting. Held while a call is active; never reloads a tab that is in a call. Mounted once
 * in App.
 *
 * The plugin calls `onNeedReload` in every open tab once the new worker takes control (e.g. Reload
 * was clicked in another tab); its default is `location.reload()`, which would end a call. Here a
 * tab with no call reloads at once; a tab in a call keeps going and shows the toast once the call
 * is over (not an automatic reload, which would discard the call-ended screen).
 */
export function UpdateToast() {
  const [takenOver, setTakenOver] = useState(false);
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onNeedReload() {
      if (isCallActive()) setTakenOver(true);
      else window.location.reload();
    },
  });
  const callActive = useCallActive();
  if (!(needRefresh || takenOver) || callActive) return null;
  // Once the new worker controls the page there is nothing left waiting: just reload.
  const reload = () => (takenOver ? window.location.reload() : void updateServiceWorker(true));
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 flex justify-center px-4">
      <div
        role="status"
        className="pointer-events-auto flex items-center gap-3 rounded-lg border border-slate-600 bg-slate-900 py-2 pr-2 pl-4 text-sm text-[#e8eaf0] shadow-lg"
      >
        <span>Update available</span>
        <button
          type="button"
          onClick={reload}
          className="min-h-12 rounded-lg bg-indigo-500 px-4 font-medium text-white"
        >
          Reload
        </button>
      </div>
    </div>
  );
}
