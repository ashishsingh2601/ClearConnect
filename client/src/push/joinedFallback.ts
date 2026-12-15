/** Two short rising tones, ~450 ms in all. Generated, no audio asset. */
function playChime(): void {
  const Ctx: typeof AudioContext | undefined =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (typeof Ctx !== 'function') return;
  const ctx = new Ctx();
  void ctx.resume?.().catch(() => undefined);
  const t0 = ctx.currentTime;
  const tones: [freq: number, start: number, end: number][] = [
    [880, 0, 0.2],
    [1320, 0.22, 0.45],
  ];
  for (const [freq, start, end] of tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t0 + start);
    gain.gain.setValueAtTime(0.0001, t0 + start);
    gain.gain.linearRampToValueAtTime(0.2, t0 + start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + end);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0 + start);
    osc.stop(t0 + end);
  }
  setTimeout(() => void ctx.close().catch(() => undefined), 700);
}

/**
 * In-page "<name> joined" alert for when push isn't there to do it: only while the page is hidden.
 * Chime + vibrate where allowed, and the tab title becomes "● <name> joined" until the page is
 * visible again. Returns a cleanup that restores the title (safe to call more than once).
 */
export function notifyJoinedFallback(name: string): () => void {
  if (!document.hidden) return () => undefined;

  const original = document.title;
  const alertTitle = `● ${name} joined`;
  document.title = alertTitle;
  try {
    playChime();
  } catch {
    // audio blocked or unavailable
  }
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate(200);
  } catch {
    // not allowed here
  }

  let done = false;
  const restore = () => {
    if (done) return;
    done = true;
    document.removeEventListener('visibilitychange', onVisibility);
    if (document.title === alertTitle) document.title = original; // unless something else changed it
  };
  const onVisibility = () => {
    if (!document.hidden) restore();
  };
  document.addEventListener('visibilitychange', onVisibility);
  return restore;
}
