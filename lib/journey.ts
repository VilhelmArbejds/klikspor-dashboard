import type { Db } from "./db";
import type { Shop } from "./collect";
import { classify, CHANNELS } from "./channels";
import { shopifyJourney } from "./report";

/**
 * Hele rejsen for én ordre med tidspunkter og kildedetaljer, til tidslinjen i dashboardet.
 * Alle besøg i vinduet vises, også gentagelser af samme kanal (attributionen slår dem sammen).
 * Indeholder kun det, vi allerede gemmer: aldrig IP, klik-id-værdier eller personoplysninger.
 */
export interface TimelineTouch {
  at: number; // ms
  ch: string;
  utm: string | null; // "kilde / medie / kampagne"
  ref: string | null;
  landing: string | null;
  ids: string[]; // klik-id-typer og affiliate-parametre, fx "gclid", "pacid=1234"
  newSession: boolean;
}
export interface OrderTimeline {
  id: string;
  name: string;
  at: number;
  linked: boolean;
  methods: string[];
  lookbackDays: number;
  touches: TimelineTouch[];
  /** Besøg før vinduet, som ikke tæller med i attributionen. */
  olderOutside: number;
  shopify: { at: number; ch: string; raw: string }[];
}

interface Row {
  order: { order_id: string; order_name: string; created_at: string; shopify_journey: unknown } | string | null;
  methods: string[] | string | null;
  touches: {
    occurred_at: string; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null;
    click_id_types: string[]; aff_params: Record<string, string> | string; referrer_host: string | null;
    landing_path: string | null; new_session: boolean;
  }[] | string | null;
  older: string | number;
}

const parse = <T,>(v: T | string | null): T | null => (typeof v === "string" ? JSON.parse(v) : v);

export async function orderTimeline(db: Db, shop: Shop, orderId: string, includeTest = false): Promise<OrderTimeline | null> {
  const [r] = await db.query<Row>(
    `with o as (
       select order_id, order_name, created_at, shopify_journey from ks.orders where shop_id = $1 and order_id = $2
     ),
     v as (select distinct visitor_id, method from ks.order_links where shop_id = $1 and order_id = $2),
     t as (
       select t.* from ks.touchpoints t, o
       where t.shop_id = $1 and t.visitor_id in (select visitor_id from v) and t.occurred_at < o.created_at and ($4 or not t.is_test)
     )
     select (select row_to_json(o) from o) as order,
            (select coalesce(json_agg(distinct method), '[]'::json) from v) as methods,
            (select coalesce(json_agg(json_build_object(
               'occurred_at', occurred_at, 'utm_source', utm_source, 'utm_medium', utm_medium, 'utm_campaign', utm_campaign,
               'click_id_types', click_id_types, 'aff_params', aff_params, 'referrer_host', referrer_host,
               'landing_path', landing_path, 'new_session', new_session) order by occurred_at), '[]'::json)
             from t, o where t.occurred_at >= o.created_at - ($3 || ' days')::interval) as touches,
            (select count(*) from t, o where t.occurred_at < o.created_at - ($3 || ' days')::interval) as older`,
    [shop.id, orderId, String(shop.lookback_days), includeTest],
  );
  const o = parse(r?.order ?? null);
  if (!o) return null;
  const at = new Date(o.created_at);
  const touches: TimelineTouch[] = (parse(r.touches) ?? []).map((t) => {
    const aff = (parse(t.aff_params) ?? {}) as Record<string, string>;
    const ch = classify(
      { utm_source: t.utm_source, utm_medium: t.utm_medium, utm_campaign: t.utm_campaign, click_id_types: t.click_id_types, aff_params: aff, referrer_host: t.referrer_host },
      shop.own_hosts,
    ) ?? CHANNELS.direct;
    const utm = [t.utm_source, t.utm_medium, t.utm_campaign].filter(Boolean).join(" / ");
    return {
      at: new Date(t.occurred_at).getTime(),
      ch: ch.id,
      utm: utm || null,
      ref: t.referrer_host,
      landing: t.landing_path,
      ids: [...(t.click_id_types ?? []), ...Object.entries(aff).map(([k, v]) => `${k}=${v}`)],
      newSession: t.new_session,
    };
  });
  const methods = parse(r.methods) ?? [];
  const sj = parse(o.shopify_journey as unknown as string) as { first?: Record<string, unknown> | null; last?: Record<string, unknown> | null } | null;
  const rawOf = (v?: Record<string, unknown> | null) => {
    if (!v) return "";
    const utm = v.utm as { source?: string; medium?: string; campaign?: string } | null;
    return [v.source, v.referrer_host, utm && [utm.source, utm.medium, utm.campaign].filter(Boolean).join(" / ")].filter(Boolean).join(" · ");
  };
  // Shopifys første og sidste besøg; betaling og MitID er filtreret fra i shopifyJourney.
  const sjTouches = shopifyJourney(sj, at, shop.lookback_days, shop.own_hosts);
  const shopify = sjTouches.map((t) => {
    const src = [sj?.first, sj?.last].find((v) => v?.at && new Date(String(v.at)).getTime() === t.at.getTime());
    return { at: t.at.getTime(), ch: t.channel.id, raw: rawOf(src) };
  });
  return {
    id: o.order_id,
    name: o.order_name,
    at: at.getTime(),
    linked: methods.length > 0,
    methods,
    lookbackDays: shop.lookback_days,
    touches,
    olderOutside: Number(r.older),
    shopify,
  };
}
