import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  notifyJoinedFallback,
  primeJoinAlertAudio,
  resetJoinAlertAudioForTests,
} from './joinedFallback';

let hidden: boolean;
let vibrate: ReturnType<typeof vi.fn>;
let oscillators: { frequency: { setValueAtTime: unknown }; start: unknown; stop: unknown }[];
let closed: number;
let created: FakeAudioContext[];

function setHidden(h: boolean) {
  hidden = h;
  document.dispatchEvent(new Event('visibilitychange'));
}

class FakeAudioContext {
  constructor() {
    created.push(this);
  }
  currentTime = 0;
  state = 'running';
  destination = {};
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {
    closed++;
  });
  createOscillator() {
    const o = {
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
    oscillators.push(o);
    return o;
  }
  createGain() {
    return {
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    };
  }
}

beforeEach(() => {
  hidden = true;
  oscillators = [];
  closed = 0;
  created = [];
  resetJoinAlertAudioForTests();
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vibrate = vi.fn(() => true);
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
  vi.stubGlobal('AudioContext', FakeAudioContext);
  document.title = 'ClearConnect';
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (navigator as { vibrate?: unknown }).vibrate;
});

describe('notifyJoinedFallback', () => {
  it('page hidden → title "● Bob joined", vibrate(200), a short two-tone chime', () => {
    vi.useFakeTimers();
    notifyJoinedFallback('Bob');
    expect(document.title).toBe('● Bob joined');
    expect(vibrate).toHaveBeenCalledWith(200);
    expect(oscillators).toHaveLength(2);
    // Both tones are scheduled to end within 600 ms.
    for (const o of oscillators) {
      const stopAt = (o.stop as ReturnType<typeof vi.fn>).mock.calls[0]![0] as number;
      expect(stopAt).toBeLessThan(0.6);
    }
    vi.advanceTimersByTime(1000);
    expect(closed).toBe(1); // the audio context is released afterwards
  });

  it('the returned cleanup restores the title', () => {
    const restore = notifyJoinedFallback('Bob');
    restore();
    expect(document.title).toBe('ClearConnect');
  });

  it('becoming visible restores the title (and cleanup after that is harmless)', () => {
    const restore = notifyJoinedFallback('Bob');
    setHidden(false);
    expect(document.title).toBe('ClearConnect');
    document.title = 'Something else';
    restore();
    expect(document.title).toBe('Something else');
  });

  it('page visible → nothing happens', () => {
    hidden = false;
    const restore = notifyJoinedFallback('Bob');
    expect(document.title).toBe('ClearConnect');
    expect(vibrate).not.toHaveBeenCalled();
    expect(oscillators).toHaveLength(0);
    restore();
  });

  it('no vibrate and no AudioContext → still sets the title, no throw', () => {
    delete (navigator as { vibrate?: unknown }).vibrate;
    vi.unstubAllGlobals();
    vi.stubGlobal('AudioContext', undefined);
    notifyJoinedFallback('Bob');
    expect(document.title).toBe('● Bob joined');
  });

  it('a throwing AudioContext or vibrate is swallowed', () => {
    vibrate.mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new Error('no audio');
        }
      },
    );
    expect(() => notifyJoinedFallback('Bob')).not.toThrow();
    expect(document.title).toBe('● Bob joined');
  });
});

// Autoplay policy: an AudioContext made while the page is hidden (no user gesture) stays
// suspended. One created/resumed during the Join tap can still play later, while hidden.
describe('primeJoinAlertAudio', () => {
  it('creates and resumes one shared context; the hidden-page chime reuses it and keeps it', () => {
    vi.useFakeTimers();
    primeJoinAlertAudio();
    primeJoinAlertAudio();
    expect(created).toHaveLength(1);
    expect(created[0]!.resume).toHaveBeenCalledTimes(2);
    notifyJoinedFallback('Bob');
    expect(created).toHaveLength(1); // no new context while hidden
    expect(oscillators).toHaveLength(2);
    vi.advanceTimersByTime(1000);
    expect(closed).toBe(0); // shared: kept for the next alert
    notifyJoinedFallback('Cy');
    expect(created).toHaveLength(1);
    expect(oscillators).toHaveLength(4);
  });

  it('no AudioContext, or a throwing one → no throw; the fallback still works', () => {
    vi.stubGlobal('AudioContext', undefined);
    expect(() => primeJoinAlertAudio()).not.toThrow();
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new Error('no audio');
        }
      },
    );
    expect(() => primeJoinAlertAudio()).not.toThrow();
    notifyJoinedFallback('Bob');
    expect(document.title).toBe('● Bob joined');
  });
});
