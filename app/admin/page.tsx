import "../dashboard.css";
import "./admin.css";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/appurl";
import { hasSecretKey } from "@/lib/secrets";
import { pixelCode, THEME_RENDER_TAG, THEME_SNIPPET } from "@/lib/pixel";
import { normalizeShopDomain } from "@/lib/shopify";
import AddShopForm from "./add-shop-form";
import CopyBox from "./copy-box";
import { syncShopAction, toggleUserAction } from "./actions";
import { InviteForm, ResetLink } from "./users";
import { requireAdmin } from "@/lib/session";
import { logoutAction } from "../login/actions";
import { checkShop, type Issue } from "@/lib/health";
import { alertConfigured } from "@/lib/alert";
import { listShareLinks } from "@/lib/share";
import ShareForm from "./share-form";
import { revokeShareAction } from "./actions";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const metadata = { title: "Klikspor · Shops" };

interface Row {
  id: string; name: string; domain: string; platform_domain: string | null; shop_key: string; is_demo: boolean; derive_vat: boolean;
  orders30: string; linked30: string; last_touch: Date | null; last_sync: Date | null; last_sync_ok: boolean | null; last_sync_msg: string | null;
  recon_bad: string; recon_checked: string; has_db_creds: boolean; webhooks_at: Date | null; scopes: string[] | null;
}

interface UserRow {
  id: string; email: string; name: string | null; role: string; disabled: boolean; has_password: boolean;
  last_login_at: Date | null; shops: string[] | null;
}

