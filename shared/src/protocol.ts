export const MAX_ROOM_SIZE = 2;
export const NAME_MAX = 40;
export type MediaState = { audio: boolean; video: boolean };
export type PeerInfo = { id: string; name: string };
export type SessionDescription = {
  type: 'offer' | 'answer' | 'pranswer' | 'rollback';
  sdp?: string;
};
export type IceCandidate = {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
};
export type SignalData = { description: SessionDescription } | { candidate: IceCandidate | null };
export type JoinRequest = {
  roomId: string;
  name: string;
  sessionId: string;
  /** True when re-joining after a reconnect of an already-joined session. */
  resume?: boolean;
};
export type PushSubscriptionData = { endpoint: string; keys: { p256dh: string; auth: string } };
export type JoinError = 'invalid-room' | 'room-full' | 'invalid-name' | 'invalid-session';
export type JoinAck =
  { ok: true; self: { id: string }; peers: PeerInfo[] } | { ok: false; error: JoinError };
export type IceServer = { urls: string | string[]; username?: string; credential?: string };
export interface ClientToServerEvents {
  'room:join': (req: JoinRequest, ack: (a: JoinAck) => void) => void;
  'room:leave': () => void;
  signal: (msg: { to: string; data: SignalData }) => void;
  'media:state': (s: MediaState) => void;
  'push:subscribe': (s: PushSubscriptionData) => void;
}
export interface ServerToClientEvents {
  'peer:joined': (p: PeerInfo) => void;
  'peer:left': (p: { id: string }) => void;
  signal: (msg: { from: string; data: SignalData }) => void;
  'peer:media': (m: { id: string } & MediaState) => void;
  /** Sent to a socket right before the server disconnects it because its sessionId rejoined. */
  'session:replaced': () => void;
}
