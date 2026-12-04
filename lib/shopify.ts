import { createHmac, timingSafeEqual } from "node:crypto";
import type { Db } from "./db";
import { recordLink, type Shop } from "./collect";
import { decrypt } from "./secrets";
import { AFFILIATE_PARAMS, CLICK_ID_PARAMS } from "./channels";

export const API_VERSION = "2026-10";

export interface ShopifyCreds {
  shop: string; // xxx.myshopify.com
  clientId: string;
  clientSecret: string;
}

export const normalizeShopDomain = (s: string) =>
  s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");

/**
 * Nøgler til én shop: fra ks.shop_credentials (krypteret), ellers fra miljøvariablerne,
 * hvis de hører til netop denne shop (pilotens oprindelige opsætning).
 */
export async function credsForShop(db: Db, shop: Shop & { platform_domain?: string | null }): Promise<ShopifyCreds | null> {
  const [row] = await db.query<{ client_id: string; client_secret_enc: string }>(
    "select client_id, client_secret_enc from ks.shop_credentials where shop_id = $1",
    [shop.id],
  );
  if (row && shop.platform_domain) {
    return { shop: shop.platform_domain, clientId: row.client_id, clientSecret: decrypt(row.client_secret_enc) };
  }
  const env = process.env.SHOPIFY_SHOP ? normalizeShopDomain(process.env.SHOPIFY_SHOP) : null;
  if (env && shop.platform_domain && env === shop.platform_domain && process.env.SHOPIFY_CLIENT_ID && process.env.SHOPIFY_CLIENT_SECRET) {
    return { shop: env, clientId: process.env.SHOPIFY_CLIENT_ID, clientSecret: process.env.SHOPIFY_CLIENT_SECRET };
  }
  return null;
}

export interface ShopInfo {
  name: string;
  myshopifyDomain: string;
  primaryDomain: { host: string };
  currencyCode: string;
  taxesIncluded: boolean;
  ianaTimezone: string;
  scopes: string[];
}

export async function shopInfo(c: ShopifyCreds): Promise<ShopInfo> {
  const d = await gql<{
    shop: Omit<ShopInfo, "scopes">;
    currentAppInstallation: { accessScopes: { handle: string }[] };
  }>(c, `{ shop { name myshopifyDomain primaryDomain { host } currencyCode taxesIncluded ianaTimezone }
          currentAppInstallation { accessScopes { handle } } }`);
  return { ...d.shop, scopes: d.currentAppInstallation.accessScopes.map((s) => s.handle) };
}

export function credsFromEnv(): ShopifyCreds {
  const shop = process.env.SHOPIFY_SHOP;
  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
  if (!shop || !clientId || !clientSecret) throw new Error("SHOPIFY_SHOP, SHOPIFY_CLIENT_ID og SHOPIFY_CLIENT_SECRET skal være sat");
  return { shop: shop.replace(/^https?:\/\//, "").replace(/\/$/, ""), clientId, clientSecret };
}

/* ---------- Adgang: client credentials grant (apps fra Dev Dashboard) ---------- */

/** Token-cache pr. shop (en Vercel-instans kan betjene flere shops). */
const tokens = new Map<string, { value: string; until: number }>();

export async function accessToken(c: ShopifyCreds): Promise<string> {
  const cached = tokens.get(c.shop + "|" + c.clientId);
  if (cached && Date.now() < cached.until) return cached.value;
  const res = await fetch(`https://${c.shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.clientId, client_secret: c.clientSecret }),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !body.access_token) {
    throw new Error(`Shopify-token fejlede (${res.status}): ${body.error_description ?? body.error ?? "ukendt fejl"}`);
  }
  const ttl = Math.max(60, (body.expires_in ?? 3600) - 120);
  tokens.set(c.shop + "|" + c.clientId, { value: body.access_token, until: Date.now() + ttl * 1000 });
  return body.access_token;
}

export async function gql<T>(c: ShopifyCreds, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://${c.shop}/admin/api/${API_VERSION}/graphql.json`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-shopify-access-token": await accessToken(c) },
      body: JSON.stringify({ query, variables }),
    });
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    const body = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string; extensions?: { code?: string } }[] };
    const throttled = body.errors?.some((e) => e.extensions?.code === "THROTTLED");
    if (throttled && attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
      continue;
    }
    if (!res.ok || body.errors?.length) {
      throw new Error(`Shopify GraphQL (${res.status}): ${body.errors?.map((e) => e.message).join("; ") ?? "ukendt fejl"}`);
    }
    return body.data as T;
  }
}

