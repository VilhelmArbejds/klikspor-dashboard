import { db } from "@/lib/db";
import { handleShopifyWebhook } from "@/lib/webhook";

export const runtime = "nodejs";

/** Shopify-webhooks for alle shops (ordre oprettet/opdateret/annulleret og refusion). */
export async function POST(req: Request) {
  const status = await handleShopifyWebhook(db(), {
    raw: await req.text(),
    hmac: req.headers.get("x-shopify-hmac-sha256"),
    shopDomain: req.headers.get("x-shopify-shop-domain"),
    topic: req.headers.get("x-shopify-topic"),
  });
  return new Response(status === 200 ? null : String(status), { status });
}
