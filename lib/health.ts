import type { Db } from "./db";
import type { Shop } from "./collect";
import { RECON_TOLERANCE } from "./recon";

/**
 * Sundhedstjek pr. shop. Kører hver nat efter sync og live på /admin, så et stoppet cron-job også opdages.
 * Kun databaseforespørgsler; intet kald til Shopify.
 */
export interface Issue {
  level: "fejl" | "advarsel";
  code: string;
  text: string;
}

interface HealthRow {
  created_at: Date | string;
  last_ok_sync: Date | string | null;
  last_nightly: { ok: boolean | null; message: string | null; started_at: string } | string | null;
  last_recon: { ok: boolean | null; message: string | null; started_at: string } | string | null;
  first_touch: Date | string | null;
  last_touch: Date | string | null;
  touches_14d: string | number;
  bad_days: string[] | string | null;
  px_orders: string | number;
  px_linked: string | number;
}

const H = 3_600_000;
const asDate = (v: Date | string | null) => (v ? new Date(v) : null);
const asJson = <T,>(v: T | string | null): T | null => (typeof v === "string" ? JSON.parse(v) : v);
const fmtH = (ms: number) => (ms < 48 * H ? `${Math.round(ms / H)} timer` : `${Math.round(ms / (24 * H))} dage`);

