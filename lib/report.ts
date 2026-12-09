import type { Db } from "./db";
import type { Shop } from "./collect";
import { classify, isExcludedReferrer, CHANNELS, type Channel } from "./channels";
import { attribute, buildJourney, daysToPurchase, MODEL_IDS, type Credit, type JourneyTouch, type ModelId } from "./attribution";

export interface OrderReport {
  order_id: string;
  order_name: string;
  created_at: Date;
  net_ex_vat: number;
  is_test: boolean;
  link_methods: string[];
  linked: boolean;
  journey: JourneyTouch[];
  days: number | null;
  credits: Record<ModelId, Credit[]>;
  shopify_journey: unknown;
  discount_codes: string[];
  /** Rejsen ifølge Shopify (første og sidste besøg). Bruges kun som reserve for ordrer uden kobling. */
  shopify: JourneyTouch[];
}

interface ShopifyVisit {
  at?: string | null;
  referrer_host?: string | null;
  utm?: { source?: string | null; medium?: string | null; campaign?: string | null } | null;
  click_ids?: string[];
  aff?: Record<string, string>;
}

/**
 * Shopifys eget bud på kilden: første og sidste besøg fra customerJourneySummary, oversat med samme kanalregler.
 * Et besøg, der kommer tilbage fra betaling eller MitID, er ikke en kilde og springes over.
 * Shopify ser kun to besøg, så rejsen er kortere end Klikspors egen.
 */
export function shopifyJourney(raw: unknown, orderAt: Date, lookbackDays: number, ownHosts: string[] = []): JourneyTouch[] {
  const sj = (typeof raw === "string" ? JSON.parse(raw) : raw) as { first?: ShopifyVisit | null; last?: ShopifyVisit | null } | null;
  if (!sj) return [];
  const touches: JourneyTouch[] = [];
  for (const v of [sj.first, sj.last]) {
    if (!v?.at) continue;
    const ref = v.referrer_host ?? null;
    // Betaling, 3-D Secure og login (ikke egne sider: et besøg fra egen side er et direkte besøg).
    if (ref && isExcludedReferrer(ref)) continue;
    const channel = classify(
      {
        utm_source: v.utm?.source,
        utm_medium: v.utm?.medium,
        utm_campaign: v.utm?.campaign,
        click_id_types: v.click_ids ?? [],
        aff_params: v.aff ?? {},
        referrer_host: ref,
      },
      ownHosts,
    );
    touches.push({ channel: channel ?? CHANNELS.direct, at: new Date(v.at) });
  }
  return buildJourney(touches, orderAt, lookbackDays);
}

const SAME_SESSION = 30 * 60_000;

/**
 * Fletter Shopifys første besøg ind i Klikspors egne besøg, når Shopify kender en tidligere start:
 *  - Samtykke givet på side 2: vores første besøg er "direkte, startet inde på shoppen" og ligger højst 30 min efter
 *    Shopifys første besøg i samme session → Shopifys kilde erstatter det.
 *  - Safari har slettet vores cookie, eller rejsen startede før pixelen: Shopifys første besøg er tidligere → det
 *    lægges foran som første skridt.
 *  - Ordren er koblet, men ingen af vores besøg nåede frem (fx adblocker) → Shopifys rejse bruges.
 * Shopifys data er ordredata, der allerede ligger hos shoppen; der indsamles intet nyt.
 */
export function shopifyFirstAction(sortedOwn: Pick<JourneyTouch, "at" | "channel" | "internal">[], sf: JourneyTouch | undefined): "none" | "only" | "replace" | "prepend" {
  if (!sf) return "none";
  const first = sortedOwn[0];
  if (!first) return "only";
  const gap = first.at.getTime() - sf.at.getTime();
  if (gap <= 60_000) return "none"; // Shopify kender ikke noget tidligere
  if (first.internal && first.channel.id === "direct" && gap <= SAME_SESSION) return "replace";
  return "prepend";
}

export function mergeShopifyFirst(own: JourneyTouch[], shopify: JourneyTouch[]): JourneyTouch[] {
  const sorted = [...own].sort((a, b) => a.at.getTime() - b.at.getTime());
  const sf = shopify[0];
  const tag = (t: JourneyTouch) => ({ ...t, via: "shopify" as const });
  switch (shopifyFirstAction(sorted, sf)) {
    case "only": return shopify.map(tag);
    case "replace": return [tag(sf), ...sorted.slice(1)];
    case "prepend": return [tag(sf), ...sorted];
    default: return sorted;
  }
}

