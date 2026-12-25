/**
 * Contract specifications per symbol (platform brief Step 3): contract size, volume limits (centilots: 1 = 0.01 lot) and
 * the highest leverage. Stored in symbol_specs; a symbol without a row uses the code defaults in contract.ts.
 * A trade saves its contract size when it opens, so a later change never changes an open trade.
 */
import type { Query } from '@helogen/identity';
import { contractSize, LEVERAGE_CAP, VOLUME, formatVolume, type Category } from './contract.ts';

export interface SymbolSpec { contractSize: number; minVolume: number; maxVolume: number; volumeStep: number; maxLeverage: number }
export interface SpecRow { symbol: string; contract_size: number; min_volume: number; max_volume: number; volume_step: number; max_leverage: number }

/** The code defaults (what every symbol used before Step 3). */
export function defaultSpec(symbol: string, category: Category): SymbolSpec {
  return { contractSize: contractSize(symbol, category), minVolume: VOLUME.min, maxVolume: VOLUME.max, volumeStep: VOLUME.step, maxLeverage: LEVERAGE_CAP[category] ?? 100 };
}
/** Is this volume (centilots) allowed on the symbol? */
export function volumeFits(volume: number, s: SymbolSpec | undefined): boolean {
  if (!s) return true;
  return volume >= s.minVolume && volume <= s.maxVolume && (volume - s.minVolume) % s.volumeStep === 0;
}
export const toSpec = (r: SpecRow): SymbolSpec => ({ contractSize: r.contract_size, minVolume: r.min_volume, maxVolume: r.max_volume, volumeStep: r.volume_step, maxLeverage: r.max_leverage });

/** "0.01" → 1 centilot, "100" → 10000. */
function lotsToCentilots(v: unknown): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(String(v ?? '').trim());
  if (!m) return null;
  const n = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  return n >= 1 && n <= 10000 ? n : null;
}

export function cleanSpec(raw: Record<string, unknown>, known: ReadonlySet<string>): SpecRow | string {
  const symbol = String(raw.symbol ?? '').trim().toUpperCase();
  if (!known.has(symbol)) return 'Pick a symbol from the Markets list.';
  const cs = String(raw.contractSize ?? '').trim();
  if (!/^\d{1,7}$/.test(cs) || Number(cs) < 1 || Number(cs) > 1_000_000) return 'Contract size must be a whole number from 1 to 1,000,000.';
  const min = lotsToCentilots(raw.minVolume), max = lotsToCentilots(raw.maxVolume), step = lotsToCentilots(raw.volumeStep);
  if (min === null || max === null || step === null) return 'Volumes are lots from 0.01 to 100, like 0.01.';
  if (min > max) return 'The smallest volume must not be above the largest.';
  if ((max - min) % step !== 0) return `The step must fit evenly between ${formatVolume(min)} and ${formatVolume(max)} lots.`;
  const lev = String(raw.maxLeverage ?? '').trim();
  if (!/^\d{1,4}$/.test(lev) || Number(lev) < 1 || Number(lev) > 3000) return 'Maximum leverage must be a whole number from 1 to 3000.';
  return { symbol, contract_size: Number(cs), min_volume: min, max_volume: max, volume_step: step, max_leverage: Number(lev) };
}

export class SpecBook {
  private map = new Map<string, SymbolSpec>();
  private loadedAt = 0;
  constructor(private readonly query?: Query, private readonly ttlMs = 15_000, private readonly now: () => number = Date.now) {}

  async all(force = false): Promise<Map<string, SymbolSpec>> {
    if (this.query && (force || this.now() - this.loadedAt > this.ttlMs)) {
      const rows = await this.query(`SELECT symbol, contract_size, min_volume, max_volume, volume_step, max_leverage FROM symbol_specs`, []);
      this.map = new Map(rows.map((r) => [String(r.symbol), toSpec(r as unknown as SpecRow)]));
      this.loadedAt = this.now();
    }
    return this.map;
  }
  /** Adds each symbol's spec (or the code default) to a symbol list. */
  async attach<T extends { symbol: string; category: Category }>(symbols: T[]): Promise<(T & { spec: SymbolSpec })[]> {
    const m = await this.all();
    return symbols.map((s) => ({ ...s, spec: m.get(s.symbol) ?? defaultSpec(s.symbol, s.category) }));
  }
  async save(r: SpecRow, requestId: string): Promise<void> {
    if (!this.query) throw new Error('contract specs need the database');
    const vals = [r.symbol, r.contract_size, r.min_volume, r.max_volume, r.volume_step, r.max_leverage, requestId];
    const upd = await this.query(`UPDATE symbol_specs SET contract_size = $2, min_volume = $3, max_volume = $4, volume_step = $5, max_leverage = $6, request_id = $7 WHERE symbol = $1 RETURNING symbol`, vals);
    if (!upd.length) await this.query(`INSERT INTO symbol_specs (symbol, contract_size, min_volume, max_volume, volume_step, max_leverage, request_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`, vals);
    this.loadedAt = 0;
  }
}

const lots = (c: number) => formatVolume(c);
const describe = (s: SymbolSpec) => `contract ${s.contractSize}, lots ${lots(s.minVolume)}–${lots(s.maxVolume)} step ${lots(s.volumeStep)}, leverage up to 1:${s.maxLeverage}`;

/** Admin-approved settings section "symbol_specs". `symbols` lists the market's symbols with their category. */
export function specsSection(book: SpecBook, symbols: () => Promise<{ symbol: string; category: Category }[]>) {
  return {
    async clean(raw: Record<string, unknown>) {
      const list = await symbols();
      const r = cleanSpec(raw, new Set(list.map((s) => s.symbol)));
      if (typeof r === 'string') return r;
      const cat = list.find((s) => s.symbol === r.symbol)!.category;
      const before = (await book.all(true)).get(r.symbol) ?? defaultSpec(r.symbol, cat);
      const after = toSpec(r);
      if (JSON.stringify(before) === JSON.stringify(after)) return 'Nothing changed.';
      return { rows: [r as unknown as Record<string, unknown>], summary: `Contract spec ${r.symbol}: ${describe(before)} → ${describe(after)}` };
    },
    async apply(rows: Record<string, unknown>[], requestId: string) {
      const r = rows[0] as unknown as SpecRow;
      await book.save(r, requestId);
      return { symbolSpec: r.symbol };
    },
  };
}
