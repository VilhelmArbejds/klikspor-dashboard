import { db } from "@/lib/db";
import { parseTouch, recordTouch, shopByKey, type TouchPayload } from "@/lib/collect";
import { noContent, preflight, readSmallJson } from "@/lib/http";

export const runtime = "nodejs";

/** Touchpoint fra Klikspor-pixelen. Svarer altid 204, så pixelen aldrig fejler synligt. */
/** Forhåndsindlæsning og kendte bots er ikke besøg. User agent bruges kun til denne beslutning og gemmes ikke. */
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|pingdom|uptime|monitor|preview|facebookexternalhit|embedly|python-requests|curl\//i;
function notAVisit(req: Request) {
  const purpose = `${req.headers.get("sec-purpose") ?? ""} ${req.headers.get("purpose") ?? ""}`;
  return /prefetch|prerender/i.test(purpose) || BOT.test(req.headers.get("user-agent") ?? "");
}

export async function POST(req: Request) {
  if (notAVisit(req)) return noContent();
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
