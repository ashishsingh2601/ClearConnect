import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const STUN = { urls: 'stun:stun.l.google.com:19302' };

describe('loadConfig', () => {
  it('uses defaults for an empty env', () => {
    expect(loadConfig({})).toEqual({
      port: 3001,
      allowedOrigins: ['http://localhost:5173'],
      iceServers: [STUN],
      push: null,
    });
  });

  it('trims origins and drops empties', () => {
    const cfg = loadConfig({ ALLOWED_ORIGINS: ' https://a.app , ,https://b.app' });
    expect(cfg.allowedOrigins).toEqual(['https://a.app', 'https://b.app']);
  });

  it('reads PORT', () => {
    expect(loadConfig({ PORT: '4000' }).port).toBe(4000);
  });

  it('adds TURN when all vars are set', () => {
    const cfg = loadConfig({
      TURN_URLS: 'turn:x:3478, turns:x:5349',
      TURN_USERNAME: 'u',
      TURN_CREDENTIAL: 'c',
    });
    expect(cfg.iceServers).toHaveLength(2);
    expect(cfg.iceServers[1]).toEqual({
      urls: ['turn:x:3478', 'turns:x:5349'],
      username: 'u',
      credential: 'c',
    });
  });

  it('omits TURN when only some vars are set', () => {
    expect(loadConfig({ TURN_URLS: 'turn:x:3478', TURN_USERNAME: 'u' }).iceServers).toEqual([STUN]);
  });

  describe('push', () => {
    const VAPID = {
      VAPID_PUBLIC_KEY: 'pub-key',
      VAPID_PRIVATE_KEY: 'priv-key',
      VAPID_SUBJECT: 'mailto:ops@example.com',
    };

    it('is enabled when all three VAPID vars are set', () => {
      expect(loadConfig(VAPID).push).toEqual({
        publicKey: 'pub-key',
        privateKey: 'priv-key',
        subject: 'mailto:ops@example.com',
      });
    });

    it('trims the VAPID values', () => {
      expect(loadConfig({ ...VAPID, VAPID_PUBLIC_KEY: '  pub-key ' }).push?.publicKey).toBe(
        'pub-key',
      );
    });

    it.each(Object.keys(VAPID))('is null when %s is missing or blank', (key) => {
      expect(loadConfig({ ...VAPID, [key]: undefined }).push).toBeNull();
      expect(loadConfig({ ...VAPID, [key]: '' }).push).toBeNull();
      expect(loadConfig({ ...VAPID, [key]: '   ' }).push).toBeNull();
    });
  });
});
