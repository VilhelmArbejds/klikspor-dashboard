import { beforeAll, describe, expect, it } from "vitest";
import { testDb } from "./pg";
import { parseAmount, parseCsv, parseDate } from "@/lib/csv";
import { detectColumns, normStatus, parseCommissionCsv, storeCommissions, rematchCommissions } from "@/lib/commissions";
import { overlapReport } from "@/lib/overlap";
import { dashboardData } from "@/lib/dashboard";
import { recordLink, type Shop } from "@/lib/collect";
import type { Db } from "@/lib/db";

describe("CSV og provisionsfiler", () => {
  it("finder skilletegn, citationstegn og danske beløb", () => {
    const { headers, rows } = parseCsv('﻿Dato;Ordre-ID;Provision;Status\n03-12-2026;"#1014";"45,50";Godkendt\n04-12-2026;1015;1.234,00;Afventer\n');
    expect(headers).toEqual(["Dato", "Ordre-ID", "Provision", "Status"]);
    expect(rows[0]).toEqual(["03-12-2026", "#1014", "45,50", "Godkendt"]);
    expect(parseAmount("1.234,00")).toBe(1234);
    expect(parseAmount("1,234.50")).toBe(1234.5);
    expect(parseAmount("DKK 99.5")).toBe(99.5);
    expect(parseDate("03.12.2026 14:22")?.toISOString()).toBe("2026-12-03T14:22:00.000Z");
  });
  it("genkender kolonner på dansk og engelsk og normaliserer status", () => {
    expect(detectColumns(["Transaction Date", "Order Ref", "Commission Amount", "Sale Amount", "Commission Status", "Publisher Name"]))
      .toEqual({ order: 1, commission: 2, amount: 3, status: 4, date: 0, partner: 5 });
    expect([normStatus("Approved"), normStatus("afventer"), normStatus("Declined"), normStatus("?")]).toEqual(["godkendt", "afventer", "afvist", "ukendt"]);
  });
  it("fejler pænt uden ordre-kolonne og samler flere linjer pr. ordre", () => {
    expect(parseCommissionCsv("a,b\n1,2").missing).toContain("ordre-id");
    const p = parseCommissionCsv("Ordrenummer,Provision\n1014,10\n1014,5\n1016,7");
    expect(p.rows.map((r) => [r.order_ref, r.commission])).toEqual([["1014", 15], ["1016", 7]]);
  });
});