/* ---------- Ordrer ---------- */

const M = "shopMoney { amount }";
export const ORDER_FIELDS = `
  legacyResourceId name createdAt updatedAt cancelledAt test sourceName
  displayFinancialStatus currencyCode taxesIncluded tags discountCodes
  customAttributes { key value }
  totalPriceSet { ${M} }
  lineItems(first: 250) { nodes { isGiftCard originalTotalSet { ${M} } totalDiscountSet { ${M} }
    discountAllocations { allocatedAmountSet { ${M} } } taxLines { priceSet { ${M} } } } }
  shippingLines(first: 10) { nodes { discountedPriceSet { ${M} } taxLines { priceSet { ${M} } } } }
  refunds { legacyResourceId createdAt totalRefundedSet { ${M} } transactions(first: 10) { nodes { status } }
    orderAdjustments(first: 20) { nodes { amountSet { ${M} } taxAmountSet { ${M} } } }
    refundLineItems(first: 250) { nodes { subtotalSet { ${M} } totalTaxSet { ${M} } lineItem { isGiftCard } } } }
`;
const JOURNEY_FIELDS = `
  customerJourneySummary {
    ready daysToConversion
    firstVisit { occurredAt source sourceType referrerUrl landingPage utmParameters { source medium campaign } }
    lastVisit { occurredAt source sourceType referrerUrl landingPage utmParameters { source medium campaign } }
  }
`;

type Money = { shopMoney: { amount: string } };
type Visit = {
  occurredAt?: string;
  source?: string | null;
  sourceType?: string | null;
  referrerUrl?: string | null;
  landingPage?: string | null;
  utmParameters?: { source?: string | null; medium?: string | null; campaign?: string | null } | null;
} | null;

export interface OrderNode {
  legacyResourceId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  test: boolean;
  sourceName: string | null;
  displayFinancialStatus: string | null;
  currencyCode: string;
  taxesIncluded: boolean;
  tags: string[];
  discountCodes: string[];
  customAttributes: { key: string; value: string | null }[];
  totalPriceSet: Money;
  lineItems: {
    nodes: {
      isGiftCard: boolean;
      originalTotalSet: Money;
      totalDiscountSet: Money;
      discountAllocations?: { allocatedAmountSet: Money }[];
      taxLines: { priceSet: Money }[];
    }[];
  };
  shippingLines: { nodes: { discountedPriceSet: Money; taxLines: { priceSet: Money }[] }[] };
  refunds: {
    legacyResourceId: string;
    createdAt: string;
    totalRefundedSet?: Money;
    transactions?: { nodes: { status: string }[] };
    orderAdjustments?: { nodes: { amountSet: Money; taxAmountSet: Money }[] };
    refundLineItems: { nodes: { subtotalSet: Money; totalTaxSet: Money; lineItem: { isGiftCard: boolean } | null }[] };
  }[];
  customerJourneySummary?: { ready?: boolean; daysToConversion?: number | null; firstVisit?: Visit; lastVisit?: Visit } | null;
}

export interface MappedOrder {
  order_id: string;
  order_name: string;
  created_at: string;
  updated_at: string;
  cancelled_at: string | null;
  source_name: string | null;
  is_test: boolean;
  financial_status: string | null;
  currency: string;
  taxes_included: boolean;
  gross_ex_vat: number;
  discounts_ex_vat: number;
  shipping_ex_vat: number;
  total_incl_vat: number;
  discount_codes: string[];
  tags: string[];
  ks_vid: string | null;
  shopify_journey: Record<string, unknown> | null;
  giftcard_only: boolean;
  vat_derived: boolean;
  platform_test: boolean;
  refunds: {
    refund_id: string;
    created_at: string;
    returns_ex_vat: number;
    giftcard_amount: number;
    adjustments_amount: number;
    pending: boolean;
  }[];
}

const num = (m?: Money | null) => Number(m?.shopMoney?.amount ?? 0) || 0;
const r2 = (n: number) => Math.round(n * 100) / 100;
const sumTax = (lines: { priceSet: Money }[]) => lines.reduce((s, t) => s + num(t.priceSet), 0);

