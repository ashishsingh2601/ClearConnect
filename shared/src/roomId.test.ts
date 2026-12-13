import { describe, expect, it, vi } from 'vitest';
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

describe('rejection sampling', () => {
  it('skips bytes >= 248', () => {
    const c = (
      globalThis as unknown as { crypto: { getRandomValues: (a: Uint8Array) => Uint8Array } }
    ).crypto;
    let calls = 0;
    const spy = vi.spyOn(c, 'getRandomValues').mockImplementation((a: Uint8Array) => {
      a.fill(calls++ === 0 ? 255 : 0);
      return a;
    });
    expect(generateRoomId()).toBe('aaa-aaaa-aaa');
    expect(calls).toBe(2);
    spy.mockRestore();
  });
});

describe('isValidRoomId', () => {
  it('accepts valid IDs', () => {
    expect(isValidRoomId('abc-defg-hjk')).toBe(true);
  });
  it.each(['ABC-DEFG-HJK', 'abc-defg-hj', 'abc-def0-hjk', 'abc-defg-hjk\n', '', null, 42])(
    'rejects %j',
    (v) => {
      expect(isValidRoomId(v)).toBe(false);
    },
  );
});
