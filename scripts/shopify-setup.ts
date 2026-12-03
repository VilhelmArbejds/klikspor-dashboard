/**
 * Engangsopsætning og kontrol af Shopify-forbindelsen.
 *   npm run shopify:setup                         → tjek adgang, vis shop_key, hent ordrer, afstem
 *   npm run shopify:setup -- https://ks.osterreich.dk → opret også webhooks mod den adresse
 */
import { directDb } from "../lib/db";
import { accessToken, credsFromEnv, ensureWebhooks, gql, syncOrders } from "../lib/shopify";
import { reconcile } from "../lib/recon";
import { currentShop } from "../lib/shopctx";

try { process.loadEnvFile(".env.local"); } catch {}
const base = process.argv[2]?.replace(/\/$/, "");
const c = credsFromEnv();
const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error("Sæt DIRECT_URL i .env.local");
const db = directDb(url);

try {
  await accessToken(c);
  const info = await gql<{
    shop: { name: string; myshopifyDomain: string; primaryDomain: { host: string }; currencyCode: string; taxesIncluded: boolean; ianaTimezone: string };
    currentAppInstallation: { accessScopes: { handle: string }[] };
  }>(c, `{ shop { name myshopifyDomain primaryDomain { host } currencyCode taxesIncluded ianaTimezone }
          currentAppInstallation { accessScopes { handle } } }`);
  const scopes = info.currentAppInstallation.accessScopes.map((s) => s.handle);
  console.log(`✓ Forbundet til ${info.shop.name} (${info.shop.myshopifyDomain}), domæne ${info.shop.primaryDomain.host}`);
  console.log(`  Valuta ${info.shop.currencyCode}, priser inkl. moms: ${info.shop.taxesIncluded}, tidszone ${info.shop.ianaTimezone}`);
  console.log(`  Adgange: ${scopes.join(", ")}`);
  for (const s of ["read_orders", "read_all_orders", "read_reports"]) if (!scopes.includes(s)) console.log(`  ⚠ mangler ${s}`);

  const shop = await currentShop(db);
  const hosts = new Set([...shop.own_hosts, info.shop.myshopifyDomain, info.shop.primaryDomain.host]);
  await db.query("update ks.shops set own_hosts = $2, currency = $3, timezone = $4 where id = $1", [
    shop.id, [...hosts], info.shop.currencyCode, info.shop.ianaTimezone,
  ]);
  console.log(`\nshop_key til pixelen: ${shop.shop_key}`);

  if (base) {
    const created = await ensureWebhooks(c, `${base}/api/shopify/webhook`);
    console.log(created.length ? `✓ Webhooks oprettet: ${created.join(", ")}` : "✓ Webhooks findes allerede");
  }

  const since = new Date(Date.now() - (scopes.includes("read_all_orders") ? 365 : 59) * 86_400_000).toISOString();
  const n = await syncOrders(db, await currentShop(db), c, since);
  console.log(`✓ ${n} ordrer hentet siden ${since.slice(0, 10)}`);

  const r = await reconcile(db, await currentShop(db), c, 35);
  if (r.note) console.log(`⚠ Afstemning mod Shopify ikke mulig: ${r.note}`);
  else console.log(r.diffs.length ? `✗ Afvigelse mod Shopify på: ${r.diffs.join(", ")}` : "✓ Ordrer og nettosalg passer med Shopify de seneste 35 dage");
} finally {
  await db.end();
}
