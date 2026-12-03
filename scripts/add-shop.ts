/**
 * Tilføj eller opdatér en Shopify-shop fra kommandolinjen (samme funktion som /admin).
 *   npm run shop:add -- --domain xxx.myshopify.com --client-id ... --client-secret ... [--moms-udledt] [--navn "..."]
 * Uden --client-id/--client-secret bruges SHOPIFY_CLIENT_ID/SHOPIFY_CLIENT_SECRET fra .env.local.
 */
import { directDb } from "../lib/db";
import { addShopifyShop } from "../lib/onboarding";
import { appUrl } from "../lib/appurl";

try { process.loadEnvFile(".env.local"); } catch {}
const arg = (n: string) => {
  const i = process.argv.indexOf("--" + n);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error("Sæt DIRECT_URL i .env.local");
const db = directDb(url);
try {
  const r = await addShopifyShop(
    db,
    {
      platformDomain: arg("domain") ?? process.env.SHOPIFY_SHOP ?? "",
      clientId: arg("client-id") ?? process.env.SHOPIFY_CLIENT_ID ?? "",
      clientSecret: arg("client-secret") ?? process.env.SHOPIFY_CLIENT_SECRET ?? "",
      name: arg("navn"),
      deriveVat: process.argv.includes("--moms-udledt"),
    },
    appUrl(),
  );
  console.log(`✓ ${r.name} (${r.shopId}), ${r.domain}`);
  console.log(`  Adgange: ${r.scopes.join(", ")}${r.missingScopes.length ? ` · mangler anbefalet: ${r.missingScopes.join(", ")}` : ""}`);
  console.log(`  Webhooks oprettet: ${r.webhooks.length ? r.webhooks.join(", ") : "fandtes allerede"}`);
  console.log(`  ${r.orders} ordrer hentet · afstemning: ${r.reconNote ?? (r.reconDiffs.length ? "afviger på " + r.reconDiffs.join(", ") : "passer")}`);
  console.log(`  shop_key: ${r.shopKey} (pixelkoden står på /admin)`);
} finally {
  await db.end();
}
