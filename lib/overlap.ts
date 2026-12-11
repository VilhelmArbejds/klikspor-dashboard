import type { Db } from "./db";
import type { Shop } from "./collect";
import { CHANNELS } from "./channels";
import { NETWORKS } from "./commissions";
import { orderReports, type OrderReport } from "./report";
import type { JourneyTouch } from "./attribution";

/**
 * Provision og overlap: matcher netværkenes provisionsordrer (CSV) mod Shopify-ordrerne og Klikspors rejser.
 * Fund er "værd at tjekke", ikke bevis: netværkene har egne cookie-vinduer og regler.
 */
export interface OrderRef { order_id: string; order_name: string; created_at: string; net: number }
export interface Claim { network: string; commission: number; status: string; partner: string | null }

export interface OverlapReport {
  hasUploads: boolean;
  uploads: { id: number; network: string; filename: string | null; rows: number; matched: number; uploaded_at: string }[];
  byNetwork: { network: string; claims: number; commission: number; godkendt: number; afventer: number; afvist: number; unmatched: number }[];
  totals: { claims: number; commission: number; overpaid: number; refunded: number; otherLast: number; unmatched: number };
  double: { order: OrderRef; claims: Claim[]; overpaid: number }[];
  refunded: { order: OrderRef; claim: Claim; returnedShare: number; cancelled: boolean; lost: number }[];
  otherLast: { order: OrderRef; claim: Claim; last: string; inJourney: boolean; via: "fuldt" | "delvist" }[];
  unmatched: { network: string; order_ref: string; commission: number; claimed_at: string | null; status: string }[];
  /** Affiliate-klik lige før købet, efter at rejsen startede via en anden kanal (typisk rabatkode- og kuponsider). */
  lastMinute: { order: OrderRef; channel: string; startedVia: string; minutesBefore: number; codes: string[]; commission: number | null }[];
  lastMinuteByChannel: { channel: string; orders: number; net: number; commission: number }[];
}

import { LAST_MINUTE_MIN } from "./overlap-const";
export { LAST_MINUTE_MIN };
const LAST_MINUTE = LAST_MINUTE_MIN * 60_000;

export type LastMinute = OverlapReport["lastMinute"][number];
export type LastMinuteByChannel = OverlapReport["lastMinuteByChannel"][number];

/**
 * Potentiel parasitisk attribution: rejsen startede via en anden (ikke-direkte, ikke-affiliate) kanal mere end 3 min før
 * købet, og det sidste besøg var et affiliate-klik højst 3 min før købet (typisk en rabatkodeside lige før checkout). Kun ordrer med Klikspors eget spor.
 */
export function lastMinuteFrom(reports: OrderReport[], commissionByOrder: Map<string, number> = new Map()): { rows: LastMinute[]; byChannel: LastMinuteByChannel[] } {
  const rows: LastMinute[] = [];
  const lm = new Map<string, LastMinuteByChannel>();
  for (const r of reports) {
    if (!r.linked || r.journey.length < 2) continue;
    const last = r.journey[r.journey.length - 1];
    if (!isAff(last.channel.id)) continue;
    const before = r.created_at.getTime() - last.at.getTime();
    if (before > LAST_MINUTE) continue;
    const start = r.journey.find((t) => t.channel.id !== "direct" && !isAff(t.channel.id) && r.created_at.getTime() - t.at.getTime() > LAST_MINUTE);
    if (!start) continue;
    const commission = commissionByOrder.get(r.order_id) ?? null;
    rows.push({
      order: { order_id: r.order_id, order_name: r.order_name, created_at: r.created_at.toISOString(), net: r.net_ex_vat },
      channel: last.channel.id, startedVia: start.channel.id, minutesBefore: Math.round(before / 60_000), codes: r.discount_codes, commission,
    });
    const e = lm.get(last.channel.id) ?? { channel: last.channel.id, orders: 0, net: 0, commission: 0 };
    e.orders++; e.net += r.net_ex_vat; e.commission += commission ?? 0;
    lm.set(last.channel.id, e);
  }
  rows.sort((a, b) => b.order.created_at.localeCompare(a.order.created_at));
  return { rows, byChannel: [...lm.values()].sort((a, b) => b.net - a.net) };
}

