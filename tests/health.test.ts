import { afterEach, describe, expect, it, vi } from "vitest";
import { testDb } from "./pg";
import { checkShop, saveHealth } from "@/lib/health";
import { alertText, sendAlert } from "@/lib/alert";
import type { Db } from "@/lib/db";
import type { Shop } from "@/lib/collect";

const NOW = new Date("2026-12-10T08:00:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

async function setup(): Promise<{ db: Db; shop: Shop }> {
  const db = await testDb();
  await db.query("update ks.shops set created_at = $1 where id = 'osterreich'", [ago(24 * 30)]);
  const [shop] = await db.query<Shop>("select * from ks.shops where id = 'osterreich'");
  return { db, shop };
}
const sync = (db: Db, hoursAgo: number, ok = true, kind = "nightly") =>
  db.query("insert into ks.sync_runs (shop_id, kind, started_at, finished_at, ok, message) values ('osterreich', $1, $2, $2, $3, $4)",
    [kind, ago(hoursAgo), ok, ok ? "OK" : "token udløbet"]);
async function touches(db: Db, perDay: number, days: number, lastHoursAgo: number) {
  const n = perDay * days;
  for (let i = 0; i < n; i++) {
    const h = lastHoursAgo + (i * (days * 24 - lastHoursAgo)) / Math.max(1, n - 1);
    await db.query("insert into ks.touchpoints (shop_id, visitor_id, session_id, occurred_at) values ('osterreich', $1, $1, $2)", ["v" + i, ago(h)]);
  }
}
async function order(db: Db, id: string, hoursAgo: number, linked: boolean) {
  await db.query(
    `insert into ks.orders (shop_id, order_id, order_name, created_at, updated_at, source_name, currency, taxes_included, gross_ex_vat, discounts_ex_vat, shipping_ex_vat, total_incl_vat)
     values ('osterreich', $1, '#' || $1, $2, $2, 'web', 'DKK', true, 400, 0, 0, 500)`, [id, ago(hoursAgo)]);
  if (linked) await db.query("insert into ks.order_links (shop_id, order_id, visitor_id, method) values ('osterreich', $1, 'v1', 'pixel')", [id]);
}
const codes = (x: { code: string }[]) => x.map((i) => i.code).sort();

describe("sundhedstjek", () => {
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.RESEND_API_KEY; delete process.env.ALERT_EMAIL; });

  it("ny shop uden sync og pixel: fejl + advarsel", async () => {
    const { db, shop } = await setup();
    expect(codes(await checkShop(db, shop, NOW))).toEqual(["pixel_mangler", "sync_gammel"]);
  });

  it("sund shop: ingen problemer", async () => {
    const { db, shop } = await setup();
    await sync(db, 6);
    await touches(db, 20, 10, 2);
    for (let i = 0; i < 6; i++) await order(db, "o" + i, 10 + i * 20, i % 2 === 0);
    expect(await checkShop(db, shop, NOW)).toEqual([]);
  });

  it("demo-shops tjekkes ikke", async () => {
    const { db, shop } = await setup();
    expect(await checkShop(db, { ...shop, is_demo: true }, NOW)).toEqual([]);
  });

  it("pixel stille i 30 timer på en shop med trafik → fejl; lille shop får længere snor", async () => {
    const { db, shop } = await setup();
    await sync(db, 6);
    await touches(db, 20, 10, 30);
    const issues = await checkShop(db, shop, NOW);
    expect(codes(issues)).toEqual(["pixel_stille"]);
    expect(issues[0].text).toMatch(/30 timer/);

    const small = await setup();
    await sync(small.db, 6);
    await touches(small.db, 1, 10, 30);
    expect(await checkShop(small.db, small.shop, NOW)).toEqual([]);
  });

  it("sync fejlet, sync for gammel, afstemning afviger", async () => {
    const { db, shop } = await setup();
    await touches(db, 20, 5, 1);
    await sync(db, 50);
    expect(codes(await checkShop(db, shop, NOW))).toEqual(["sync_gammel"]);
    await sync(db, 5, false);
    await db.query("insert into ks.recon_daily (shop_id, day, ks_orders, ks_net_ex_vat, shop_orders, shop_net_ex_vat) values ('osterreich', '2026-12-08', 3, 1000, 4, 1400)");
    const issues = await checkShop(db, shop, NOW);
    expect(codes(issues)).toEqual(["afstemning", "sync_fejl"]);
    expect(issues.find((i) => i.code === "sync_fejl")!.text).toContain("token udløbet");
  });

  it("ordrer efter pixel-start, men ingen koblet → fejl; ordrer før pixel tæller ikke", async () => {
    const { db, shop } = await setup();
    await sync(db, 6);
    await touches(db, 20, 5, 1);
    for (let i = 0; i < 4; i++) await order(db, "før" + i, 24 * 6 + i, false); // før pixelen
    expect(await checkShop(db, shop, NOW)).toEqual([]);
    for (let i = 0; i < 5; i++) await order(db, "o" + i, 5 + i * 10, false);
    expect(codes(await checkShop(db, shop, NOW))).toEqual(["kobling_nul"]);
  });

  it("gemmer resultatet og melder kun ændringer", async () => {
    const { db } = await setup();
    const issue = [{ level: "fejl" as const, code: "pixel_stille", text: "x" }];
    expect((await saveHealth(db, "osterreich", issue)).changed).toBe(true);
    expect((await saveHealth(db, "osterreich", issue)).changed).toBe(false);
    const r = await saveHealth(db, "osterreich", []);
    expect(r).toEqual({ changed: true, before: "pixel_stille" });
  });

  it("mail sendes kun med nøgle og indeholder problemet", async () => {
    const changes = [{ id: "osterreich", shop: "Österreich Vin", issues: [{ level: "fejl" as const, code: "pixel_stille", text: "Ingen besøg i 30 timer" }], resolved: false }];
    expect(await sendAlert(changes)).toBe(false);
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => { sent.push(init.body); return new Response("{}", { status: 200 }); });
    process.env.RESEND_API_KEY = "re_test";
    process.env.ALERT_EMAIL = "vilhelmarbejds@gmail.com";
    expect(await sendAlert(changes)).toBe(true);
    const body = JSON.parse(sent[0]);
    expect(body.to).toEqual(["vilhelmarbejds@gmail.com"]);
    expect(body.subject).toContain("Österreich Vin");
    expect(alertText(changes)).toContain("Ingen besøg i 30 timer");
  });
});
