import postgres from "postgres";

type Sql = ReturnType<typeof postgres>;

/** Uden parametre sendes som "simple query", så migrationer med flere sætninger virker. */
async function run<T>(sql: Sql, text: string, params: unknown[]): Promise<T[]> {
  const q = params.length ? sql.unsafe(text, params as never[]) : sql.unsafe(text).simple();
  return (await q) as unknown as T[];
}

/**
 * Al databaseadgang går gennem denne lille grænseflade: parameteriseret SQL ind, rækker ud.
 * Produktion bruger postgres.js mod Supabase; testene bruger PGlite med samme SQL.
 */
export type Row = Record<string, unknown>;
export interface Db {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
}

let pool: ReturnType<typeof postgres> | null = null;

/**
 * Supabases transaction pooler (port 6543) understøtter ikke navngivne prepared statements.
 * Bemærk: postgres.js v4 fejler med "statement timeout" ved parallelle forespørgsler gennem pooleren; brug v3.
 */
export function db(): Db {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL mangler");
    pool = postgres(url, { prepare: false, max: Number(process.env.DATABASE_POOL_MAX ?? 3), idle_timeout: 20, connect_timeout: 10 });
  }
  const sql = pool;
  return {
    async query<T = Row>(text: string, params: unknown[] = []) {
      return run<T>(sql, text, params);
    },
  };
}

/** Til scripts (migrationer), der kører én gang og skal lukke forbindelsen bagefter. */
export function directDb(url: string): Db & { end(): Promise<void> } {
  const sql = postgres(url, { prepare: false, max: 1 });
  return {
    async query<T = Row>(text: string, params: unknown[] = []) {
      return run<T>(sql, text, params);
    },
    end: () => sql.end(),
  };
}
