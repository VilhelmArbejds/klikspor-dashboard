import postgres from "postgres";

/**
 * Al databaseadgang går gennem denne lille grænseflade: parameteriseret SQL ind, rækker ud.
 * Produktion bruger postgres.js mod Supabase; testene bruger PGlite med samme SQL.
 */
export type Row = Record<string, unknown>;
export interface Db {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
}

let pool: ReturnType<typeof postgres> | null = null;

/** Supabases transaction pooler (port 6543) understøtter ikke navngivne prepared statements. */
export function db(): Db {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL mangler");
    pool = postgres(url, { prepare: false, max: Number(process.env.DATABASE_POOL_MAX ?? 3), idle_timeout: 20, connect_timeout: 10 });
  }
  const sql = pool;
  return {
    async query<T = Row>(text: string, params: unknown[] = []) {
      return (await sql.unsafe(text, params as never[])) as unknown as T[];
    },
  };
}

/** Til scripts (migrationer), der kører én gang og skal lukke forbindelsen bagefter. */
export function directDb(url: string): Db & { end(): Promise<void> } {
  const sql = postgres(url, { prepare: false, max: 1 });
  return {
    async query<T = Row>(text: string, params: unknown[] = []) {
      return (await sql.unsafe(text, params as never[])) as unknown as T[];
    },
    end: () => sql.end(),
  };
}
