import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { shopIdsFor } from "@/lib/auth";
import { orderReports } from "@/lib/report";
import { periodRange } from "@/lib/dashboard";
import { attribute, MODELS, MODEL_IDS } from "@/lib/attribution";
import { CHANNELS } from "@/lib/channels";
import type { Shop } from "@/lib/collect";
import { overlapReport, lastMinuteFrom, commissionByOrder } from "@/lib/overlap";
import { networkName } from "@/lib/commissions";

export const dynamic = "force-dynamic";

/** CSV til Excel (dansk): semikolon, decimalkomma og BOM, så æøå vises rigtigt. */
const cell = (v: unknown) => {
  const s = typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(".", ",")) : String(v ?? "");
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows: unknown[][]) => "﻿" + rows.map((r) => r.map(cell).join(";")).join("\r\n") + "\r\n";
const name = (id: string) => CHANNELS[id as keyof typeof CHANNELS]?.name ?? id;

/** GET /api/export?shop=…&dage=30&kind=orders|channels|provision|lastminute — kræver login og adgang til shoppen. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const user = await currentUser();
  if (!user) return new Response("Ikke logget ind", { status: 401 });
  const d = db();
  const shopId = u.searchParams.get("shop") ?? "";
  const allowed = await shopIdsFor(d, user);
  if (allowed !== "all" && !allowed.includes(shopId)) return new Response("Ingen adgang", { status: 403 });
  const [shop] = await d.query<Shop>("select * from ks.shops where id = $1", [shopId]);
  if (!shop) return new Response("Ukendt shop", { status: 404 });
  const kind = (["channels", "provision", "lastminute"] as const).find((k) => k === u.searchParams.get("kind")) ?? "orders";
  const days = [7, 30, 90, 365].includes(Number(u.searchParams.get("dage"))) ? Number(u.searchParams.get("dage")) : 30;
  if (kind === "provision") {
    const local = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: shop.timezone });
    const rep = await overlapReport(d, shop, new Date(Date.now() - days * 86_400_000), new Date(Date.now() + 60_000));
    const rows: unknown[][] = [["Fund", "Ordre", "Dato", "Netværk", "Partner", "Status hos netværket", "Provision (DKK)", "Beløb at tjekke (DKK)", "Detalje"]];
    const date = (s: string | null) => (s ? local.format(new Date(s)) : "");
    for (const x of rep.double) for (const c of x.claims) rows.push(["Betalt to gange", x.order.order_name, date(x.order.created_at), networkName(c.network), c.partner ?? "", c.status, c.commission, x.overpaid, x.claims.map((y) => networkName(y.network)).join(" + ")]);
    for (const x of rep.refunded) rows.push(["Returneret/annulleret", x.order.order_name, date(x.order.created_at), networkName(x.claim.network), x.claim.partner ?? "", x.claim.status, x.claim.commission, x.lost, `${Math.round(x.returnedShare * 100)} % returneret${x.cancelled ? ", annulleret" : ""}`]);
    for (const x of rep.otherLast) rows.push(["Anden kanal sidst", x.order.order_name, date(x.order.created_at), networkName(x.claim.network), x.claim.partner ?? "", x.claim.status, x.claim.commission, x.claim.commission, `Sidste kilde: ${name(x.last)}; netværket ${x.inJourney ? "med i rejsen" : "ikke set"} (${x.via} spor)`]);
    for (const x of rep.unmatched) rows.push(["Ukendt ordre-id", x.order_ref, date(x.claimed_at), networkName(x.network), "", x.status, x.commission, x.commission, "Shopify kender ikke ordren"]);
    return new Response(toCsv(rows), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="klikspor-${shop.id}-provision-${days}d.csv"`, "cache-control": "private, no-store" },
    });
  }
  const { from, to, fromDay, today } = periodRange(shop.timezone, days);
  const reports = await orderReports(d, shop, from, to, { includeTest: user.role === "admin" && u.searchParams.get("test") === "1" });
  const local = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: shop.timezone });
  if (kind === "lastminute") {
    const lm = lastMinuteFrom(reports, await commissionByOrder(d, shop.id));
    const rows: unknown[][] = [["Ordre", "Tid", "Netto ekskl. moms (DKK)", "Kunden kom via", "Affiliate", "Minutter fra klik til køb", "Rabatkoder", "Provision (DKK)"]];
    for (const x of lm.rows) rows.push([x.order.order_name, local.format(new Date(x.order.created_at)), x.order.net, name(x.startedVia), name(x.channel), x.minutesBefore, x.codes.join(", "), x.commission ?? ""]);
    return new Response(toCsv(rows), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="klikspor-${shop.id}-affiliate-klik-foer-koeb-${fromDay}_${today}.csv"`, "cache-control": "private, no-store" },
    });
  }

  // Samme valg som dashboardets standard: delvist spor (Shopifys første og sidste besøg) bruges, når der ikke er fuldt spor.
  const trail = (r: (typeof reports)[number]) => (r.linked ? r.journey : r.shopify);
  const spor = (r: (typeof reports)[number]) => (r.linked ? "fuldt" : r.shopify.length ? "delvist" : "intet");

  let rows: unknown[][];
  if (kind === "orders") {
    rows = [["Ordre", "Tid", "Netto ekskl. moms (DKK)", "Spor", "Købsrejse", "Første kilde", "Sidste kilde", "Sidste ikke-direkte kilde", "Minutter fra første klik til køb", "Koblet via", "Rabatkoder"]];
    for (const r of reports) {
      const t = trail(r);
      const lnd = [...t].reverse().find((x) => x.channel.id !== "direct")?.channel.id ?? (t.length ? "direct" : "unknown");
      rows.push([
        r.order_name, local.format(r.created_at), r.net_ex_vat, spor(r),
        t.map((x) => x.channel.name + (x.via === "shopify" ? " (ordredata)" : "")).join(" > ") || "Intet spor",
        t[0] ? t[0].channel.name : "Intet spor", t.length ? t[t.length - 1].channel.name : "Intet spor", name(lnd),
        t[0] ? Math.round((r.created_at.getTime() - t[0].at.getTime()) / 60_000) : "",
        r.link_methods.map((m) => ({ pixel: "pixel", cart_attribute: "kurv", customer: "kunde", client: "browser" })[m] ?? m).join(" + "),
        r.discount_codes.join(", "),
      ]);
    }
  } else {
    const acc = new Map<string, Record<string, { net: number; orders: number }>>();
    for (const r of reports) {
      const t = trail(r);
      for (const m of MODEL_IDS) {
        const credits = t.length ? attribute(t, m, true) : [{ channel: CHANNELS.unknown, weight: 1 }];
        for (const c of credits) {
          const e = acc.get(c.channel.id) ?? {};
          const x = (e[m] ??= { net: 0, orders: 0 });
          x.net += c.weight * r.net_ex_vat;
          x.orders += c.weight;
          acc.set(c.channel.id, e);
        }
      }
    }
    rows = [["Kanal", ...MODEL_IDS.flatMap((m) => [`${MODELS[m].name}: omsætning (DKK)`, `${MODELS[m].name}: ordrer`])]];
    const sorted = [...acc].sort((a, b) => (b[1].last_non_direct?.net ?? 0) - (a[1].last_non_direct?.net ?? 0));
    for (const [id, e] of sorted) rows.push([name(id), ...MODEL_IDS.flatMap((m) => [e[m]?.net ?? 0, e[m]?.orders ?? 0])]);
    rows.push(["I alt", ...MODEL_IDS.flatMap(() => [reports.reduce((s, r) => s + r.net_ex_vat, 0), reports.length])]);
  }
  const file = `klikspor-${shop.id}-${kind === "orders" ? "ordrer" : "kanaler"}-${fromDay}_${today}.csv`;
  return new Response(toCsv(rows), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${file}"`, "cache-control": "private, no-store" },
  });
}
