import { isValidRoomId } from '@clearconnect/shared';

const ID_PATTERN = '[a-hjkmnp-z2-9]{3}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{3}';
const LINK_RE = new RegExp(`/r/(${ID_PATTERN})(?=$|[/?#\\s])`);

export function parseRoomInput(raw: string): string | null {
  const text = raw.trim().toLowerCase();
  if (isValidRoomId(text)) return text;
  const match = LINK_RE.exec(text);
  const id = match?.[1];
  return id && isValidRoomId(id) ? id : null;
}

export function roomUrl(roomId: string): string {
  return `${location.origin}/r/${roomId}`;
}
