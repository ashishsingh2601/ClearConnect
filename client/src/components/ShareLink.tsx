import { useEffect, useRef } from 'react';
import { useCopy } from '../hooks/useCopy';

const btn = 'min-h-11 rounded-lg px-4 font-medium';

export function ShareLink({ url }: { url: string }) {
  const { copied, failed, failCount, copy } = useCopy();
  const inputRef = useRef<HTMLInputElement>(null);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  async function onCopy() {
    await copy(url);
  }

  // Select the text whenever copying failed so the user can copy manually.
  useEffect(() => {
    const input = inputRef.current;
    if (failCount > 0 && input) {
      input.focus();
      input.setSelectionRange(0, url.length);
    }
  }, [failCount, url]);

  async function onShare() {
    try {
      await navigator.share({ title: 'Join my ClearConnect call', url });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      await copy(url);
    }
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <input
        ref={inputRef}
        readOnly
        value={url}
        aria-label="Invite link"
        onFocus={(e) => e.currentTarget.select()}
        className="min-h-11 w-full rounded-lg border border-slate-600 bg-slate-900 px-3 text-base"
      />
      <div className="flex flex-wrap gap-2">
        {canShare && (
          <button type="button" onClick={onShare} className={`${btn} bg-blue-600 text-white`}>
            Share invite
          </button>
        )}
        <button type="button" onClick={onCopy} className={`${btn} bg-slate-700 text-white`}>
          {copied ? 'Copied ✓' : 'Copy link'}
        </button>
      </div>
      {failed && <p role="alert">Couldn't copy. Press Ctrl/⌘+C.</p>}
      <div aria-live="polite" className="sr-only">
        {copied ? 'Link copied' : ''}
      </div>
    </div>
  );
}
