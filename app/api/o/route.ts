import { db } from "@/lib/db";
import { normalizeOrderId, recordLink, shopByKey, type LinkPayload } from "@/lib/collect";
import { noContent, preflight, readSmallJson } from "@/lib/http";

export const runtime = "nodejs";

/** Ordre-kobling fra pixelens checkout_completed. */
export async function POST(req: Request) {
  const p = await readSmallJson<LinkPayload>(req);
  if (!p) return noContent();
  try {
    const shop = await shopByKey(db(), String(p.k));
    const orderId = normalizeOrderId(p.o);
    if (shop && orderId) await recordLink(db(), shop, orderId, String(p.v), "pixel", p.c ?? {}, { client: p.ci, customer: p.cu });
  } catch (e) {
    console.error("link", (e as Error).message);
  }
  return noContent();
}

export const OPTIONS = preflight;
