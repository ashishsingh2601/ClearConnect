import { describe, expect, it } from 'vitest';
import { isValidSessionId, normalizeName, parseMediaState, parseSignalData } from './validate';

describe('normalizeName', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeName('  Ashish   Singh ')).toBe('Ashish Singh');
  });
  it('removes control characters', () => {
    expect(normalizeName('a\u0000b')).toBe('ab');
  });
  it('rejects blank or whitespace-only', () => {
    expect(normalizeName('   ')).toBeNull();
    expect(normalizeName('')).toBeNull();
  });
  it('enforces 40 code points', () => {
    expect(normalizeName('x'.repeat(40))).toBe('x'.repeat(40));
    expect(normalizeName('x'.repeat(41))).toBeNull();
    expect(normalizeName('😀'.repeat(40))).toBe('😀'.repeat(40));
    expect(normalizeName('😀'.repeat(41))).toBeNull();
  });
  it('does not strip markup', () => {
    expect(normalizeName('<script>')).toBe('<script>');
  });
  it('rejects non-strings', () => {
    expect(normalizeName(undefined)).toBeNull();
    expect(normalizeName(5)).toBeNull();
  });
});

describe('isValidSessionId', () => {
  it('validates length and charset', () => {
    expect(isValidSessionId('a'.repeat(16))).toBe(true);
    expect(isValidSessionId('Ab_-'.repeat(4))).toBe(true);
    expect(isValidSessionId('a'.repeat(64))).toBe(true);
    expect(isValidSessionId('a'.repeat(15))).toBe(false);
    expect(isValidSessionId('a'.repeat(65))).toBe(false);
    expect(isValidSessionId('abc def ghi jklmnop')).toBe(false);
    expect(isValidSessionId(123)).toBe(false);
  });
});

describe('parseSignalData', () => {
  it('accepts a valid offer', () => {
    const d = { description: { type: 'offer', sdp: 'v=0' } };
    expect(parseSignalData(d)).toEqual(d);
  });
  it('rejects bad description type', () => {
    expect(parseSignalData({ description: { type: 'hack' } })).toBeNull();
  });
  it('rejects oversize sdp', () => {
    expect(parseSignalData({ description: { type: 'offer', sdp: 'x'.repeat(32769) } })).toBeNull();
    expect(
      parseSignalData({ description: { type: 'offer', sdp: 'x'.repeat(32768) } }),
    ).not.toBeNull();
  });
  it('handles candidates', () => {
    expect(parseSignalData({ candidate: null })).toEqual({ candidate: null });
    expect(parseSignalData({ candidate: { candidate: 'x'.repeat(2049) } })).toBeNull();
    expect(
      parseSignalData({ candidate: { candidate: 'cand', sdpMid: '0', sdpMLineIndex: 0 } }),
    ).toEqual({
      candidate: { candidate: 'cand', sdpMid: '0', sdpMLineIndex: 0 },
    });
  });
  it('rejects junk', () => {
    expect(parseSignalData({})).toBeNull();
    expect(parseSignalData('str')).toBeNull();
    expect(parseSignalData(null)).toBeNull();
  });
});

describe('parseMediaState', () => {
  it('validates booleans', () => {
    expect(parseMediaState({ audio: true, video: false })).toEqual({ audio: true, video: false });
    expect(parseMediaState({ audio: 'yes', video: false })).toBeNull();
    expect(parseMediaState(null)).toBeNull();
  });
});