interface OrderRow {
  order_id: string;
  order_name: string;
  created_at: Date | string;
  net: string | number;
  is_test: boolean;
  shopify_journey: unknown;
  discount_codes: string[] | null;
}
interface LinkRow {
  order_id: string;
  visitor_id: string;
  method: string;
}
interface VisitorRow {
  order_id: string;
  visitor_id: string;
  via: "link" | "customer" | "client";
}
interface TouchRow {
  visitor_id: string;
  occurred_at: Date | string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  click_id_types: string[];
  aff_params: Record<string, string> | string;
  referrer_host: string | null;
  internal_start?: boolean;
}

/**
 * Udvider de koblede besøgende med (kræver en CTE "l" med order_id, visitor_id, client_ref, customer_ref; $1 = shop):
 *  - samme kunde: besøg med samme kunde-id (logget ind) og besøgende koblet til kundens andre ordrer,
 *  - samme browser: besøg med samme Shopify-klient-id som de koblede besøg eller selve købet.
 * Giver CTE'en "vis" (order_id, visitor_id, via). Kun nøgler fra besøg med samtykke findes i tabellerne.
 */
export const VISITOR_EXPANSION = `
     lc as (select distinct order_id, customer_ref from l where customer_ref is not null),
     lk as (
       select distinct l.order_id, x.client_ref from l join ks.touchpoints x on x.shop_id = $1 and x.visitor_id = l.visitor_id
       where x.client_ref is not null
       union select order_id, client_ref from l where client_ref is not null
     ),
     vis as (
       select order_id, visitor_id, 'link' as via from l
       union select lc.order_id, t.visitor_id, 'customer' from lc join ks.touchpoints t on t.shop_id = $1 and t.customer_ref = lc.customer_ref
       union select lc.order_id, ol.visitor_id, 'customer' from lc join ks.order_links ol on ol.shop_id = $1 and ol.customer_ref = lc.customer_ref
       union select lk.order_id, t.visitor_id, 'client' from lk join ks.touchpoints t on t.shop_id = $1 and t.client_ref = lk.client_ref
     )`;

/**
 * Alle gyldige ordrer i perioden (ikke annulleret, ikke kun gavekort, rigtig salgskanal) med rejse og fordeling pr. model.
 * Beløbet er nettosalg ekskl. moms og fragt efter gennemførte refusioner.
 */
