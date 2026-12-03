import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { mapOrder, upsertOrder, verifyWebhook } from "@/lib/shopify";
import { ourDaily } from "@/lib/recon";
import { shopByKey, recordTouch, parseTouch } from "@/lib/collect";
import { orderReports, channelTotals } from "@/lib/report";
import { MODEL_IDS } from "@/lib/attribution";
import { testDb } from "./pg";
import { sampleOrder } from "./fixtures";

const KEY = "11111111-1111-4111-8111-111111111111";

describe("Shopify-ordre → Klikspor", () => {
  it("regner som Shopifys salgsrapport: ekskl. moms, fragt og gavekort", () => {
    const o = mapOrder(sampleOrder(), 0.25);
    expect(o.gross_ex_vat).toBe(320);
    expect(o.discounts_ex_vat).toBe(32);
    expect(o.shipping_ex_vat).toBe(39.2);
    expect(o.refunds).toEqual([{ refund_id: "991", created_at: "2026-12-12T09:00:00Z", returns_ex_vat: 144 }]);
    expect(o.ks_vid).toBe("visitor_abc123");
    expect(o.discount_codes).toEqual(["JUL10"]);
    expect((o.shopify_journey as { first: { referrer_host: string } }).first.referrer_host).toBe("www.google.com");
  });

  it("priser ekskl. moms og testmarkering", () => {
    const o = mapOrder(sampleOrder({ taxesIncluded: false, tags: ["klikspor-test"] }), 0.25);
    expect(o.gross_ex_vat).toBe(400);
    expect(o.discounts_ex_vat).toBe(40);
    expect(o.is_test).toBe(true);
  });

  it("helt nedsat vare bruger shoppens momssats", () => {
    const m = (a: number) => ({ shopMoney: { amount: String(a) } });
    const o = mapOrder(sampleOrder({ lineItems: { nodes: [{ isGiftCard: false, originalTotalSet: m(250), totalDiscountSet: m(250), taxLines: [] }] }, refunds: [] }), 0.25);
    expect(o.gross_ex_vat).toBe(200);
    expect(o.discounts_ex_vat).toBe(200);
  });

  it("webhook-signatur", () => {
    const body = '{"id":1}';
    const sig = createHmac("sha256", "hemmelig").update(body).digest("base64");
    expect(verifyWebhook(body, sig, "hemmelig")).toBe(true);
    expect(verifyWebhook(body, sig, "forkert")).toBe(false);
    expect(verifyWebhook(body + " ", sig, "hemmelig")).toBe(false);
    expect(verifyWebhook(body, null, "hemmelig")).toBe(false);
  });
});

describe("hele kæden: besøg → ordre → afstemning og attribution", () => {
  it("afstemning pr. dag og kanaler summer til shoppens tal", async () => {
    const db = await testDb();
    const shop = (await shopByKey(db, KEY))!;
    // Besøg fra Google-annonce 8. dec. og nyhedsbrev 10. dec. (samme besøgende).
    const touch = async (u: string, ns: boolean, at: string) => {
      await recordTouch(db, shop, parseTouch({ k: KEY, v: "visitor_abc123", s: "session_" + at.slice(0, 10), ns, u, r: null })!);
      await db.query("update ks.touchpoints set occurred_at = $1 where id = (select max(id) from ks.touchpoints)", [at]);
    };
    await touch("https://osterreich.dk/?gclid=abc&utm_source=google&utm_medium=cpc", true, "2026-12-08T10:00:00Z");
    await touch("https://osterreich.dk/?utm_source=nyhedsbrev&utm_medium=email", true, "2026-12-10T19:00:00Z");

    await upsertOrder(db, shop, mapOrder(sampleOrder(), 0.25)); // koblet via cart attribute
    await upsertOrder(db, shop, mapOrder(sampleOrder({ legacyResourceId: "6123456790", name: "#1043", customAttributes: [], refunds: [] }), 0.25)); // ukoblet
    await upsertOrder(db, shop, mapOrder(sampleOrder({ legacyResourceId: "6123456791", sourceName: "pos" }), 0.25)); // butik: tæller ikke
    await upsertOrder(db, shop, mapOrder(sampleOrder({ legacyResourceId: "6123456792", test: true }), 0.25)); // test: tæller ikke

    const daily = await ourDaily(db, shop, "2026-12-01", "2026-12-31");
    expect(daily.get("2026-12-10")).toEqual({ orders: 2, net: 576 }); // 2 × 288
    expect(daily.get("2026-12-12")).toEqual({ orders: 0, net: -144 }); // refusion på refusionsdagen

    const reports = await orderReports(db, shop, new Date("2026-12-01T00:00:00Z"), new Date("2027-01-01T00:00:00Z"));
    expect(reports.map((r) => [r.order_name, r.linked, r.net_ex_vat])).toEqual([["#1043", false, 288], ["#1042", true, 144]]);
    const linked = reports.find((r) => r.linked)!;
    expect(linked.journey.map((t) => t.channel.id)).toEqual(["google_ads", "email"]);
    expect(linked.days).toBe(2);

    for (const m of MODEL_IDS) {
      const tot = channelTotals(reports, m);
      expect(tot.reduce((s, t) => s + t.orders, 0)).toBeCloseTo(2, 10);
      expect(tot.reduce((s, t) => s + t.net, 0)).toBeCloseTo(144 + 288, 6);
      expect(tot.find((t) => t.channel.id === "unknown")!.net).toBeCloseTo(288);
    }
    expect(channelTotals(reports, "first").find((t) => t.channel.id === "google_ads")!.net).toBeCloseTo(144);
    expect(channelTotals(reports, "last").find((t) => t.channel.id === "email")!.net).toBeCloseTo(144);
  });
});
