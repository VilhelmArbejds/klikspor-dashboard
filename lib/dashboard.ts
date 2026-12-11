import type { Db } from "./db";
import type { Shop } from "./collect";
import { CHANNELS, type ChannelGroup } from "./channels";
import { MODELS, MODEL_IDS, type ModelId } from "./attribution";
import { orderReports } from "./report";
import { RECON_TOLERANCE } from "./recon";
import { lastMinuteFrom, commissionByOrder, type LastMinute, type LastMinuteByChannel } from "./overlap";

/** Farver pr. kanal (lyse og mørke varianter styres i CSS via --c-<id>). */
export const CHANNEL_COLOR: Record<string, string> = {
  google_ads: "#eb6834", microsoft_ads: "#2f8fd8", meta_ads: "#2a78d6", tiktok_ads: "#6250d6", pinterest_ads: "#c8232c",
  linkedin_ads: "#0a66c2", snapchat_ads: "#e0c600", x_ads: "#444b55", other_paid: "#9a6b3f",
  aff_partnerads: "#eda100", aff_adtraction: "#d98e00", aff_awin: "#f0b84a", aff_tradedoubler: "#c27c00", aff_heylink: "#ffb020", aff_other: "#b98a2e",
  pricerunner: "#e87ba4", prisjagt: "#d0628d", vivino: "#a8326e",
  email: "#1baf7a", organic_search: "#008300", google_free: "#4fae3c", aff_addrevenue: "#c9a227", aff_makeinfluence: "#d1789c", other_price: "#b05f8a", ai_search: "#5aa469", organic_social: "#7fb800",
  other_campaign: "#8a8f6e", referral: "#7d8fa0", direct: "#5b6b66", unknown: "#a3ada9",
};

export interface DashChannel {
  id: string;
  name: string;
  group: ChannelGroup;
  paid: boolean;
  color: string;
}

/**
 * Kompakt ordre til klienten. Fordelingen pr. model regnes i browseren ud fra rejsen
 * (samme funktion som på serveren), så kun rejsen sendes.
 */
export interface DashOrder {
  id: string;
  name: string;
  at: number; // ms
  day: string; // YYYY-MM-DD i shoppens tidszone
  net: number;
  test: boolean;
  methods: string[];
  j: ([string, number] | [string, number, 1])[]; // [kanal, tid i ms, 1 = fra Shopifys ordredata], inden for vinduet, uden gentagelser i træk
  days: number | null;
  /** Shopifys bud på rejsen; kun for ordrer uden kobling, og kun hvis Shopify kender en kilde. */
  sj?: [string, number][];
}

export interface DashData {
  shop: {
    id: string; name: string; domain: string; isDemo: boolean; timezone: string; vatDerived: boolean; vatRate: number;
    /** Første registrerede besøg fra pixelen (ms), eller null hvis pixelen aldrig har sendt noget. */
    trackingSince: number | null;
  };
  shops: { id: string; name: string; isDemo: boolean }[];
  period: { days: number; from: string; to: string; dates: string[] };
  includeTest: boolean;
  models: { id: ModelId; name: string; desc: string }[];
  channels: Record<string, DashChannel>;
  orders: DashOrder[];
  prev: { orders: number; net: number; linked: number };
  recon: { checked: number; bad: string[]; lastChecked: string | null; note: string | null };
  consent: { sessions: number; visitors: number; sources: number };
/** Ordrer fra andre salgskanaler end webshoppen (POS, abonnement, manuelle …). De har ingen klikrejse og er ikke med. */
  otherSources: { label: string; orders: number }[];
  lookbackDays: number;
  generatedAt: string;
  /** Parasitisk attribution: affiliate-klik højst 30 min før købet efter en rejse, der startede via en anden kanal. */
  lastMinute: { rows: LastMinute[]; byChannel: LastMinuteByChannel[]; withCommissionData: boolean };
}

const dayIn = (d: Date, tz: string) => d.toLocaleDateString("sv-SE", { timeZone: tz });

export async function listShops(db: Db) {
  return db.query<{ id: string; name: string; is_demo: boolean }>(
    "select id, name, is_demo from ks.shops order by is_demo, name",
  );
}

/**
 * Alt, dashboardet viser for én shop og én periode, i én serialiserbar pakke.
 * Fordelingen pr. model er regnet på serveren; klienten summerer kun.
 */
