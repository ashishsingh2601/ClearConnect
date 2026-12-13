import { describe, expect, it } from 'vitest';
import { parseRoomInput } from './roomInput';

const ID = 'abc-defg-hjk';

describe('parseRoomInput', () => {
  it.each([
    [ID],
    ['  ABC-DEFG-HJK '],
    [`https://clearconnect.netlify.app/r/${ID}`],
    [`https://clearconnect.netlify.app/r/${ID}/`],
    [`https://clearconnect.netlify.app/r/${ID}?x=1#y`],
    [`  HTTPS://ClearConnect.netlify.app/r/${ID.toUpperCase()}/?x=1  `],
    [`http://localhost:5173/r/${ID}#frag`],
    [`clearconnect.netlify.app/r/${ID}`],
    [`/r/${ID}`],
    [`Join my call: https://clearconnect.netlify.app/r/${ID} thanks`],
    [`join me clearconnect.netlify.app/r/${ID.toUpperCase()}/?x=1 ok`],
    [`https://evil.com/x/r/${ID}/extra`],
  ])('normalizes %j to the room id', (raw) => {
    expect(parseRoomInput(raw)).toBe(ID);
  });

  it.each([
    ['https://evil.com/notroom'],
    ['https://evil.com/r/'],
    ['hello'],
    [''],
    ['   '],
    ['abc-defg-hjkk'],
    [`/r/${ID}x`],
    ['join my call please'],
    ['javascript:alert(1)'],
  ])('rejects %j', (raw) => {
    expect(parseRoomInput(raw)).toBeNull();
  });
});
