import "../dashboard.css";
import "../admin/admin.css";
import { db } from "@/lib/db";
import { checkShop } from "@/lib/health";
import { otherSourceOrders } from "@/lib/dashboard";
import { otherSourcesText } from "@/lib/format";
import { logoutAction } from "../login/actions";
import { pickShop } from "@/lib/shopctx";
import { requireAdmin } from "@/lib/session";
import { orderReports, channelTotals } from "@/lib/report";
import { MODELS, MODEL_IDS } from "@/lib/attribution";
import { classify, CHANNELS, RULES_VERSION } from "@/lib/channels";
import { RECON_TOLERANCE } from "@/lib/recon";

export const dynamic = "force-dynamic";
export const metadata = { title: "Klikspor · Teknisk status" };

const nf0 = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat("da-DK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kr = (v: number) => nf2.format(v) + " kr.";
const pct = (a: number, b: number) => (b ? nf0.format((a / b) * 100) + " %" : "–");

export default async function Status({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const me = await requireAdmin("/status");
  const includeTest = sp.test === "1";
  const days = Math.min(365, Math.max(1, Number(sp.dage ?? 30) || 30));
  const d = db();
  const { shop } = await pickShop(d, sp.shop);
  if (!shop) return <div className="dash"><main className="wrap"><h1>Ingen shops</h1></main></div>;
  const tz = shop.timezone;
  const dt = new Intl.DateTimeFormat("da-DK", { timeZone: tz, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const to = new Date(Date.now() + 60_000);
  const from = new Date(to.getTime() - days * 86_400_000);

  const [reports, recon, touches, runs, touchCount, health, other] = await Promise.all([
    orderReports(d, shop, from, to, { includeTest }),
    d.query<{ day: string; ks_orders: number; ks_net_ex_vat: string; shop_orders: number | null; shop_net_ex_vat: string | null; note: string | null; checked_at: Date }>(
      `select to_char(day, 'YYYY-MM-DD') as day, ks_orders, ks_net_ex_vat, shop_orders, shop_net_ex_vat, note, checked_at
       from ks.recon_daily where shop_id = $1 and day >= current_date - 35 order by day desc`,
      [shop.id],
    ),
    d.query<{ occurred_at: Date; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null; click_id_types: string[]; aff_params: Record<string, string> | string; referrer_host: string | null; landing_path: string | null; new_session: boolean; is_test: boolean }>(
      `select occurred_at, utm_source, utm_medium, utm_campaign, click_id_types, aff_params, referrer_host, landing_path, new_session, is_test
       from ks.touchpoints where shop_id = $1 and ($2 or not is_test) order by occurred_at desc limit 25`,
      [shop.id, includeTest],
    ),
    d.query<{ kind: string; started_at: Date; ok: boolean | null; orders: number | null; message: string | null }>(
      `select kind, started_at, ok, orders, message from ks.sync_runs where shop_id = $1 order by id desc limit 12`,
      [shop.id],
    ),
    d.query<{ n: string; sessions: string; visitors: string }>(
      `select count(*) as n, count(distinct session_id) as sessions, count(distinct visitor_id) as visitors
       from ks.touchpoints where shop_id = $1 and occurred_at >= $2 and ($3 or not is_test)`,
      [shop.id, from.toISOString(), includeTest],
    ),
    checkShop(d, shop).catch(() => []),
    otherSourceOrders(d, shop, from, to, includeTest),
  ]);

  const total = reports.reduce((s, r) => s + r.net_ex_vat, 0);
  const linked = reports.filter((r) => r.linked).length;
  const withShopify = reports.filter((r) => !r.linked && r.shopify.length > 0).length;
  const viaCustomer = reports.filter((r) => r.link_methods.includes("customer")).length;
  const viaClient = reports.filter((r) => r.link_methods.includes("client")).length;
  const viaShopifyFirst = reports.filter((r) => r.linked && r.journey.some((t) => t.via === "shopify")).length;
  // Krydstjek: vores sidste ikke-direkte kilde (kun egne besøg) mod Shopifys, for koblede ordrer hvor begge kender en.
  const lnd = (ts: { channel: { id: string }; via?: string }[]) => [...ts].reverse().find((t) => t.channel.id !== "direct")?.channel.id ?? "direct";
  const cross = reports
    .filter((r) => r.linked && r.shopify.length && r.journey.some((t) => t.via !== "shopify"))
    .map((r) => ({ r, ours: lnd(r.journey.filter((t) => t.via !== "shopify")), theirs: lnd(r.shopify) }));
  const agree = cross.filter((x) => x.ours === x.theirs).length;
  const viaPixel = reports.filter((r) => r.link_methods.includes("pixel")).length;
  const viaCart = reports.filter((r) => r.link_methods.includes("cart_attribute")).length;
  const reconChecked = recon.filter((r) => r.shop_orders !== null);
  const reconBad = reconChecked.filter((r) => r.shop_orders !== r.ks_orders || Math.abs(Number(r.shop_net_ex_vat) - Number(r.ks_net_ex_vat)) > RECON_TOLERANCE);
  const reconNote = recon.find((r) => r.note)?.note;
  const lastNightly = runs.find((r) => r.kind === "nightly");
  const totals = Object.fromEntries(MODEL_IDS.map((m) => [m, channelTotals(reports, m)]));
  const channelIds = [...new Set(MODEL_IDS.flatMap((m) => totals[m].map((t) => t.channel.id)))];
  const q = (o: Record<string, string>) => "?" + new URLSearchParams({ shop: shop.id, dage: String(days), ...(includeTest ? { test: "1" } : {}), ...o }).toString();

  return (
    <div className="dash">
      <header className="top">
        <div className="wrap">
          <a className="brand" href="/">Klikspor</a>
          <nav className="main" aria-label="Hovedmenu">
            <a href={"/?" + new URLSearchParams({ shop: shop.id })}>Dashboard</a>
            <a href={"/provision?" + new URLSearchParams({ shop: shop.id })}>Provision</a>
            <a href="/admin">Shops</a>
            <a href="/status" aria-current="page">Teknisk status</a>
          </nav>
          <form action={logoutAction} className="userbox">
            <span className="small muted">{me.name ?? me.email}</span>
            <button type="submit" className="linkbtn">Log ud</button>
          </form>
        </div>
      </header>
    <main className="wrap status">
      <div className="head-l">
        <span className="eyebrow">Trin 1 · indsamling og afstemning · regler {RULES_VERSION}</span>
        <h1>{shop.name}: status</h1>
        <p className="sub">
          Sidste {days} dage · {includeTest ? <>med testdata (<a href={q({ test: "0" })}>skjul</a>)</> : <>uden testdata (<a href={q({ test: "1" })}>vis</a>)</>} ·{" "}
          {[7, 30, 90].map((n) => <a key={n} href={q({ dage: String(n) })} style={{ marginRight: 8 }} aria-current={n === days ? "true" : undefined}>{n} dage</a>)}
        </p>
      </div>

      {health.length > 0 ? (
        <ul className="issues">
          {health.map((h) => <li key={h.code} className={h.level === "fejl" ? "bad" : "warn"}><b>{h.level === "fejl" ? "Fejl" : "Advarsel"}:</b> {h.text}</li>)}
        </ul>
      ) : (
        <p className="msg ok"><b>Alt kører.</b> Sync, afstemning, pixel og kobling er tjekket.</p>
      )}

      <section className="kpis">
        <div className="card kpi">
          <div className="lab">Onlineordrer</div>
          <div className="val">{nf0.format(reports.length)}</div>
          <div className="note">Nettosalg {kr(total)} ekskl. moms og fragt</div>
        </div>
        <div className="card kpi">
          <div className="lab">Fuldt spor</div>
          <div className="val">{pct(linked, reports.length)}</div>
          <div className="note">
            {linked} af {reports.length} · pixel {viaPixel} · kurv {viaCart}
            {viaCustomer ? ` · samme kunde ${viaCustomer}` : ""}{viaClient ? ` · samme browser ${viaClient}` : ""}
            {viaShopifyFirst ? ` · første besøg fra ordredata ${viaShopifyFirst}` : ""}
            {withShopify ? ` · delvist spor på ${withShopify} mere` : ""}
          </div>
        </div>
        <div className="card kpi">
          <div className="lab">Besøg med samtykke</div>
          <div className="val">{nf0.format(Number(touchCount[0]?.sessions ?? 0))}</div>
          <div className="note">{touchCount[0]?.visitors ?? 0} besøgende · {touchCount[0]?.n ?? 0} {Number(touchCount[0]?.n) === 1 ? "kilde" : "kilder"} registreret</div>
        </div>
        <div className="card kpi">
          <div className="lab">Afstemning mod Shopify</div>
          <div className="val">
            {reconChecked.length ? (reconBad.length ? <span className="pill bad">{reconBad.length} dage afviger</span> : <span className="pill ok">Passer</span>) : <span className="pill warn">Ikke kørt</span>}
          </div>
          <div className="note">
            {lastNightly ? <>Sidste sync {dt.format(new Date(lastNightly.started_at))} {lastNightly.ok ? "" : "· FEJLEDE"}</> : "Ingen natlig sync endnu"}
          </div>
        </div>
      </section>

      <section className="card">
        <h2>Krydstjek mod Shopify</h2>
        <p className="sub" style={{ margin: 0 }}>
          {cross.length
            ? <>{agree} af {cross.length} ordrer ({pct(agree, cross.length)}) har samme sidste ikke-direkte kilde hos Klikspor og Shopify.
                Uenighed er normalt, når Klikspor ser flere besøg end Shopifys første og sidste, men mange uenigheder kan pege på en fejl i kanalreglerne.</>
            : <>Ingen koblede ordrer med Shopify-kilde i perioden endnu.</>}
          {other.length > 0 && <> · Ikke med (andre salgskanaler): {otherSourcesText(other)}.</>}
        </p>
        {cross.some((x) => x.ours !== x.theirs) && (
          <div className="tbox" style={{ marginTop: 12 }}>
            <table>
              <thead><tr><th>Ordre</th><th>Klikspor</th><th>Shopify</th></tr></thead>
              <tbody>
                {cross.filter((x) => x.ours !== x.theirs).slice(0, 10).map((x) => (
                  <tr key={x.r.order_id}>
                    <td><b>{x.r.order_name}</b></td>
                    <td>{CHANNELS[x.ours as keyof typeof CHANNELS]?.name ?? x.ours}</td>
                    <td>{CHANNELS[x.theirs as keyof typeof CHANNELS]?.name ?? x.theirs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h2>Kanaler pr. attributionsmodel</h2>
        <p className="sub" style={{ marginBottom: 12 }}>Kun fuldt spor (Klikspors egne koblinger), uden delvist spor. Nettosalg ekskl. moms. Hver kolonne summer til {kr(total)} og {reports.length} ordrer.</p>
        <div className="tbox">
          <table>
            <thead>
              <tr>
                <th>Kanal</th>
                {MODEL_IDS.map((m) => <th key={m} className="r" title={MODELS[m].desc}>{MODELS[m].name}</th>)}
              </tr>
            </thead>
            <tbody>
              {channelIds.map((id) => (
                <tr key={id}>
                  <td>{CHANNELS[id as keyof typeof CHANNELS]?.name ?? id}</td>
                  {MODEL_IDS.map((m) => {
                    const t = totals[m].find((x) => x.channel.id === id);
                    return <td key={m} className="r">{t ? <>{kr(t.net)} <span className="muted">({nf1.format(t.orders)})</span></> : <span className="muted">–</span>}</td>;
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td><b>I alt</b></td>
                {MODEL_IDS.map((m) => <td key={m} className="r"><b>{kr(totals[m].reduce((s, t) => s + t.net, 0))}</b></td>)}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Ordrer</h2>
        <p className="sub" style={{ marginBottom: 12 }}>Hver ordre med rejsen inden for {shop.lookback_days} dage før købet. * = første besøg hentet fra Shopifys ordredata. "Delvist spor" er første og sidste besøg fra Shopifys ordredata (customerJourneySummary) oversat med samme kanalregler (betaling og MitID springes over); det bruges kun i dashboardet for ordrer uden kobling.</p>
        <div className="tbox">
          <table>
            <thead>
              <tr><th>Ordre</th><th>Tid</th><th className="r">Netto ekskl. moms</th><th>Kobling</th><th>Rejse</th><th className="r">Dage</th><th>Sidste klik</th><th>Første klik</th><th>Delvist spor</th></tr>
            </thead>
            <tbody>
              {reports.slice(0, 50).map((r) => {
                const sj = r.shopify_journey as { first?: { source?: string; source_type?: string } | null; last?: { source?: string; source_type?: string } | null } | null;
                const s = (v?: { source?: string; source_type?: string } | null) => (v ? [v.source, v.source_type].filter(Boolean).join(" / ") : "–");
                const raw = sj ? `Shopify rå: ${s(sj.first)} → ${s(sj.last)}` : "Ingen kilde fra Shopify";
                const bud = r.shopify.map((t) => t.channel.name).join(" → ");
                return (
                  <tr key={r.order_id}>
                    <td><b>{r.order_name}</b> {r.is_test && <span className="pill warn">test</span>}</td>
                    <td className="muted">{dt.format(r.created_at)}</td>
                    <td className="r">{kr(r.net_ex_vat)}</td>
                    <td>{r.linked ? <span className="pill ok">{r.link_methods.map((m) => ({ pixel: "pixel", cart_attribute: "kurv", customer: "kunde", client: "browser" })[m] ?? m).join(" + ")}</span> : <span className="pill bad">ingen</span>}</td>
                    <td>{r.linked ? [...r.journey.map((t) => t.channel.name + (t.via === "shopify" ? "*" : "")), "Køb"].join(" → ") : <span className="muted">Intet spor</span>}</td>
                    <td className="r muted">{r.days ?? "–"}</td>
                    <td>{r.credits.last.map((c) => c.channel.name).join(", ")}</td>
                    <td>{r.credits.first.map((c) => c.channel.name).join(", ")}</td>
                    <td className="muted" title={raw}>{bud || "–"}</td>
                  </tr>
                );
              })}
              {!reports.length && <tr><td colSpan={9} className="muted">Ingen onlineordrer i perioden.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Afstemning pr. dag</h2>
        <p className="sub" style={{ marginBottom: 12 }}>
          Klikspor mod Shopifys salgsrapport for onlinebutikken: ordrer og nettosalg, returneringer på refusionsdagen og testordrer, som Shopify selv tæller dem.
          {shop.derive_vat && <> <span className="pill warn">Shopify beregner ingen moms</span> Beløbene her er derfor på Shopifys grundlag (inkl. moms). Resten af siden er ekskl. moms, udregnet med {nf0.format(Number(shop.vat_rate) * 100)} %.</>}
          {reconNote && <> <span className="pill warn">Shopify-tal kunne ikke hentes</span> <span className="muted">{reconNote}</span></>}
        </p>
        <div className="tbox">
          <table>
            <thead><tr><th>Dag</th><th className="r">Klikspor ordrer</th><th className="r">Shopify ordrer</th><th className="r">Klikspor netto</th><th className="r">Shopify netto</th><th></th></tr></thead>
            <tbody>
              {recon.filter((r) => r.ks_orders || Number(r.ks_net_ex_vat) || r.shop_orders || Number(r.shop_net_ex_vat ?? 0)).map((r) => {
                const checked = r.shop_orders !== null;
                const ok = checked && r.shop_orders === r.ks_orders && Math.abs(Number(r.shop_net_ex_vat) - Number(r.ks_net_ex_vat)) <= RECON_TOLERANCE;
                return (
                  <tr key={r.day}>
                    <td>{r.day}</td>
                    <td className="r">{r.ks_orders}</td>
                    <td className="r">{r.shop_orders ?? "–"}</td>
                    <td className="r">{kr(Number(r.ks_net_ex_vat))}</td>
                    <td className="r">{r.shop_net_ex_vat === null ? "–" : kr(Number(r.shop_net_ex_vat))}</td>
                    <td>{checked ? <span className={"pill " + (ok ? "ok" : "bad")}>{ok ? "passer" : "afviger"}</span> : <span className="pill">ikke tjekket</span>}</td>
                  </tr>
                );
              })}
              {!recon.length && <tr><td colSpan={6} className="muted">Ingen afstemning endnu. Den kører hver nat, eller med <code>npm run sync</code>.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Seneste kilder</h2>
        <p className="sub" style={{ marginBottom: 12 }}>De sidste 25 registrerede kilder (kun besøg med samtykke).</p>
        <div className="tbox">
          <table>
            <thead><tr><th>Tid</th><th>Kanal</th><th>UTM</th><th>Klik-id / affiliate</th><th>Henvisning</th><th>Landing</th><th></th></tr></thead>
            <tbody>
              {touches.map((t, i) => {
                const aff: Record<string, string> = typeof t.aff_params === "string" ? JSON.parse(t.aff_params) : (t.aff_params ?? {});
                const ch = classify({ ...t, aff_params: aff }, shop.own_hosts) ?? CHANNELS.direct;
                return (
                  <tr key={i}>
                    <td className="muted">{dt.format(new Date(t.occurred_at))}</td>
                    <td>{ch.name}</td>
                    <td className="muted">{[t.utm_source, t.utm_medium, t.utm_campaign].filter(Boolean).join(" / ") || "–"}</td>
                    <td className="muted">{[...t.click_id_types, ...Object.keys(aff)].join(", ") || "–"}</td>
                    <td className="muted">{t.referrer_host ?? "–"}</td>
                    <td className="muted">{t.landing_path ?? ""}</td>
                    <td>{t.new_session ? <span className="pill">ny session</span> : <span className="pill">ny kilde</span>} {t.is_test && <span className="pill warn">test</span>}</td>
                  </tr>
                );
              })}
              {!touches.length && <tr><td colSpan={7} className="muted">Ingen kilder endnu. Er pixelen installeret, og er der givet samtykke?</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Opsætning og kørsler</h2>
        <p className="sub">shop_key til pixelen: <code>{shop.shop_key}</code> · egne værter: {shop.own_hosts.join(", ")} · salgskanaler: {shop.order_sources.join(", ")}</p>
        <div className="tbox" style={{ marginTop: 12 }}>
          <table>
            <thead><tr><th>Kørsel</th><th>Start</th><th></th><th className="r">Ordrer</th><th>Besked</th></tr></thead>
            <tbody>
              {runs.map((r, i) => (
                <tr key={i}>
                  <td>{r.kind}</td>
                  <td className="muted">{dt.format(new Date(r.started_at))}</td>
                  <td>{r.ok === null ? <span className="pill">kører</span> : <span className={"pill " + (r.ok ? "ok" : "bad")}>{r.ok ? "ok" : "fejl"}</span>}</td>
                  <td className="r">{r.orders ?? "–"}</td>
                  <td className="muted" style={{ whiteSpace: "normal" }}>{r.message ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
    </div>
  );
}
