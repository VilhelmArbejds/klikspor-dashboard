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
    expect(o.refunds).toEqual([{ refund_id: "991", created_at: "2026-12-12T09:00:00Z", returns_ex_vat: 144, giftcard_amount: 0, adjustments_amount: 0, pending: false }]);
    expect(o.giftcard_only).toBe(false);
    expect(o.vat_derived).toBe(false);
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

describe("fund fra osterreich.dk (3. dec.)", () => {
  const m = (a: number) => ({ shopMoney: { amount: String(a) } });
  const noTax = (over: Parameters<typeof sampleOrder>[0] = {}) =>
    sampleOrder({
      lineItems: { nodes: [{ isGiftCard: false, originalTotalSet: m(4284), totalDiscountSet: m(0), taxLines: [] }] },
      shippingLines: { nodes: [{ discountedPriceSet: m(100), taxLines: [] }] },
      refunds: [],
      ...over,
    });

  it("Shopify uden moms: Klikspor trækker 25 % ud, når derive_vat er slået til", () => {
    const o = mapOrder(noTax(), 0.25, true);
    expect(o.vat_derived).toBe(true);
    expect(o.gross_ex_vat).toBe(3427.2);
    expect(o.shipping_ex_vat).toBe(80);
    const raw = mapOrder(noTax(), 0.25, false);
    expect(raw.vat_derived).toBe(false);
    expect(raw.gross_ex_vat).toBe(4284);
  });

  it("gavekort-ordre tæller ikke, men refusionen af gavekortet gør (som i Shopify)", () => {
    const o = mapOrder(
      sampleOrder({
        lineItems: { nodes: [{ isGiftCard: true, originalTotalSet: m(500), totalDiscountSet: m(0), taxLines: [] }] },
        shippingLines: { nodes: [] },
        refunds: [{ legacyResourceId: "1", createdAt: "2026-11-05T11:12:49Z", totalRefundedSet: m(500), transactions: { nodes: [{ status: "SUCCESS" }] },
          refundLineItems: { nodes: [] } }],
      }),
      0.25,
      true,
    );
    expect(o.giftcard_only).toBe(true);
    expect(o.gross_ex_vat).toBe(0);
  });

  it("ventende refusion markeres pending", () => {
    const o = mapOrder(
      noTax({
        refunds: [{ legacyResourceId: "2", createdAt: "2026-12-02T15:20:05Z", totalRefundedSet: m(0), transactions: { nodes: [{ status: "PENDING" }] },
          refundLineItems: { nodes: [{ subtotalSet: m(4284), totalTaxSet: m(0), lineItem: { isGiftCard: false } }] } }],
      }),
      0.25,
      true,
    );
    expect(o.refunds[0]).toMatchObject({ pending: true, returns_ex_vat: 3427.2 });
  });

  it("afstemningen gengiver Shopifys tal for 4.-5. nov. og 2. dec.", async () => {
    const db = await testDb();
    const shop = (await shopByKey(db, KEY))!;
    expect(shop.derive_vat).toBe(true);
    // Som i Shopify: gavekortet refunderet uden varelinjer, bogført som ordrejusteringer (−500, +500, −500).
    const adj = (...a: number[]) => ({ nodes: a.map((x) => ({ amountSet: m(x), taxAmountSet: m(0) })) });
    const giftRefund = { legacyResourceId: "11", createdAt: "2026-11-05T11:12:49Z", totalRefundedSet: m(500), transactions: { nodes: [{ status: "SUCCESS" }] },
      orderAdjustments: adj(-500, 500, -500), refundLineItems: { nodes: [] } };
    const put = (o: Parameters<typeof sampleOrder>[0]) => upsertOrder(db, shop, mapOrder(sampleOrder(o), 0.25, true));
    await put({ legacyResourceId: "1007", name: "#1007", createdAt: "2026-11-04T08:06:00Z", customAttributes: [], refunds: [], shippingLines: { nodes: [] },
      lineItems: { nodes: [{ isGiftCard: false, originalTotalSet: m(1050), totalDiscountSet: m(0), taxLines: [] }] } });
    await put({ legacyResourceId: "1008", name: "#1008", createdAt: "2026-11-04T16:47:00Z", customAttributes: [], shippingLines: { nodes: [] },
      lineItems: { nodes: [{ isGiftCard: true, originalTotalSet: m(500), totalDiscountSet: m(0), taxLines: [] }] }, refunds: [giftRefund] });
    await put({ legacyResourceId: "1009", name: "#1009", createdAt: "2026-11-05T09:08:00Z", customAttributes: [], refunds: [],
      shippingLines: { nodes: [{ discountedPriceSet: m(100), taxLines: [] }] },
      lineItems: { nodes: [{ isGiftCard: false, originalTotalSet: m(4284), totalDiscountSet: m(0), taxLines: [] }] } });
    await put({ legacyResourceId: "1011", name: "#1011", createdAt: "2026-11-26T17:18:00Z", customAttributes: [],
      shippingLines: { nodes: [{ discountedPriceSet: m(100), taxLines: [] }] },
      lineItems: { nodes: [{ isGiftCard: false, originalTotalSet: m(6453), totalDiscountSet: m(0), taxLines: [] }] },
      refunds: [{ legacyResourceId: "12", createdAt: "2026-12-02T15:20:05Z", totalRefundedSet: m(0), transactions: { nodes: [{ status: "PENDING" }] },
        orderAdjustments: adj(6553), refundLineItems: { nodes: [{ subtotalSet: m(6453), totalTaxSet: m(0), lineItem: { isGiftCard: false } }] } }] });

    const daily = await ourDaily(db, shop, "2026-11-01", "2026-12-31");
    expect(daily.get("2026-11-04")).toEqual({ orders: 1, net: 1050 });
    expect(daily.get("2026-11-05")).toEqual({ orders: 1, net: 3784 });
    expect(daily.get("2026-11-26")).toEqual({ orders: 1, net: 6453 });
    expect(daily.get("2026-12-02")).toEqual({ orders: 0, net: 100 }); // Shopify: returnering −6453 + udligning 6553

    const reports = await orderReports(db, shop, new Date("2026-11-01T00:00:00Z"), new Date("2026-12-31T00:00:00Z"));
    // Økonomisk visning: #1011 er returneret (refusion afventer), så den tæller 0 kr.
    expect(reports.map((r) => [r.order_name, r.net_ex_vat])).toEqual([["#1011", 0], ["#1009", 3427.2], ["#1007", 840]]);
  });
});

