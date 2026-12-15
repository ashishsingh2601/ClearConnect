import type { PushSubscriptionData } from '@clearconnect/shared';

export const PARKED_TTL_MS = 10 * 60 * 1000;
const MAX_PARKED = 1000;

type Entry = { sessionId: string; subscription: PushSubscriptionData; until: number };

/**
 * "Parked waiters": the last member of a room whose socket dropped (on a phone: the app was
 * backgrounded to share the link and the OS suspended it) while subscribed to push. A new
 * person joining the empty room within PARKED_TTL_MS still notifies them. Pure, memory only.
 */
export class ParkedWaiters {
  private byRoom = new Map<string, Entry>(); // insertion order = oldest first
  private now: () => number;
  private max: number;

  constructor(opts: { now?: () => number; max?: number } = {}) {
    this.now = opts.now ?? Date.now;
    this.max = opts.max ?? MAX_PARKED;
  }

  get size(): number {
    return this.byRoom.size;
  }

  park(roomId: string, sessionId: string, subscription: PushSubscriptionData): void {
    this.prune();
    this.byRoom.delete(roomId);
    this.byRoom.set(roomId, { sessionId, subscription, until: this.now() + PARKED_TTL_MS });
    while (this.byRoom.size > this.max) this.byRoom.delete(this.byRoom.keys().next().value!);
  }

  /**
   * Called for a successful join into an empty room. Returns the subscription to notify (and
   * forgets it) when the joiner is a new, non-resuming session. The parked session itself
   * rejoining clears its entry; a resume by anyone else leaves it alone.
   */
  claim(roomId: string, joinerSessionId: string, resume: boolean): PushSubscriptionData | null {
    const e = this.byRoom.get(roomId);
    if (!e) return null;
    if (e.until <= this.now() || e.sessionId === joinerSessionId) {
      this.byRoom.delete(roomId);
      return null;
    }
    if (resume) return null;
    this.byRoom.delete(roomId);
    return e.subscription;
  }

  /** The session joined somewhere or left explicitly: it is no longer waiting. */
  clearSession(sessionId: string): void {
    for (const [roomId, e] of this.byRoom)
      if (e.sessionId === sessionId) this.byRoom.delete(roomId);
  }

  private prune(): void {
    const t = this.now();
    for (const [roomId, e] of this.byRoom) if (e.until <= t) this.byRoom.delete(roomId);
  }
}
