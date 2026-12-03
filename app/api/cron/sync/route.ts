import { db } from "@/lib/db";
import { credsFromEnv, syncOrders } from "@/lib/shopify";
import { reconcile } from "@/lib/recon";
import { currentShop, logRun } from "@/lib/shopctx";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Natlig kørsel (Vercel Cron): henter ordrer ændret de seneste 60 dage, afstemmer 35 dage mod Shopify
 * og sletter touchpoints ældre end 13 måneder.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("nej", { status: 401 });
  const d = db();
  const shop = await currentShop(d);
  const c = credsFromEnv();
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const synced = await logRun(d, shop, "nightly", async () => {
    const n = await syncOrders(d, shop, c, since);
    return { orders: n, result: n };
  });
  const recon = await logRun(d, shop, "recon", async () => {
    const r = await reconcile(d, shop, c, 35);
    return { message: r.diffs.length ? `Afvigelse: ${r.diffs.join(", ")}` : (r.note ?? "OK"), result: r };
  });
  const deleted = await d.query(
    "delete from ks.touchpoints where shop_id = $1 and occurred_at < now() - interval '395 days' returning id",
    [shop.id],
  );
  return Response.json({ synced, diffs: recon.diffs, note: recon.note ?? null, deleted: deleted.length });
}
