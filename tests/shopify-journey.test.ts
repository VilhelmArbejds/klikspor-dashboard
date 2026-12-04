import { describe, expect, it } from "vitest";
import { mapOrder } from "@/lib/shopify";
import { shopifyJourney } from "@/lib/report";
import { classify } from "@/lib/channels";
import { sampleOrder } from "./fixtures";

const at = new Date("2026-11-10T10:36:19Z");
const own = ["osterreich.dk"];

describe("Shopifys bud på kilden", () => {
  it("springer betaling/MitID over og bruger første besøg (Google SEO)", () => {
    // Reelle data fra #1010: første besøg fra Google, sidste tilbage fra MitID.
    const sj = {
      first: { at: "2026-11-10T10:33:26Z", utm: null, referrer_host: "www.google.com" },
      last: { at: "2026-11-10T10:34:40Z", utm: null, referrer_host: "netseidbroker.mitid.dk" },
    };
    const j = shopifyJourney(sj, at, 30, own);
    expect(j.map((t) => t.channel.id)).toEqual(["organic_search"]);
  });

  it("besøg fra egen side tæller som direkte, og gentagelser slås sammen", () => {
    const sj = {
      first: { at: "2026-11-28T14:11:27Z", referrer_host: "osterreich.dk" },
      last: { at: "2026-11-28T14:11:27Z", referrer_host: "osterreich.dk" },
    };
    expect(shopifyJourney(sj, new Date("2026-11-28T14:24:04Z"), 30, own).map((t) => t.channel.id)).toEqual(["direct"]);
  });

  it("ingen besøg eller kun betaling → ingen rejse (forbliver Ukendt)", () => {
    expect(shopifyJourney({ first: null, last: null }, at, 30, own)).toEqual([]);
    expect(shopifyJourney(null, at, 30, own)).toEqual([]);
    expect(
      shopifyJourney({ last: { at: "2026-11-10T10:34:40Z", referrer_host: "netseidbroker.mitid.dk" } }, at, 30, own),
    ).toEqual([]);
  });

  it("besøg uden for vinduet tæller ikke", () => {
    const sj = { first: { at: "2026-09-01T10:00:00Z", referrer_host: "www.google.com" } };
    expect(shopifyJourney(sj, at, 30, own)).toEqual([]);
  });

  it("affiliate-parameter og klik-id fra landingssiden vinder over UTM", () => {
    const o = sampleOrder({
      customerJourneySummary: {
        ready: true,
        daysToConversion: 2,
        firstVisit: {
          occurredAt: "2026-11-08T09:00:00Z",
          source: "Google",
          referrerUrl: "https://www.google.com/",
          landingPage: "https://osterreich.dk/products/x?gclid=abc123&utm_source=google&utm_medium=product_sync&utm_campaign=sag_organic",
          utmParameters: { source: "google", medium: "product_sync", campaign: "sag_organic" },
        },
        lastVisit: {
          occurredAt: "2026-11-10T10:00:00Z",
          source: "partner-ads.com",
          referrerUrl: "https://www.partner-ads.com/",
          landingPage: "/?pacid=1234&email=hemmelig@x.dk",
          utmParameters: null,
        },
      },
    });
    const m = mapOrder(o, 0.25);
    const sj = m.shopify_journey as { first: Record<string, unknown>; last: Record<string, unknown> };
    // Kun typen af klik-id gemmes, aldrig værdien; andre parametre (fx e-mail) gemmes slet ikke.
    expect(sj.first.click_ids).toEqual(["gclid"]);
    expect(sj.last.aff).toEqual({ pacid: "1234" });
    expect(JSON.stringify(sj)).not.toContain("abc123");
    expect(JSON.stringify(sj)).not.toContain("hemmelig");
    expect(shopifyJourney(sj, at, 30, own).map((t) => t.channel.id)).toEqual(["google_ads", "aff_partnerads"]);
  });
});

describe("Google Shopping, gratis", () => {
  it("product_sync + sag_organic uden gclid er gratis visning", () => {
    expect(classify({ utm_source: "google", utm_medium: "product_sync", utm_campaign: "sag_organic" })?.id).toBe("google_free");
  });
  it("med gclid er det betalt Google Ads", () => {
    expect(
      classify({ utm_source: "google", utm_medium: "product_sync", utm_campaign: "sag_organic", click_id_types: ["gclid"] })?.id,
    ).toBe("google_ads");
  });
});
