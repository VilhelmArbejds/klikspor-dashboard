import type { Db } from "./db";
import { AFFILIATE_PARAMS, CLICK_ID_PARAMS, classify, isExcludedReferrer } from "./channels";
import { ref } from "./identity";

export interface Shop {
  id: string;
  name: string;
  domain: string;
  own_hosts: string[];
  platform: string;
  shop_key: string;
  currency: string;
  vat_rate: string | number;
  timezone: string;
  order_sources: string[];
  lookback_days: number;
  derive_vat?: boolean;
  platform_domain?: string | null;
  is_demo?: boolean;
}

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "utm_id"] as const;
const MAX = 300; // tegn pr. felt

const clip = (v: string | null | undefined, n = MAX) => (v == null || v === "" ? null : v.slice(0, n));

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol.startsWith("http") ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

const shopCache = new Map<string, { shop: Shop | null; at: number }>();
export async function shopByKey(db: Db, key: string): Promise<Shop | null> {
  if (!/^[0-9a-f-]{36}$/i.test(key)) return null;
  const hit = shopCache.get(key);
  if (hit && Date.now() - hit.at < 300_000) return hit.shop;
  const [shop] = await db.query<Shop>("select * from ks.shops where shop_key = $1", [key]);
  shopCache.set(key, { shop: shop ?? null, at: Date.now() });
  return shop ?? null;
}

export interface TouchPayload {
  k: string; // shop_key
  v: string; // visitor id
  s: string; // session id
  ns?: boolean; // ny session
  u: string; // sidens adresse
  r?: string | null; // document.referrer
  c?: Record<string, unknown>; // samtykke
  t?: string; // touch-id (idempotens ved genforsøg)
  ts?: number; // klientens tid i ms (bruges ved genforsøg)
  ci?: string; // Shopifys klient-id
  cu?: string; // Shopifys kunde-id (kun når kunden er logget ind)
}

export interface TouchRow {
  visitor_id: string;
  session_id: string;
  landing_host: string | null;
  landing_path: string | null;
  utm: Record<(typeof UTM)[number], string | null>;
  click_id_types: string[];
  aff_params: Record<string, string>;
  referrer_host: string | null;
  new_session: boolean;
  consent: Record<string, boolean>;
  is_test: boolean;
  touch_id: string | null;
  occurred_at: Date | null;
  client_raw: string | null;
  customer_raw: string | null;
}

/** Validerer og skærer payloaden ned til det, vi må og vil gemme. Returnerer null, hvis den skal afvises. */
export function parseTouch(p: TouchPayload): TouchRow | null {
  if (!p || typeof p !== "object") return null;
  if (!ID.test(String(p.v)) || !ID.test(String(p.s))) return null;
  let url: URL;
  try {
    url = new URL(String(p.u));
  } catch {
    return null;
  }
  if (!url.protocol.startsWith("http")) return null;
  const q = url.searchParams;
  const utm = Object.fromEntries(UTM.map((k) => [k, clip(q.get(k))])) as TouchRow["utm"];
  const click_id_types = CLICK_ID_PARAMS.filter((k) => q.get(k));
  const aff_params: Record<string, string> = {};
  for (const k of Object.keys(AFFILIATE_PARAMS)) {
    const v = q.get(k);
    if (v) aff_params[k] = v.slice(0, 120);
  }
  const values = [...q.values()];
  const is_test =
    values.some((v) => /^KSTEST/i.test(v)) || (utm.utm_source ?? "").toLowerCase() === "klikspor";
  const consent: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(p.c ?? {})) if (typeof v === "boolean") consent[k.slice(0, 40)] = v;
  return {
    visitor_id: String(p.v),
    session_id: String(p.s),
    landing_host: url.hostname.toLowerCase(),
    landing_path: clip(url.pathname, 200),
    utm,
    click_id_types,
    aff_params,
    referrer_host: hostOf(p.r ?? null),
    new_session: p.ns !== false,
    consent,
    is_test,
    touch_id: ID.test(String(p.t ?? "")) ? String(p.t) : null,
    occurred_at: clientTime(p.ts),
    client_raw: p.ci ? String(p.ci).slice(0, 120) : null,
    customer_raw: p.cu ? String(p.cu).slice(0, 120) : null,
  };
}

