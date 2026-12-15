import { Download, X } from 'lucide-react';
import { useInstallPrompt } from './useInstallPrompt';

/** Home only: "Install app" (Chromium) or the iOS Add to Home Screen hint. */
export function InstallControls() {
  const { canInstall, install, showIosHint, dismissIosHint } = useInstallPrompt();
  if (!canInstall && !showIosHint) return null;
  return (
    <div className="flex flex-col gap-3">
      {canInstall && (
        <button
          type="button"
          onClick={() => void install()}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border border-slate-600 px-4 text-base font-medium text-slate-200"
        >
          <Download aria-hidden className="size-5" />
          Install app
        </button>
      )}
      {showIosHint && (
        <div className="flex items-center gap-2 rounded-lg border border-slate-600 py-1 pr-1 pl-3 text-sm text-slate-400">
          <p className="flex-1">Install: tap Share, then Add to Home Screen.</p>
          <button
            type="button"
            onClick={dismissIosHint}
            aria-label="Dismiss install hint"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg"
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>
      )}
    </div>
  );
}
