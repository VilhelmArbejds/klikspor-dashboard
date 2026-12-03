import { PGlite } from "@electric-sql/pglite";
import type { Db, Row } from "@/lib/db";
import { migrate } from "@/lib/migrate";

/** Frisk Postgres i hukommelsen med alle migrationer kørt. */
export async function testDb(): Promise<Db> {
  const pg = new PGlite();
  const db: Db = {
    async query<T = Row>(text: string, params: unknown[] = []) {
      if (!params.length && text.includes(";")) {
        const res = await pg.exec(text);
        return (res.at(-1)?.rows ?? []) as T[];
      }
      return (await pg.query<T>(text, params as unknown[])).rows;
    },
  };
  await migrate(db);
  await db.query(
    "update ks.shops set shop_key = '11111111-1111-4111-8111-111111111111' where id = 'osterreich'",
  );
  return db;
}
