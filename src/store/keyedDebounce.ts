/**
 * Trailing debounce per key: the latest value for a key is written once,
 * `delayMs` after its last schedule. Used for task saves so typing never
 * writes per keystroke, and so a hide, page hide or close can flush every
 * pending write at once.
 */
export class KeyedDebounce<V> {
  private readonly pending = new Map<string, { timer: ReturnType<typeof setTimeout>; value: V }>();

  constructor(
    private readonly delayMs: number,
    private readonly write: (value: V) => void,
  ) {}

  /** Replaces any pending value for `key` and restarts its timer. */
  schedule(key: string, value: V) {
    this.cancel(key);
    const timer = setTimeout(() => {
      this.pending.delete(key);
      this.write(value);
    }, this.delayMs);
    this.pending.set(key, { timer, value });
  }

  /** Drops the pending value for `key` without writing it. */
  cancel(key: string) {
    const entry = this.pending.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(key);
  }

  /** Writes every pending value now, once each. */
  flush() {
    const entries = [...this.pending.values()];
    for (const entry of entries) clearTimeout(entry.timer);
    this.pending.clear();
    for (const entry of entries) this.write(entry.value);
  }

  get size() {
    return this.pending.size;
  }
}
