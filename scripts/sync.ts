/** Manuel sync + afstemning: npm run sync [-- dage] */
import { directDb } from "../lib/db";
import { credsFromEnv, syncOrders } from "../lib/shopify";
import { reconcile } from "../lib/recon";
import { currentShop } from "../lib/shopctx";

try { process.loadEnvFile(".env.local"); } catch {}
const days = Number(process.argv[2] ?? 60);
const db = directDb(process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "");
try {
  const shop = await currentShop(db);
  const c = credsFromEnv();
  const n = await syncOrders(db, shop, c, new Date(Date.now() - days * 86_400_000).toISOString());
  const r = await reconcile(db, shop, c, 35);
  console.log({ ordrer: n, afvigelser: r.diffs, note: r.note ?? null });
} finally {
  await db.end();
}