/** Klientens tid bruges kun, hvis den er plausibel (genforsøg op til 3 dage gamle). Ellers serverens tid. */
function clientTime(ts: unknown): Date | null {
  const n = Number(ts);
  if (!Number.isFinite(n)) return null;
  const now = Date.now();
  return n > now - 3 * 86_400_000 && n < now + 5 * 60_000 ? new Date(n) : null;
}

/**
 * Gemmer et touchpoint. Midt i en session gemmes kun nye kilder:
 * tilbage fra betaling eller egne sider (klassificeret som null) springes over.
 */
export async function recordTouch(db: Db, shop: Shop, t: TouchRow): Promise<"stored" | "skipped"> {
  const channel = classify(
    { ...t.utm, click_id_types: t.click_id_types, aff_params: t.aff_params, referrer_host: t.referrer_host },
    shop.own_hosts,
  );
  if (!t.new_session && (channel === null || channel.id === "direct")) return "skipped";
  // Ny session fra betaling/egen side gemmes som direkte start (henvisningen ignoreres), men markeres som
  // "startet inde på shoppen": typisk samtykke givet på side 2, hvor landingssidens kilde er ukendt for os.
  const referrer = channel === null ? null : t.referrer_host;
  const internal = channel === null && !!t.referrer_host && isExcludedReferrer(t.referrer_host, shop.own_hosts);
  const res = await db.query(
    `insert into ks.touchpoints
      (shop_id, visitor_id, session_id, landing_host, landing_path, utm_source, utm_medium, utm_campaign,
       utm_content, utm_term, utm_id, click_id_types, aff_params, referrer_host, new_session, consent, is_test,
       touch_id, occurred_at, client_ref, customer_ref, internal_start)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::text::jsonb,$14,$15,$16::text::jsonb,$17,$18,coalesce($19::timestamptz, now()),$20,$21,$22)
     on conflict (shop_id, touch_id) where touch_id is not null do nothing
     returning id`,
    [
      shop.id, t.visitor_id, t.session_id, t.landing_host, t.landing_path,
      t.utm.utm_source, t.utm.utm_medium, t.utm.utm_campaign, t.utm.utm_content, t.utm.utm_term, t.utm.utm_id,
      t.click_id_types, JSON.stringify(t.aff_params), referrer, t.new_session, JSON.stringify(t.consent), t.is_test,
      t.touch_id, t.occurred_at?.toISOString() ?? null, ref("client", shop.id, t.client_raw), ref("customer", shop.id, t.customer_raw),
      internal,
    ],
  );
  return res.length ? "stored" : "skipped";
}

export interface LinkPayload {
  k: string;
  v: string;
  o: string; // ordre-id, evt. som gid://shopify/Order/123
  c?: Record<string, unknown>;
  ci?: string; // Shopifys klient-id
  cu?: string; // Shopifys kunde-id fra ordren
}

export function normalizeOrderId(id: unknown): string | null {
  const m = String(id ?? "").match(/(\d{3,20})$/);
  return m ? m[1] : null;
}

export async function recordLink(
  db: Db,
  shop: Shop,
  orderId: string,
  visitorId: string,
  method: "pixel" | "cart_attribute",
  consent: Record<string, unknown> = {},
  ids: { client?: unknown; customer?: unknown } = {},
): Promise<void> {
  if (!ID.test(visitorId)) return;
  const c: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(consent)) if (typeof v === "boolean") c[k.slice(0, 40)] = v;
  await db.query(
    `insert into ks.order_links (shop_id, order_id, visitor_id, method, consent, client_ref, customer_ref)
     values ($1,$2,$3,$4,$5::text::jsonb,$6,$7)
     on conflict (shop_id, order_id, method) do update set visitor_id = excluded.visitor_id,
       client_ref = coalesce(excluded.client_ref, ks.order_links.client_ref),
       customer_ref = coalesce(excluded.customer_ref, ks.order_links.customer_ref)`,
    [shop.id, orderId, visitorId, method, JSON.stringify(c), ref("client", shop.id, ids.client), ref("customer", shop.id, ids.customer)],
  );
}
