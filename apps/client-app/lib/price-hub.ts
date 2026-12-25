// The fan-out behind /api/prices/stream (lib/price-stream.ts), kept free of server imports so it can be tested.
// One loop reads `read()` every `tickMs` while anyone listens and sends the answer to every listener only when it
// changed. Limits: `perUser` open listeners per user and `max` in all (abuse: one user opening hundreds of tabs).
export type Listener = (json: string) => void;

export class PriceHub {
  private listeners = new Set<Listener>();
  private perUserCount = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private last = '';
  private busy = false;
  constructor(private readonly opts: { read: () => Promise<string>; fallback: string; tickMs: number; perUser: number; max: number }) {}

  private async tick(): Promise<void> {
    this.timer = null;
    if (!this.listeners.size) { this.last = ''; return; }
    if (!this.busy) {
      this.busy = true;
      let json: string;
      try { json = await this.opts.read(); } catch { json = this.opts.fallback; }
      this.busy = false;
      if (json !== this.last) { this.last = json; for (const l of [...this.listeners]) { try { l(json); } catch { /* a closed stream removes itself */ } } }
    }
    if (this.listeners.size) this.timer = setTimeout(() => void this.tick(), this.opts.tickMs);
  }

  /** May this user open one more stream? */
  canOpen(userId: string): boolean { return (this.perUserCount.get(userId) ?? 0) < this.opts.perUser && this.listeners.size < this.opts.max; }

  /** Adds a listener for a user; null when the user or the server already has too many. Returns the remover. */
  listen(userId: string, l: Listener): (() => void) | null {
    if (!this.canOpen(userId)) return null;
    this.perUserCount.set(userId, (this.perUserCount.get(userId) ?? 0) + 1);
    this.listeners.add(l);
    if (this.last) l(this.last); // the newest prices at once
    if (!this.timer && !this.busy) this.timer = setTimeout(() => void this.tick(), 0);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.listeners.delete(l);
      const n = (this.perUserCount.get(userId) ?? 1) - 1;
      if (n > 0) this.perUserCount.set(userId, n); else this.perUserCount.delete(userId);
    };
  }

  open(userId?: string): number { return userId ? this.perUserCount.get(userId) ?? 0 : this.listeners.size; }
}
