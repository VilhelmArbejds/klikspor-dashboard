import { expect, it } from "vitest";
import { pixelCode } from "@/lib/pixel";

/** Kører pixelen med falske Shopify-globaler og returnerer de kald, den sender. */
function sandbox(
  landing: { href: string; referrer: string },
  cookies: Record<string, string> = {},
  opts: { offline?: boolean; customer?: string } = {},
) {
  const src = pixelCode("https://ks.example", "11111111-1111-4111-8111-111111111111");
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  const subs: Record<string, (e: unknown) => unknown> = {};
  const jar = { ...cookies };
  const store: Record<string, string> = {};
  const net = { offline: !!opts.offline };
  const browser = {
    localStorage: {
      getItem: async (k: string) => store[k] ?? null,
      setItem: async (k: string, v: string) => void (store[k] = v),
      removeItem: async (k: string) => void delete store[k],
    },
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
    data: { customer: opts.customer ? { id: opts.customer } : null },
  };
  const fetch = async (url: string, o: { body: string }) => {
    if (net.offline) throw new TypeError("Failed to fetch");
    sent.push({ path: url.replace(/^https:\/\/[^/]+/, ""), body: JSON.parse(o.body) });
    return new Response(null, { status: 204 });
  };
  // setTimeout køres med det samme, så landingssiden registreres uden at testen skal vente.
  const run = new Function("init", "analytics", "browser", "fetch", "crypto", "setTimeout", src + "\n;return () => queue;");
  const flush = run(init, analytics, browser, fetch, globalThis.crypto, (fn: () => void) => fn()) as () => Promise<void>;
  const page = async (href: string, referrer = "", clientId?: string) => {
    subs.page_viewed({ clientId, context: { document: { location: { href }, referrer } } });
    await flush();
  };
  const buy = async (id: string, customer?: string) => {
    await subs.checkout_completed({ data: { checkout: { order: { id, customer: customer ? { id: customer } : undefined } } } });
  };
  return { sent, jar, page, buy, flush, store, net };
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

it("v2: touch-id og klienttid sendes; kunde-id når kunden er logget ind; klient-id fra page_viewed", async () => {
  const s = sandbox({ href: "https://osterreich.dk/", referrer: "" }, {}, { customer: "gid://shopify/Customer/777" });
  await s.flush();
  await s.page("https://osterreich.dk/?utm_source=nyhedsbrev&utm_medium=email", "", "client-abc");
  expect(s.sent[0].body.t).toMatch(/^[0-9a-f]{32}$/);
  expect(typeof s.sent[0].body.ts).toBe("number");
  expect(s.sent[0].body.cu).toBe("gid://shopify/Customer/777");
  expect(s.sent[1].body.ci).toBe("client-abc");
  expect(s.sent[0].body.t).not.toBe(s.sent[1].body.t);
});

it("v2: kald, der fejler, gemmes og sendes igen ved næste sidevisning med samme touch-id", async () => {
  const s = sandbox({ href: "https://osterreich.dk/?utm_source=google&utm_medium=cpc", referrer: "" }, {}, { offline: true });
  await s.flush();
  expect(s.sent).toHaveLength(0);
  const queued = JSON.parse(s.store._ks_q);
  expect(queued).toHaveLength(1);
  s.net.offline = false;
  await s.page("https://osterreich.dk/products/x", "https://osterreich.dk/");
  expect(s.sent).toHaveLength(1);
  expect(s.sent[0].body.t).toBe(queued[0].b.t);
  expect(s.store._ks_q).toBeUndefined();
});

it("v2: checkout_completed sender ordrens kunde-id og klient-id", async () => {
  const s = sandbox({ href: "https://osterreich.dk/", referrer: "" });
  await s.page("https://osterreich.dk/", "", "client-xyz");
  await s.buy("gid://shopify/Order/6123456789", "gid://shopify/Customer/42");
  const o = s.sent.find((x) => x.path === "/api/o")!;
  expect(o.body.cu).toBe("gid://shopify/Customer/42");
  expect(o.body.ci).toBe("client-xyz");
});
