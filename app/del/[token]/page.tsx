import "../../dashboard.css";
import { db } from "@/lib/db";
import { resolveShareLink } from "@/lib/share";
import { dashboardData } from "@/lib/dashboard";
import type { Shop } from "@/lib/collect";
import DashboardView from "../../dashboard-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Klikspor · Delt dashboard", robots: { index: false, follow: false } };

/** Læseadgang til ét shop-dashboard via delelink (uden login). */
export default async function SharedDashboard({ params, searchParams }: {
  params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  const d = db();
  const shopId = await resolveShareLink(d, token);
  const [shop] = shopId ? await d.query<Shop & { name: string; is_demo: boolean }>("select * from ks.shops where id = $1", [shopId]) : [];
  if (!shop) {
    return (
      <div className="dash" style={{ display: "grid", placeItems: "center", minHeight: "100vh" }}>
        <div className="card" style={{ maxWidth: 460, margin: 24 }}>
          <h2>Linket virker ikke længere</h2>
          <p className="sub">Delelinket er udløbet eller trukket tilbage. Bed den, der sendte det, om et nyt.</p>
        </div>
      </div>
    );
  }
  const days = [7, 30, 90].includes(Number(sp.dage)) ? Number(sp.dage) : 30;
  const data = await dashboardData(d, shop, days, false, [{ id: shop.id, name: shop.name, is_demo: shop.is_demo }]);
  return <DashboardView data={data} user={{ name: "Delt visning", email: "", admin: false }} share={token} />;
}
