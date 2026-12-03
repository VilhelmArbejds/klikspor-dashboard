import { db } from "@/lib/db";
import { parseTouch, recordTouch, shopByKey, type TouchPayload } from "@/lib/collect";
import { noContent, preflight, readSmallJson } from "@/lib/http";

export const runtime = "nodejs";

/** Touchpoint fra Klikspor-pixelen. Svarer altid 204, så pixelen aldrig fejler synligt. */
export async function POST(req: Request) {
  const p = await readSmallJson<TouchPayload>(req);
  if (!p) return noContent();
  try {
    const shop = await shopByKey(db(), String(p.k));
    const t = shop && parseTouch(p);
    if (shop && t) await recordTouch(db(), shop, t);
  } catch (e) {
    console.error("touch", (e as Error).message);
  }
  return noContent();
}

export const OPTIONS = preflight;
