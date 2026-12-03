import { db } from "@/lib/db";
import { credsFromEnv, fetchOrder, mapOrder, upsertOrder, verifyWebhook } from "@/lib/shopify";
import { currentShop, logRun } from "@/lib/shopctx";

export const runtime = "nodejs";

/** Shopify-webhooks: ordre oprettet/opdateret/annulleret og refusion. Ordren hentes altid frisk via GraphQL. */
export async function POST(req: Request) {
  const raw = await req.text();
  const c = credsFromEnv();
  if (!verifyWebhook(raw, req.headers.get("x-shopify-hmac-sha256"), c.clientSecret)) {
    return new Response("ugyldig signatur", { status: 401 });
  }
  if ((req.headers.get("x-shopify-shop-domain") ?? "") !== c.shop) return new Response("ukendt shop", { status: 400 });
  const topic = req.headers.get("x-shopify-topic") ?? "";
  let payload: { id?: number | string; order_id?: number | string };
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response("ugyldig JSON", { status: 400 });
  }
  const orderId = String(topic.startsWith("refunds/") ? payload.order_id : payload.id ?? "");
  if (!/^\d+$/.test(orderId)) return new Response(null, { status: 200 });

  const d = db();
  const shop = await currentShop(d);
  try {
    await logRun(d, shop, `webhook:${topic}`, async () => {
      const node = await fetchOrder(c, orderId);
      if (node) await upsertOrder(d, shop, mapOrder(node, Number(shop.vat_rate), !!shop.derive_vat));
      return { orders: node ? 1 : 0, message: orderId, result: null };
    });
  } catch (e) {
    // 500 får Shopify til at prøve igen; den natlige sync fanger resten.
    console.error("webhook", (e as Error).message);
    return new Response("fejl", { status: 500 });
  }
  return new Response(null, { status: 200 });
}
