import { NAME_MAX } from './protocol';
import type { IceCandidate, MediaState, SessionDescription, SignalData } from './protocol';

const SESSION_RE = /^[A-Za-z0-9_-]{16,64}$/;
const DESC_TYPES = ['offer', 'answer', 'pranswer', 'rollback'];
const SDP_MAX = 32768;
const CANDIDATE_MAX = 2048;
const FIELD_MAX = 256;

const RAW_NAME_MAX = 400;

export function normalizeName(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > RAW_NAME_MAX) return null;
  const cleaned = raw
    .replace(/[\t\n\r\v\f]/g, ' ')
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    // Zero-width, bidi embedding/override/isolate, invisible operators, BOM.
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length === 0) return null;
  if (Array.from(cleaned).length > NAME_MAX) return null;
  return cleaned;
}

export function isValidSessionId(s: unknown): s is string {
  return typeof s === 'string' && SESSION_RE.test(s);
}

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

export function parseSignalData(x: unknown): SignalData | null {
  if (!isObject(x)) return null;
  if ('description' in x) {
    const d = x.description;
    if (!isObject(d) || typeof d.type !== 'string' || !DESC_TYPES.includes(d.type)) return null;
    const description: SessionDescription = { type: d.type as SessionDescription['type'] };
    if (d.sdp !== undefined) {
      if (typeof d.sdp !== 'string' || d.sdp.length > SDP_MAX) return null;
      description.sdp = d.sdp;
    }
    return { description };
  }
  if ('candidate' in x) {
    const c = x.candidate;
    if (c === null) return { candidate: null };
    if (!isObject(c) || typeof c.candidate !== 'string' || c.candidate.length > CANDIDATE_MAX)
      return null;
    const out: IceCandidate = { candidate: c.candidate };
    for (const k of ['sdpMid', 'usernameFragment'] as const) {
      const v = c[k];
      if (v === undefined) continue;
      if (v !== null && (typeof v !== 'string' || v.length > FIELD_MAX)) return null;
      out[k] = v;
    }
    const idx = c.sdpMLineIndex;
    if (idx !== undefined) {
      if (idx !== null && (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0))
        return null;
      out.sdpMLineIndex = idx;
    }
    return { candidate: out };
  }
  return null;
}

export function parseMediaState(x: unknown): MediaState | null {
  if (!isObject(x) || typeof x.audio !== 'boolean' || typeof x.video !== 'boolean') return null;
  return { audio: x.audio, video: x.video };
}
