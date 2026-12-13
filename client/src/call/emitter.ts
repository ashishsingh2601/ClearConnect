/** Tiny typed event emitter. `on` returns an unsubscribe function. Listener errors are logged, not thrown. */
export class Emitter<Events extends Record<string, unknown>> {
  private listeners: { [K in keyof Events]?: Set<(v: Events[K]) => void> } = {};

  on<K extends keyof Events>(event: K, cb: (v: Events[K]) => void): () => void {
    const set = (this.listeners[event] ??= new Set());
    set.add(cb);
    return () => {
      set.delete(cb);
    };
  }

  emit<K extends keyof Events>(event: K, value: Events[K]): void {
    for (const cb of [...(this.listeners[event] ?? [])]) {
      try {
        cb(value);
      } catch (err) {
        console.error(err);
      }
    }
  }
}
