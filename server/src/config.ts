import type { IceServer } from '@clearconnect/shared';

export type Config = {
  port: number;
  allowedOrigins: string[];
  iceServers: IceServer[];
  /** VAPID details for Web Push; null (push disabled) unless all three env vars are set. */
  push: { publicKey: string; privateKey: string; subject: string } | null;
};

const list = (v: string | undefined): string[] =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const port = Number(env.PORT);
  const origins = list(env.ALLOWED_ORIGINS);
  const iceServers: IceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
  const urls = list(env.TURN_URLS);
  if (urls.length > 0 && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
    iceServers.push({ urls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL });
  }
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? '';
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject = env.VAPID_SUBJECT?.trim() ?? '';
  return {
    port: Number.isInteger(port) && port > 0 ? port : 3001,
    allowedOrigins: origins.length > 0 ? origins : ['http://localhost:5173'],
    iceServers,
    push: publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null,
  };
}
