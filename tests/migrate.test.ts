import { expect, it } from "vitest";
import { testDb } from "./pg";
import { migrate } from "@/lib/migrate";

it("migrationer kører og er idempotente", async () => {
  const db = await testDb();
  expect(await migrate(db)).toEqual([]);
  const tables = await db.query<{ t: string }>(
    "select table_name as t from information_schema.tables where table_schema = 'ks' order by 1",
  );
  expect(tables.map((r) => r.t)).toEqual(["auth_events", "commission_uploads", "commissions", "login_tokens", "migrations", "order_links", "orders", "recon_daily", "refunds", "sessions", "share_links", "shop_credentials", "shop_health", "shops", "sync_runs", "touchpoints", "user_shops", "users"]);
});
