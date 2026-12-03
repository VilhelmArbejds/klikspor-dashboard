import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "./pg";
import { sampleOrder } from "./fixtures";
import { decrypt, encrypt } from "@/lib/secrets";
import { handleShopifyWebhook } from "@/lib/webhook";
import { addShopifyShop } from "@/lib/onboarding";
import { credsForShop } from "@/lib/shopify";
import type { Shop } from "@/lib/collect";

const KEY_HEX = "a".repeat(64);
beforeEach(() => {
  process.env.KLIKSPOR_SECRET_KEY = KEY_HEX;
  delete process.env.SHOPIFY_SHOP;
});
afterEach(() => vi.unstubAllGlobals());

describe("krypterede nøgler", () => {
  it("krypterer og dekrypterer; manipulation opdages", () => {
    const enc = encrypt("shpss_hemmelig");
    expect(enc).not.toContain("hemmelig");
    expect(decrypt(enc)).toBe("shpss_hemmelig");
    const [v, iv, tag, ct] = enc.split(":");
    const flipped = Buffer.from(ct, "base64");
    flipped[0] ^= 1;
    expect(() => decrypt([v, iv, tag, flipped.toString("base64")].join(":"))).toThrow();
  });
  it("kræver en nøgle på 32 bytes", () => {
    process.env.KLIKSPOR_SECRET_KEY = "for-kort";
    expect(() => encrypt("x")).toThrow(/KLIKSPOR_SECRET_KEY/);
  });
});

/** Falsk Shopify: svarer på token, shop-info, webhooks, ordrer og ShopifyQL. */
function fakeShopify(opts: { scopes?: string[]; orders?: unknown[]; badToken?: boolean } = {}) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string | URLSearchParams }) => {
    const body = typeof init?.body === "string" ? init.body : String(init?.body ?? "");
    calls.push(url + " " + body);
    const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/admin/oauth/access_token")) {
      return opts.badToken ? json({ error: "invalid_client", error_description: "Client credentials cannot be performed" }, 400) : json({ access_token: "tok", expires_in: 86399 });
    }
    if (body.includes("currentAppInstallation")) {
      return json({ data: {
        shop: { name: "Ny Shop ApS", myshopifyDomain: "ny-shop.myshopify.com", primaryDomain: { host: "www.nyshop.dk" }, currencyCode: "DKK", taxesIncluded: true, ianaTimezone: "Europe/Copenhagen" },
        currentAppInstallation: { accessScopes: (opts.scopes ?? ["read_orders", "read_reports"]).map((handle) => ({ handle })) },
      } });
    }
    if (body.includes("webhookSubscriptions(first")) return json({ data: { webhookSubscriptions: { nodes: [] } } });
    if (body.includes("webhookSubscriptionCreate")) return json({ data: { webhookSubscriptionCreate: { userErrors: [] } } });
    if (body.includes("orders(first")) return json({ data: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: opts.orders ?? [] } } });
    if (body.includes("shopifyqlQuery")) return json({ data: { shopifyqlQuery: { parseErrors: [], tableData: { columns: [{ name: "day" }, { name: "orders" }, { name: "net_sales" }], rows: [] } } } });
    if (body.includes("order(id")) return json({ data: { order: sampleOrder({ legacyResourceId: "555", customAttributes: [] }) } });
    return json({ errors: [{ message: "ukendt kald i test: " + body.slice(0, 80) }] }, 400);
  });
  return calls;
}

