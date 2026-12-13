import { isValidSessionId } from '@clearconnect/shared';

const SESSION_KEY = 'cc:session';
const NAME_KEY = 'cc:name';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

let memorySession: string | null = null;
let memoryName = '';

function generateSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  // 64 symbols, so masking 6 bits is unbiased.
  return Array.from(bytes, (b) => ALPHABET[b & 63]).join('');
}

export function getSessionId(): string {
  if (memorySession) return memorySession;
  let id: string | null = null;
  try {
    id = sessionStorage.getItem(SESSION_KEY);
  } catch {
    // storage unavailable
  }
  if (!isValidSessionId(id)) {
    id = generateSessionId();
    try {
      sessionStorage.setItem(SESSION_KEY, id);
    } catch {
      // keep in memory only
    }
  }
  memorySession = id;
  return id;
}

export function getSavedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? memoryName;
  } catch {
    return memoryName;
  }
}

export function saveName(name: string): void {
  memoryName = name;
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // memory only
  }
}