export async function orderReports(
  db: Db,
  shop: Shop,
  from: Date,
  to: Date,
  opts: { includeTest?: boolean } = {},
): Promise<OrderReport[]> {
  const includeTest = !!opts.includeTest;
  // Én rundtur til databasen: ordrer, koblinger og de besøgendes kilder i samme forespørgsel.
  const earliest = new Date(from.getTime() - shop.lookback_days * 86_400_000);
  const [res] = await db.query<{ orders: OrderRow[] | string; links: LinkRow[] | string; visitors: VisitorRow[] | string; touches: TouchRow[] | string }>(
    `with o as (
       select o.order_id, o.order_name, o.created_at, o.is_test, o.shopify_journey, o.discount_codes,
              (o.gross_ex_vat - o.discounts_ex_vat - coalesce((
                -- Returnerede varer (også ventende) + penge refunderet uden varer. Positive udligninger ignoreres.
                select sum(r.returns_ex_vat + greatest(0, -r.adjustments_amount)
                           / case when o.vat_derived then 1 + s.vat_rate else 1 end)
                from ks.refunds r join ks.shops s on s.id = r.shop_id
                where r.shop_id = o.shop_id and r.order_id = o.order_id), 0))::float8 as net
       from ks.orders o
       where o.shop_id = $1 and o.created_at >= $2 and o.created_at < $3
         and o.cancelled_at is null and not o.giftcard_only and o.source_name = any($4::text[]) and ($5 or not o.is_test)
     ),
     l as (
       select l.order_id, l.visitor_id, l.method, l.client_ref, l.customer_ref
       from ks.order_links l join o using (order_id) where l.shop_id = $1
     ),
     ${VISITOR_EXPANSION},
     t as (
       select t.visitor_id, t.occurred_at, t.utm_source, t.utm_medium, t.utm_campaign, t.click_id_types, t.aff_params,
              t.referrer_host, t.internal_start
       from ks.touchpoints t
       where t.shop_id = $1 and t.visitor_id in (select visitor_id from vis)
         and t.occurred_at >= $6 and t.occurred_at < $3 and ($5 or not t.is_test)
     )
     select (select coalesce(json_agg(o order by o.created_at desc, o.order_id desc), '[]'::json) from o) as orders,
            (select coalesce(json_agg(json_build_object('order_id', order_id, 'visitor_id', visitor_id, 'method', method)), '[]'::json) from l) as links,
            (select coalesce(json_agg(vis), '[]'::json) from vis) as visitors,
            (select coalesce(json_agg(t), '[]'::json) from t) as touches`,
    [shop.id, from.toISOString(), to.toISOString(), shop.order_sources, includeTest, earliest.toISOString()],
  );
  const parse = <T,>(v: T[] | string): T[] => (typeof v === "string" ? JSON.parse(v) : v);
  const orders = parse(res.orders);
  if (!orders.length) return [];
  const links = parse(res.links);
  const visitors = parse(res.visitors);
  const touches = parse(res.touches);
  const byVisitor = new Map<string, JourneyTouch[]>();
  for (const t of touches) {
    const aff = (typeof t.aff_params === "string" ? JSON.parse(t.aff_params) : t.aff_params) ?? {};
    const channel: Channel | null = classify(
      {
        utm_source: t.utm_source,
        utm_medium: t.utm_medium,
        utm_campaign: t.utm_campaign,
        click_id_types: t.click_id_types,
        aff_params: aff,
        referrer_host: t.referrer_host,
      },
      shop.own_hosts,
    );
    const list = byVisitor.get(t.visitor_id) ?? [];
    list.push({ channel: channel ?? CHANNELS.direct, at: new Date(t.occurred_at), ...(t.internal_start ? { internal: true } : {}) });
    byVisitor.set(t.visitor_id, list);
  }
  return orders.map((o) => {
    const at = new Date(o.created_at);
    const own = links.filter((l) => l.order_id === o.order_id);
    const vis = visitors.filter((v) => v.order_id === o.order_id);
    const visitorTouches = [...new Set(vis.map((v) => v.visitor_id))].flatMap((v) => byVisitor.get(v) ?? []);
    const linked = own.length > 0;
    const sj = shopifyJourney(o.shopify_journey, at, shop.lookback_days, shop.own_hosts);
    const journey = buildJourney(linked ? mergeShopifyFirst(visitorTouches, sj) : visitorTouches, at, shop.lookback_days);
    // Ekstra koblinger: samme kunde (login eller tidligere ordre) eller samme browser (Shopifys klient-id).
    const linkedIds = new Set(own.map((l) => l.visitor_id));
    const extra = [...new Set(vis.filter((v) => v.via !== "link" && !linkedIds.has(v.visitor_id) && byVisitor.has(v.visitor_id)).map((v) => v.via))];
    const credits = Object.fromEntries(MODEL_IDS.map((m) => [m, attribute(journey, m, linked)])) as Record<ModelId, Credit[]>;
    return {
      order_id: o.order_id,
      order_name: o.order_name,
      created_at: at,
      net_ex_vat: Math.round(Number(o.net) * 100) / 100,
      is_test: o.is_test,
      link_methods: [...own.map((l) => l.method), ...extra].sort(),
      linked,
      journey,
      days: daysToPurchase(journey, at),
      credits,
      shopify_journey: o.shopify_journey,
      shopify: sj,
      discount_codes: o.discount_codes ?? [],
    };
  });
}

export interface ChannelTotal {
  channel: Channel;
  orders: number;
  net: number;
}

/** Summerer ordrerne pr. kanal for én model. Summen er altid lig ordrernes samlede antal og beløb. */
export function channelTotals(reports: OrderReport[], model: ModelId): ChannelTotal[] {
  const acc = new Map<string, ChannelTotal>();
  for (const r of reports) {
    for (const c of r.credits[model]) {
      const t = acc.get(c.channel.id) ?? { channel: c.channel, orders: 0, net: 0 };
      t.orders += c.weight;
      t.net += c.weight * r.net_ex_vat;
      acc.set(c.channel.id, t);
    }
  }
  return [...acc.values()].sort((a, b) => b.net - a.net);
}
