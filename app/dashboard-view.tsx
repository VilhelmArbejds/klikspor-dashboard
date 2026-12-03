"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { DashData, DashOrder } from "@/lib/dashboard";
import { attribute, type ModelId } from "@/lib/attribution";
import { CHANNELS } from "@/lib/channels";
import { logoutAction } from "./login/actions";

/* ---------- Formatering ---------- */
const nf0 = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("da-DK", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const kr = (v: number) => nf0.format(Math.round(v)) + " kr.";
const pct = (v: number) => (Number.isFinite(v) ? nf0.format(Math.round(v * 100)) + " %" : "–");
const orders1 = (v: number) => (Math.abs(v - Math.round(v)) < 0.05 ? nf0.format(Math.round(v)) : nf1.format(v));

function Delta({ cur, prev, neutral }: { cur: number; prev: number; neutral?: boolean }) {
  if (!prev) return null;
  const d = cur / prev - 1;
  const cls = neutral || Math.abs(d) < 0.005 ? "flat" : d > 0 ? "up" : "down";
  return (
    <span className={"delta " + cls} title="Mod forrige periode">
      {d >= 0 ? "↑" : "↓"} {nf1.format(Math.abs(d * 100))} %
    </span>
  );
}

function Spark({ vals }: { vals: number[] }) {
  if (vals.length < 2) return null;
  const w = 240, h = 42, max = Math.max(...vals), min = Math.min(...vals), rng = max - min || 1;
  const pts = vals.map((v, i) => [(i / (vals.length - 1)) * w, h - 4 - ((v - min) / rng) * (h - 10)]);
  const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`${line} L${w} ${h} L0 ${h} Z`} fill="var(--accent-soft)" />
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth="1.75" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function niceMax(v: number) {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

const Logo = () => (
  <svg width="46" height="28" viewBox="0 0 80 48" aria-hidden="true">
    <path d="M10 36 C 22 36, 28 20, 40 20 S 58 12, 62 12" fill="none" stroke="var(--accent)" strokeWidth="3" strokeDasharray="2 5" strokeLinecap="round" />
    <circle cx="10" cy="36" r="5" fill="var(--surface)" stroke="var(--accent)" strokeWidth="3" />
    <circle cx="40" cy="20" r="5" fill="var(--surface)" stroke="var(--accent)" strokeWidth="3" />
    <circle cx="70" cy="12" r="9" fill="var(--accent)" />
  </svg>
);

/** Rejse til visning (gentagelser i træk er allerede slået sammen på serveren). */
const seqOf = (o: DashOrder) => (o.methods.length ? o.j.map((t) => t[0]) : ["unknown"]);

/** Fordeling for én ordre under én model; samme funktion som serveren og testene bruger. */
const creditsOf = (o: DashOrder, m: ModelId): [string, number][] =>
  attribute(
    o.j.map(([c, at]) => ({ channel: CHANNELS[c as keyof typeof CHANNELS] ?? CHANNELS.referral, at: new Date(at) })),
    m,
    o.methods.length > 0,
  ).map((c) => [c.channel.id, c.weight]);

export interface DashUser {
  name: string;
  email: string;
  admin: boolean;
}

export default function DashboardView({ data, user }: { data: DashData; user: DashUser }) {
  const { channels: CH, orders: ALL, period } = data;
  const [model, setModel] = useState<ModelId>("last_non_direct");
  const [sel, setSel] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [tip, setTip] = useState<{ i: number; x: number } | null>(null);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const go = (href: string) => startTransition(() => router.push(href, { scroll: false }));

  useEffect(() => {
    try {
      const m = localStorage.getItem("klikspor-model") as ModelId | null;
      if (m && data.models.some((x) => x.id === m)) setModel(m);
    } catch {}
  }, [data.models]);
  const pickModel = (m: ModelId) => {
    setModel(m);
    try {
      localStorage.setItem("klikspor-model", m);
    } catch {}
  };

  const col = (id: string) => CH[id]?.color ?? "#7d8fa0";
  const nm = (id: string) => CH[id]?.name ?? id;

  /* ---------- Aggregering ---------- */
  const A = useMemo(() => {
    const total = { orders: ALL.length, net: ALL.reduce((s, o) => s + o.net, 0) };
    const linked = ALL.filter((o) => o.methods.length > 0).length;
    const cred = (m: ModelId) => ALL.map((o) => creditsOf(o, m));
    const curCred = cred(model);
    const credBy: Partial<Record<ModelId, [string, number][][]>> = { [model]: curCred };
    const get = (m: ModelId) => (credBy[m] ??= cred(m));
    const by = (m: ModelId) => {
      const acc: Record<string, { orders: number; net: number }> = {};
      const cr = get(m);
      for (let k = 0; k < ALL.length; k++)
        for (const [c, w] of cr[k]) {
          const o = ALL[k];
          const a = (acc[c] ??= { orders: 0, net: 0 });
          a.orders += w;
          a.net += w * o.net;
        }
      return acc;
    };
    const cur = by(model);
    const last = by("last");
    const first = by("first");
    const role: Record<string, { start: number; close: number }> = {};
    for (const o of ALL) {
      const s = seqOf(o);
      if (s.length < 2) continue;
      (role[s[0]] ??= { start: 0, close: 0 }).start++;
      (role[s.at(-1)!] ??= { start: 0, close: 0 }).close++;
    }
    const idx = new Map(period.dates.map((d, i) => [d, i]));
    const daily = period.dates.map((date) => ({ date, net: 0, orders: 0, linked: 0, ch: {} as Record<string, number> }));
    ALL.forEach((o, k) => {
      const i = idx.get(o.day);
      if (i === undefined) return;
      const d = daily[i];
      d.net += o.net;
      d.orders++;
      if (o.methods.length) d.linked++;
      for (const [c, w] of curCred[k]) d.ch[c] = (d.ch[c] ?? 0) + w * o.net;
    });
    const credOf = new Map(ALL.map((o, k) => [o.id, curCred[k]]));
    return { total, linked, cur, last, first, role, daily, credOf };
  }, [ALL, model, period.dates]);

  const ref = model === "last" ? A.first : A.last;
  const rows = useMemo(
    () =>
      [...new Set([...Object.keys(A.cur), ...Object.keys(model === "last" ? A.first : A.last)])].sort(
        (a, b) => ((A.cur[b]?.net ?? 0) - (A.cur[a]?.net ?? 0)) || ((A.last[b]?.net ?? 0) - (A.last[a]?.net ?? 0)) || a.localeCompare(b),
      ),
    [A, model],
  );
  const filtered = useMemo(() => (sel ? ALL.filter((o) => seqOf(o).includes(sel)) : ALL), [ALL, sel]);
  const multi = filtered.filter((o) => seqOf(o).length > 1).length;
  const linkedOrders = ALL.filter((o) => o.methods.length > 0);
  const unknown = A.total.orders - A.linked;
  const unknownNet = A.cur.unknown?.net ?? 0;
  const modelInfo = data.models.find((m) => m.id === model)!;
  const enoughForInsights = linkedOrders.length >= 20;

  /* ---------- Graf ---------- */
  const chartRef = useRef<HTMLDivElement>(null);
  const [cw, setCw] = useState(900);
  useEffect(() => {
    const el = chartRef.current;
    if (!el || !("ResizeObserver" in window)) return;
    const ro = new ResizeObserver(() => setCw(el.clientWidth || 900));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const chartCh = rows.filter((c) => !hidden.has(c) && (A.cur[c]?.net ?? 0) > 0);
  const W = Math.max(300, cw), H = W < 560 ? 220 : 280;
  const m = { l: 56, r: 8, t: 14, b: 26 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
  const n = A.daily.length, step = iw / Math.max(1, n), bw = Math.max(1, Math.min(36, step - (n > 60 ? 1 : 2)));
  const ymax = niceMax(Math.max(100, ...A.daily.map((d) => chartCh.reduce((s, c) => s + (d.ch[c] ?? 0), 0))) * 1.05);
  const y = (v: number) => m.t + ih - (v / ymax) * ih;
  const dfS = new Intl.DateTimeFormat("da-DK", { day: "numeric", month: "short", timeZone: "UTC" });
  const dfL = new Intl.DateTimeFormat("da-DK", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const dfO = new Intl.DateTimeFormat("da-DK", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: data.shop.timezone });
  const tickEvery = Math.ceil(n / (W < 560 ? 4 : 7));

  /* ---------- Tid til køb ---------- */
  const B: [string, number, number][] = [["Samme dag", 0, 0], ["1 dag", 1, 1], ["2–3 dage", 2, 3], ["4–7 dage", 4, 7], ["8–14 dage", 8, 14], ["15+ dage", 15, 999]];
  const withDays = filtered.filter((o) => o.days !== null);
  const hist = B.map((b) => withDays.filter((o) => o.days! >= b[1] && o.days! <= b[2]).length);
  const hmax = Math.max(1, ...hist);
  const sortedDays = withDays.map((o) => o.days!).sort((a, b) => a - b);
  const median = sortedDays.length ? sortedDays[Math.floor(sortedDays.length / 2)] : null;

  /* ---------- Rejser ---------- */
  const paths = useMemo(() => {
    const map = new Map<string, { seq: string[]; n: number; days: number; withDays: number }>();
    for (const o of filtered) {
      const seq = seqOf(o);
      const k = seq.join(">");
      const e = map.get(k) ?? { seq, n: 0, days: 0, withDays: 0 };
      e.n++;
      if (o.days !== null) {
        e.days += o.days;
        e.withDays++;
      }
      map.set(k, e);
    }
    return [...map.values()].sort((a, b) => b.n - a.n).slice(0, 7);
  }, [filtered]);

  /* ---------- Indsigter (kun med nok data) ---------- */
  const insights = useMemo(() => {
    if (!enoughForInsights) return [];
    const out: { ic: string; b: string; p: string }[] = [];
    const shifts = Object.keys(A.first)
      .filter((c) => c !== "unknown" && c !== "direct")
      .map((c) => ({ c, f: A.first[c]?.net ?? 0, l: A.last[c]?.net ?? 0 }))
      .filter((x) => x.l > 0 || x.f > 0)
      .sort((a, b) => Math.abs(b.f - b.l) - Math.abs(a.f - a.l));
    const s = shifts[0];
    if (s && Math.abs(s.f - s.l) > 0.05 * A.total.net) {
      out.push({
        ic: "↔",
        b: `${nm(s.c)} står til ${kr(s.f)} på første klik og ${kr(s.l)} på sidste klik.`,
        p: s.f > s.l
          ? "Kanalen starter flere rejser, end den lukker. Måles den kun på sidste klik, ser den svagere ud, end den er."
          : "Kanalen lukker salg, som andre kanaler har startet. Måles den kun på sidste klik, får den æren for andres arbejde.",
      });
    }
    const em = A.role.email;
    if (em && em.start + em.close >= 5) {
      out.push({ ic: "✉", b: `Nyhedsbrevet lukker ${pct(em.close / (em.start + em.close))} af de rejser, det indgår i.`, p: "Det samler kunder op, som andre kanaler har bragt ind, og har ingen annonceomkostning." });
    }
    out.push({
      ic: "?",
      b: `${pct(unknown / Math.max(1, A.total.orders))} af ordrerne har ingen kendt kilde.`,
      p: "Typisk kunder, der har afvist cookies, eller som har købt på en anden enhed. De tælles med som Ukendt, så totalen altid passer med shoppen.",
    });
    return out;
  }, [A, enoughForInsights, unknown]);

  const shown = filtered.slice(0, 25);
  const shownSum = shown.reduce((s, o) => s + o.net, 0);
  const paid = rows.filter((c) => CH[c]?.paid);
  const reconLabel =
    data.recon.checked === 0
      ? { cls: "none", t: "Afstemning mod shoppen er ikke kørt endnu" }
      : data.recon.bad.length
        ? { cls: "bad", t: `Afviger fra shoppens rapport på ${data.recon.bad.length} dag${data.recon.bad.length > 1 ? "e" : ""}` }
        : { cls: "", t: `Afstemt mod shoppens rapport: ${data.recon.checked} dage passer` };
  const q = (o: Record<string, string>) =>
    "?" + new URLSearchParams({ shop: data.shop.id, dage: String(period.days), ...(data.includeTest ? { test: "1" } : {}), ...o }).toString();
  const initials = data.shop.name.replace(/^Demo:\s*/, "").split(/\s+/).map((w) => w[0]).join("").slice(0, 3).toUpperCase();

  return (
    <div className="dash" aria-busy={pending}>
      {pending && <div className="busy" aria-hidden="true" />}
      <header className="top">
        <div className="wrap">
          <a className="brand" href={q({})}><Logo />Klikspor</a>
          <nav className="main" aria-label="Hovedmenu">
            <a href="#overblik">Overblik</a>
            <a href="#kanaler">Kanaler</a>
            <a href="#rejser">Købsrejser</a>
            <a href="#samtykke">Samtykke</a>
            <a href="#ordrer">Ordrer</a>
            {user.admin && <a href="/admin">Shops</a>}
          </nav>
          <label className="shop" style={data.shops.length < 2 ? { pointerEvents: "none" } : undefined}>
            <span className="av" aria-hidden="true">{initials}</span>
            <span className="live" aria-hidden="true" />
            <span className="sr-only" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Vælg shop</span>
            <select
              value={data.shop.id}
              onChange={(e) => go("?" + new URLSearchParams({ shop: e.target.value, dage: String(period.days) }).toString())}
            >
              {data.shops.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          <form action={logoutAction} className="userbox">
            <span className="small muted" title={user.email}>{user.name}</span>
            <button type="submit" className="linkbtn">Log ud</button>
          </form>
        </div>
      </header>

      <main className="wrap" id="overblik">
        <div className="head">
          <div className="head-l">
            <span className="eyebrow">Sidste {period.days} dage · {dfS.format(new Date(period.from))} – {dfS.format(new Date(period.to))}</span>
            <h1>Hvad sælger faktisk?</h1>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 12px", alignItems: "center" }}>
              <p className="sub">{data.shop.domain} · data til og med {dfL.format(new Date(period.to))}</p>
              {data.shop.isDemo && <span className="tag">Demo · fiktiv butik med genererede data</span>}
              {data.includeTest && <span className="tag warn">Testdata vises</span>}
            </div>
          </div>
          <div className="seg" role="group" aria-label="Periode">
            {[7, 30, 90].map((d) => (
              <Link key={d} href={q({ dage: String(d) })} scroll={false} prefetch aria-current={d === period.days ? "true" : undefined}>{d} dage</Link>
            ))}
          </div>
        </div>

        {/* Afstemning */}
        <section className="hero" aria-labelledby="hero-q">
          <div>
            <span className="eyebrow">Afstemning mod shoppens ordrer</span>
            <p className="hero-q" id="hero-q">
              Shoppen fik <strong>{nf0.format(A.total.orders)} ordrer</strong> for {kr(A.total.net)}{" "}
              {A.total.orders ? <>Klikspor kender kilden til <em>{pct(A.linked / A.total.orders)}</em>.</> : null}
            </p>
            <p>
              Hver ordre tælles præcis én gang, så summen altid er shoppens egne tal. Ordrer, vi ikke kan koble til et besøg, står som
              Ukendt i stedet for at forsvinde. Beløb er ekskl. moms og fragt
              {data.shop.vatDerived ? ` (momsen er trukket ud med ${nf0.format(data.shop.vatRate * 100)} %, fordi shoppen ikke beregner moms i Shopify)` : ""}.
            </p>
          </div>
          <div className="recon">
            {(() => {
              const max = Math.max(1, A.total.orders);
              const bar = (v: number, c: string) => <span style={{ width: (v / max) * 100 + "%", background: c }} />;
              return (
                <>
                  <div className="rrow">
                    <div className="rl"><b>Ordrer i shoppen</b>Kilden til sandheden</div>
                    <div className="rtrack" role="img" aria-label={`${A.total.orders} ordrer`}>{bar(A.total.orders, "var(--hero-ink)")}</div>
                    <div className="rv num">{nf0.format(A.total.orders)}</div>
                  </div>
                  <div className="rrow">
                    <div className="rl"><b>Klikspor</b>Koblet til et besøg + Ukendt</div>
                    <div className="rtrack" role="img" aria-label={`${A.linked} koblet, ${unknown} ukendt`}>
                      {bar(A.linked, "#7FE0C8")}
                      {bar(unknown, "#5E6B66")}
                    </div>
                    <div className="rv num">{nf0.format(A.total.orders)}</div>
                  </div>
                  <div className="rrow later">
                    <div className="rl"><b>Platformenes egne tal</b>Når annoncekonti forbindes</div>
                    <div className="rtrack" aria-hidden="true" />
                    <div className="rv num" style={{ color: "var(--hero-muted)" }}>–</div>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                    <span className={"chk " + reconLabel.cls}><i />{reconLabel.t}</span>
                    <span style={{ fontSize: 12, color: "var(--hero-muted)" }}>
                      <i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, background: "#7FE0C8", marginRight: 6 }} />koblet {nf0.format(A.linked)}
                      <i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, background: "#5E6B66", margin: "0 6px 0 14px" }} />ukendt {nf0.format(unknown)}
                    </span>
                  </div>
                </>
              );
            })()}
          </div>
        </section>

        {/* Nøgletal */}
        <section className="kpis" aria-label="Nøgletal">
          <div className="card kpi">
            <div className="lab"><span>Omsætning ekskl. moms</span><Delta cur={A.total.net} prev={data.prev.net} /></div>
            <div className="val num">{kr(A.total.net)}</div>
            <div className="note">Netto efter rabat og returneringer, uden fragt</div>
            <Spark vals={A.daily.map((d) => d.net)} />
          </div>
          <div className="card kpi">
            <div className="lab"><span>Ordrer</span><Delta cur={A.total.orders} prev={data.prev.orders} /></div>
            <div className="val num">{nf0.format(A.total.orders)}</div>
            <div className="note">Alle onlineordrer, hver talt én gang</div>
            <Spark vals={A.daily.map((d) => d.orders)} />
          </div>
          <div className="card kpi">
            <div className="lab"><span>Gns. ordreværdi</span>
              <Delta cur={A.total.orders ? A.total.net / A.total.orders : 0} prev={data.prev.orders ? data.prev.net / data.prev.orders : 0} />
            </div>
            <div className="val num">{A.total.orders ? kr(A.total.net / A.total.orders) : "–"}</div>
            <div className="note">Ekskl. moms og fragt</div>
            <Spark vals={A.daily.map((d) => (d.orders ? d.net / d.orders : 0))} />
          </div>
          <div className="card kpi">
            <div className="lab"><span>Kendt kilde</span>
              <Delta cur={A.total.orders ? A.linked / A.total.orders : 0} prev={data.prev.orders ? data.prev.linked / data.prev.orders : 0} />
            </div>
            <div className="val num">{A.total.orders ? pct(A.linked / A.total.orders) : "–"}</div>
            <div className="note">Ordrer koblet til et besøg med samtykke</div>
            <Spark vals={A.daily.map((d) => (d.orders ? d.linked / d.orders : 0))} />
          </div>
        </section>

        {/* Model */}
        <div className="card modelbar">
          <div className="ml"><b>Attributionsmodel</b><span>{modelInfo.desc}</span></div>
          <div className="seg" role="group" aria-label="Attributionsmodel">
            {data.models.map((mm) => (
              <button key={mm.id} type="button" aria-pressed={mm.id === model} onClick={() => pickModel(mm.id)}>{mm.name}</button>
            ))}
          </div>
        </div>

        {/* Graf */}
        <section className="card" aria-labelledby="trend-h">
          <div className="card-h">
            <div><h2 id="trend-h">Omsætning pr. dag, fordelt på kanal</h2><span className="sub small">Ekskl. moms. Fordelt efter modellen ovenfor.</span></div>
            <div className="legend" aria-label="Vis eller skjul kanaler">
              {rows.filter((c) => (A.cur[c]?.net ?? 0) > 0).map((c) => (
                <button key={c} type="button" className="chip" aria-pressed={!hidden.has(c)}
                  onClick={() => setHidden((h) => { const x = new Set(h); if (x.has(c)) x.delete(c); else x.add(c); if (x.size === rows.length) x.delete(c); return x; })}>
                  <i style={{ background: col(c) }} />{nm(c)}
                </button>
              ))}
            </div>
          </div>
          <div className="chart" ref={chartRef}
            onPointerMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const i = Math.floor((e.clientX - r.left - m.l) / step);
              setTip(i >= 0 && i < n ? { i, x: e.clientX - r.left } : null);
            }}
            onPointerLeave={() => setTip(null)}>
            <svg viewBox={`0 0 ${W} ${H}`} height={H} role="img" aria-label="Søjlediagram over omsætning pr. dag fordelt på kanal">
              {[0, 1, 2, 3, 4].map((k) => {
                const v = (ymax * k) / 4, yy = y(v);
                return (
                  <g key={k}>
                    <line x1={m.l} x2={W - m.r} y1={yy} y2={yy} stroke={k ? "var(--grid)" : "var(--axis)"} />
                    <text x={m.l - 8} y={yy + 4} textAnchor="end">{nf0.format(v)}</text>
                  </g>
                );
              })}
              {tip && <rect x={m.l + step * tip.i} y={m.t} width={step} height={ih} fill="var(--ink)" opacity=".06" />}
              {A.daily.map((d, i) => {
                let acc = 0;
                const x = m.l + step * i + (step - bw) / 2;
                return (
                  <g key={d.date}>
                    {chartCh.map((c) => {
                      const v = d.ch[c] ?? 0;
                      if (v <= 0) return null;
                      const y0 = y(acc), y1 = y(acc + v);
                      const hh = Math.max(0, y0 - y1 - (acc > 0 ? 1 : 0));
                      acc += v;
                      return <rect key={c} x={x} y={y1} width={bw} height={hh} fill={col(c)} opacity={sel && sel !== c ? 0.22 : 1} />;
                    })}
                  </g>
                );
              })}
              {A.daily.map((d, i) => ((n - 1 - i) % tickEvery === 0 ? (
                <text key={d.date} x={m.l + step * i + step / 2} y={H - 6} textAnchor="middle">{dfS.format(new Date(d.date))}</text>
              ) : null))}
            </svg>
            {tip && (() => {
              const d = A.daily[tip.i];
              const items = chartCh.map((c) => [c, d.ch[c] ?? 0] as const).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]);
              const left = tip.x + 230 > W ? tip.x - 226 : tip.x + 16;
              return (
                <div className="tip" style={{ left }}>
                  <div className="tt"><span>{dfL.format(new Date(d.date))}</span><span className="num">{kr(d.net)}</span></div>
                  {items.map(([c, v]) => (
                    <div className="tr" key={c}><i style={{ background: col(c) }} /><span>{nm(c)}</span><span className="num">{kr(v)}</span></div>
                  ))}
                  <div className="tr" style={{ marginTop: 4, color: "var(--muted)" }}><i /><span>Ordrer</span><span className="num">{d.orders}</span></div>
                </div>
              );
            })()}
          </div>
        </section>

        {/* Kanaler */}
        <section className="card" id="kanaler" aria-labelledby="ch-h">
          <div className="card-h">
            <div><h2 id="ch-h">Kanaler</h2><span className="sub small">Vælg en kanal for at se dens købsrejser og ordrer. Kolonnen "mod sidste klik" viser, hvor meget modellen flytter.</span></div>
            <div className="keyrow"><span><i style={{ background: "var(--accent)" }} />Starter rejsen</span><span><i style={{ background: "#F0A23B" }} />Lukker salget</span></div>
          </div>
          <div className="tbox">
            <table className="num">
              <thead>
                <tr>
                  <th>Kanal</th><th>Rolle i rejsen</th><th className="r">Ordrer</th><th className="r">Omsætning</th><th className="r">Andel</th>
                  <th className="r">{model === "last" ? "Første klik siger" : "Mod sidste klik"}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const b = A.cur[c] ?? { orders: 0, net: 0 };
                  const r = A.role[c];
                  const tot = r ? r.start + r.close : 0;
                  const refNet = ref[c]?.net ?? 0;
                  const diff = model === "last" ? refNet - b.net : b.net - refNet;
                  const shiftCls = Math.abs(diff) < 1 ? "" : diff > 0 ? "up" : "down";
                  return (
                    <tr key={c} className={sel === c ? "sel" : undefined}>
                      <td>
                        <button type="button" className="chbtn" aria-pressed={sel === c} onClick={() => setSel(sel === c ? null : c)}>
                          <span className="dot" style={{ background: col(c) }} />{nm(c)}
                          {CH[c]?.paid && <span className="pill" style={{ marginLeft: 4 }}>betalt</span>}
                        </button>
                      </td>
                      <td>
                        {c === "unknown" ? <span className="muted small">Ingen kobling til et besøg</span>
                          : tot ? (
                            <div className="role">
                              <div className="rbar" aria-hidden="true">
                                <span className="s" style={{ width: (r!.start / tot) * 100 + "%" }} />
                                <span className="c" style={{ width: (r!.close / tot) * 100 + "%" }} />
                              </div>
                              <span className="rtxt">{Math.round((r!.start / tot) * 100)} / {Math.round((r!.close / tot) * 100)}</span>
                            </div>
                          ) : <span className="muted small">Kun enkeltklik</span>}
                      </td>
                      <td className="r">{orders1(b.orders)}</td>
                      <td className="r">{kr(b.net)}</td>
                      <td className="r muted">{pct(b.net / Math.max(1, A.total.net))}</td>
                      <td className="r">
                        {c === "unknown" ? <span className="muted">–</span>
                          : <span className={"shift " + shiftCls}>{diff >= 0 ? "+" : "−"}{kr(Math.abs(diff))}</span>}
                      </td>
                    </tr>
                  );
                })}
                {!rows.length && <tr><td colSpan={6} className="empty">Ingen ordrer i perioden.</td></tr>}
              </tbody>
              <tfoot>
                <tr>
                  <td>I alt</td>
                  <td className="muted" style={{ fontWeight: 500, fontSize: 12 }}>{nf0.format(A.total.orders)} ordrer, hver talt én gang</td>
                  <td className="r">{nf0.format(A.total.orders)}</td>
                  <td className="r">{kr(A.total.net)}</td>
                  <td className="r">{A.total.orders ? "100 %" : "–"}</td>
                  <td className="r muted">±0 kr.</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="later-note">
            Forbrug, ROAS og hvad Meta, Google og affiliate-netværkene selv rapporterer, kommer her, når annonce- og affiliatekonti er forbundet.
            {paid.length ? ` Betalte kanaler set i perioden: ${paid.map(nm).join(", ")}.` : ""}
          </p>
        </section>

        {/* Rejser */}
        <div className="split" id="rejser">
          <section className="card" aria-labelledby="paths-h">
            <div className="card-h">
              <div><h2 id="paths-h">Typiske købsrejser</h2>
                <span className="sub small">{nf0.format(filtered.length)} ordrer · {pct(filtered.length ? multi / filtered.length : 0)} havde mere end én kilde</span>
              </div>
              {sel && <span className="filter">{nm(sel)}<button type="button" aria-label="Fjern filter" onClick={() => setSel(null)}>✕</button></span>}
            </div>
            <div className="paths">
              {paths.map((p) => (
                <div className="path" key={p.seq.join(">")}>
                  <div className="trail">
                    {p.seq.map((c, i) => (
                      <span key={i} style={{ display: "contents" }}>
                        <span className="step" style={{ color: col(c) }}><i /><span style={{ color: "var(--ink)" }}>{nm(c)}</span></span>
                        <span className="link" aria-hidden="true" />
                      </span>
                    ))}
                    <span className="step buy"><i />Køb</span>
                  </div>
                  <div className="pmeta">
                    <b className="num">{nf0.format(p.n)}</b>
                    <span>{pct(p.n / filtered.length)}{p.withDays ? " · " + (p.days / p.withDays < 0.5 ? "samme dag" : "gns. " + nf1.format(p.days / p.withDays) + " dage") : ""}</span>
                  </div>
                  <div className="pshare" aria-hidden="true"><span style={{ width: (p.n / paths[0].n) * 100 + "%" }} /></div>
                </div>
              ))}
              {!paths.length && <p className="empty">Ingen ordrer i perioden.</p>}
            </div>
          </section>
          <div className="stack">
            <section className="card" aria-labelledby="hist-h">
              <div className="card-h"><div><h2 id="hist-h">Tid fra første klik til køb</h2>
                <span className="sub small">{median === null ? "Ingen koblede ordrer endnu." : `Halvdelen køber inden for ${median === 0 ? "samme dag" : median === 1 ? "1 dag" : median + " dage"} efter første klik.`}</span>
              </div></div>
              <div className="hist">
                {hist.map((c, i) => (
                  <div className="hcol" key={i}>
                    <span className="hv num">{withDays.length ? pct(c / withDays.length) : "–"}</span>
                    <div className="hbar" style={{ height: (c / hmax) * 100 + "%" }} role="img" aria-label={`${B[i][0]}: ${c} ordrer`} />
                  </div>
                ))}
              </div>
              <div className="hl">{B.map((b) => <span key={b[0]}>{b[0]}</span>)}</div>
            </section>
            <section className="card" aria-labelledby="ins-h">
              <div className="card-h"><div><h2 id="ins-h">Det tallene viser</h2><span className="sub small">Observationer fra shoppens egne ordrer.</span></div></div>
              {enoughForInsights ? (
                <div className="ins">
                  {insights.map((it, i) => (
                    <div className="insi" key={i}><span className="ic" aria-hidden="true">{it.ic}</span><div><b>{it.b}</b><p>{it.p}</p></div></div>
                  ))}
                </div>
              ) : (
                <p className="sub small" style={{ margin: 0 }}>
                  For få koblede ordrer til at drage konklusioner ({linkedOrders.length} i perioden). Observationer vises fra 20 koblede ordrer,
                  så tilfældigheder ikke ligner mønstre.
                </p>
              )}
            </section>
          </div>
        </div>

        {/* Samtykke */}
        <section className="card" id="samtykke" aria-labelledby="cons-h">
          <div className="card-h"><div><h2 id="cons-h">Samtykke og ukendte ordrer</h2>
            <span className="sub small">Klikspor registrerer kun besøg, hvor kunden har sagt ja til statistik og markedsføring.</span></div></div>
          <div className="meter" role="img" aria-label={`${A.linked} koblet, ${unknown} ukendt`}>
            <span style={{ width: (A.linked / Math.max(1, A.total.orders)) * 100 + "%", background: "var(--accent)" }} />
            <span style={{ width: (unknown / Math.max(1, A.total.orders)) * 100 + "%", background: col("unknown") }} />
          </div>
          <div className="keyrow" style={{ marginBottom: 14 }}>
            <span><i style={{ background: "var(--accent)" }} />Koblet: {nf0.format(A.linked)} ordrer</span>
            <span><i style={{ background: col("unknown") }} />Ukendt: {nf0.format(unknown)} ordrer · {kr(unknownNet)}</span>
            <span>{nf0.format(data.consent.sessions)} besøg med samtykke i perioden</span>
          </div>
          <p className="sub small" style={{ margin: 0, maxWidth: "80ch" }}>
            En ordre bliver Ukendt, når vi ikke kan se et besøg før købet: kunden har afvist cookies, bruger en adblocker, har købt på en anden enhed,
            eller cookien er udløbet (Safari sletter den efter 7 dage, ved annonceklik efter 24 timer). Hvis kunden først siger ja på en senere side,
            kender vi besøget, men ikke den oprindelige kilde. Vi gætter ikke på kilden; Ukendt bliver stående som Ukendt.
          </p>
        </section>

        {/* Ordrer */}
        <section className="card" id="ordrer" aria-labelledby="ord-h">
          <div className="card-h">
            <div><h2 id="ord-h">Seneste ordrer</h2><span className="sub small">Hver ordre med hele sporet fra første kilde til køb. Tilskrevet efter {modelInfo.name.toLowerCase()}.</span></div>
            {sel && <span className="filter">{nm(sel)}<button type="button" aria-label="Fjern filter" onClick={() => setSel(null)}>✕</button></span>}
          </div>
          <div className="tbox">
            <table className="num">
              <thead>
                <tr><th>Ordre</th><th>Tid</th><th className="r">Beløb</th><th>Købsrejse</th><th className="r">Første kilde til køb</th><th title={modelInfo.name}>Tilskrevet</th></tr>
              </thead>
              <tbody>
                {shown.map((o) => {
                  const seq = seqOf(o);
                  const credit = [...(A.credOf.get(o.id) ?? [])].sort((a, b) => b[1] - a[1]).map(([c, w]) => nm(c) + (w < 0.999 ? " " + pct(w) : "")).join(", ");
                  return (
                    <tr key={o.id}>
                      <td><b>{o.name}</b> {o.test && <span className="pill warn">test</span>}</td>
                      <td className="muted">{dfO.format(o.at)}</td>
                      <td className="r">{kr(o.net)}</td>
                      <td>
                        <span className="mini" aria-hidden="true">
                          {seq.map((c, i) => <span key={i} style={{ display: "contents" }}><i style={{ background: col(c) }} /><span className="ml" /></span>)}
                          <i className="mb" />
                        </span>
                        <span className="otext">{seq.map(nm).join(" → ")} → Køb</span>
                      </td>
                      <td className="r muted">{o.days === null ? "–" : o.days === 0 ? "Samme dag" : o.days === 1 ? "1 dag" : o.days + " dage"}</td>
                      <td style={{ fontSize: 13 }}>{credit}</td>
                    </tr>
                  );
                })}
                {!shown.length && <tr><td colSpan={6} className="empty">Ingen ordrer i perioden.</td></tr>}
              </tbody>
              {shown.length > 0 && (
                <tfoot>
                  <tr>
                    <td colSpan={2} className="muted" style={{ fontWeight: 500 }}>Viser {shown.length} af {filtered.length} ordrer{sel ? ` med ${nm(sel)} i rejsen` : ""}</td>
                    <td className="r">{kr(shownSum)}</td>
                    <td colSpan={3} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>

        <footer className="foot">
          <span>Ordrer fra shoppens webhook og natlig afstemning</span>
          <span>Samtykke respekteres, ukendte kilder tælles med</span>
          <span>Data i EU (Frankfurt)</span>
          {user.admin && <>
            <a href={"/status?" + new URLSearchParams({ shop: data.shop.id }).toString()}>Teknisk status</a>
            <a href="/admin">Shops og opsætning</a>
            <a href={q({ test: data.includeTest ? "0" : "1" })}>{data.includeTest ? "Skjul testdata" : "Vis testdata"}</a>
          </>}
        </footer>
      </main>
    </div>
  );
}
