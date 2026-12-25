/**
 * Feature flags and kill switches (CLAUDE.md #17, roadmap gap #25).
 *
 * - Every new feature ships behind a flag.
 * - Critical kill switches (e.g. pause withdrawals) need two different approvers,
 *   neither of whom is the requester, and expire unless renewed.
 * - Evaluation is pure and deterministic so it is easy to test and audit.
 */

export type FlagKey = string;

export interface FlagDefinition {
  key: FlagKey;
  description: string;
  /** Value when no rule matches. Defaults should be the SAFE choice (usually off). */
  defaultOn: boolean;
  /** Percentage rollout 0-100, applied by stable hash of the subject id. */
  rolloutPercent?: number;
  /** Subject ids always on (e.g. internal testers). */
  allow?: readonly string[];
  /** Subject ids always off. Wins over allow. */
  deny?: readonly string[];
  /** Countries where the feature is enabled (ISO 3166-1 alpha-2). Empty/undefined = all. */
  countries?: readonly string[];
}

export interface EvalContext {
  subjectId?: string;
  country?: string;
}

/** FNV-1a 32-bit. Stable across runtimes, no crypto needed for bucketing. */
export function bucket(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 100;
}

export function evaluate(def: FlagDefinition, ctx: EvalContext = {}): boolean {
  const id = ctx.subjectId;
  if (id && def.deny?.includes(id)) return false;
  if (def.countries && def.countries.length > 0) {
    if (!ctx.country || !def.countries.includes(ctx.country.toUpperCase())) return false;
  }
  if (id && def.allow?.includes(id)) return true;
  if (def.rolloutPercent !== undefined) {
    const pct = Math.max(0, Math.min(100, def.rolloutPercent));
    if (pct === 0) return false;
    if (pct === 100) return true;
    if (!id) return false; // anonymous users never get partial rollouts
    return bucket(`${def.key}:${id}`) < pct;
  }
  return def.defaultOn;
}

export class FlagRegistry {
  private readonly defs = new Map<FlagKey, FlagDefinition>();

  register(def: FlagDefinition): void {
    if (!/^[a-z][a-z0-9_.-]{2,63}$/.test(def.key)) throw new Error(`Invalid flag key: ${def.key}`);
    if (this.defs.has(def.key)) throw new Error(`Duplicate flag: ${def.key}`);
    this.defs.set(def.key, Object.freeze({ ...def }));
  }

  isOn(key: FlagKey, ctx?: EvalContext): boolean {
    const def = this.defs.get(key);
    // Unknown flags are OFF. A typo can never switch a feature on.
    if (!def) return false;
    return evaluate(def, ctx);
  }

  list(): FlagDefinition[] {
    return [...this.defs.values()];
  }
}

/* ------------------------------------------------------------------ */
/* Kill switches with two-person rule                                   */
/* ------------------------------------------------------------------ */

export type SwitchKey = 'pause_withdrawals' | 'pause_deposits' | 'pause_transfers' | 'read_only_mode' | 'pause_copy_trading';

export interface SwitchRequest {
  key: SwitchKey;
  engage: boolean; // true = turn the switch on (pause), false = release
  requestedBy: string;
  reason: string;
  requestedAt: number; // epoch ms
}

export interface SwitchState {
  key: SwitchKey;
  engaged: boolean;
  approvals: readonly string[];
  request?: SwitchRequest;
  engagedAt?: number;
  expiresAt?: number;
}

export interface AuditEvent {
  at: number;
  key: SwitchKey;
  action: 'requested' | 'approved' | 'engaged' | 'released' | 'expired' | 'rejected';
  actor: string;
  detail?: string;
}

export const REQUIRED_APPROVALS = 2;
export const REQUEST_TTL_MS = 30 * 60 * 1000; // a request must be approved within 30 minutes
export const DEFAULT_ENGAGE_MS = 24 * 60 * 60 * 1000; // a pause lasts 24h unless renewed

export class KillSwitches {
  private readonly states = new Map<SwitchKey, SwitchState>();
  private readonly log_: AuditEvent[] = [];

  /** Read-only copy of the audit trail. Callers cannot add, edit or remove entries. */
  get audit(): readonly AuditEvent[] {
    return Object.freeze([...this.log_]);
  }

  constructor(private readonly now: () => number = Date.now) {}

  get(key: SwitchKey): SwitchState {
    const s = this.states.get(key) ?? { key, engaged: false, approvals: [] };
    if (s.engaged && s.expiresAt !== undefined && this.now() >= s.expiresAt) {
      const released: SwitchState = { key, engaged: false, approvals: [] };
      this.states.set(key, released);
      this.log(key, 'expired', 'system');
      return released;
    }
    return s;
  }

  isEngaged(key: SwitchKey): boolean {
    return this.get(key).engaged;
  }

  request(req: Omit<SwitchRequest, 'requestedAt'>): SwitchState {
    if (!req.reason || req.reason.trim().length < 10) throw new Error('A reason of at least 10 characters is required');
    const current = this.get(req.key);
    if (current.engaged === req.engage) throw new Error(`Switch ${req.key} is already ${req.engage ? 'engaged' : 'released'}`);
    const next: SwitchState = { ...current, approvals: [], request: { ...req, requestedAt: this.now() } };
    this.states.set(req.key, next);
    this.log(req.key, 'requested', req.requestedBy, req.reason);
    return next;
  }

  approve(key: SwitchKey, approver: string, engageForMs = DEFAULT_ENGAGE_MS): SwitchState {
    const s = this.get(key);
    const req = s.request;
    if (!req) throw new Error('No pending request');
    if (this.now() - req.requestedAt > REQUEST_TTL_MS) {
      this.states.set(key, { ...s, request: undefined, approvals: [] });
      this.log(key, 'rejected', approver, 'request expired');
      throw new Error('Request expired; create a new one');
    }
    if (approver === req.requestedBy) throw new Error('The requester cannot approve their own request');
    if (s.approvals.includes(approver)) throw new Error('This person already approved');

    const approvals = [...s.approvals, approver];
    this.log(key, 'approved', approver);

    if (approvals.length < REQUIRED_APPROVALS) {
      const pending = { ...s, approvals };
      this.states.set(key, pending);
      return pending;
    }

    const at = this.now();
    const done: SwitchState = req.engage
      ? { key, engaged: true, approvals, engagedAt: at, expiresAt: at + engageForMs }
      : { key, engaged: false, approvals };
    this.states.set(key, done);
    this.log(key, req.engage ? 'engaged' : 'released', approver);
    return done;
  }

  private log(key: SwitchKey, action: AuditEvent['action'], actor: string, detail?: string) {
    this.log_.push(Object.freeze({ at: this.now(), key, action, actor, detail }));
  }
}
