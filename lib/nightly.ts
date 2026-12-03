import type { Db } from "./db";
import type { Shop } from "./collect";
import { credsForShop, syncOrders } from "./shopify";
import { reconcile } from "./recon";
import { logRun } from "./shopctx";

export interface NightlyResult {
  shop: string;
  ok: boolean;
  orders?: number;
  diffs?: string[];
  note?: string | null;
  error?: string;
}

/** Natlig kørsel for én shop: sync af ordrer ændret de seneste `days` dage + afstemning 35 dage. */
export async function nightlyForShop(db: Db, shop: Shop, days = 60): Promise<NightlyResult> {
  const c = await credsForShop(db, shop);
  if (!c) return { shop: shop.id, ok: false, error: "ingen nøgler" };
  try {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const orders = await logRun(db, shop, "nightly", async () => {
      const n = await syncOrders(db, shop, c, since);
      return { orders: n, result: n };
    });
    const r = await logRun(db, shop, "recon", async () => {
      const res = await reconcile(db, shop, c, 35);
      return { message: res.diffs.length ? `Afvigelse: ${res.diffs.join(", ")}` : (res.note ?? "OK"), result: res };
    });
    return { shop: shop.id, ok: true, orders, diffs: r.diffs, note: r.note ?? null };
  } catch (e) {
    return { shop: shop.id, ok: false, error: (e as Error).message.slice(0, 300) };
  }
}

/** Alle rigtige Shopify-shops; én fejlende shop stopper ikke de andre. */
export async function nightlyAll(db: Db): Promise<NightlyResult[]> {
  const shops = await db.query<Shop>("select * from ks.shops where not is_demo and platform = 'shopify' order by id");
  const out: NightlyResult[] = [];
  for (const s of shops) out.push(await nightlyForShop(db, s));
  await db.query("delete from ks.touchpoints where occurred_at < now() - interval '395 days'");
  return out;
}
