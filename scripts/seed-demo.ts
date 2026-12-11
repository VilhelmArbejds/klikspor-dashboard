/**
 * Opretter (eller genskaber) demo-shoppen "Demo: Ristet & Co." med 120 dages genererede data.
 * Alt er fiktivt og markeret med is_demo; dashboardet viser et tydeligt demo-mærke.
 *   npm run seed:demo
 */
import { directDb, type Db } from "../lib/db";
import { reconcile, ourDaily } from "../lib/recon";
import { currentShop } from "../lib/shopctx";

try { process.loadEnvFile(".env.local"); } catch {}

const SHOP = "demo";
const DAYS = 120;

function rng(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const R = rng(20261203);
/** Egen talrække til Shopifys bud, så de øvrige demodata er uændrede. */
const R2 = rng(4242);
const R3 = rng(777);
/** Egen talrække til demo-provision, så resten af demoen er uændret. */
const R4 = rng(31337);
/** Sådan ser Shopify-besøget ud for en ordre, Klikspor ikke kunne koble (kunden afviste cookies). */
const SHOPIFY_VISIT: Record<string, Record<string, unknown>> = {
  meta: { utm: { source: "facebook", medium: "paid_social", campaign: "vinter" }, click_ids: ["fbclid"] },
  google: { utm: { source: "google", medium: "cpc", campaign: "shopping" }, click_ids: ["gclid"] },
  org: { referrer_host: "www.google.com" },
  price: { utm: { source: "pricerunner", medium: "cpc" }, referrer_host: "www.pricerunner.dk" },
  mail: { utm: { source: "klaviyo", medium: "email", campaign: "nyhedsbrev" } },
  aff: { utm: { source: "partner-ads", medium: "affiliate" }, aff: { pacid: "1012" } },
  direct: {},
};
const pick2 = (w: Record<string, number>) => { let s = 0; for (const k in w) s += w[k]; let r = R2() * s; for (const k in w) { r -= w[k]; if (r <= 0) return k; } return Object.keys(w)[0]; };
const gauss = () => { let u = 0, v = 0; while (!u) u = R(); while (!v) v = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const pick = (w: Record<string, number>) => { let s = 0; for (const k in w) s += w[k]; let r = R() * s; for (const k in w) { r -= w[k]; if (r <= 0) return k; } return Object.keys(w)[0]; };
const hex = (n: number) => Array.from({ length: n }, () => Math.floor(R() * 16).toString(16)).join("");

/** Sådan ser et klik fra hver kanal ud, når det lander på shoppen. */
const LANDING: Record<string, () => Partial<Touch>> = {
  meta: () => ({ utm_source: "facebook", utm_medium: "paid_social", utm_campaign: "vinter", click_id_types: ["fbclid"] }),
  google: () => ({ utm_source: "google", utm_medium: "cpc", utm_campaign: R() < 0.5 ? "shopping" : "brand", click_id_types: ["gclid"] }),
  mail: () => ({ utm_source: "klaviyo", utm_medium: "email", utm_campaign: "nyhedsbrev" }),
  aff: () => ({ utm_source: "partner-ads", utm_medium: "affiliate", aff_params: { pacid: String(1000 + Math.floor(R() * 40)) } }),
  price: () => ({ utm_source: "pricerunner", utm_medium: "cpc", referrer_host: "www.pricerunner.dk" }),
  org: () => ({ referrer_host: R() < 0.85 ? "www.google.com" : "www.bing.com" }),
  tiktok: () => ({ utm_source: "tiktok", utm_medium: "paid_social", click_id_types: ["ttclid"] }),
  direct: () => ({}),
};

interface Touch {
  visitor_id: string; session_id: string; occurred_at: string; landing_path: string;
  utm_source: string | null; utm_medium: string | null; utm_campaign: string | null;
  click_id_types: string[]; aff_params: Record<string, string>; referrer_host: string | null;
}

async function insertJson(db: Db, table: string, cols: string, types: string, rows: unknown[]) {
  for (let i = 0; i < rows.length; i += 800) {
    await db.query(
      `insert into ${table} (${cols}) select ${cols} from jsonb_to_recordset($1::text::jsonb) as x(${types})`,
      [JSON.stringify(rows.slice(i, i + 800))],
    );
  }
}

const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error("Sæt DIRECT_URL i .env.local");
const db = directDb(url);
try {
  await db.query(
    `insert into ks.shops (id, name, domain, own_hosts, platform, is_demo, order_sources)
     values ($1, 'Demo: Ristet & Co.', 'ristet.example', '{ristet.example,www.ristet.example}', 'shopify', true, '{web}')
     on conflict (id) do update set name = excluded.name, is_demo = true`,
    [SHOP],
  );
  for (const t of ["commissions", "commission_uploads", "order_links", "refunds", "orders", "touchpoints", "recon_daily", "sync_runs"]) {
    await db.query(`delete from ks.${t} where shop_id = $1`, [SHOP]);
  }

  const FIRST = { meta: 30, google: 20, tiktok: 7, org: 14, aff: 8, price: 8, mail: 6, unk: 7 };
  const NEXT = { google: 32, mail: 22, meta: 14, org: 10, price: 8, aff: 10, tiktok: 4, direct: 12 };
  const LEN: [number, number][] = [[1, 40], [2, 30], [3, 18], [4, 9], [5, 3]];
  const DOW = [1.15, 1.1, 1.0, 0.96, 0.95, 0.84, 0.8];
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);

  const touches: Touch[] = [];
  const orders: Record<string, unknown>[] = [];
  const claims: { network: string; ref: string; commission: number; status: string; at: string; partner: string }[] = [];
  const links: Record<string, unknown>[] = [];
  let oid = 900_000;

  for (let d = DAYS - 1; d >= 0; d--) {
    const day = new Date(end.getTime() - d * 86_400_000);
    const i = DAYS - 1 - d;
    const lam = 30 * DOW[day.getUTCDay()] * (1 + 0.0019 * i);
    const n = Math.max(4, Math.round(lam + gauss() * Math.sqrt(lam) * 0.8));
    for (let k = 0; k < n; k++) {
      const at = new Date(day.getTime() + (8 + R() * 14) * 3_600_000);
      if (at.getTime() > Date.now() - 60_000) continue; // i dag kun ordrer, der allerede er sket
      const value = Math.max(59, Math.round(Math.exp(Math.log(372) + 0.48 * gauss())));
      const first = pick(FIRST);
      const id = String(oid++);
      orders.push({
        shop_id: SHOP, order_id: id, order_name: "#" + (Number(id) - 900_000 + 17_240), created_at: at.toISOString(), source_name: "web",
        currency: "DKK", taxes_included: true, gross_ex_vat: value, discounts_ex_vat: 0, shipping_ex_vat: 39.2,
        total_incl_vat: Math.round((value + 39.2) * 125) / 100,
      });
      if (first === "unk") {
        // Ukendt for Klikspor. To ud af tre har alligevel en kilde i Shopify (første og sidste besøg).
        if (R2() < 0.67) {
          const f = pick2({ meta: 30, google: 22, org: 22, price: 8, aff: 8, mail: 5, direct: 5 });
          const l = R2() < 0.6 ? f : pick2({ google: 30, mail: 25, direct: 30, org: 15 });
          const fAt = at.getTime() - (R2() < 0.6 ? 0.2 : 1 + R2() * 6) * 86_400_000;
          orders.at(-1)!.shopify_journey = {
            ready: true,
            first: { at: new Date(fAt).toISOString(), ...SHOPIFY_VISIT[f] },
            last: { at: new Date(at.getTime() - 900_000).toISOString(), ...SHOPIFY_VISIT[l] },
          };
        }
        continue; // intet besøg at koble til
      }
      let r = R() * 100, len = 1;
      for (const [l, p] of LEN) { r -= p; if (r <= 0) { len = l; break; } }
      const chain = [first];
      while (chain.length < len) { let c = pick(NEXT); if (c === chain.at(-1)) c = pick(NEXT); chain.push(c); }
      const vid = hex(32);
      let back = R() < 0.7 ? 0 : -Math.log(R()) * 0.8;
      // Tid fra sidste besøg til køb: typisk 5-25 min (egen talrække, så resten af demoen er uændret).
      let session = Math.min(90, 2 + -Math.log(R3()) * 14) * 60_000;
      // Rabatkodeside sidst i rejsen: klikket kommer typisk lige før checkout (1-3 min).
      const coupon = chain.at(-1) === "aff" && chain.length > 1 && R4() < 0.7;
      if (coupon && R4() < 0.8) session = (1 + R4() * 1.9) * 60_000;
      const times: number[] = [];
      for (let t = chain.length - 1; t >= 0; t--) { times.unshift(at.getTime() - back * 86_400_000 - (t === chain.length - 1 ? session : 0)); back += -Math.log(R()) * 2.2 + (R() < 0.5 ? 0 : 1); }
      chain.forEach((c, j) => {
        const l = LANDING[c]();
        touches.push({
          visitor_id: vid, session_id: hex(32), occurred_at: new Date(Math.min(times[j], at.getTime() - 45_000)).toISOString(),
          landing_path: R() < 0.5 ? "/" : "/products/kaffe-" + Math.floor(R() * 30),
          utm_source: l.utm_source ?? null, utm_medium: l.utm_medium ?? null, utm_campaign: l.utm_campaign ?? null,
          click_id_types: l.click_id_types ?? [], aff_params: l.aff_params ?? {}, referrer_host: l.referrer_host ?? null,
        });
      });
      // Demo-provision: Partner-ads kræver provision, når de var med i rejsen. Adtraction (kuponsite) kræver også
      // nogle gange samme ordre. Afslutter et affiliate-klik rejsen, er der ofte brugt en rabatkode.
      if (chain.includes("aff") || R4() < 0.03) {
        const age = (Date.now() - at.getTime()) / 86_400_000;
        const st = () => (age > 40 ? (R4() < 0.9 ? "godkendt" : "afvist") : "afventer");
        if (chain.includes("aff")) claims.push({ network: "partnerads", ref: id, commission: Math.round(value * 0.08), status: st(), at: at.toISOString(), partner: ["Kuponjagt.dk", "Madbloggen", "Tilbudsavisen", "Kaffe-nørden"][Math.floor(R4() * 4)] });
        if (chain.includes("aff") ? R4() < 0.25 : true) claims.push({ network: "adtraction", ref: id, commission: Math.round(value * 0.07), status: st(), at: at.toISOString(), partner: "Rabatkoder.nu" });
        if (coupon) orders.at(-1)!.discount_codes = ["KAFFE15"];
        if (R4() < 0.04) orders.at(-1)!.cancelled_at = new Date(at.getTime() + 2 * 86_400_000).toISOString();
      }
      const both = R() < 0.9;
      links.push({ shop_id: SHOP, order_id: id, visitor_id: vid, method: R() < 0.5 || both ? "pixel" : "cart_attribute" });
      if (both) links.push({ shop_id: SHOP, order_id: id, visitor_id: vid, method: "cart_attribute" });
    }
  }

  // Ordrenumre i tidsrækkefølge, som i en rigtig shop.
  orders.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  orders.forEach((o, i) => { o.order_name = "#" + (17_240 + i); });
  await insertJson(db, "ks.orders",
    "shop_id, order_id, order_name, created_at, source_name, currency, taxes_included, gross_ex_vat, discounts_ex_vat, shipping_ex_vat, total_incl_vat, shopify_journey, discount_codes, cancelled_at",
    "shop_id text, order_id text, order_name text, created_at timestamptz, source_name text, currency text, taxes_included boolean, gross_ex_vat numeric, discounts_ex_vat numeric, shipping_ex_vat numeric, total_incl_vat numeric, shopify_journey jsonb, discount_codes text[], cancelled_at timestamptz",
    orders.map((o) => ({ discount_codes: [], cancelled_at: null, ...o })));
  // Demo-uploads fra to netværk + et par ordre-id'er, som shoppen ikke kender.
  for (const network of ["partnerads", "adtraction"]) {
    const rows = claims.filter((c) => c.network === network);
    if (network === "adtraction") for (let k = 0; k < 6; k++) rows.push({ network, ref: "AT-" + (5000 + k), commission: 35 + k * 4, status: "afventer", at: new Date(Date.now() - k * 5 * 86_400_000).toISOString(), partner: "Rabatkoder.nu" });
    const [u] = await db.query<{ id: string }>(
      "insert into ks.commission_uploads (shop_id, network, filename, rows, matched) values ($1, $2, $3, $4, 0) returning id",
      [SHOP, network, network + "-eksport.csv", rows.length],
    );
    await insertJson(db, "ks.commissions",
      "shop_id, network, order_ref, order_id, claimed_at, commission, status, partner, upload_id",
      "shop_id text, network text, order_ref text, order_id text, claimed_at timestamptz, commission numeric, status text, partner text, upload_id bigint",
      rows.map((c) => ({ shop_id: SHOP, network, order_ref: c.ref, order_id: c.ref.startsWith("AT-") ? null : c.ref, claimed_at: c.at, commission: c.commission, status: c.status, partner: c.partner, upload_id: Number(u.id) })));
    await db.query("update ks.commission_uploads set matched = (select count(*) from ks.commissions where upload_id = $1 and order_id is not null) where id = $1", [Number(u.id)]);
  }
  await insertJson(db, "ks.touchpoints",
    "shop_id, visitor_id, session_id, occurred_at, landing_host, landing_path, utm_source, utm_medium, utm_campaign, click_id_types, aff_params, referrer_host, new_session, consent",
    "shop_id text, visitor_id text, session_id text, occurred_at timestamptz, landing_host text, landing_path text, utm_source text, utm_medium text, utm_campaign text, click_id_types text[], aff_params jsonb, referrer_host text, new_session boolean, consent jsonb",
    touches.map((t) => ({ ...t, shop_id: SHOP, landing_host: "ristet.example", new_session: true, consent: { analytics: true, marketing: true } })));
  await insertJson(db, "ks.order_links", "shop_id, order_id, visitor_id, method",
    "shop_id text, order_id text, visitor_id text, method text", links);

  // Demo-afstemning: shoppens tal = Klikspors tal (det er en fiktiv shop).
  const shop = await currentShop(db, SHOP);
  await reconcile(db, shop, null, 35);
  const daily = await ourDaily(db, shop, "2000-01-01", "2100-01-01");
  for (const [day, t] of daily) {
    await db.query("update ks.recon_daily set shop_orders = $3, shop_net_ex_vat = $4, note = 'demo' where shop_id = $1 and day = $2", [SHOP, day, t.orders, t.net]);
  }
  console.log(`✓ Demo-shop: ${orders.length} ordrer, ${touches.length} kilder, ${links.length} koblinger over ${DAYS} dage`);
} finally {
  await db.end();
}