/** Provision pr. ordre fra uploadede filer (afviste tæller ikke). Tåler at tabellen mangler. */
export async function commissionByOrder(db: Db, shopId: string): Promise<Map<string, number>> {
  const rows = await db
    .query<{ order_id: string; commission: string }>(
      "select order_id, sum(commission) as commission from ks.commissions where shop_id = $1 and order_id is not null and status <> 'afvist' group by order_id",
      [shopId],
    )
    .catch(() => []);
  return new Map(rows.map((r) => [r.order_id, Number(r.commission ?? 0)]));
}
const channelOfNetwork = (n: string) => NETWORKS.find((x) => x.id === n)?.channel ?? "aff_other";
const isAff = (id: string) => CHANNELS[id as keyof typeof CHANNELS]?.group === "affiliate";
const lastNonDirect = (j: JourneyTouch[]) => [...j].reverse().find((t) => t.channel.id !== "direct")?.channel.id ?? "direct";

interface ClaimRow {
  network: string; order_ref: string; order_id: string | null; commission: string | null; status: string; partner: string | null;
  claimed_at: string | null; order_name: string | null; created_at: string | null; cancelled_at: string | null; net: number | null; goods: number | null;
}

export async function overlapReport(db: Db, shop: Shop, from: Date, to: Date): Promise<OverlapReport> {
  const [uploads, claims, reports] = await Promise.all([
    db.query<{ id: string; network: string; filename: string | null; rows: number; matched: number; uploaded_at: string }>(
      "select id, network, filename, rows, matched, uploaded_at from ks.commission_uploads where shop_id = $1 order by uploaded_at desc limit 50",
      [shop.id],
    ),
    db.query<ClaimRow>(
      `select c.network, c.order_ref, c.order_id, c.commission, c.status, c.partner, c.claimed_at,
              o.order_name, o.created_at, o.cancelled_at,
              (o.gross_ex_vat - o.discounts_ex_vat)::float8 as goods,
              (o.gross_ex_vat - o.discounts_ex_vat - coalesce((
                select sum(r.returns_ex_vat + greatest(0, -r.adjustments_amount) / case when o.vat_derived then 1 + s.vat_rate else 1 end)
                from ks.refunds r join ks.shops s on s.id = r.shop_id where r.shop_id = o.shop_id and r.order_id = o.order_id), 0))::float8 as net
       from ks.commissions c left join ks.orders o on o.shop_id = c.shop_id and o.order_id = c.order_id
       where c.shop_id = $1
         and ((o.order_id is not null and o.created_at >= $2 and o.created_at < $3)
           or (o.order_id is null and (c.claimed_at is null or (c.claimed_at >= $2 and c.claimed_at < $3))))`,
      [shop.id, from.toISOString(), to.toISOString()],
    ),
    orderReports(db, shop, from, to),
  ]);
  const byOrder = new Map<string, OrderReport>(reports.map((r) => [r.order_id, r]));
  const ref = (c: ClaimRow): OrderRef => ({ order_id: c.order_id!, order_name: c.order_name ?? c.order_ref, created_at: new Date(c.created_at!).toISOString(), net: Number(c.net ?? 0) });
  const claimOf = (c: ClaimRow): Claim => ({ network: c.network, commission: Number(c.commission ?? 0), status: c.status, partner: c.partner });

  const out: OverlapReport = {
    hasUploads: uploads.length > 0,
    uploads: uploads.map((u) => ({ ...u, id: Number(u.id), uploaded_at: new Date(u.uploaded_at).toISOString() })),
    byNetwork: [], totals: { claims: 0, commission: 0, overpaid: 0, refunded: 0, otherLast: 0, unmatched: 0 },
    double: [], refunded: [], otherLast: [], unmatched: [], lastMinute: [], lastMinuteByChannel: [],
  };

  const net = new Map<string, OverlapReport["byNetwork"][number]>();
  const live = claims.filter((c) => c.status !== "afvist");
  for (const c of claims) {
    const n = net.get(c.network) ?? { network: c.network, claims: 0, commission: 0, godkendt: 0, afventer: 0, afvist: 0, unmatched: 0 };
    n.claims++;
    if (c.status !== "afvist") n.commission += Number(c.commission ?? 0);
    if (c.status === "godkendt" || c.status === "afventer" || c.status === "afvist") n[c.status]++;
    if (!c.order_id) n.unmatched++;
    net.set(c.network, n);
  }
  out.byNetwork = [...net.values()].sort((a, b) => b.commission - a.commission);
  out.totals.claims = live.length;
  out.totals.commission = live.reduce((s, c) => s + Number(c.commission ?? 0), 0);

  // Ukendte ordre-id'er: netværket kræver provision for en ordre, Shopify ikke kender.
  for (const c of live.filter((c) => !c.order_id)) {
    out.unmatched.push({ network: c.network, order_ref: c.order_ref, commission: Number(c.commission ?? 0), claimed_at: c.claimed_at ? new Date(c.claimed_at).toISOString() : null, status: c.status });
  }
  out.totals.unmatched = out.unmatched.length;

  const matched = live.filter((c) => c.order_id);
  const groups = new Map<string, ClaimRow[]>();
  for (const c of matched) groups.set(c.order_id!, [...(groups.get(c.order_id!) ?? []), c]);

  for (const [orderId, cs] of groups) {
    const o = ref(cs[0]);
    // 1. Samme ordre krævet af flere netværk: alt ud over den største provision er betalt for meget.
    if (new Set(cs.map((c) => c.network)).size > 1) {
      const amounts = cs.map((c) => Number(c.commission ?? 0));
      const overpaid = amounts.reduce((a, b) => a + b, 0) - Math.max(...amounts);
      out.double.push({ order: o, claims: cs.map(claimOf), overpaid });
      out.totals.overpaid += overpaid;
    }
    // 2. Provision på annullerede eller returnerede ordrer (andelen, der er returneret).
    const goods = Number(cs[0].goods ?? 0);
    const cancelled = !!cs[0].cancelled_at;
    const returnedShare = cancelled ? 1 : goods > 0 ? Math.min(1, Math.max(0, 1 - Number(cs[0].net ?? goods) / goods)) : 0;
    if (returnedShare >= 0.2) {
      for (const c of cs) {
        const lost = Number(c.commission ?? 0) * returnedShare;
        out.refunded.push({ order: o, claim: claimOf(c), returnedShare, cancelled, lost });
        out.totals.refunded += lost;
      }
    }
    // 3. Netværket tager æren, men Klikspor ser en anden kanal som sidste ikke-direkte kilde.
    const r = byOrder.get(orderId);
    const journey = r ? (r.linked ? r.journey : r.shopify) : [];
    if (r && journey.length) {
      const last = lastNonDirect(journey);
      for (const c of cs) {
        const ch = channelOfNetwork(c.network);
        if (c.network === "other" ? isAff(last) : last === ch) continue;
        if (last === "direct") continue; // kun direkte besøg: kan ikke afgøres
        out.otherLast.push({ order: o, claim: claimOf(c), last, inJourney: journey.some((t) => t.channel.id === ch), via: r.linked ? "fuldt" : "delvist" });
        out.totals.otherLast += Number(c.commission ?? 0);
      }
    }
  }

  // 4. Affiliate-klik lige før købet (vises på dashboardet; beregnes også her til CSV og tests).
  const cbo = new Map<string, number>();
  for (const c of matched) if (c.status !== "afvist") cbo.set(c.order_id!, (cbo.get(c.order_id!) ?? 0) + Number(c.commission ?? 0));
  const lmr = lastMinuteFrom(reports, cbo);
  out.lastMinute = lmr.rows; out.lastMinuteByChannel = lmr.byChannel;
  const byDate = (a: { order: OrderRef }, b: { order: OrderRef }) => b.order.created_at.localeCompare(a.order.created_at);
  out.double.sort(byDate); out.refunded.sort(byDate); out.otherLast.sort(byDate);
  return out;
}
