import { expect, it } from "vitest";
import { testDb } from "./pg";
import { migrate } from "@/lib/migrate";

it("migrationer kører og er idempotente", async () => {
  const db = await testDb();
  expect(await migrate(db)).toEqual([]);
  const tables = await db.query<{ t: string }>(
    "select table_name as t from information_schema.tables where table_schema = 'ks' order by 1",
  );
  expect(tables.map((r) => r.t)).toEqual(["migrations", "order_links", "orders", "recon_daily", "refunds", "shop_credentials", "shops", "sync_runs", "touchpoints"]);
});
