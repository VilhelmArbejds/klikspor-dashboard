import type { Db } from "./db";
import type { Shop } from "./collect";
import { gql, type ShopifyCreds } from "./shopify";

export interface DayTotals {
  orders: number;
  net: number;
}

/**
 * Klikspors tal pr. dag, opgjort på samme grundlag som Shopifys salgsrapport for onlinebutikken:
 * salg (brutto − rabat, ekskl. fragt) på ordredagen, returneringer på refusionsdagen.
 * - Shopifys egne testordrer og andre salgskanaler (fx POS i butikken) er udeladt.
 *   Ordrer tagget klikspor-test tæller med her, fordi Shopifys rapport også tæller dem.
 * - Ordrer med kun gavekort tæller ikke som ordre, men refusion af gavekort tæller som returnering (som i Shopify).
 * - Returneringer = returnerede varer + gavekort − ordrejusteringer (penge uden varer, udligning af ventende refusioner),
 *   præcis som Shopify bogfører dem, også mens refusionen venter.
 * - Har Klikspor selv trukket momsen ud (vat_derived), lægges den på igen her, fordi Shopify så heller ikke har moms.
 * Annullerede ordrer tæller med, fordi Shopify bogfører annulleringen som en returnering.
 */
export async function ourDaily(db: Db, shop: Shop, from: string, to: string): Promise<Map<string, DayTotals>> {
  const rows = await db.query<{ day: string; orders: string | number; net: string | number }>(
    `with base as (
       select o.order_id, o.created_at, o.giftcard_only,
              (o.gross_ex_vat - o.discounts_ex_vat) as sales,
              case when o.vat_derived then 1 + s.vat_rate else 1 end as f
       from ks.orders o join ks.shops s on s.id = o.shop_id
       where o.shop_id = $1 and not o.platform_test and o.source_name = any($2::text[])
     ),
     s as (
       select to_char((created_at at time zone $3)::date, 'YYYY-MM-DD') as day, count(*) as orders, sum(sales * f) as net
       from base where not giftcard_only group by 1
     ),
     r as (
       select to_char((rf.created_at at time zone $3)::date, 'YYYY-MM-DD') as day,
              sum(rf.returns_ex_vat * b.f + rf.giftcard_amount - rf.adjustments_amount) as ret
       from ks.refunds rf join base b using (order_id)
       where rf.shop_id = $1 group by 1
     )
     select coalesce(s.day, r.day) as day, coalesce(s.orders, 0) as orders, coalesce(s.net, 0) - coalesce(r.ret, 0) as net
     from s full join r on s.day = r.day
     where coalesce(s.day, r.day) between $4 and $5
     order by 1`,
    [shop.id, shop.order_sources, shop.timezone, from, to],
  );
  return new Map(rows.map((r) => [r.day, { orders: Number(r.orders), net: Math.round(Number(r.net) * 100) / 100 }]));
}

/** Afvigelse under 5 øre pr. dag skyldes afrunding ved udledt moms. */
export const RECON_TOLERANCE = 0.05;

type Cell = string | number | null;

/** Shopifys egne tal pr. dag via ShopifyQL. Kaster fejl, hvis ShopifyQL ikke er tilgængelig for appen. */
export async function shopifyDaily(c: ShopifyCreds, days: number): Promise<Map<string, DayTotals>> {
  const variants = [
    `FROM sales SHOW orders, net_sales WHERE sales_channel = 'Online Store' TIMESERIES day SINCE -${days}d UNTIL today`,
    `FROM sales SHOW orders, net_sales WHERE sales_channel = 'Online Store' GROUP BY day SINCE -${days}d UNTIL today ORDER BY day`,
  ];
  let lastErr = "";
  for (const q of variants) {
    const data = await gql<{
      shopifyqlQuery: { parseErrors?: unknown[] | null; tableData?: { columns: { name: string }[]; rows: unknown[] } | null };
    }>(c, `query Q($q: String!) { shopifyqlQuery(query: $q) { parseErrors tableData { columns { name } rows } } }`, { q });
    const r = data.shopifyqlQuery;
    if (r.parseErrors?.length || !r.tableData) {
      lastErr = JSON.stringify(r.parseErrors ?? "ingen data").slice(0, 300);
      continue;
    }
    const cols = r.tableData.columns.map((c) => c.name);
    const out = new Map<string, DayTotals>();
    for (const raw of r.tableData.rows) {
      const get = (name: string): Cell =>
        Array.isArray(raw) ? (raw[cols.indexOf(name)] as Cell) : ((raw as Record<string, Cell>)[name] ?? null);
      const day = String(get("day") ?? "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      out.set(day, { orders: Number(get("orders") ?? 0), net: Math.round(Number(get("net_sales") ?? 0) * 100) / 100 });
    }
    return out;
  }
  throw new Error(`ShopifyQL: ${lastErr}`);
}

/** Gemmer afstemningen for de seneste `days` dage. Returnerer dage med afvigelse. */
export async function reconcile(db: Db, shop: Shop, c: ShopifyCreds | null, days = 35): Promise<{ checked: number; diffs: string[]; note?: string }> {
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: shop.timezone });
  const fromDate = new Date(Date.parse(today + "T00:00:00Z") - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const ours = await ourDaily(db, shop, fromDate, today);
  let theirs: Map<string, DayTotals> | null = null;
  let note: string | undefined;
  if (c) {
    try {
      theirs = await shopifyDaily(c, days);
    } catch (e) {
      note = (e as Error).message.slice(0, 300);
    }
  }
  const diffs: string[] = [];
  for (let t = Date.parse(fromDate + "T00:00:00Z"); t <= Date.parse(today + "T00:00:00Z"); t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    const o = ours.get(day) ?? { orders: 0, net: 0 };
    const s = theirs ? (theirs.get(day) ?? { orders: 0, net: 0 }) : null;
    if (s && (s.orders !== o.orders || Math.abs(s.net - o.net) > RECON_TOLERANCE)) diffs.push(day);
    await db.query(
      `insert into ks.recon_daily (shop_id, day, ks_orders, ks_net_ex_vat, shop_orders, shop_net_ex_vat, checked_at, note)
       values ($1,$2,$3,$4,$5,$6, now(), $7)
       on conflict (shop_id, day) do update set ks_orders = excluded.ks_orders, ks_net_ex_vat = excluded.ks_net_ex_vat,
         shop_orders = coalesce(excluded.shop_orders, ks.recon_daily.shop_orders),
         shop_net_ex_vat = coalesce(excluded.shop_net_ex_vat, ks.recon_daily.shop_net_ex_vat),
         checked_at = now(), note = excluded.note`,
      [shop.id, day, o.orders, o.net, s?.orders ?? null, s?.net ?? null, note ?? null],
    );
  }
  return { checked: days, diffs, note };
}
