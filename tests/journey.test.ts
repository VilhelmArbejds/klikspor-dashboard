import { describe, expect, it } from "vitest";
import { testDb } from "./pg";
import { orderTimeline } from "@/lib/journey";
import type { Shop } from "@/lib/collect";

describe("tidslinje for én ordre", () => {
  it("alle besøg i vinduet med tid og detaljer; ældre besøg og andre besøgende tæller ikke", async () => {
    const db = await testDb();
    const [shop] = await db.query<Shop>("select * from ks.shops where id = 'osterreich'");
    const ins = (vid: string, at: string, cols: Record<string, unknown>) =>
      db.query(
        `insert into ks.touchpoints (shop_id, visitor_id, session_id, occurred_at, utm_source, utm_medium, utm_campaign, click_id_types, aff_params, referrer_host, landing_path, new_session)
         values ('osterreich', $1, $1 || $2::text, $2::timestamptz, $3, $4, $5, $6, $7::text::jsonb, $8, $9, true)`,
        [vid, at, cols.s ?? null, cols.m ?? null, cols.c ?? null, cols.ids ?? [], JSON.stringify(cols.aff ?? {}), cols.ref ?? null, cols.lp ?? null],
      );
    await ins("v1", "2026-09-01T10:00:00Z", { ref: "www.google.com" }); // uden for 30 dage
    await ins("v1", "2026-11-01T09:00:00Z", { s: "facebook", m: "paid_social", c: "vinter", ids: ["fbclid"], lp: "/products/riesling" });
    await ins("v1", "2026-11-03T20:15:00Z", { aff: { pacid: "1012" }, ref: "www.partner-ads.com", lp: "/" });
    await ins("v1", "2026-11-03T20:40:00Z", { aff: { pacid: "1012" }, ref: "www.partner-ads.com" });
    await ins("v1", "2026-11-04T08:00:00Z", { s: "klaviyo", m: "email" });
    await ins("v1", "2026-11-04T09:00:00Z", { ref: "www.google.com" }); // efter købet
    await ins("v2", "2026-11-03T12:00:00Z", { ref: "www.google.com" }); // anden besøgende
    await db.query(
      `insert into ks.orders (shop_id, order_id, order_name, created_at, updated_at, source_name, currency, taxes_included, gross_ex_vat, discounts_ex_vat, shipping_ex_vat, total_incl_vat, shopify_journey)
       values ('osterreich', '42', '#1042', '2026-11-04T08:12:00Z', now(), 'web', 'DKK', true, 400, 0, 0, 500, $1::text::jsonb)`,
      [JSON.stringify({ first: { at: "2026-11-03T20:15:00Z", source: "partner-ads.com", referrer_host: "www.partner-ads.com", aff: { pacid: "1012" } }, last: { at: "2026-11-04T08:00:00Z", referrer_host: "netseidbroker.mitid.dk" } })],
    );
    await db.query("insert into ks.order_links (shop_id, order_id, visitor_id, method) values ('osterreich', '42', 'v1', 'pixel'), ('osterreich', '42', 'v1', 'cart_attribute')");

    const t = (await orderTimeline(db, shop, "42"))!;
    expect(t.name).toBe("#1042");
    expect(t.linked).toBe(true);
    expect(t.methods.sort()).toEqual(["cart_attribute", "pixel"]);
    expect(t.olderOutside).toBe(1);
    expect(t.touches.map((x) => x.ch)).toEqual(["meta_ads", "aff_partnerads", "aff_partnerads", "email"]);
    expect(t.touches[0]).toMatchObject({ utm: "facebook / paid_social / vinter", ids: ["fbclid"], landing: "/products/riesling" });
    expect(t.touches[1].ids).toEqual(["pacid=1012"]);
    expect(t.at - t.touches[0].at).toBe((2 * 24 * 60 + 23 * 60 + 12) * 60_000);
    expect(t.shopify.map((x) => x.ch)).toEqual(["aff_partnerads"]); // MitID sprunget over
    expect(t.shopify[0].raw).toContain("partner-ads");

    expect(await orderTimeline(db, shop, "findes-ikke")).toBeNull();
  });
});
