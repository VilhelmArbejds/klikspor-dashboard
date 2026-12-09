import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { shopIdsFor } from "@/lib/auth";
import { orderTimeline } from "@/lib/journey";
import { resolveShareLink } from "@/lib/share";
import type { Shop } from "@/lib/collect";

export const dynamic = "force-dynamic";

/** GET /api/journey?shop=…&order=… — tidslinjen for én ordre. Kræver login og adgang til shoppen. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const shopId = u.searchParams.get("shop") ?? "";
  const orderId = u.searchParams.get("order") ?? "";
  const user = await currentUser();
  const d = db();
  const share = u.searchParams.get("del");
  if (!user) {
    // Delt visning: tokenet skal være gyldigt og høre til netop denne shop.
    if (!share || (await resolveShareLink(d, share)) !== shopId) return Response.json({ error: "Ikke logget ind" }, { status: 401 });
  } else {
    const allowed = await shopIdsFor(d, user);
    if (allowed !== "all" && !allowed.includes(shopId)) return Response.json({ error: "Ingen adgang" }, { status: 403 });
  }
  const [shop] = await d.query<Shop>("select * from ks.shops where id = $1", [shopId]);
  if (!shop) return Response.json({ error: "Ukendt shop" }, { status: 404 });
  const t = await orderTimeline(d, shop, orderId, user?.role === "admin" && u.searchParams.get("test") === "1");
  if (!t) return Response.json({ error: "Ukendt ordre" }, { status: 404 });
  return Response.json(t, { headers: { "cache-control": "private, no-store" } });
}
