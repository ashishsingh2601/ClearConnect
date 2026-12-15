import { describe, expect, it } from 'vitest';
import {
  isValidSessionId,
  normalizeName,
  parseMediaState,
  parsePushSubscription,
  parseSignalData,
} from './validate';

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
  it('turns whitespace controls into spaces', () => {
    expect(normalizeName('a\tb')).toBe('a b');
    expect(normalizeName('a\nb')).toBe('a b');
  });
  it('strips zero-width and bidi chars', () => {
    expect(normalizeName('\u200B\u200B')).toBeNull();
    expect(normalizeName('a\u202Eb')).toBe('ab');
  });
  it('strips every invisible range at both ends, and keeps the neighbours', () => {
    const stripped = [0x200b, 0x200f, 0x202a, 0x202e, 0x2060, 0x2064, 0x2066, 0x2069, 0xfeff];
    for (const cp of stripped) {
      expect(normalizeName(`a${String.fromCodePoint(cp)}b`)).toBe('ab');
    }
    // U+2065 (unassigned, between the ranges) and U+2070 (superscript zero) are kept.
    for (const cp of [0x2065, 0x2070]) {
      const c = String.fromCodePoint(cp);
      expect(normalizeName(`a${c}b`)).toBe(`a${c}b`);
    }
  });
  it('rejects absurdly long raw input', () => {
    expect(normalizeName('x'.repeat(401))).toBeNull();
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
  it('rejects bad candidate fields', () => {
    const c = (extra: object) => parseSignalData({ candidate: { candidate: 'x', ...extra } });
    expect(c({ sdpMid: 'm'.repeat(257) })).toBeNull();
    expect(c({ usernameFragment: 'u'.repeat(257) })).toBeNull();
    expect(c({ sdpMid: 5 })).toBeNull();
    expect(c({ sdpMLineIndex: -1 })).toBeNull();
    expect(c({ sdpMLineIndex: 1.5 })).toBeNull();
    expect(c({ sdpMLineIndex: '0' })).toBeNull();
    expect(c({ sdpMid: null, sdpMLineIndex: null })).not.toBeNull();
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

describe('parsePushSubscription', () => {
  const good = () => ({
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
  });
  it('accepts a valid subscription and drops extra fields', () => {
    const input = { ...good(), expirationTime: null, extra: 1 };
    expect(parsePushSubscription(input)).toEqual(good());
  });
  it('allows trailing = padding', () => {
    const s = good();
    s.keys.auth = 'a'.repeat(20) + '==';
    expect(parsePushSubscription(s)).toEqual(s);
  });
  it('rejects non-objects', () => {
    for (const v of [null, undefined, 'x', 5, [], true]) {
      expect(parsePushSubscription(v)).toBeNull();
    }
  });
  it('rejects bad endpoints', () => {
    expect(parsePushSubscription({ ...good(), endpoint: 'http://example.com/x' })).toBeNull();
    expect(parsePushSubscription({ ...good(), endpoint: 'not a url' })).toBeNull();
    expect(parsePushSubscription({ ...good(), endpoint: 5 })).toBeNull();
    const long = 'https://example.com/' + 'a'.repeat(1005);
    expect(parsePushSubscription({ ...good(), endpoint: long })).toBeNull();
    const ok = 'https://example.com/' + 'a'.repeat(1004);
    expect(parsePushSubscription({ ...good(), endpoint: ok })).not.toBeNull();
  });
  it('rejects missing or bad keys', () => {
    expect(parsePushSubscription({ endpoint: good().endpoint })).toBeNull();
    expect(parsePushSubscription({ ...good(), keys: null })).toBeNull();
    for (const k of ['p256dh', 'auth'] as const) {
      for (const bad of ['', 5, 'a'.repeat(257), 'ab+c', 'ab/c', 'ab c', 'a=b']) {
        const s = good();
        (s.keys as Record<string, unknown>)[k] = bad;
        expect(parsePushSubscription(s)).toBeNull();
      }
      const s = good();
      delete (s.keys as Record<string, unknown>)[k];
      expect(parsePushSubscription(s)).toBeNull();
    }
  });
});
