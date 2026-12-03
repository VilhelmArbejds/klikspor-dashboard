import type { Db } from "./db";
import type { Shop } from "./collect";

/** v1 kører én Shopify-shop pr. deployment; id'et kommer fra KS_SHOP_ID (standard: osterreich). */
export async function currentShop(db: Db): Promise<Shop> {
  const id = process.env.KS_SHOP_ID ?? "osterreich";
  const [shop] = await db.query<Shop>("select * from ks.shops where id = $1", [id]);
  if (!shop) throw new Error(`Shop '${id}' findes ikke. Kør migrationerne.`);
  return shop;
}

export async function logRun<T>(db: Db, shop: Shop, kind: string, fn: () => Promise<{ orders?: number; message?: string; result: T }>): Promise<T> {
  const [{ id }] = await db.query<{ id: number }>("insert into ks.sync_runs (shop_id, kind) values ($1,$2) returning id", [shop.id, kind]);
  try {
    const r = await fn();
    await db.query("update ks.sync_runs set finished_at = now(), ok = true, orders = $2, message = $3 where id = $1", [id, r.orders ?? null, r.message ?? null]);
    return r.result;
  } catch (e) {
    await db.query("update ks.sync_runs set finished_at = now(), ok = false, message = $2 where id = $1", [id, (e as Error).message.slice(0, 500)]);
    throw e;
  }
}
