import type { Db } from "./db";
import type { Shop } from "./collect";
import { encrypt } from "./secrets";
import { accessToken, ensureWebhooks, normalizeShopDomain, shopInfo, syncOrders, type ShopifyCreds } from "./shopify";
import { reconcile } from "./recon";
import { logRun } from "./shopctx";

export interface AddShopInput {
  platformDomain: string; // xxx.myshopify.com
  clientId: string;
  clientSecret: string;
  name?: string;
  deriveVat?: boolean;
  initialDays?: number;
}

export interface AddShopResult {
  shopId: string;
  shopKey: string;
  name: string;
  domain: string;
  scopes: string[];
  missingScopes: string[];
  webhooks: string[];
  orders: number;
  reconDiffs: string[];
  reconNote: string | null;
}

export const REQUIRED_SCOPES = ["read_orders"];
export const RECOMMENDED_SCOPES = ["read_reports", "read_all_orders"];

const slug = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/æ/g, "ae").replace(/ø/g, "oe").replace(/å/g, "aa")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "shop";

/**
 * Tilføjer (eller opdaterer) en Shopify-shop: tjekker nøglerne, gemmer dem krypteret, opretter webhooks,
 * henter de seneste ordrer og afstemmer mod Shopify. Kan køres igen for at skifte nøgler.
 */
export async function addShopifyShop(db: Db, input: AddShopInput, baseUrl: string): Promise<AddShopResult> {
  const platformDomain = normalizeShopDomain(input.platformDomain);
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(platformDomain)) {
    throw new Error("Shop-domænet skal være på formen xxx.myshopify.com (se adressen i Shopify-admin).");
  }
  if (!input.clientId.trim() || !input.clientSecret.trim()) throw new Error("Client ID og Client secret skal udfyldes.");
  const c: ShopifyCreds = { shop: platformDomain, clientId: input.clientId.trim(), clientSecret: input.clientSecret.trim() };

  try {
    await accessToken(c);
  } catch (e) {
    throw new Error(
      `Shopify afviste nøglerne: ${(e as Error).message}. Tjek at appen er installeret på shoppen, og at den ligger i samme organisation.`,
    );
  }
  const info = await shopInfo(c);
  const missingScopes = REQUIRED_SCOPES.filter((s) => !info.scopes.includes(s));
  if (missingScopes.length) throw new Error(`Appen mangler adgangen ${missingScopes.join(", ")}.`);

  const domain = info.primaryDomain.host.replace(/^www\./, "");
  const name = input.name?.trim() || info.name;
  const existing = await db.query<{ id: string }>("select id from ks.shops where platform_domain = $1", [info.myshopifyDomain]);
  let id = existing[0]?.id;
  if (!id) {
    const base = slug(domain.split(".")[0] || name);
    id = base;
    for (let n = 2; (await db.query("select 1 from ks.shops where id = $1", [id])).length; n++) id = `${base}-${n}`;
  }
  const ownHosts = [...new Set([domain, "www." + domain, info.primaryDomain.host, info.myshopifyDomain])];
  await db.query(
    `insert into ks.shops (id, name, domain, own_hosts, platform, platform_domain, currency, timezone, derive_vat)
     values ($1, $2, $3, $4, 'shopify', $5, $6, $7, $8)
     on conflict (id) do update set name = excluded.name, domain = excluded.domain, own_hosts = excluded.own_hosts,
       platform_domain = excluded.platform_domain, currency = excluded.currency, timezone = excluded.timezone,
       derive_vat = excluded.derive_vat`,
    [id, name, domain, ownHosts, info.myshopifyDomain, info.currencyCode, info.ianaTimezone, !!input.deriveVat],
  );
  await db.query(
    `insert into ks.shop_credentials (shop_id, client_id, client_secret_enc, scopes)
     values ($1, $2, $3, $4)
     on conflict (shop_id) do update set client_id = excluded.client_id, client_secret_enc = excluded.client_secret_enc,
       scopes = excluded.scopes, updated_at = now()`,
    [id, c.clientId, encrypt(c.clientSecret), info.scopes],
  );
  const [shop] = await db.query<Shop & { shop_key: string }>("select * from ks.shops where id = $1", [id]);
  const fresh: ShopifyCreds = { ...c, shop: info.myshopifyDomain };

  const webhooks = await ensureWebhooks(fresh, `${baseUrl}/api/shopify/webhook`);
  await db.query("update ks.shop_credentials set webhooks_at = now() where shop_id = $1", [id]);

  const days = Math.min(input.initialDays ?? 59, info.scopes.includes("read_all_orders") ? 365 : 59);
  const orders = await logRun(db, shop, "onboarding", async () => {
    const n = await syncOrders(db, shop, fresh, new Date(Date.now() - days * 86_400_000).toISOString());
    return { orders: n, result: n };
  });
  const recon = await reconcile(db, shop, fresh, 35);

  return {
    shopId: id,
    shopKey: shop.shop_key,
    name,
    domain,
    scopes: info.scopes,
    missingScopes: RECOMMENDED_SCOPES.filter((s) => !info.scopes.includes(s)),
    webhooks,
    orders,
    reconDiffs: recon.diffs,
    reconNote: recon.note ?? null,
  };
}