/**
 * Første eller sidste besøg ifølge Shopify. Fra landingssiden gemmes kun, hvilke klik-id'er der var
 * (aldrig værdien) og affiliate-netværkets parameter, så kanalen kan bestemmes med samme regler som pixelen.
 */
function visit(v: Visit) {
  if (!v) return null;
  let referrer_host: string | null = null;
  try {
    referrer_host = v.referrerUrl ? new URL(v.referrerUrl).hostname : null;
  } catch {}
  const click_ids: string[] = [];
  const aff: Record<string, string> = {};
  try {
    if (v.landingPage) {
      const q = new URL(v.landingPage, "https://x.invalid").searchParams;
      for (const p of CLICK_ID_PARAMS) if (q.get(p)) click_ids.push(p);
      for (const p of Object.keys(AFFILIATE_PARAMS)) {
        const val = q.get(p);
        if (val) aff[p] = val.slice(0, 64);
      }
    }
  } catch {}
  return {
    at: v.occurredAt ?? null,
    source: v.source ?? null,
    source_type: v.sourceType ?? null,
    referrer_host,
    utm: v.utmParameters ?? null,
    ...(click_ids.length ? { click_ids } : {}),
    ...(Object.keys(aff).length ? { aff } : {}),
  };
}

/**
 * Omregner en Shopify-ordre til Klikspors felter, ekskl. moms som i Shopifys salgsrapporter:
 * bruttosalg = varer til normalpris, rabat = rabat på varer, fragt og gavekort holdes ude.
 * Med priser inkl. moms trækkes momsen ud linje for linje med linjens egen sats.
 * deriveVat: hvis Shopify slet ingen moms har beregnet på ordren, trækkes vatRate ud (vat_derived = true).
 */
export function mapOrder(o: OrderNode, vatRate: number, deriveVat = false): MappedOrder {
  const goods = o.lineItems.nodes.filter((li) => !li.isGiftCard);
  const anyTax =
    goods.some((li) => sumTax(li.taxLines) > 0) || o.shippingLines.nodes.some((s) => sumTax(s.taxLines) > 0);
  const derived = deriveVat && o.taxesIncluded && vatRate > 0 && !anyTax && goods.length > 0;
  let gross = 0;
  let disc = 0;
  for (const li of goods) {
    const orig = num(li.originalTotalSet);
    // Rabatkoder på hele ordren ligger kun i discountAllocations; totalDiscountSet dækker kun rabat på selve linjen.
    const d = li.discountAllocations
      ? li.discountAllocations.reduce((a, x) => a + num(x.allocatedAmountSet), 0)
      : num(li.totalDiscountSet);
    const tax = sumTax(li.taxLines);
    if (derived) {
      gross += orig / (1 + vatRate);
      disc += d / (1 + vatRate);
    } else if (o.taxesIncluded) {
      const netIncl = orig - d;
      const rate = netIncl > 0 && tax > 0 ? tax / (netIncl - tax) : tax > 0 ? vatRate : netIncl > 0 ? 0 : vatRate;
      gross += orig / (1 + rate);
      disc += d / (1 + rate);
    } else {
      gross += orig;
      disc += d;
    }
  }
  let shipping = 0;
  for (const s of o.shippingLines.nodes) {
    const amt = num(s.discountedPriceSet);
    shipping += derived ? amt / (1 + vatRate) : o.taxesIncluded ? amt - sumTax(s.taxLines) : amt;
  }
  const refunds = o.refunds.map((rf) => {
    let ret = 0;
    let gift = 0;
    for (const rl of rf.refundLineItems.nodes) {
      const sub = num(rl.subtotalSet);
      if (rl.lineItem?.isGiftCard) {
        gift += sub; // gavekort er uden moms
        continue;
      }
      ret += derived ? sub / (1 + vatRate) : o.taxesIncluded ? sub - num(rl.totalTaxSet) : sub;
    }
    const tx = rf.transactions?.nodes ?? [];
    const pending = num(rf.totalRefundedSet) === 0 && tx.some((t) => t.status === "PENDING");
    // Penge refunderet uden varer (negativ) og udligning af ventende refusioner (positiv), som Shopify viser dem.
    const adj = (rf.orderAdjustments?.nodes ?? []).reduce((a, x) => a + num(x.amountSet) - num(x.taxAmountSet), 0);
    return {
      refund_id: String(rf.legacyResourceId),
      created_at: rf.createdAt,
      returns_ex_vat: r2(ret),
      giftcard_amount: r2(gift),
      adjustments_amount: r2(adj),
      pending,
    };
  });
  const vid = o.customAttributes.find((a) => a.key === "_ks_vid")?.value ?? null;
  const cjs = o.customerJourneySummary;
  return {
    order_id: String(o.legacyResourceId),
    order_name: o.name,
    created_at: o.createdAt,
    updated_at: o.updatedAt,
    cancelled_at: o.cancelledAt,
    source_name: o.sourceName,
    is_test: o.test || o.tags.some((t) => t.toLowerCase() === "klikspor-test"),
    financial_status: o.displayFinancialStatus,
    currency: o.currencyCode,
    taxes_included: o.taxesIncluded,
    gross_ex_vat: r2(gross),
    discounts_ex_vat: r2(disc),
    shipping_ex_vat: r2(shipping),
    total_incl_vat: r2(num(o.totalPriceSet)),
    discount_codes: o.discountCodes ?? [],
    tags: o.tags ?? [],
    ks_vid: vid && /^[A-Za-z0-9_-]{8,64}$/.test(vid) ? vid : null,
    shopify_journey: cjs
      ? { ready: cjs.ready ?? null, days_to_conversion: cjs.daysToConversion ?? null, first: visit(cjs.firstVisit ?? null), last: visit(cjs.lastVisit ?? null) }
      : null,
    giftcard_only: goods.length === 0,
    vat_derived: derived,
    platform_test: o.test,
    refunds,
  };
}

