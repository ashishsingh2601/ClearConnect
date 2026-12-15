import { useState, useSyncExternalStore } from 'react';

/** Chromium's `beforeinstallprompt` event (not in lib.dom). */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const IOS_HINT_KEY = 'cc.iosHintDismissed';

// The prompt event can fire before Home mounts (or while on a room page), so it's captured at
// module load and kept until it's used or the app is installed.
let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function setDeferred(next: BeforeInstallPromptEvent | null) {
  deferred = next;
  listeners.forEach((l) => l());
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep the browser's mini-infobar away; the Install app button takes over
    setDeferred(e as BeforeInstallPromptEvent);
  });
  window.addEventListener('appinstalled', () => setDeferred(null));
}

/** Test-only: forget a captured prompt. */
export function resetInstallPromptForTests(): void {
  setDeferred(null);
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}
const getSnapshot = () => deferred;
const getServerSnapshot = () => null;

function isStandalone(): boolean {
  const media =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return media || iosStandalone;
}

/** iPhone/iPad Safari. iPadOS reports a Mac UA, told apart by touch support. */
function isIosSafari(): boolean {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  // Chrome/Firefox/Edge/Opera on iOS put their own token in the UA.
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
}

function readDismissed(): boolean {
  try {
    return localStorage.getItem(IOS_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function useInstallPrompt(): {
  canInstall: boolean;
  install(): Promise<void>;
  showIosHint: boolean;
  dismissIosHint(): void;
} {
  const prompt = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [standalone] = useState(isStandalone);
  const [iosSafari] = useState(isIosSafari);
  const [dismissed, setDismissed] = useState(readDismissed);

  async function install() {
    if (!deferred) return;
    const e = deferred;
    setDeferred(null); // a prompt can only be shown once, whatever the outcome
    try {
      await e.prompt();
      await e.userChoice;
    } catch {
      // the browser refused or the prompt went stale: nothing to do, the button is already gone
    }
  }

  function dismissIosHint() {
    setDismissed(true);
    try {
      localStorage.setItem(IOS_HINT_KEY, '1');
    } catch {
      // storage blocked: the hint stays hidden for this visit only
    }
  }

  return {
    canInstall: prompt !== null && !standalone,
    install,
    showIosHint: iosSafari && !standalone && !dismissed,
    dismissIosHint,
  };
}
