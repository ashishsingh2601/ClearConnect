import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import type { PushSubscriptionData } from '@clearconnect/shared';
import { primeJoinAlertAudio } from './joinedFallback';
import {
  getPushKey,
  isPushDeclined,
  notificationPermission,
  pushSupported,
  requestNotificationPermission,
  subscribe,
} from './push';

/** Push could be offered: supported here, never declined, permission not decided yet. */
function canAsk(): boolean {
  return pushSupported() && !isPushDeclined() && notificationPermission() === 'default';
}

/**
 * "Notify me when someone joins" on the waiting screen. Shown only when push works here, the
 * server has push enabled, and the user hasn't decided on notifications yet. Asks permission only
 * when tapped; on success hands the subscription to `onSubscribed` and goes away.
 */
export function NotifyButton({
  onSubscribed,
}: {
  onSubscribed: (sub: PushSubscriptionData) => void;
}) {
  const [eligible] = useState(canAsk);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!eligible) return;
    let live = true;
    void getPushKey().then((k) => {
      if (live) setKey(k);
    });
    return () => {
      live = false;
    };
  }, [eligible]);

  if (!eligible || !key || done) return null;

  async function onClick() {
    if (!key) return;
    primeJoinAlertAudio(); // a user gesture: lets the fallback chime play if push fails later
    setBusy(true);
    const permission = await requestNotificationPermission();
    if (permission === 'granted') {
      const sub = await subscribe(key);
      if (sub) onSubscribed(sub);
    }
    setBusy(false);
    // Asked and answered (or dismissed): only a still-undecided permission keeps the button.
    if (notificationPermission() !== 'default' || isPushDeclined()) setDone(true);
  }

  return (
    <button
      type="button"
      onClick={() => void onClick()}
      disabled={busy}
      className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg border border-slate-500 px-4 text-base font-medium disabled:opacity-50"
    >
      <Bell aria-hidden className="size-5" />
      Notify me when someone joins
    </button>
  );
}