export async function upsertOrder(db: Db, shop: Shop, m: MappedOrder): Promise<void> {
  await db.query(
    `insert into ks.orders (shop_id, order_id, order_name, created_at, source_name, is_test, cancelled_at, financial_status,
       currency, taxes_included, gross_ex_vat, discounts_ex_vat, shipping_ex_vat, total_incl_vat, discount_codes, tags,
       ks_vid, shopify_journey, updated_at, giftcard_only, vat_derived, platform_test, synced_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::text::jsonb,$19,$20,$21,$22, now())
     on conflict (shop_id, order_id) do update set
       order_name = excluded.order_name, created_at = excluded.created_at, source_name = excluded.source_name,
       is_test = excluded.is_test, cancelled_at = excluded.cancelled_at, financial_status = excluded.financial_status,
       currency = excluded.currency, taxes_included = excluded.taxes_included, gross_ex_vat = excluded.gross_ex_vat,
       discounts_ex_vat = excluded.discounts_ex_vat, shipping_ex_vat = excluded.shipping_ex_vat,
       total_incl_vat = excluded.total_incl_vat, discount_codes = excluded.discount_codes, tags = excluded.tags,
       ks_vid = excluded.ks_vid, shopify_journey = excluded.shopify_journey, updated_at = excluded.updated_at,
       giftcard_only = excluded.giftcard_only, vat_derived = excluded.vat_derived,
       platform_test = excluded.platform_test, synced_at = now()`,
    [
      shop.id, m.order_id, m.order_name, m.created_at, m.source_name, m.is_test, m.cancelled_at, m.financial_status,
      m.currency, m.taxes_included, m.gross_ex_vat, m.discounts_ex_vat, m.shipping_ex_vat, m.total_incl_vat,
      m.discount_codes, m.tags, m.ks_vid, m.shopify_journey ? JSON.stringify(m.shopify_journey) : null, m.updated_at,
      m.giftcard_only, m.vat_derived, m.platform_test,
    ],
  );
  for (const rf of m.refunds) {
    await db.query(
      `insert into ks.refunds (shop_id, refund_id, order_id, created_at, returns_ex_vat, giftcard_amount, adjustments_amount, pending)
       values ($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict (shop_id, refund_id) do update set returns_ex_vat = excluded.returns_ex_vat, created_at = excluded.created_at,
         giftcard_amount = excluded.giftcard_amount, adjustments_amount = excluded.adjustments_amount, pending = excluded.pending`,
      [shop.id, rf.refund_id, m.order_id, rf.created_at, rf.returns_ex_vat, rf.giftcard_amount, rf.adjustments_amount, rf.pending],
    );
  }
  if (m.ks_vid) await recordLink(db, shop, m.order_id, m.ks_vid, "cart_attribute");
}

