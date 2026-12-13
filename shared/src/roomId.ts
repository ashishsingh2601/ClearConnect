export const ROOM_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const ROOM_ID_RE = /^[a-hjkmnp-z2-9]{3}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{3}$/;

const LIMIT = 256 - (256 % ROOM_ALPHABET.length); // 248; reject >= LIMIT for uniformity

function randomChars(n: number): string {
  let out = '';
  while (out.length < n) {
    const bytes = new Uint8Array(n * 2);
    (
      globalThis as unknown as { crypto: { getRandomValues(a: Uint8Array): Uint8Array } }
    ).crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b >= LIMIT) continue;
      out += ROOM_ALPHABET.charAt(b % ROOM_ALPHABET.length);
      if (out.length === n) break;
    }
  }
  return out;
}

export function generateRoomId(): string {
  const c = randomChars(10);
  return `${c.slice(0, 3)}-${c.slice(3, 7)}-${c.slice(7)}`;
}

export function isValidRoomId(s: unknown): s is string {
  return typeof s === 'string' && ROOM_ID_RE.test(s);
}
