import type { Db } from "./db";
import type { Shop } from "./collect";
import { credsForShop, fetchOrder, mapOrder, normalizeShopDomain, upsertOrder, verifyWebhook, type OrderNode, type ShopifyCreds } from "./shopify";
import { logRun } from "./shopctx";

export interface WebhookInput {
  raw: string;
  hmac: string | null;
  shopDomain: string | null;
  topic: string | null;
}

/**
 * Behandler en Shopify-webhook for en vilkårlig shop: finder shoppen ud fra domæne-headeren,
 * tjekker signaturen med netop den shops nøgle og henter ordren frisk via GraphQL.
 * Returnerer HTTP-status (500 får Shopify til at prøve igen).
 */
export async function handleShopifyWebhook(
  db: Db,
  w: WebhookInput,
  fetcher: (c: ShopifyCreds, id: string) => Promise<OrderNode | null> = fetchOrder,
): Promise<number> {
  if (!w.shopDomain) return 400;
  const domain = normalizeShopDomain(w.shopDomain);
  const [shop] = await db.query<Shop>("select * from ks.shops where platform_domain = $1 and not is_demo", [domain]);
  if (!shop) return 401;
  const c = await credsForShop(db, shop);
  if (!c || !verifyWebhook(w.raw, w.hmac, c.clientSecret)) return 401;

  let payload: { id?: number | string; order_id?: number | string };
  try {
    payload = JSON.parse(w.raw);
  } catch {
    return 400;
  }
  const topic = w.topic ?? "";
  const orderId = String(topic.startsWith("refunds/") ? payload.order_id : (payload.id ?? ""));
  if (!/^\d+$/.test(orderId)) return 200;
  try {
    await logRun(db, shop, `webhook:${topic}`, async () => {
      const node = await fetcher(c, orderId);
      if (node) await upsertOrder(db, shop, mapOrder(node, Number(shop.vat_rate), !!shop.derive_vat));
      return { orders: node ? 1 : 0, message: orderId, result: null };
    });
  } catch (e) {
    console.error("webhook", shop.id, (e as Error).message);
    return 500;
  }
  return 200;
}