describe("overlap-rapport", () => {
  let db: Db;
  let shop: Shop;
  const H = 3_600_000, NOW = Date.now();
  const iso = (h: number) => new Date(NOW - h * H).toISOString();
  beforeAll(async () => {
    db = await testDb();
    [shop] = await db.query<Shop>("select * from ks.shops where id = 'osterreich'");
    const order = (id: string, h: number, extra = "") =>
      db.query(`insert into ks.orders (shop_id, order_id, order_name, created_at, updated_at, source_name, currency, taxes_included, gross_ex_vat, discounts_ex_vat, shipping_ex_vat, total_incl_vat, discount_codes ${extra ? ", cancelled_at" : ""})
                values ('osterreich', $1, '#' || $1, $2, now(), 'web', 'DKK', true, 800, 0, 0, 1000, $3 ${extra ? ", now()" : ""})`, [id, iso(h), id === "1003" ? ["KUPON10"] : []]);
    await order("1001", 30); await order("1002", 28); await order("1003", 20); await order("1004", 10, "cancel");
    const touch = (v: string, h: number, cols: string, vals: unknown[]) =>
      db.query(`insert into ks.touchpoints (shop_id, visitor_id, session_id, occurred_at, ${cols}) values ('osterreich', $1, $1, $2, ${vals.map((_, i) => "$" + (i + 3)).join(",")})`, [v, iso(h), ...vals]);
    // 1002: kunden kom sidst via Meta; Partner-ads kræver alligevel provision.
    await touch("visitor0002", 29, "utm_source, utm_medium", ["facebook", "paid_social"]);
    await recordLink(db, shop, "1002", "visitor0002", "pixel");
    // 1003: Google Ads to dage før, Partner-ads-klik 5 min før købet med rabatkode.
    await touch("visitor0003", 68, "click_id_types", [["gclid"]]);
    await touch("visitor0003", 20 + 5 / 60, "aff_params", [JSON.stringify({ pacid: "77" })]);
    await recordLink(db, shop, "1003", "visitor0003", "pixel");
    const csvPA = "Ordre-ID;Provision;Status\n#1001;50;Godkendt\n1002;40;Afventer\n1003;30;Godkendt\n1004;20;Afventer\n9999;15;Afventer\n1005;12;Afventer\n";
    const csvAT = "Order Ref,Commission,Status\n1001,60,Approved\n";
    await storeCommissions(db, shop, "partnerads", "pa.csv", parseCommissionCsv(csvPA).rows, null);
    const r = await storeCommissions(db, shop, "adtraction", "at.csv", parseCommissionCsv(csvAT).rows, null);
    expect(r).toMatchObject({ rows: 1, matched: 1 });
  });

  it("finder dobbeltbetaling, annulleret ordre, anden kanal sidst og ukendte ordre-id'er", async () => {
    const rep = await overlapReport(db, shop, new Date(NOW - 24 * 10 * H), new Date(NOW + 60_000));
    expect(rep.double.map((d) => [d.order.order_name, d.overpaid])).toEqual([["#1001", 50]]);
    expect(rep.refunded.map((x) => [x.order.order_name, x.lost])).toEqual([["#1004", 20]]);
    expect(rep.otherLast.map((x) => [x.order.order_name, x.last, x.inJourney])).toEqual([["#1002", "meta_ads", false]]);
    expect(rep.unmatched.map((x) => x.order_ref).sort()).toEqual(["1005", "9999"]);
    expect(rep.totals).toMatchObject({ overpaid: 50, refunded: 20, otherLast: 40, unmatched: 2 });
    expect(rep.lastMinute.map((x) => [x.order.order_name, x.channel, x.startedVia, x.minutesBefore, x.codes, x.commission]))
      .toEqual([["#1003", "aff_partnerads", "google_ads", 5, ["KUPON10"], 30]]);
  });

  it("dashboardet viser samme affiliate-klik lige før købet med provision", async () => {
    const d = await dashboardData(db, { ...shop, name: "Test" }, 7, false, [{ id: "osterreich", name: "Test" }]);
    expect(d.lastMinute.withCommissionData).toBe(true);
    expect(d.lastMinute.rows.map((x) => [x.order.order_name, x.channel, x.startedVia, x.commission])).toEqual([["#1003", "aff_partnerads", "google_ads", 30]]);
    expect(d.lastMinute.byChannel).toEqual([{ channel: "aff_partnerads", orders: 1, net: 800, commission: 30 }]);
  });

  it("ny upload erstatter samme ordre; senere ordrer kobles ved genmatch", async () => {
    await storeCommissions(db, shop, "partnerads", "pa2.csv", parseCommissionCsv("Ordre-ID;Provision;Status\n1001;50;Afvist\n").rows, null);
    let rep = await overlapReport(db, shop, new Date(NOW - 24 * 10 * H), new Date(NOW + 60_000));
    expect(rep.double).toEqual([]); // afvist provision tæller ikke
    await db.query(`insert into ks.orders (shop_id, order_id, order_name, created_at, updated_at, source_name, currency, taxes_included, gross_ex_vat, discounts_ex_vat, shipping_ex_vat, total_incl_vat)
                    values ('osterreich', '1005', '#1005', $1, now(), 'web', 'DKK', true, 800, 0, 0, 1000)`, [iso(2)]);
    await rematchCommissions(db, "osterreich");
    rep = await overlapReport(db, shop, new Date(NOW - 24 * 10 * H), new Date(NOW + 60_000));
    expect(rep.unmatched.map((x) => x.order_ref)).toEqual(["9999"]);
  });
});
