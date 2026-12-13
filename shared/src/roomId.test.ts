import { describe, expect, it } from 'vitest';
import { generateRoomId, isValidRoomId, ROOM_ID_RE } from './roomId';

describe('generateRoomId', () => {
  it('produces unique, well-formed IDs without ambiguous chars', () => {
    const ids = Array.from({ length: 1000 }, () => generateRoomId());
    for (const id of ids) {
      expect(id).toMatch(ROOM_ID_RE);
      expect(id).not.toMatch(/[01ilo]/);
    }
    expect(new Set(ids).size).toBe(1000);
  });
});

describe('isValidRoomId', () => {
  it('accepts valid IDs', () => {
    expect(isValidRoomId('abc-defg-hjk')).toBe(true);
  });
  it.each(['ABC-DEFG-HJK', 'abc-defg-hj', 'abc-def0-hjk', '', null, 42])('rejects %j', (v) => {
    expect(isValidRoomId(v)).toBe(false);
  });
});
