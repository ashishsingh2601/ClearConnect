import { isValidRoomId } from '@clearconnect/shared';

function extractCandidate(text: string): string {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return text;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  const i = segments.indexOf('r');
  if (i !== 0 || segments.length !== 2) return '';
  return segments[1] ?? '';
}

export function parseRoomInput(raw: string): string | null {
  const candidate = extractCandidate(raw.trim().toLowerCase());
  return isValidRoomId(candidate) ? candidate : null;
}

export function roomUrl(roomId: string): string {
  return `${location.origin}/r/${roomId}`;
}
