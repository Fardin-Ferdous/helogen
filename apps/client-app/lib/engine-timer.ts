// When each engine may run next, inside one server process. Free of server imports so it can be tested.
export interface Job { name: string; everyMs: number; run: () => Promise<unknown> }

/** Starts every job that is due and not already running. A job that fails is reported and tried again on its next turn. */
export class EngineTimer {
  private readonly next = new Map<string, number>();
  private readonly busy = new Map<string, Promise<boolean>>();
  constructor(private readonly jobs: readonly Job[], private readonly onError: (name: string, e: unknown) => void, private readonly now: () => number = Date.now) {}

  private start(j: Job): Promise<boolean> {
    const running = this.busy.get(j.name);
    if (running) return running;
    this.next.set(j.name, this.now() + j.everyMs);
    const p = (async () => { try { await j.run(); return true; } catch (e) { this.onError(j.name, e); return false; } finally { this.busy.delete(j.name); } })();
    this.busy.set(j.name, p);
    return p;
  }
  /** Never waits and never throws: callers are on the live price path. */
  tick(): void { const t = this.now(); for (const j of this.jobs) if (t >= (this.next.get(j.name) ?? 0)) void this.start(j); }
  /** Runs every job once, one after the other. Answers which ones worked. */
  async all(): Promise<Record<string, boolean>> {
    const out: Record<string, boolean> = {};
    for (const j of this.jobs) out[j.name] = await this.start(j);
    return out;
  }
}
