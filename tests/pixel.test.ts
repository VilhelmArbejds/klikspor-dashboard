import { expect, it } from "vitest";
import { pixelCode } from "@/lib/pixel";

/** Kører pixelen med falske Shopify-globaler og returnerer de kald, den sender. */
function sandbox(landing: { href: string; referrer: string }, cookies: Record<string, string> = {}) {
  const src = pixelCode("https://ks.example", "11111111-1111-4111-8111-111111111111");
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  const subs: Record<string, (e: unknown) => unknown> = {};
  const jar = { ...cookies };
  const browser = {
    cookie: {
      get: async (n: string) => jar[n] ?? "",
      set: async (s: string) => {
        const [kv] = s.split(";");
        const i = kv.indexOf("=");
        jar[kv.slice(0, i)] = kv.slice(i + 1);
      },
    },
  };
  const analytics = { subscribe: (name: string, fn: (e: unknown) => unknown) => (subs[name] = fn) };
  const init = {
    context: { document: { location: { href: landing.href }, referrer: landing.referrer } },
    customerPrivacy: { analyticsProcessingAllowed: true, marketingAllowed: true },
  };
  const fetch = async (url: string, o: { body: string }) => {
    sent.push({ path: url.replace(/^https:\/\/[^/]+/, ""), body: JSON.parse(o.body) });
    return new Response(null, { status: 204 });
  };
  const run = new Function("init", "analytics", "browser", "fetch", "crypto", src + "\n;return () => queue;");
  const flush = run(init, analytics, browser, fetch, globalThis.crypto) as () => Promise<void>;
  const page = async (href: string, referrer = "") => {
    subs.page_viewed({ context: { document: { location: { href }, referrer } } });
    await flush();
  };
  const buy = async (id: string) => {
    await subs.checkout_completed({ data: { checkout: { order: { id } } } });
  };
  return { sent, jar, page, buy, flush };
}

it("landingsside med annonceklik giver én ny session; senere sider sender intet", async () => {
  const s = sandbox({ href: "https://osterreich.dk/?gclid=KSTEST1&utm_source=google&utm_medium=cpc", referrer: "https://www.google.com/" });
  await s.flush();
  await s.page("https://osterreich.dk/?gclid=KSTEST1&utm_source=google&utm_medium=cpc", "https://www.google.com/"); // samme side
  await s.page("https://osterreich.dk/collections/rodvin", "https://osterreich.dk/");
  await s.page("https://osterreich.dk/products/x", "https://osterreich.dk/collections/rodvin");
  expect(s.sent).toHaveLength(1);
  expect(s.sent[0].path).toBe("/api/e");
  expect(s.sent[0].body.ns).toBe(true);
  expect(s.jar._ks_vid).toMatch(/^[0-9a-f]{32}$/);
});

it("ny kilde midt i sessionen sendes; betalingsretur sendes (serveren frasorterer)", async () => {
  const s = sandbox({ href: "https://osterreich.dk/", referrer: "" });
  await s.flush();
  await s.page("https://osterreich.dk/?utm_source=nyhedsbrev&utm_medium=email", "https://mail.google.com/");
  await s.page("https://osterreich.dk/checkouts/cn/abc/thank-you", "https://www.mobilepay.dk/");
  expect(s.sent.map((x) => x.body.ns)).toEqual([true, false, false]);
  expect(new Set(s.sent.map((x) => x.body.s)).size).toBe(1);
});

it("eksisterende session og besøgs-id genbruges", async () => {
  const s = sandbox({ href: "https://osterreich.dk/products/y", referrer: "https://osterreich.dk/" }, { _ks_vid: "visitor_abc123", _ks_s: "session_abc123.x" });
  await s.flush();
  expect(s.sent).toHaveLength(0);
  expect(s.jar._ks_vid).toBe("visitor_abc123");
});

it("checkout_completed sender ordre-id og besøgs-id", async () => {
  const s = sandbox({ href: "https://osterreich.dk/", referrer: "" });
  await s.flush();
  await s.buy("gid://shopify/Order/6123456789");
  const o = s.sent.find((x) => x.path === "/api/o")!;
  expect(o.body.o).toBe("gid://shopify/Order/6123456789");
  expect(o.body.v).toBe(s.jar._ks_vid);
});
