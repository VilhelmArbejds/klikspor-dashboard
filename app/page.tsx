import "./dashboard.css";
import { db } from "@/lib/db";
import { currentShop, listShopIds } from "@/lib/shopctx";
import { dashboardData } from "@/lib/dashboard";
import DashboardView from "./dashboard-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Klikspor · Hvad sælger faktisk?" };

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const d = db();
  const ids = await listShopIds(d);
  const shopId = sp.shop && ids.includes(sp.shop) ? sp.shop : undefined;
  const shop = await currentShop(d, shopId);
  const days = [7, 30, 90].includes(Number(sp.dage)) ? Number(sp.dage) : 30;
  const data = await dashboardData(d, shop, days, sp.test === "1");
  return <DashboardView data={data} />;
}