/** Perioden: de seneste `days` dage fra midnat lokal tid, til nu. Bruges af dashboard og eksport. */
export function periodRange(tz: string, days: number) {
  const today = dayIn(new Date(), tz);
  const to = new Date(Date.now() + 60_000);
  const fromDay = new Date(Date.parse(today + "T00:00:00Z") - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  // Periodestart = midnat lokal tid. Forskydning findes ud fra tidszonens offset den dag.
  const offsetMin = (() => {
    const d = new Date(fromDay + "T12:00:00Z");
    const local = new Date(d.toLocaleString("en-US", { timeZone: tz }));
    const utc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" }));
    return Math.round((local.getTime() - utc.getTime()) / 60_000);
  })();
  const from = new Date(Date.parse(fromDay + "T00:00:00Z") - offsetMin * 60_000);
  return { from, to, fromDay, today };
}

export async function dashboardData(
  db: Db,
  shop: Shop & { name: string; is_demo?: boolean; derive_vat?: boolean },
  days: number,
  includeTest: boolean,
  allShops?: { id: string; name: string; is_demo?: boolean }[],
): Promise<DashData> {
  const tz = shop.timezone;
  const { from, to: toDate, fromDay, today } = periodRange(tz, days);
  const prevFrom = new Date(from.getTime() - days * 86_400_000);

  const [reports, prevRows, reconRows, consentRows, shops, sinceRows, otherRows, cbo] = await Promise.all([
    orderReports(db, shop, from, toDate, { includeTest }),
    db.query<{ orders: string; net: string | null; linked: string }>(
      `select count(*) as orders,
              sum(o.gross_ex_vat - o.discounts_ex_vat - coalesce((
                select sum(r.returns_ex_vat + greatest(0, -r.adjustments_amount) / case when o.vat_derived then 1 + s.vat_rate else 1 end)
                from ks.refunds r where r.shop_id = o.shop_id and r.order_id = o.order_id), 0)) as net,
              count(*) filter (where exists (select 1 from ks.order_links l where l.shop_id = o.shop_id and l.order_id = o.order_id)) as linked
       from ks.orders o join ks.shops s on s.id = o.shop_id
       where o.shop_id = $1 and o.created_at >= $2 and o.created_at < $3 and o.cancelled_at is null
         and not o.giftcard_only and o.source_name = any($4::text[]) and ($5 or not o.is_test)`,
      [shop.id, prevFrom.toISOString(), from.toISOString(), shop.order_sources, includeTest],
    ),
    db.query<{ day: string; ks_orders: number; ks_net_ex_vat: string; shop_orders: number | null; shop_net_ex_vat: string | null; checked_at: Date; note: string | null }>(
      `select to_char(day, 'YYYY-MM-DD') as day, ks_orders, ks_net_ex_vat, shop_orders, shop_net_ex_vat, checked_at, note
       from ks.recon_daily where shop_id = $1 and day >= $2::date order by day`,
      [shop.id, fromDay],
    ),
    db.query<{ sessions: string; visitors: string; n: string }>(
      `select count(distinct session_id) as sessions, count(distinct visitor_id) as visitors, count(*) as n
       from ks.touchpoints where shop_id = $1 and occurred_at >= $2 and ($3 or not is_test)`,
      [shop.id, from.toISOString(), includeTest],
    ),
    allShops ? Promise.resolve(allShops.map((s) => ({ id: s.id, name: s.name, is_demo: !!s.is_demo }))) : listShops(db),
    db.query<{ since: Date | string | null }>("select min(occurred_at) as since from ks.touchpoints where shop_id = $1", [shop.id]),
    otherSourceOrders(db, shop, from, toDate, includeTest),
    commissionByOrder(db, shop.id),
  ]);
  const lm = lastMinuteFrom(reports, cbo);
  const since = sinceRows[0]?.since ? new Date(sinceRows[0].since).getTime() : null;

  const used = new Set<string>(["unknown", "direct"]);
  const orders: DashOrder[] = reports.map((r) => {
    for (const t of r.journey) used.add(t.channel.id);
    const fallback = !r.linked && r.shopify.length > 0;
    if (fallback) for (const t of r.shopify) used.add(t.channel.id);
    return {
      id: r.order_id,
      name: r.order_name,
      at: r.created_at.getTime(),
      day: dayIn(r.created_at, tz),
      net: r.net_ex_vat,
      test: r.is_test,
      methods: r.link_methods,
      j: r.journey.map((t) => (t.via === "shopify" ? [t.channel.id, t.at.getTime(), 1] : [t.channel.id, t.at.getTime()]) as [string, number] | [string, number, 1]),
      days: r.days,
      ...(fallback ? { sj: r.shopify.map((t) => [t.channel.id, t.at.getTime()] as [string, number]) } : {}),
    };
  });

  const channels: Record<string, DashChannel> = {};
  for (const id of used) {
    const c = CHANNELS[id as keyof typeof CHANNELS];
    if (c) channels[id] = { id, name: c.name, group: c.group, paid: c.paid, color: CHANNEL_COLOR[id] ?? "#7d8fa0" };
  }

  const dates: string[] = [];
  for (let t = Date.parse(fromDay + "T00:00:00Z"); t <= Date.parse(today + "T00:00:00Z"); t += 86_400_000) {
    dates.push(new Date(t).toISOString().slice(0, 10));
  }

  const checked = reconRows.filter((r) => r.shop_orders !== null);
  const bad = checked
    .filter((r) => r.shop_orders !== r.ks_orders || Math.abs(Number(r.shop_net_ex_vat) - Number(r.ks_net_ex_vat)) > RECON_TOLERANCE)
    .map((r) => r.day);
  const lastChecked = reconRows.reduce<Date | null>((a, r) => (!a || new Date(r.checked_at) > a ? new Date(r.checked_at) : a), null);

  return {
    shop: {
      id: shop.id,
      name: shop.name,
      domain: shop.domain,
      isDemo: !!shop.is_demo,
      timezone: tz,
      vatDerived: !!shop.derive_vat,
      vatRate: Number(shop.vat_rate),
      trackingSince: since,
    },
    shops: shops.map((s) => ({ id: s.id, name: s.name, isDemo: s.is_demo })),
    period: { days, from: fromDay, to: today, dates },
    includeTest,
    models: MODEL_IDS.map((id) => ({ id, name: MODELS[id].name, desc: MODELS[id].desc })),
    channels,
    orders,
    prev: {
      orders: Number(prevRows[0]?.orders ?? 0),
      net: Math.round(Number(prevRows[0]?.net ?? 0) * 100) / 100,
      linked: Number(prevRows[0]?.linked ?? 0),
    },
    recon: { checked: checked.length, bad, lastChecked: lastChecked?.toISOString() ?? null, note: reconRows.find((r) => r.note)?.note ?? null },
    otherSources: otherRows,
    consent: {
      sessions: Number(consentRows[0]?.sessions ?? 0),
      visitors: Number(consentRows[0]?.visitors ?? 0),
      sources: Number(consentRows[0]?.n ?? 0),
    },
    lookbackDays: shop.lookback_days,
    generatedAt: new Date().toISOString(),
    lastMinute: { ...lm, withCommissionData: cbo.size > 0 },
  };
}

const SOURCE_LABEL: Record<string, string> = {
  pos: "POS-ordre", shopify_draft_order: "manuel ordre", subscription_contract: "abonnementsordre", shop: "ordre fra Shop-appen",
  iphone: "ordre fra Shopify-appen", android: "ordre fra Shopify-appen", "": "ordre fra ukendt kanal",
};
/** Ordrer fra andre salgskanaler end shoppens webshop i perioden, grupperet efter kanal. */
export async function otherSourceOrders(db: Db, shop: Shop, from: Date, to: Date, includeTest = false) {
  const rows = await db.query<{ source: string | null; n: string }>(
    `select source_name as source, count(*) as n from ks.orders
     where shop_id = $1 and created_at >= $2 and created_at < $3 and cancelled_at is null and not giftcard_only
       and not (coalesce(source_name, '') = any($4::text[])) and ($5 or not is_test)
     group by source_name order by count(*) desc`,
    [shop.id, from.toISOString(), to.toISOString(), shop.order_sources, includeTest],
  );
  const acc = new Map<string, number>();
  for (const r of rows) {
    const s = r.source ?? "";
    const label = SOURCE_LABEL[s] ?? (/^\d+$/.test(s) ? "ordre fra en app" : "ordre fra " + s);
    acc.set(label, (acc.get(label) ?? 0) + Number(r.n));
  }
  return [...acc].map(([label, orders]) => ({ label, orders }));
}