describe("testkøb #1013 (3. dec.)", () => {
  const m = (a: number) => ({ shopMoney: { amount: String(a) } });
  const line = (orig: number) => ({ isGiftCard: false, originalTotalSet: m(orig), totalDiscountSet: m(0), discountAllocations: [{ allocatedAmountSet: m(orig) }], taxLines: [] });
  const order1013 = (tags: string[]) =>
    sampleOrder({
      legacyResourceId: "14098814206334", name: "#1013", createdAt: "2026-12-03T13:41:12Z", customAttributes: [{ key: "_ks_vid", value: "visitor_abc123" }],
      discountCodes: ["TESTKØBKODE"], tags, refunds: [], shippingLines: { nodes: [{ discountedPriceSet: m(0), taxLines: [] }] },
      lineItems: { nodes: [line(315), line(225), line(171)] }, totalPriceSet: m(0),
    });

  it("rabatkode på hele ordren (discountAllocations) trækkes fra", () => {
    const o = mapOrder(order1013([]), 0.25, true);
    expect(o.gross_ex_vat).toBe(568.8);
    expect(o.discounts_ex_vat).toBe(568.8);
    expect(o.platform_test).toBe(false);
  });

  it("tagget testordre tæller i afstemningen (som Shopify), men ikke i kanaltal", async () => {
    const db = await testDb();
    const shop = (await shopByKey(db, KEY))!;
    await upsertOrder(db, shop, mapOrder(order1013(["klikspor-test"]), 0.25, true));
    expect((await ourDaily(db, shop, "2026-12-01", "2026-12-31")).get("2026-12-03")).toEqual({ orders: 1, net: 0 });
    expect(await orderReports(db, shop, new Date("2026-12-01T00:00:00Z"), new Date("2026-12-31T00:00:00Z"))).toEqual([]);
    expect((await orderReports(db, shop, new Date("2026-12-01T00:00:00Z"), new Date("2026-12-31T00:00:00Z"), { includeTest: true })).length).toBe(1);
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
