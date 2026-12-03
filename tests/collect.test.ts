import { beforeEach, describe, expect, it } from "vitest";
import { testDb } from "./pg";
import type { Db } from "@/lib/db";
import { normalizeOrderId, parseTouch, recordLink, recordTouch, shopByKey, type Shop } from "@/lib/collect";

const KEY = "11111111-1111-4111-8111-111111111111";
let db: Db;
let shop: Shop;
beforeEach(async () => {
  db = await testDb();
  shop = (await shopByKey(db, KEY))!;
});
const base = { k: KEY, v: "visitor_abc123", s: "session_abc123" };

describe("indsamling", () => {
  it("gemmer kun typen af klik-id og kendte affiliate-parametre", () => {
    const t = parseTouch({ ...base, ns: true, u: "https://www.osterreich.dk/products/x?gclid=Cj0abc&utm_source=google&utm_medium=cpc&pacid=777&email=a@b.dk", r: "https://www.google.com/" })!;
    expect(t.click_id_types).toEqual(["gclid"]);
    expect(t.aff_params).toEqual({ pacid: "777" });
    expect(t.utm.utm_source).toBe("google");
    expect(t.referrer_host).toBe("www.google.com");
    expect(JSON.stringify(t)).not.toContain("Cj0abc");
    expect(JSON.stringify(t)).not.toContain("a@b.dk");
    expect(t.is_test).toBe(false);
  });

  it("afviser ugyldige id'er og adresser", () => {
    expect(parseTouch({ ...base, v: "x", u: "https://osterreich.dk/" })).toBeNull();
    expect(parseTouch({ ...base, u: "javascript:alert(1)" })).toBeNull();
    expect(parseTouch({ ...base, u: "ikke en url" })).toBeNull();
  });

  it("markerer testbesøg", () => {
    expect(parseTouch({ ...base, u: "https://osterreich.dk/?gclid=KSTEST123" })!.is_test).toBe(true);
    expect(parseTouch({ ...base, u: "https://osterreich.dk/?utm_source=klikspor&utm_medium=test" })!.is_test).toBe(true);
  });

  it("midt i en session gemmes kun nye kilder", async () => {
    const mk = (u: string, r: string | null, ns: boolean) => parseTouch({ ...base, ns, u, r })!;
    expect(await recordTouch(db, shop, mk("https://osterreich.dk/", null, true))).toBe("stored");
    expect(await recordTouch(db, shop, mk("https://osterreich.dk/checkouts/cn/x", "https://www.mobilepay.dk/", false))).toBe("skipped");
    expect(await recordTouch(db, shop, mk("https://osterreich.dk/", "https://www.osterreich.dk/", false))).toBe("skipped");
    expect(await recordTouch(db, shop, mk("https://osterreich.dk/?utm_source=nyhedsbrev&utm_medium=email", "https://osterreich.dk/", false))).toBe("stored");
    // Ny session med betalingsside som henvisning gemmes som direkte start uden henvisning.
    expect(await recordTouch(db, shop, mk("https://osterreich.dk/", "https://www.mobilepay.dk/", true))).toBe("stored");
    const rows = await db.query<{ referrer_host: string | null; utm_source: string | null }>("select referrer_host, utm_source from ks.touchpoints order by id");
    expect(rows).toEqual([
      { referrer_host: null, utm_source: null },
      { referrer_host: "osterreich.dk", utm_source: "nyhedsbrev" },
      { referrer_host: null, utm_source: null },
    ]);
  });

  it("ordre-kobling", async () => {
    expect(normalizeOrderId("gid://shopify/Order/6123456789")).toBe("6123456789");
    expect(normalizeOrderId("6123456789")).toBe("6123456789");
    expect(normalizeOrderId("abc")).toBeNull();
    await recordLink(db, shop, "6123456789", "visitor_abc123", "pixel", { analytics: true });
    await recordLink(db, shop, "6123456789", "visitor_abc123", "pixel", { analytics: true });
    await recordLink(db, shop, "6123456789", "visitor_abc123", "cart_attribute");
    const rows = await db.query("select method from ks.order_links order by method");
    expect(rows.map((r) => r.method)).toEqual(["cart_attribute", "pixel"]);
  });
});