export async function checkShop(db: Db, shop: Shop & { created_at?: Date | string }, now = new Date()): Promise<Issue[]> {
  if (shop.is_demo) return [];
  const [r] = await db.query<HealthRow>(
    `select s.created_at,
       (select max(finished_at) from ks.sync_runs where shop_id = s.id and kind in ('nightly', 'onboarding') and ok) as last_ok_sync,
       (select row_to_json(x) from (select ok, message, started_at from ks.sync_runs
          where shop_id = s.id and kind = 'nightly' order by id desc limit 1) x) as last_nightly,
       (select row_to_json(x) from (select ok, message, started_at from ks.sync_runs
          where shop_id = s.id and kind = 'recon' order by id desc limit 1) x) as last_recon,
       (select min(occurred_at) from ks.touchpoints where shop_id = s.id and not is_test) as first_touch,
       (select max(occurred_at) from ks.touchpoints where shop_id = s.id and not is_test) as last_touch,
       (select count(*) from ks.touchpoints where shop_id = s.id and not is_test and occurred_at > $2::timestamptz - interval '14 days') as touches_14d,
       (select json_agg(to_char(day, 'YYYY-MM-DD') order by day) from ks.recon_daily d
          where d.shop_id = s.id and d.day >= ($2::timestamptz - interval '8 days')::date and d.shop_orders is not null
            and (d.shop_orders <> d.ks_orders or abs(d.shop_net_ex_vat - d.ks_net_ex_vat) > $3)) as bad_days,
       px.n as px_orders, px.linked as px_linked
     from ks.shops s
     left join lateral (
       select count(*) as n,
              count(*) filter (where exists (select 1 from ks.order_links l where l.shop_id = o.shop_id and l.order_id = o.order_id)) as linked
       from ks.orders o
       where o.shop_id = s.id and not o.is_test and o.cancelled_at is null and not o.giftcard_only
         and o.source_name = any(s.order_sources)
         and o.created_at > $2::timestamptz - interval '14 days'
         and o.created_at > (select min(occurred_at) from ks.touchpoints t where t.shop_id = s.id and not t.is_test) + interval '1 hour'
     ) px on true
     where s.id = $1`,
    [shop.id, now.toISOString(), RECON_TOLERANCE],
  );
  if (!r) return [];
  const out: Issue[] = [];
  const t = now.getTime();

  // 1. Ordresync. Over 36 timer betyder, at natkørslen er gået i stå (eller aldrig har kørt).
  const lastOk = asDate(r.last_ok_sync);
  const nightly = asJson(r.last_nightly);
  const age = t - new Date(r.created_at).getTime();
  if (nightly && nightly.ok === false) {
    out.push({ level: "fejl", code: "sync_fejl", text: `Seneste natlige sync fejlede: ${(nightly.message ?? "ukendt fejl").slice(0, 160)}` });
  } else if (lastOk ? t - lastOk.getTime() > 36 * H : age > 36 * H) {
    out.push({
      level: "fejl",
      code: "sync_gammel",
      text: lastOk ? `Ingen gennemført sync i ${fmtH(t - lastOk.getTime())}. Kører den natlige kørsel?` : "Ordrer er aldrig blevet synkroniseret.",
    });
  }

  // 2. Afstemning mod Shopifys salgsrapport, seneste 8 dage.
  const bad = asJson<string[]>(r.bad_days) ?? [];
  if (bad.length) {
    out.push({ level: "fejl", code: "afstemning", text: `Afviger fra Shopifys salgsrapport på ${bad.length} dag${bad.length > 1 ? "e" : ""} (${bad.join(", ")}).` });
  }
  const recon = asJson(r.last_recon);
  if (recon && recon.ok === false) {
    out.push({ level: "advarsel", code: "afstemning_fejl", text: `Afstemningen kunne ikke køre: ${(recon.message ?? "").slice(0, 160)}` });
  }

  // 3. Pixelen. Tærsklen følger trafikken, så en lille shop ikke giver falsk alarm om natten.
  const first = asDate(r.first_touch);
  const last = asDate(r.last_touch);
  if (!first) {
    if (age > 24 * H) out.push({ level: "advarsel", code: "pixel_mangler", text: "Pixelen har aldrig sendt et besøg. Er den installeret og forbundet?" });
  } else if (last) {
    const days = Math.max(1, Math.min(14, (t - first.getTime()) / (24 * H)));
    const perDay = Number(r.touches_14d) / days;
    const limit = perDay >= 10 ? 24 * H : perDay >= 2 ? 48 * H : 96 * H;
    const silent = t - last.getTime();
    if (silent > limit) {
      out.push({ level: "fejl", code: "pixel_stille", text: `Ingen besøg fra pixelen i ${fmtH(silent)} (normalt ca. ${Math.round(perDay)} pr. dag). Er pixelen afbrudt, eller er temaet ændret?` });
    }
  }

  // 4. Kobling af ordrer til besøg (pixel og cart attribute), kun ordrer efter pixel-start.
  const n = Number(r.px_orders);
  const linked = Number(r.px_linked);
  if (n >= 5 && linked === 0) {
    out.push({ level: "fejl", code: "kobling_nul", text: `Ingen af de seneste ${n} ordrer er koblet til et besøg. Tjek theme-snippet og pixelens checkout-hændelse.` });
  } else if (n >= 20 && linked / n < 0.25) {
    out.push({ level: "advarsel", code: "kobling_lav", text: `Kun ${Math.round((linked / n) * 100)} % af de seneste ${n} ordrer er koblet. Normalt er det over halvdelen.` });
  }
  return out;
}

export const signatureOf = (issues: Issue[]) => issues.map((i) => i.code).sort().join(",");

/** Gemmer resultatet og returnerer, om billedet har ændret sig siden sidst (så der skal sendes besked). */
export async function saveHealth(db: Db, shopId: string, issues: Issue[]): Promise<{ changed: boolean; before: string }> {
  const sig = signatureOf(issues);
  const [prev] = await db.query<{ signature: string }>("select signature from ks.shop_health where shop_id = $1", [shopId]);
  await db.query(
    `insert into ks.shop_health (shop_id, checked_at, issues, signature) values ($1, now(), $2::text::jsonb, $3)
     on conflict (shop_id) do update set checked_at = now(), issues = excluded.issues, signature = excluded.signature`,
    [shopId, JSON.stringify(issues), sig],
  );
  const before = prev?.signature ?? "";
  return { changed: before !== sig, before };
}
