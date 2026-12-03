import { Pool, Client, type PoolConfig } from "pg";
import { attachDatabasePool } from "@vercel/functions";

/**
 * Al databaseadgang går gennem denne lille grænseflade: parameteriseret SQL ind, rækker ud.
 * Produktion bruger node-postgres (pg) mod Supabases transaction pooler; testene bruger PGlite med samme SQL.
 *
 * Hvorfor pg og ikke postgres.js: på Vercel (Fluid compute) kan en funktion fryses med åbne forbindelser,
 * og postgres.js kunne så hænge i op til 50 sek. på en død forbindelse. pg-poolen registreres med
 * attachDatabasePool, som lukker ubrugte forbindelser, før funktionen fryses.
 */
export type Row = Record<string, unknown>;
export interface Db {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
}

const BASE: PoolConfig = {
  // Supabase kræver TLS; pooleren bruger et certifikat, som Node ikke kender i forvejen.
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 8_000,
  query_timeout: 25_000,
};

function config(url: string): PoolConfig {
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  return { ...BASE, connectionString: url, ...(local ? { ssl: false } : {}) };
}

let pool: Pool | null = null;

function getPool(): Pool {
  if (pool) return pool;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL mangler");
  pool = new Pool({ ...config(url), max: Number(process.env.DATABASE_POOL_MAX ?? 5), idleTimeoutMillis: 5_000 });
  pool.on("error", (e) => console.error("db pool", e.message)); // en død inaktiv forbindelse må ikke vælte processen
  try {
    attachDatabasePool(pool);
  } catch {
    // uden for Vercel (lokalt/scripts) er der intet at registrere
  }
  return pool;
}

const RETRYABLE = /Connection terminated|ECONNRESET|EPIPE|timeout exceeded when trying to connect|Client has encountered a connection error/i;

/** Én retry ved en forbindelsesfejl (en død forbindelse fra poolen), ikke ved SQL-fejl. */
export function db(): Db {
  return {
    async query<T = Row>(text: string, params: unknown[] = []) {
      try {
        return (await getPool().query(text, params)).rows as T[];
      } catch (e) {
        if (!RETRYABLE.test((e as Error).message)) throw e;
        return (await getPool().query(text, params)).rows as T[];
      }
    },
  };
}

/** Til scripts (migrationer m.m.), der kører én gang og skal lukke forbindelsen bagefter. */
export function directDb(url: string): Db & { end(): Promise<void> } {
  const client = new Client(config(url));
  let connected: Promise<unknown> | null = null;
  return {
    async query<T = Row>(text: string, params: unknown[] = []) {
      connected ??= client.connect();
      await connected;
      return (await client.query(text, params)).rows as T[];
    },
    end: async () => {
      if (connected) await client.end();
    },
  };
}
