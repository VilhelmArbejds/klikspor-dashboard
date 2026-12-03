import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Db } from "./db";

/** Kører SQL-filer i db/migrations i navneorden; hver fil kun én gang. */
export async function migrate(db: Db, dir = path.join(process.cwd(), "db", "migrations")): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const [{ exists }] = await db.query<{ exists: boolean }>(
    "select to_regclass('ks.migrations') is not null as exists",
  );
  const done = new Set(
    exists ? (await db.query<{ name: string }>("select name from ks.migrations")).map((r) => r.name) : [],
  );
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(path.join(dir, f), "utf8");
    await db.query("begin");
    try {
      await db.query(sql);
      await db.query("insert into ks.migrations (name) values ($1)", [f]);
      await db.query("commit");
    } catch (e) {
      await db.query("rollback");
      throw new Error(`Migration ${f} fejlede: ${(e as Error).message}`);
    }
    applied.push(f);
  }
  return applied;
}