export async function fetchOrder(c: ShopifyCreds, orderId: string): Promise<OrderNode | null> {
  const data = await withOrderFields((fields) =>
    gql<{ order: OrderNode | null }>(c, `query One($id: ID!) { order(id: $id) { ${fields} } }`, {
      id: `gid://shopify/Order/${orderId}`,
    }),
  );
  return data.order;
}

/** Shopifys egen kildeopsummering er rart at have, men ikke nødvendig: kræver den ekstra adgang, droppes den. */
let withJourney = true;
async function withOrderFields<T>(run: (fields: string) => Promise<T>): Promise<T> {
  try {
    return await run(withJourney ? ORDER_FIELDS + JOURNEY_FIELDS : ORDER_FIELDS);
  } catch (e) {
    if (withJourney && /customerJourney|access denied|ACCESS_DENIED/i.test((e as Error).message)) {
      withJourney = false;
      console.warn("customerJourneySummary utilgængelig; fortsætter uden:", (e as Error).message.slice(0, 200));
      return run(ORDER_FIELDS);
    }
    throw e;
  }
}

/** Henter alle ordrer opdateret siden `since` (ISO) og gemmer dem. */
export async function syncOrders(db: Db, shop: Shop, c: ShopifyCreds, since: string): Promise<number> {
  const vat = Number(shop.vat_rate);
  let cursor: string | null = null;
  let n = 0;
  do {
    type Page = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: OrderNode[] } };
    const data: Page = await withOrderFields((fields) =>
      gql<Page>(
        c,
        `query Orders($cursor: String, $q: String) {
          orders(first: 50, after: $cursor, query: $q, sortKey: UPDATED_AT) {
            pageInfo { hasNextPage endCursor }
            nodes { ${fields} }
          }
        }`,
        { cursor, q: `updated_at:>='${since}'` },
      ),
    );
    for (const node of data.orders.nodes) {
      await upsertOrder(db, shop, mapOrder(node, vat, !!shop.derive_vat));
      n++;
    }
    cursor = data.orders.pageInfo.hasNextPage ? data.orders.pageInfo.endCursor : null;
  } while (cursor);
  return n;
}

/* ---------- Webhooks ---------- */

export function verifyWebhook(rawBody: string, hmacHeader: string | null, secret: string): boolean {
  if (!hmacHeader) return false;
  const digest = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  let given: Buffer;
  try {
    given = Buffer.from(hmacHeader, "base64");
  } catch {
    return false;
  }
  return given.length === digest.length && timingSafeEqual(given, digest);
}

export const WEBHOOK_TOPICS = ["ORDERS_CREATE", "ORDERS_UPDATED", "ORDERS_CANCELLED", "REFUNDS_CREATE"] as const;

/** Opretter webhook-abonnementer, der mangler. Returnerer hvad der blev oprettet. */
export async function ensureWebhooks(c: ShopifyCreds, uri: string): Promise<string[]> {
  type Subs = { webhookSubscriptions: { nodes: { topic: string; uri?: string; endpoint?: { callbackUrl?: string } }[] } };
  const existing = await gql<Subs>(
    c,
    `{ webhookSubscriptions(first: 50) { nodes { topic uri } } }`,
  ).catch(() =>
    gql<Subs>(
      c,
      `{ webhookSubscriptions(first: 50) { nodes { topic endpoint { ... on WebhookHttpEndpoint { callbackUrl } } } } }`,
    ),
  );
  const have = new Set(
    existing.webhookSubscriptions.nodes
      .filter((n) => (n.uri ?? n.endpoint?.callbackUrl) === uri)
      .map((n) => n.topic),
  );
  const created: string[] = [];
  for (const topic of WEBHOOK_TOPICS) {
    if (have.has(topic)) continue;
    const mutation = (field: "uri" | "callbackUrl") => `mutation W($topic: WebhookSubscriptionTopic!, $url: String!) {
      webhookSubscriptionCreate(topic: $topic, webhookSubscription: { ${field}: $url, format: JSON }) {
        userErrors { field message }
      }
    }`;
    type R = { webhookSubscriptionCreate: { userErrors: { message: string }[] } };
    const res = await gql<R>(c, mutation("uri"), { topic, url: uri }).catch(() => gql<R>(c, mutation("callbackUrl"), { topic, url: uri }));
    const errs = res.webhookSubscriptionCreate.userErrors;
    if (errs.length) throw new Error(`Webhook ${topic}: ${errs.map((e) => e.message).join("; ")}`);
    created.push(topic);
  }
  return created;
}
