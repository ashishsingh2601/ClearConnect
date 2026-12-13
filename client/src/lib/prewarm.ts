import { SIGNALING_URL } from './config';

let warmed = false;

/**
 * Fire-and-forget GET /healthz, once per page load, so a sleeping Render instance starts waking
 * while the user is still on Home or the pre-join screen. Errors are ignored.
 */
export function prewarmSignaling(
  url: string = SIGNALING_URL,
  fetchFn: (input: string, init?: RequestInit) => Promise<Response> = (i, init) => fetch(i, init),
): void {
  if (warmed || !url) return;
  warmed = true;
  try {
    fetchFn(`${url}/healthz`, { cache: 'no-store' }).catch(() => {});
  } catch {
    // ignore: this is only a hint
  }
}

export function resetPrewarmForTests(): void {
  warmed = false;
}
