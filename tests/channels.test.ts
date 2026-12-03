import { describe, expect, it } from "vitest";
import { classify } from "@/lib/channels";

const own = ["osterreich.dk", "www.osterreich.dk", "ks.osterreich.dk"];
const ch = (t: Parameters<typeof classify>[0]) => classify(t, own)?.id ?? null;

describe("kanalregler", () => {
  it("affiliate-parameter vinder over klik-id og UTM", () => {
    expect(ch({ aff_params: { pacid: "123" }, click_id_types: ["gclid"], utm_source: "google", utm_medium: "cpc" })).toBe("aff_partnerads");
    expect(ch({ aff_params: { at_gd: "x" } })).toBe("aff_adtraction");
    expect(ch({ aff_params: { hltid: "x" } })).toBe("aff_heylink");
  });
  it("Google-klik-id'er", () => {
    for (const c of ["gclid", "gbraid", "wbraid"]) expect(ch({ click_id_types: [c] })).toBe("google_ads");
  });
  it("fbclid er kun betalt med betalt UTM", () => {
    expect(ch({ click_id_types: ["fbclid"] })).toBe("organic_social");
    expect(ch({ click_id_types: ["fbclid"], utm_source: "facebook", utm_medium: "paid_social" })).toBe("meta_ads");
    expect(ch({ click_id_types: ["fbclid"], utm_source: "facebook", utm_medium: "cpc" })).toBe("meta_ads");
  });
  it("UTM-regler", () => {
    expect(ch({ utm_source: "klaviyo", utm_medium: "email" })).toBe("email");
    expect(ch({ utm_source: "nyhedsbrev" })).toBe("email");
    expect(ch({ utm_source: "pricerunner", utm_medium: "cpc" })).toBe("pricerunner");
    expect(ch({ utm_source: "chatgpt.com" })).toBe("ai_search");
    expect(ch({ utm_source: "facebook", utm_medium: "cpc" })).toBe("meta_ads");
    expect(ch({ utm_source: "ukendt-kilde", utm_medium: "cpc" })).toBe("other_paid");
    expect(ch({ utm_source: "klikspor", utm_medium: "scan" })).toBe("other_campaign");
  });
  it("henvisninger", () => {
    expect(ch({ referrer_host: "www.google.dk" })).toBe("organic_search");
    expect(ch({ referrer_host: "gemini.google.com" })).toBe("ai_search");
    expect(ch({ referrer_host: "l.facebook.com" })).toBe("organic_social");
    expect(ch({ referrer_host: "www.pricerunner.dk" })).toBe("pricerunner");
    expect(ch({ referrer_host: "www.vivino.com" })).toBe("vivino");
    expect(ch({ referrer_host: "politiken.dk" })).toBe("referral");
  });
  it("betaling, checkout og egne sider er ikke en kilde", () => {
    for (const h of ["checkout.shopify.com", "osterreich.myshopify.com", "www.mobilepay.dk", "www.osterreich.dk", "shop.app", "acs.nets.eu"])
      expect(ch({ referrer_host: h })).toBeNull();
  });
  it("ingen kilde = direkte", () => {
    expect(ch({})).toBe("direct");
  });
});
