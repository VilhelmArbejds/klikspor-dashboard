import { beforeAll, describe, expect, it } from "vitest";
import { testDb } from "./pg";
import { parseTouch, recordLink, recordTouch, type Shop } from "@/lib/collect";
import { orderReports } from "@/lib/report";
import { orderTimeline } from "@/lib/journey";
import type { Db } from "@/lib/db";

const KEY = "11111111-1111-4111-8111-111111111111";
const H = 3_600_000;
const NOW = Date.now();
const ago = (h: number) => NOW - h * H;

let db: Db;
let shop: Shop;
beforeAll(async () => {
  process.env.KLIKSPOR_SECRET_KEY = "a".repeat(64);
  db = await testDb();
  [shop] = await db.query<Shop>("select * from ks.shops where id = 'osterreich'");
});

async function touch(v: string, hoursAgo: number, url: string, ref = "", extra: Record<string, unknown> = {}) {
  const t = parseTouch({ k: KEY, v, s: "s_" + v + Math.round(hoursAgo), ns: true, u: url, r: ref, ts: ago(hoursAgo), t: "t".repeat(8) + v + Math.round(hoursAgo * 10), ...extra });
  return recordTouch(db, shop, t!);
}
async function order(id: string, hoursAgo: number, journey?: unknown) {
  await db.query(
    `insert into ks.orders (shop_id, order_id, order_name, created_at, updated_at, source_name, currency, taxes_included, gross_ex_vat, discounts_ex_vat, shipping_ex_vat, total_incl_vat, shopify_journey)
     values ('osterreich', $1, '#' || $1, $2, now(), 'web', 'DKK', true, 400, 0, 0, 500, $3::text::jsonb)`,
    [id, new Date(ago(hoursAgo)).toISOString(), journey ? JSON.stringify(journey) : null],
  );
}
const report = async (id: string) => (await orderReports(db, shop, new Date(ago(24 * 20)), new Date(NOW + 60_000))).find((r) => r.order_id === id)!;
const chans = (r: { journey: { channel: { id: string } }[] }) => r.journey.map((t) => t.channel.id);

describe("touch v2", () => {
  it("samme touch-id gemmes kun én gang; session fra egen side markeres som startet inde på shoppen", async () => {
    expect(await touch("visitorAA1", 5, "https://osterreich.dk/?utm_source=google&utm_medium=cpc")).toBe("stored");
    expect(await touch("visitorAA1", 5, "https://osterreich.dk/?utm_source=google&utm_medium=cpc")).toBe("skipped");
    await touch("visitorAA2", 4, "https://osterreich.dk/products/x", "https://osterreich.dk/");
    const rows = await db.query<{ visitor_id: string; internal_start: boolean; referrer_host: string | null }>(
      "select visitor_id, internal_start, referrer_host from ks.touchpoints where visitor_id like 'visitorAA%' order by visitor_id");
    expect(rows).toEqual([
      { visitor_id: "visitorAA1", internal_start: false, referrer_host: null },
      { visitor_id: "visitorAA2", internal_start: true, referrer_host: null },
    ]);
  });
});

describe("kobling ud over besøgs-id'et", () => {
  it("samme kunde på to enheder: annonceklik på mobilen + køb på computeren", async () => {
    await touch("phoneVisit1", 48, "https://osterreich.dk/?fbclid=x&utm_source=facebook&utm_medium=paid_social", "", { cu: "gid://shopify/Customer/5551" });
    await touch("laptopVisit1", 2, "https://osterreich.dk/", "");
    await order("7001", 1);
    await recordLink(db, shop, "7001", "laptopVisit1", "pixel", {}, { customer: "gid://shopify/Customer/5551" });
    const r = await report("7001");
    expect(chans(r)).toEqual(["meta_ads", "direct"]);
    expect(r.link_methods).toEqual(["customer", "pixel"]);
  });

  it("samme browser, nyt besøgs-id (Safari slettede cookien): Shopifys klient-id binder dem", async () => {
    await touch("oldCookie01", 60, "https://osterreich.dk/?gclid=x", "https://www.google.com/", { ci: "client-77" });
    await touch("newCookie01", 3, "https://osterreich.dk/?utm_source=nyhedsbrev&utm_medium=email", "", { ci: "client-77" });
    await order("7002", 2);
    await recordLink(db, shop, "7002", "newCookie01", "pixel", {}, { client: "client-77" });
    const r = await report("7002");
    expect(chans(r)).toEqual(["google_ads", "email"]);
    expect(r.link_methods).toEqual(["client", "pixel"]);
  });

  it("andre kunders besøg kobles ikke", async () => {
    await touch("strangerV01", 6, "https://osterreich.dk/?utm_source=tiktok&utm_medium=paid", "", { cu: "gid://shopify/Customer/9999", ci: "client-other" });
    const r = await report("7001");
    expect(chans(r)).not.toContain("tiktok_ads");
  });
});

describe("Shopifys første besøg flettes ind", () => {
  it("samtykke på side 2: Shopifys kilde erstatter vores 'direkte, startet inde på shoppen'", async () => {
    await touch("lateConsent", 10, "https://osterreich.dk/products/riesling", "https://osterreich.dk/");
    await order("7003", 9, { first: { at: new Date(ago(10) - 4 * 60_000).toISOString(), referrer_host: "www.google.com" }, last: null });
    await recordLink(db, shop, "7003", "lateConsent", "pixel");
    const r = await report("7003");
    expect(chans(r)).toEqual(["organic_search"]);
    expect(r.journey[0].via).toBe("shopify");
  });

  it("Shopify kender en tidligere start end vores cookie: den lægges foran", async () => {
    await touch("shortCookie", 5, "https://osterreich.dk/?utm_source=nyhedsbrev&utm_medium=email");
    await order("7004", 4, { first: { at: new Date(ago(24 * 6)).toISOString(), referrer_host: "www.pricerunner.dk" } });
    await recordLink(db, shop, "7004", "shortCookie", "pixel");
    expect(chans(await report("7004"))).toEqual(["pricerunner", "email"]);
  });

  it("koblet ordre uden egne besøg (fx adblocker): Shopifys rejse bruges i stedet for 'direkte'", async () => {
    await order("7005", 3, { first: { at: new Date(ago(4)).toISOString(), referrer_host: "chatgpt.com" } });
    await recordLink(db, shop, "7005", "blockedVis1", "cart_attribute");
    expect(chans(await report("7005"))).toEqual(["ai_search"]);
  });

  it("samme session uden ny viden ændrer intet", async () => {
    await touch("sameStart01", 8, "https://osterreich.dk/?utm_source=google&utm_medium=cpc");
    await order("7006", 7, { first: { at: new Date(ago(8) + 30_000).toISOString(), referrer_host: "www.google.com" } });
    await recordLink(db, shop, "7006", "sameStart01", "pixel");
    const r = await report("7006");
    expect(chans(r)).toEqual(["google_ads"]);
    expect(r.journey[0].via).toBeUndefined();
  });

  it("tidslinjen viser samme fletning og hvordan hvert besøg blev koblet", async () => {
    const t = (await orderTimeline(db, shop, "7003"))!;
    expect(t.touches.map((x) => [x.ch, x.via])).toEqual([["organic_search", "shopify"]]);
    const t2 = (await orderTimeline(db, shop, "7001"))!;
    expect(t2.touches.map((x) => [x.ch, x.via])).toEqual([["meta_ads", "customer"], ["direct", "link"]]);
  });
});
