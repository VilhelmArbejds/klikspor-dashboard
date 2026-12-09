import "../dashboard.css";
import "../admin/admin.css";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { shopIdsFor } from "@/lib/auth";
import { pickShop } from "@/lib/shopctx";
import { overlapReport } from "@/lib/overlap";
import { networkName } from "@/lib/commissions";
import { CHANNELS } from "@/lib/channels";
import { logoutAction } from "../login/actions";
import { deleteUploadAction } from "./actions";
import UploadForm from "./upload-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Klikspor · Provision og overlap" };

const nf0 = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 0 });
const kr = (v: number) => nf0.format(Math.round(v)) + " kr.";
const ch = (id: string) => CHANNELS[id as keyof typeof CHANNELS]?.name ?? id;
const LIMIT = 12;
const STATUS: Record<string, string> = { godkendt: "godkendt", afventer: "afventer", afvist: "afvist", ukendt: "–" };

function More({ n, href }: { n: number; href: string }) {
  if (n <= LIMIT) return null;
  return <p className="small muted" style={{ marginTop: 8 }}>Viser {LIMIT} af {n}. <a href={href} download>Hent alle fund som CSV</a>.</p>;
}

export default async function ProvisionPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requireUser("/provision");
  const d = db();
  const { shop, shops } = await pickShop(d, sp.shop, await shopIdsFor(d, user));
  if (!shop) return <div className="dash"><main className="wrap"><h1>Ingen shops</h1></main></div>;
  const days = [30, 90, 365].includes(Number(sp.dage)) ? Number(sp.dage) : 90;
  const to = new Date(Date.now() + 60_000);
  const from = new Date(Date.now() - days * 86_400_000);
  const rep = await overlapReport(d, shop, from, to);
  const tz = shop.timezone;
  const dt = new Intl.DateTimeFormat("da-DK", { day: "numeric", month: "short", timeZone: tz });
  const dtt = new Intl.DateTimeFormat("da-DK", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: tz });
  const q = (p: Record<string, string>) => "?" + new URLSearchParams({ shop: shop.id, dage: String(days), ...p });
  const isAdmin = user.role === "admin";
  const flagged = rep.totals.overpaid + rep.totals.refunded + rep.totals.otherLast;
  const csvHref = "/api/export?" + new URLSearchParams({ shop: shop.id, dage: String(days), kind: "provision" });

  return (
    <div className="dash">
      <header className="top">
        <div className="wrap">
          <a className="brand" href={"/?" + new URLSearchParams({ shop: shop.id })}>Klikspor</a>
          <nav className="main" aria-label="Hovedmenu">
            <a href={"/?" + new URLSearchParams({ shop: shop.id })}>Dashboard</a>
            <a href={q({})} aria-current="page">Provision</a>
            {isAdmin && <a href="/admin">Shops</a>}
            {isAdmin && <a href={"/status?" + new URLSearchParams({ shop: shop.id })}>Teknisk status</a>}
          </nav>
          <form action={logoutAction} className="userbox">
            <span className="small muted">{user.name ?? user.email}</span>
            <button type="submit" className="linkbtn">Log ud</button>
          </form>
        </div>
      </header>

      <main className="wrap status">
        <div className="head-l">
          <span className="eyebrow">Affiliate · seneste {days} dage</span>
          <h1>Provision og overlap</h1>
          <p className="sub">
            {shop.name} · {[30, 90, 365].map((n) => <a key={n} href={q({ dage: String(n) })} style={{ marginRight: 8 }} aria-current={n === days ? "true" : undefined}>{n} dage</a>)}
            {shops.length > 1 && <> · {shops.filter((s) => s.id !== shop.id).map((s) => <a key={s.id} href={"?" + new URLSearchParams({ shop: s.id, dage: String(days) })} style={{ marginRight: 8 }}>{s.name}</a>)}</>}
          </p>
        </div>

        <section className="kpis">
          <div className="card kpi">
            <div className="lab">Provision i perioden</div>
            <div className="val num">{rep.hasUploads ? kr(rep.totals.commission) : "–"}</div>
            <div className="note">{rep.hasUploads ? `${rep.totals.claims} ordrer fra ${rep.byNetwork.length} netværk (uden afviste)` : "Upload en eksport fra jeres netværk nedenfor"}</div>
          </div>
          <div className="card kpi">
            <div className="lab">Betalt to gange</div>
            <div className="val num">{rep.hasUploads ? kr(rep.totals.overpaid) : "–"}</div>
            <div className="note">{rep.double.length} ordrer krævet af flere netværk</div>
          </div>
          <div className="card kpi">
            <div className="lab">Provision på returneringer</div>
            <div className="val num">{rep.hasUploads ? kr(rep.totals.refunded) : "–"}</div>
            <div className="note">{rep.refunded.length} annullerede eller returnerede ordrer</div>
          </div>
          <div className="card kpi">
            <div className="lab">Kunden kom via anden kanal</div>
            <div className="val num">{rep.hasUploads ? kr(rep.totals.otherLast) : "–"}</div>
            <div className="note">{rep.otherLast.length} ordrer, hvor Klikspor ser en anden sidste kilde</div>
          </div>
        </section>

        {rep.hasUploads && flagged > 0 && (
          <p className="msg bad" style={{ marginTop: 18 }}>
            <b>{kr(flagged)} i provision er værd at tjekke</b> i perioden. Afventende ordrer kan typisk stadig afvises hos netværket.
            Fundene er ikke bevis: netværkene har egne cookie-vinduer og regler, så brug dem som grundlag for en dialog.
          </p>
        )}

        <section className="card">
          <h2>Affiliate-klik lige før købet</h2>
          <p className="sub" style={{ marginTop: 0 }}>
            Ordrer, hvor rejsen startede via en anden kanal, og et affiliate-klik kom højst 30 minutter før købet. Det er typisk
            rabatkode- og kuponsider, der overtager et salg, som allerede var på vej. Kræver ikke upload.
          </p>
          {rep.lastMinute.length === 0 ? (
            <p className="muted small">Ingen i perioden.</p>
          ) : (
            <>
              <p className="small">
                {rep.lastMinuteByChannel.map((x) => `${ch(x.channel)}: ${x.orders} ordrer for ${kr(x.net)}${x.commission ? ` (provision ${kr(x.commission)})` : ""}`).join(" · ")}
              </p>
              <div className="tbox">
                <table>
                  <thead><tr><th>Ordre</th><th>Tid</th><th className="r">Beløb</th><th>Rejsen startede via</th><th>Affiliate</th><th className="r">Klik før køb</th><th>Rabatkode</th><th className="r">Provision</th></tr></thead>
                  <tbody>
                    {rep.lastMinute.slice(0, LIMIT).map((x) => (
                      <tr key={x.order.order_id}>
                        <td><b>{x.order.order_name}</b></td>
                        <td className="muted">{dtt.format(new Date(x.order.created_at))}</td>
                        <td className="r num">{kr(x.order.net)}</td>
                        <td>{ch(x.startedVia)}</td>
                        <td>{ch(x.channel)}</td>
                        <td className="r num">{x.minutesBefore} min</td>
                        <td>{x.codes.length ? x.codes.join(", ") : <span className="muted">–</span>}</td>
                        <td className="r num">{x.commission === null ? <span className="muted">–</span> : kr(x.commission)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <More n={rep.lastMinute.length} href={csvHref} />
            </>
          )}
        </section>

        {rep.hasUploads && (
          <>
            <section className="card">
              <h2>Betalt to gange</h2>
              <p className="sub" style={{ marginTop: 0 }}>Samme ordre krævet af flere netværk. Alt ud over den største provision er betalt for meget.</p>
              {rep.double.length === 0 ? <p className="muted small">Ingen i perioden.</p> : (<>
                <div className="tbox"><table>
                  <thead><tr><th>Ordre</th><th>Dato</th><th className="r">Beløb</th><th>Netværk</th><th className="r">Betalt for meget</th></tr></thead>
                  <tbody>{rep.double.slice(0, LIMIT).map((x) => (
                    <tr key={x.order.order_id}>
                      <td><b>{x.order.order_name}</b></td>
                      <td className="muted">{dt.format(new Date(x.order.created_at))}</td>
                      <td className="r num">{kr(x.order.net)}</td>
                      <td>{x.claims.map((c) => `${networkName(c.network)} ${kr(c.commission)} (${STATUS[c.status]})`).join(" · ")}</td>
                      <td className="r num"><b>{kr(x.overpaid)}</b></td>
                    </tr>
                  ))}</tbody>
                </table></div>
                <More n={rep.double.length} href={csvHref} />
              </>)}
            </section>

            <section className="card">
              <h2>Provision på annullerede eller returnerede ordrer</h2>
              <p className="sub" style={{ marginTop: 0 }}>Ordrer, hvor mindst 20 % er returneret. Beløbet er provisionen for den returnerede andel.</p>
              {rep.refunded.length === 0 ? <p className="muted small">Ingen i perioden.</p> : (<>
                <div className="tbox"><table>
                  <thead><tr><th>Ordre</th><th>Dato</th><th>Netværk</th><th>Status hos netværket</th><th className="r">Returneret</th><th className="r">Provision</th></tr></thead>
                  <tbody>{rep.refunded.slice(0, LIMIT).map((x) => (
                    <tr key={x.order.order_id + x.claim.network}>
                      <td><b>{x.order.order_name}</b> {x.cancelled && <span className="pill warn">annulleret</span>}</td>
                      <td className="muted">{dt.format(new Date(x.order.created_at))}</td>
                      <td>{networkName(x.claim.network)}{x.claim.partner ? <span className="muted"> · {x.claim.partner}</span> : null}</td>
                      <td>{STATUS[x.claim.status]}</td>
                      <td className="r num">{nf0.format(x.returnedShare * 100)} %</td>
                      <td className="r num"><b>{kr(x.lost)}</b></td>
                    </tr>
                  ))}</tbody>
                </table></div>
                <More n={rep.refunded.length} href={csvHref} />
              </>)}
            </section>

            <section className="card">
              <h2>Netværket tager æren, men kunden kom sidst via en anden kanal</h2>
              <p className="sub" style={{ marginTop: 0 }}>
                Klikspors sidste ikke-direkte kilde er en anden end netværket. "Ikke set" betyder, at netværket slet ikke optræder i rejsen,
                som Klikspor kender den.
              </p>
              {rep.otherLast.length === 0 ? <p className="muted small">Ingen i perioden.</p> : (<>
                <div className="tbox"><table>
                  <thead><tr><th>Ordre</th><th>Dato</th><th>Netværk</th><th>Sidste kilde ifølge Klikspor</th><th>Netværket i rejsen</th><th className="r">Provision</th></tr></thead>
                  <tbody>{rep.otherLast.slice(0, LIMIT).map((x) => (
                    <tr key={x.order.order_id + x.claim.network}>
                      <td><b>{x.order.order_name}</b> {x.via === "delvist" && <span className="pill sh">delvist spor</span>}</td>
                      <td className="muted">{dt.format(new Date(x.order.created_at))}</td>
                      <td>{networkName(x.claim.network)}{x.claim.partner ? <span className="muted"> · {x.claim.partner}</span> : null}</td>
                      <td>{ch(x.last)}</td>
                      <td>{x.inJourney ? "med, men ikke sidst" : "ikke set"}</td>
                      <td className="r num">{kr(x.claim.commission)}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
                <More n={rep.otherLast.length} href={csvHref} />
              </>)}
            </section>

            {rep.unmatched.length > 0 && (
              <section className="card">
                <h2>Ordre-id'er, som Shopify ikke kender</h2>
                <p className="sub" style={{ marginTop: 0 }}>
                  Kan være en anden ordrenummerering, testordrer eller ordrer uden for perioden. Kobles automatisk, hvis ordren dukker op.
                </p>
                <div className="tbox"><table>
                  <thead><tr><th>Netværk</th><th>Ordre-id</th><th>Dato</th><th>Status</th><th className="r">Provision</th></tr></thead>
                  <tbody>{rep.unmatched.slice(0, LIMIT).map((x) => (
                    <tr key={x.network + x.order_ref}>
                      <td>{networkName(x.network)}</td><td>{x.order_ref}</td>
                      <td className="muted">{x.claimed_at ? dt.format(new Date(x.claimed_at)) : "–"}</td>
                      <td>{STATUS[x.status]}</td><td className="r num">{kr(x.commission)}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              </section>
            )}

            <section className="card">
              <h2>Pr. netværk</h2>
              <div className="tbox"><table>
                <thead><tr><th>Netværk</th><th className="r">Ordrer</th><th className="r">Godkendt</th><th className="r">Afventer</th><th className="r">Afvist</th><th className="r">Ukendte ordre-id</th><th className="r">Provision</th></tr></thead>
                <tbody>{rep.byNetwork.map((n) => (
                  <tr key={n.network}>
                    <td>{networkName(n.network)}</td><td className="r num">{n.claims}</td><td className="r num">{n.godkendt}</td>
                    <td className="r num">{n.afventer}</td><td className="r num">{n.afvist}</td><td className="r num">{n.unmatched}</td>
                    <td className="r num">{kr(n.commission)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </section>
          </>
        )}

        <section className="card">
          <h2>Upload provision fra et netværk</h2>
          <p className="sub" style={{ marginTop: 0 }}>
            Eksportér salg eller transaktioner som CSV i netværkets egen platform (fx Partner-ads, Adtraction eller Awin) og upload filen her.
            Klikspor matcher på ordre-id. En ny fil fra samme netværk opdaterer de ordrer, den indeholder.
          </p>
          <UploadForm shopId={shop.id} />
          {rep.uploads.length > 0 && (
            <div className="tbox" style={{ marginTop: 16 }}>
              <table>
                <thead><tr><th>Uploadet</th><th>Netværk</th><th>Fil</th><th className="r">Ordrer</th><th className="r">Fundet i Shopify</th><th /></tr></thead>
                <tbody>{rep.uploads.map((u) => (
                  <tr key={u.id}>
                    <td className="muted">{dtt.format(new Date(u.uploaded_at))}</td>
                    <td>{networkName(u.network)}</td>
                    <td>{u.filename}</td>
                    <td className="r num">{u.rows}</td>
                    <td className="r num">{u.matched}</td>
                    <td className="r">
                      <form action={deleteUploadAction}>
                        <input type="hidden" name="shopId" value={shop.id} />
                        <input type="hidden" name="uploadId" value={u.id} />
                        <button type="submit" className="linkbtn small">Slet</button>
                      </form>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
