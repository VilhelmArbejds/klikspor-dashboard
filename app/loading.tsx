import "./dashboard.css";

/** Vises med det samme, mens serveren henter tallene (første indlæsning eller skift af shop/periode). */
export default function Loading() {
  return (
    <div className="dash" aria-busy="true">
      <div className="busy" aria-hidden="true" />
      <header className="top"><div className="wrap" style={{ height: 64 }} /></header>
      <main className="wrap">
        <div className="skel" style={{ height: 90, maxWidth: 520 }} />
        <div className="skel" style={{ height: 230, borderRadius: 20 }} />
        <div className="kpis">{[0, 1, 2, 3].map((i) => <div key={i} className="skel" style={{ height: 150 }} />)}</div>
        <div className="skel" style={{ height: 70 }} />
        <div className="skel" style={{ height: 340 }} />
        <p className="sub small" style={{ textAlign: "center" }}>Henter shoppens ordrer og kilder …</p>
      </main>
    </div>
  );
}
