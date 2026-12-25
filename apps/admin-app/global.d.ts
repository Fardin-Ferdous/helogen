// Lets TypeScript accept stylesheet imports (TypeScript 6 checks side-effect imports).
declare module '*.css';

// Minimal types for the PostgreSQL driver (only what lib/pg.ts uses).
declare module 'pg' {
  interface PoolConfig { connectionString?: string; max?: number; idleTimeoutMillis?: number; connectionTimeoutMillis?: number; statement_timeout?: number; application_name?: string }
  class Pool {
    constructor(config?: PoolConfig);
    query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
    on(event: 'error', listener: (err: Error) => void): this;
    end(): Promise<void>;
  }
  const pg: { Pool: typeof Pool };
  export default pg;
}

// Minimal types for the one react-dom hook the forms use (avoids an extra @types package; see BUILD_LOG bug 128).
declare module 'react-dom' {
  export function useFormStatus(): { pending: boolean; data: FormData | null; method: string | null; action: unknown };
}
