import type { OrderNode } from "@/lib/shopify";

const m = (a: number) => ({ shopMoney: { amount: a.toFixed(2) } });

/** To flasker à 200 kr. inkl. moms, 10 % rabat, fragt 49 kr., et gavekort til 500 kr. og én flaske refunderet. */
export function sampleOrder(over: Partial<OrderNode> = {}): OrderNode {
  return {
    legacyResourceId: "6123456789",
    name: "#1042",
    createdAt: "2026-12-10T19:30:00Z",
    updatedAt: "2026-12-12T09:00:00Z",
    cancelledAt: null,
    test: false,
    sourceName: "web",
    displayFinancialStatus: "PARTIALLY_REFUNDED",
    currencyCode: "DKK",
    taxesIncluded: true,
    tags: [],
    discountCodes: ["JUL10"],
    customAttributes: [{ key: "_ks_vid", value: "visitor_abc123" }],
    totalPriceSet: m(909),
    lineItems: {
      nodes: [
        { isGiftCard: false, originalTotalSet: m(400), totalDiscountSet: m(40), taxLines: [{ priceSet: m(72) }] },
        { isGiftCard: true, originalTotalSet: m(500), totalDiscountSet: m(0), taxLines: [] },
      ],
    },
    shippingLines: { nodes: [{ discountedPriceSet: m(49), taxLines: [{ priceSet: m(9.8) }] }] },
    refunds: [
      {
        legacyResourceId: "991",
        createdAt: "2026-12-12T09:00:00Z",
        refundLineItems: { nodes: [{ subtotalSet: m(180), totalTaxSet: m(36), lineItem: { isGiftCard: false } }] },
      },
    ],
    customerJourneySummary: {
      ready: true,
      daysToConversion: 2,
      firstVisit: { occurredAt: "2026-12-08T10:00:00Z", source: "google", sourceType: "SEO", referrerUrl: "https://www.google.com/search?q=x", utmParameters: null },
      lastVisit: null,
    },
    ...over,
  };
}
