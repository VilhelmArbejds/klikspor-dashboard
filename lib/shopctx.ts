import type { Db } from "./db";
import type { Shop } from "./collect";

/**
 * Den valgte shop. Uden id: KS_SHOP_ID eller første rigtige (ikke-demo) shop.
 * Shopify-nøgler ligger indtil videre i miljøvariabler for én shop; dashboardet kan vise alle shops i databasen.
 */
export async function currentShop(db: Db, id?: string): Promise<Shop & { name: string; is_demo?: boolean; derive_vat?: boolean }> {
  id ??= process.env.KS_SHOP_ID ?? "osterreich";
  const [shop] = await db.query<Shop & { name: string; is_demo?: boolean; derive_vat?: boolean }>("select * from ks.shops where id = $1", [id]);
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

export async function listShopIds(db: Db): Promise<string[]> {
  return (await db.query<{ id: string }>("select id from ks.shops order by id")).map((r) => r.id);
}

export type ShopRow = Shop & { name: string; is_demo?: boolean; derive_vat?: boolean };

/** Alle shops i én forespørgsel, plus den valgte (id fra URL, ellers KS_SHOP_ID, ellers første rigtige shop). */
export async function pickShop(db: Db, id?: string, allowed: string[] | "all" = "all"): Promise<{ shop: ShopRow | null; shops: ShopRow[] }> {
  const all = await db.query<ShopRow>("select * from ks.shops order by is_demo, name");
  const shops = allowed === "all" ? all : all.filter((s) => allowed.includes(s.id));
  if (!shops.length) return { shop: null, shops };
  const want = id ?? process.env.KS_SHOP_ID;
  const shop = shops.find((s) => s.id === want) ?? shops.find((s) => !s.is_demo) ?? shops[0];
  return { shop, shops };
}
