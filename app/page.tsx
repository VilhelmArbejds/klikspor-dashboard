import "./dashboard.css";
import { db } from "@/lib/db";
import { pickShop } from "@/lib/shopctx";
import { requireUser } from "@/lib/session";
import { shopIdsFor } from "@/lib/auth";
import { dashboardData } from "@/lib/dashboard";
import { checkShop } from "@/lib/health";
import DashboardView from "./dashboard-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Klikspor · Hvad sælger faktisk?" };

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requireUser("/?" + new URLSearchParams(sp as Record<string, string>).toString());
  const d = db();
  const { shop, shops } = await pickShop(d, sp.shop, await shopIdsFor(d, user));
  if (!shop) {
    return (
      <div className="dash" style={{ display: "grid", placeItems: "center" }}>
        <div className="card" style={{ maxWidth: 460, margin: 24 }}>
          <h2>Ingen shops endnu</h2>
          <p className="sub">Din bruger ({user.email}) har ikke adgang til nogen shop. Kontakt Klikspor.</p>
        </div>
      </div>
    );
  }
  const days = [7, 30, 90].includes(Number(sp.dage)) ? Number(sp.dage) : 30;
  const isAdmin = user.role === "admin";
  const [data, health] = await Promise.all([
    dashboardData(d, shop, days, isAdmin && sp.test === "1", shops),
    // Kun administratorer ser driftsproblemer; en fejl i tjekket må ikke vælte dashboardet.
    isAdmin ? checkShop(d, shop).catch(() => []) : Promise.resolve([]),
  ]);
  return <DashboardView data={data} user={{ name: user.name ?? user.email, email: user.email, admin: isAdmin }} health={health} />;
}