export default async function Admin() {
  const me = await requireAdmin("/admin");
  const users = await db().query<UserRow>(`
    select u.id, u.email, u.name, u.role, u.disabled, u.password_hash is not null as has_password, u.last_login_at,
           (select array_agg(s.name order by s.name) from ks.user_shops us join ks.shops s on s.id = us.shop_id where us.user_id = u.id) as shops
    from ks.users u order by u.role, u.email`);
  const rows = await db().query<Row>(`
    select s.id, s.name, s.domain, s.platform_domain, s.shop_key, s.is_demo, s.derive_vat,
      (select count(*) from ks.orders o where o.shop_id = s.id and o.created_at > now() - interval '30 days'
         and not o.is_test and o.cancelled_at is null and not o.giftcard_only and o.source_name = any(s.order_sources)) as orders30,
      (select count(*) from ks.orders o where o.shop_id = s.id and o.created_at > now() - interval '30 days'
         and not o.is_test and o.cancelled_at is null and not o.giftcard_only and o.source_name = any(s.order_sources)
         and exists (select 1 from ks.order_links l where l.shop_id = o.shop_id and l.order_id = o.order_id)) as linked30,
      (select max(occurred_at) from ks.touchpoints t where t.shop_id = s.id) as last_touch,
      r.started_at as last_sync, r.ok as last_sync_ok, r.message as last_sync_msg,
      (select count(*) from ks.recon_daily d where d.shop_id = s.id and d.day > current_date - 35 and d.shop_orders is not null
         and (d.shop_orders <> d.ks_orders or abs(d.shop_net_ex_vat - d.ks_net_ex_vat) > 0.05)) as recon_bad,
      (select count(*) from ks.recon_daily d where d.shop_id = s.id and d.day > current_date - 35 and d.shop_orders is not null) as recon_checked,
      c.shop_id is not null as has_db_creds, c.webhooks_at, c.scopes
    from ks.shops s
    left join ks.shop_credentials c on c.shop_id = s.id
    left join lateral (select started_at, ok, message from ks.sync_runs x where x.shop_id = s.id and x.kind in ('nightly', 'onboarding')
                       order by x.id desc limit 1) r on true
    order by s.is_demo, s.name`);

  const allShops = await db().query<import("@/lib/collect").Shop>("select * from ks.shops");
  const health = new Map<string, Issue[]>(
    await Promise.all(allShops.map(async (s) => [s.id, await checkShop(db(), s).catch((e) => [{ level: "advarsel", code: "tjek_fejl", text: "Sundhedstjek fejlede: " + (e as Error).message }] as Issue[])] as const)),
  );
  // Tåler, at migration 009 endnu ikke er kørt.
  const [notif] = await db().query<{ at: Date | null }>("select max(notified_at) as at from ks.shop_health").catch(() => [{ at: null }]);
  const shares = await listShareLinks(db()).catch(() => []);
  const endpoint = appUrl();
  const envShop = process.env.SHOPIFY_SHOP ? normalizeShopDomain(process.env.SHOPIFY_SHOP) : null;
  const dt = new Intl.DateTimeFormat("da-DK", { timeZone: "Europe/Copenhagen", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const secretOk = hasSecretKey();

  return (
    <div className="dash">
      <header className="top">
        <div className="wrap">
          <a className="brand" href="/">Klikspor</a>
          <nav className="main" aria-label="Hovedmenu">
            <a href="/">Dashboard</a>
            <a href="/provision">Provision</a>
            <a href="/admin" aria-current="page">Shops</a>
            <a href="/status">Teknisk status</a>
          </nav>
          <form action={logoutAction} className="userbox">
            <span className="small muted">{me.name ?? me.email}</span>
            <button type="submit" className="linkbtn">Log ud</button>
          </form>
        </div>
      </header>
      <main className="wrap">
        <div className="head-l">
          <span className="eyebrow">Opsætning</span>
          <h1>Shops</h1>
          <p className="sub">Tilføj en Shopify-shop, og installer pixelen. Ingen DNS eller kodeændringer i Klikspor.</p>
        </div>

        {!secretOk && (
          <p className="msg bad">
            <b>KLIKSPOR_SECRET_KEY mangler i Vercel.</b> Uden den kan nye shops ikke gemme deres nøgler. Sæt den under Settings → Environment Variables, og deploy igen.
          </p>
        )}

        <p className={"msg " + ([...health.values()].some((h) => h.length) ? "bad" : "ok")}>
          {[...health.values()].some((h) => h.length)
            ? <><b>Driftsproblemer:</b> se de markerede shops nedenfor.</>
            : <><b>Alt kører.</b> Pixel, sync og afstemning er tjekket for alle shops.</>}{" "}
          {alertConfigured()
            ? <>Mail-alarm er slået til{notif?.at ? ` (sidste besked ${dt.format(new Date(notif.at))})` : ""}.</>
            : <>Mail-alarm er slået fra: sæt <code>RESEND_API_KEY</code> og <code>ALERT_EMAIL</code> i Vercel.</>}
        </p>

        <section className="cards">
          {rows.map((s) => {
            const creds = s.has_db_creds ? "gemt krypteret" : envShop && s.platform_domain === envShop ? "miljøvariabler" : null;
            const linkedPct = Number(s.orders30) ? Math.round((Number(s.linked30) / Number(s.orders30)) * 100) : null;
            return (
              <article className="card shopcard" key={s.id}>
                <div className="card-h">
                  <div>
                    <h2>{s.name} {s.is_demo && <span className="pill">demo</span>}</h2>
                    <span className="sub small">{s.domain} · {s.platform_domain ?? "intet Shopify-domæne"} · id <code>{s.id}</code></span>
                  </div>
                  <div className="actions">
                    <a className="btn ghost" href={`/?shop=${s.id}`}>Dashboard</a>
                    <a className="btn ghost" href={`/status?shop=${s.id}`}>Status</a>
                    {!s.is_demo && creds && (
                      <form action={syncShopAction}><input type="hidden" name="shopId" value={s.id} /><button className="btn ghost" type="submit">Kør sync nu</button></form>
                    )}
                  </div>
                </div>
                {(health.get(s.id) ?? []).length > 0 && (
                  <ul className="issues">
                    {health.get(s.id)!.map((h) => (
                      <li key={h.code} className={h.level === "fejl" ? "bad" : "warn"}><b>{h.level === "fejl" ? "Fejl" : "Advarsel"}:</b> {h.text}</li>
                    ))}
                  </ul>
                )}
                <dl className="facts">
                  <div><dt>Ordrer, 30 dage</dt><dd>{s.orders30}</dd></div>
                  <div><dt>Fuldt spor</dt><dd>{linkedPct === null ? "–" : linkedPct + " %"}</dd></div>
                  <div><dt>Seneste kilde fra pixel</dt><dd>{s.last_touch ? dt.format(new Date(s.last_touch)) : <span className="pill warn">ingen endnu</span>}</dd></div>
                  <div><dt>Afstemning (35 dage)</dt><dd>{Number(s.recon_checked) === 0 ? <span className="pill">ikke kørt</span> : Number(s.recon_bad) ? <span className="pill bad">{s.recon_bad} dage afviger</span> : <span className="pill ok">passer</span>}</dd></div>
                  {!s.is_demo && <>
                    <div><dt>API-nøgler</dt><dd>{creds ? creds : <span className="pill bad">mangler</span>}</dd></div>
                    <div><dt>Webhooks</dt><dd>{s.webhooks_at ? dt.format(new Date(s.webhooks_at)) : creds === "miljøvariabler" ? "oprettet via script" : "–"}</dd></div>
                    <div><dt>Seneste sync</dt><dd>{s.last_sync ? <>{dt.format(new Date(s.last_sync))} {s.last_sync_ok === false && <span className="pill bad" title={s.last_sync_msg ?? ""}>fejl</span>}</> : "–"}</dd></div>
                    <div><dt>Moms</dt><dd>{s.derive_vat ? "trækkes ud af Klikspor (25 %)" : "fra Shopify"}</dd></div>
                  </>}
                </dl>
                <details>
                  <summary>Delelinks ({shares.filter((x) => x.shop_id === s.id).length})</summary>
                  <p className="small muted">Læseadgang til dashboardet uden login, fx til ledelse, bureau eller revisor. Udløber efter 30 dage.</p>
                  {shares.filter((x) => x.shop_id === s.id).map((x) => (
                    <form key={x.token_hash} action={revokeShareAction} className="small" style={{ display: "flex", gap: 10, alignItems: "center", margin: "6px 0" }}>
                      <input type="hidden" name="hash" value={x.token_hash} />
                      <span><b>{x.label || "Uden navn"}</b> · oprettet {dt.format(new Date(x.created_at))} · udløber {dt.format(new Date(x.expires_at))}
                        {x.last_used_at ? ` · sidst åbnet ${dt.format(new Date(x.last_used_at))}` : " · ikke åbnet endnu"}</span>
                      <button type="submit" className="linkbtn">Træk tilbage</button>
                    </form>
                  ))}
                  <ShareForm shopId={s.id} />
                </details>
                {!s.is_demo && (
                  <details>
                    <summary>Installation: pixel og theme-snippet</summary>
                    <ol className="steps">
                      <li>Shopify → Indstillinger → <b>Kundehændelser</b> → <i>Tilføj tilpasset pixel</i> "Klikspor". Indsæt koden, sæt <b>Påkrævet</b> med Analyse + Markedsføring og "kvalificerer ikke som datasalg". Gem og tryk Forbind.</li>
                      <li>Webshop → Temaer → Rediger kode → Snippets → ny snippet <code>klikspor-cart</code>. Indsæt snippet-koden og gem.</li>
                      <li>I <code>layout/theme.liquid</code>: indsæt <code>{THEME_RENDER_TAG}</code> lige før <code>&lt;/body&gt;</code>.</li>
                      <li>Test: åbn shoppen med <code>?utm_source=klikspor&amp;utm_medium=test</code>, accepter cookies, og se "Seneste kilde fra pixel" ovenfor.</li>
                    </ol>
                    <CopyBox label="Pixelkode (Kundehændelser)" text={pixelCode(endpoint, s.shop_key)} rows={10} />
                    <CopyBox label="Theme-snippet (snippets/klikspor-cart.liquid)" text={THEME_SNIPPET} rows={8} />
                  </details>
                )}
              </article>
            );
          })}
        </section>

        <section className="card" aria-labelledby="add-h">
          <div className="card-h"><div>
            <h2 id="add-h">Tilføj Shopify-shop</h2>
            <span className="sub small">Kunden (eller I med adgang) opretter en app i Shopify, og I indsætter nøglerne her.</span>
          </div></div>
          <ol className="steps">
            <li>Shopify-admin → Indstillinger → Apps → <i>Develop apps</i> → <b>Dev Dashboard</b> → <i>Create app manually</i>, navn "Klikspor".</li>
            <li>Scopes: <code>read_orders, read_reports</code>. App URL: <code>https://shopify.dev/apps/default-app-home</code>. Embed i admin: fra.</li>
            <li>Udgiv versionen og installer appen på shoppen. Appen skal ligge i samme organisation som shoppen.</li>
            <li>Kopiér Client ID og Client secret fra appens Settings herind.</li>
          </ol>
          <AddShopForm />
        </section>

        <section className="card" aria-labelledby="users-h">
          <div className="card-h"><div>
            <h2 id="users-h">Brugere</h2>
            <span className="sub small">Kunder ser kun dashboardet for deres egne shops. Administratorer ser alt, inkl. denne side.</span>
          </div></div>
          <div className="tbox">
            <table>
              <thead><tr><th>Bruger</th><th>Rolle</th><th>Shops</th><th>Status</th><th>Seneste login</th><th></th></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td><b>{u.name ?? u.email}</b><br /><span className="muted small">{u.email}</span></td>
                    <td>{u.role === "admin" ? "Administrator" : "Kunde"}</td>
                    <td className="small" style={{ whiteSpace: "normal" }}>{u.role === "admin" ? "alle" : (u.shops ?? []).join(", ") || "–"}</td>
                    <td>{u.disabled ? <span className="pill bad">deaktiveret</span> : u.has_password ? <span className="pill ok">aktiv</span> : <span className="pill warn">inviteret</span>}</td>
                    <td className="muted small">{u.last_login_at ? dt.format(new Date(u.last_login_at)) : "–"}</td>
                    <td>
                      <div className="actions" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
                        <ResetLink userId={u.id} email={u.email} />
                        {u.id !== me.id && (
                          <form action={toggleUserAction}>
                            <input type="hidden" name="userId" value={u.id} />
                            <input type="hidden" name="disable" value={u.disabled ? "0" : "1"} />
                            <button className="btn ghost" type="submit">{u.disabled ? "Aktivér" : "Deaktivér"}</button>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 style={{ margin: "18px 0 8px" }}>Inviter bruger</h3>
          <InviteForm shops={rows.map((s) => ({ id: s.id, name: s.name }))} />
        </section>
      </main>
    </div>
  );
}