describe("tilføj shop", () => {
  it("opretter shop, gemmer nøglen krypteret, opretter webhooks og henter ordrer", async () => {
    const db = await testDb();
    const calls = fakeShopify({ orders: [sampleOrder({ legacyResourceId: "777", customAttributes: [] })] });
    const r = await addShopifyShop(db, { platformDomain: "https://Ny-Shop.myshopify.com/", clientId: "cid", clientSecret: "shpss_x" }, "https://app.example");
    expect(r).toMatchObject({ shopId: "nyshop", name: "Ny Shop ApS", domain: "nyshop.dk", orders: 1, missingScopes: ["read_all_orders"] });
    expect(r.webhooks).toEqual(["ORDERS_CREATE", "ORDERS_UPDATED", "ORDERS_CANCELLED", "REFUNDS_CREATE"]);
    expect(calls.some((c) => c.includes("https://app.example/api/shopify/webhook"))).toBe(true);
    const [cred] = await db.query<{ client_secret_enc: string }>("select client_secret_enc from ks.shop_credentials where shop_id = 'nyshop'");
    expect(cred.client_secret_enc).not.toContain("shpss_x");
    const [shop] = await db.query<Shop>("select * from ks.shops where id = 'nyshop'");
    expect(shop.own_hosts).toEqual(expect.arrayContaining(["nyshop.dk", "www.nyshop.dk", "ny-shop.myshopify.com"]));
    expect(await credsForShop(db, shop)).toEqual({ shop: "ny-shop.myshopify.com", clientId: "cid", clientSecret: "shpss_x" });
    // Køres igen: samme shop opdateres i stedet for en dublet
    const again = await addShopifyShop(db, { platformDomain: "ny-shop.myshopify.com", clientId: "cid2", clientSecret: "shpss_y" }, "https://app.example");
    expect(again.shopId).toBe("nyshop");
    expect((await db.query("select * from ks.shops where platform_domain = 'ny-shop.myshopify.com'")).length).toBe(1);
  });

  it("afviser forkert domæne, afviste nøgler og manglende read_orders", async () => {
    const db = await testDb();
    await expect(addShopifyShop(db, { platformDomain: "nyshop.dk", clientId: "a", clientSecret: "b" }, "x")).rejects.toThrow(/myshopify/);
    fakeShopify({ badToken: true });
    await expect(addShopifyShop(db, { platformDomain: "ny-shop.myshopify.com", clientId: "a", clientSecret: "b" }, "x")).rejects.toThrow(/afviste nøglerne/);
    fakeShopify({ scopes: ["read_products"] });
    await expect(addShopifyShop(db, { platformDomain: "ny-shop2.myshopify.com", clientId: "a2", clientSecret: "b" }, "x")).rejects.toThrow(/read_orders/);
  });
});

describe("webhooks for flere shops", () => {
  it("finder shoppen ud fra domænet og tjekker signaturen med netop dens nøgle", async () => {
    const db = await testDb();
    fakeShopify();
    await addShopifyShop(db, { platformDomain: "ny-shop.myshopify.com", clientId: "cid", clientSecret: "hemmelig-ny" }, "x");
    const raw = JSON.stringify({ id: 555 });
    const sig = (secret: string) => createHmac("sha256", secret).update(raw).digest("base64");
    const call = (domain: string, secret: string) =>
      handleShopifyWebhook(db, { raw, hmac: sig(secret), shopDomain: domain, topic: "orders/create" });

    expect(await call("ny-shop.myshopify.com", "forkert")).toBe(401);
    expect(await call("ukendt.myshopify.com", "hemmelig-ny")).toBe(401);
    expect(await call("ny-shop.myshopify.com", "hemmelig-ny")).toBe(200);
    expect((await db.query("select order_id from ks.orders where shop_id = 'nyshop' and order_id = '555'")).length).toBe(1);
  });

  it("piloten virker fortsat med nøgler i miljøvariablerne", async () => {
    const db = await testDb();
    await db.query("update ks.shops set platform_domain = 'tz1cvy-jx.myshopify.com' where id = 'osterreich'");
    process.env.SHOPIFY_SHOP = "tz1cvy-jx.myshopify.com";
    process.env.SHOPIFY_CLIENT_ID = "env-id";
    process.env.SHOPIFY_CLIENT_SECRET = "env-secret";
    fakeShopify();
    const raw = JSON.stringify({ id: 555 });
    const hmac = createHmac("sha256", "env-secret").update(raw).digest("base64");
    expect(await handleShopifyWebhook(db, { raw, hmac, shopDomain: "tz1cvy-jx.myshopify.com", topic: "orders/updated" })).toBe(200);
  });
});
