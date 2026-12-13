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
  ])('normalizes %j to the room id', (raw) => {
    expect(parseRoomInput(raw)).toBe(ID);
  });

  it.each([
    ['https://evil.com/notroom'],
    ['https://evil.com/r/'],
    [`https://evil.com/x/r/${ID}/extra`],
    ['hello'],
    [''],
    ['   '],
    ['abc-defg-hjkk'],
    ['javascript:alert(1)'],
  ])('rejects %j', (raw) => {
    expect(parseRoomInput(raw)).toBeNull();
  });
});
