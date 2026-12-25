/**
 * Typed, fail-fast environment loading.
 *
 * Rules (CLAUDE.md #4, #5):
 * - Secrets come from the vault and arrive as env vars at runtime. Never hard-code them.
 * - Error messages name the variable, never its value.
 */

export type FieldSpec =
  | { kind: 'string'; optional?: boolean; default?: string; minLength?: number }
  | { kind: 'secret'; minLength?: number; optional?: boolean }
  | { kind: 'url'; optional?: boolean; default?: string; protocols?: readonly string[] }
  | { kind: 'int'; optional?: boolean; default?: number; min?: number; max?: number }
  | { kind: 'bool'; optional?: boolean; default?: boolean }
  | { kind: 'enum'; values: readonly string[]; optional?: boolean; default?: string };

export type Schema = Record<string, FieldSpec>;

type ValueOf<F extends FieldSpec> = F extends { kind: 'int' }
  ? number
  : F extends { kind: 'bool' }
    ? boolean
    : F extends { kind: 'enum'; values: readonly (infer V)[] }
      ? V
      : string;

type IsRequired<F extends FieldSpec> = F extends { optional: true }
  ? F extends { default: unknown }
    ? true
    : false
  : true;

export type Env<S extends Schema> = {
  readonly [K in keyof S as IsRequired<S[K]> extends true ? K : never]: ValueOf<S[K]>;
} & {
  readonly [K in keyof S as IsRequired<S[K]> extends true ? never : K]?: ValueOf<S[K]>;
};

export class EnvError extends Error {
  readonly problems: readonly string[];
  constructor(problems: string[]) {
    super(`Invalid environment:\n - ${problems.join('\n - ')}`);
    this.name = 'EnvError';
    this.problems = problems;
  }
}

const SECRET_MIN = 32;
const PLACEHOLDER = /^(changeme|change_me|password|secret|todo|xxx+|test|example|placeholder)$/i;

export function loadEnv<S extends Schema>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): Env<S> {
  const out: Record<string, unknown> = {};
  const problems: string[] = [];

  for (const [name, spec] of Object.entries(schema)) {
    const raw = source[name];
    const present = raw !== undefined && raw !== '';

    if (!present) {
      if ('default' in spec && spec.default !== undefined) {
        out[name] = spec.default;
        continue;
      }
      if (spec.optional) continue;
      problems.push(`${name} is required`);
      continue;
    }

    const value = raw as string;
    switch (spec.kind) {
      case 'string': {
        if (spec.minLength !== undefined && value.length < spec.minLength) {
          problems.push(`${name} must be at least ${spec.minLength} characters`);
        } else out[name] = value;
        break;
      }
      case 'secret': {
        const min = spec.minLength ?? SECRET_MIN;
        if (value.length < min) problems.push(`${name} is too short (needs ${min}+ characters)`);
        else if (PLACEHOLDER.test(value)) problems.push(`${name} looks like a placeholder`);
        else out[name] = value;
        break;
      }
      case 'url': {
        let u: URL | undefined;
        try {
          u = new URL(value);
        } catch {
          problems.push(`${name} must be a valid URL`);
          break;
        }
        const allowed = spec.protocols ?? ['https:'];
        if (!allowed.includes(u.protocol)) {
          problems.push(`${name} must use ${allowed.join(' or ')}`);
        } else out[name] = value;
        break;
      }
      case 'int': {
        if (!/^-?\d+$/.test(value)) {
          problems.push(`${name} must be a whole number`);
          break;
        }
        const n = Number(value);
        if (!Number.isSafeInteger(n)) problems.push(`${name} is out of range`);
        else if (spec.min !== undefined && n < spec.min) problems.push(`${name} must be >= ${spec.min}`);
        else if (spec.max !== undefined && n > spec.max) problems.push(`${name} must be <= ${spec.max}`);
        else out[name] = n;
        break;
      }
      case 'bool': {
        const v = value.toLowerCase();
        if (v === 'true' || v === '1') out[name] = true;
        else if (v === 'false' || v === '0') out[name] = false;
        else problems.push(`${name} must be true or false`);
        break;
      }
      case 'enum': {
        if (!spec.values.includes(value)) problems.push(`${name} must be one of: ${spec.values.join(', ')}`);
        else out[name] = value;
        break;
      }
    }
  }

  if (problems.length > 0) throw new EnvError(problems);
  return Object.freeze(out) as Env<S>;
}

/** The base schema every Helogen service shares. Apps extend it. */
export const baseSchema = {
  NODE_ENV: { kind: 'enum', values: ['development', 'test', 'production'] as const, default: 'development' },
  APP_ENV: { kind: 'enum', values: ['local', 'dev', 'staging', 'production'] as const, default: 'local' },
  LOG_LEVEL: { kind: 'enum', values: ['debug', 'info', 'warn', 'error'] as const, default: 'info' },
} satisfies Schema;
