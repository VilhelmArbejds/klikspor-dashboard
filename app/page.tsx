import "./dashboard.css";
import { db } from "@/lib/db";
import { pickShop } from "@/lib/shopctx";
import { dashboardData } from "@/lib/dashboard";
import DashboardView from "./dashboard-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Klikspor · Hvad sælger faktisk?" };

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const d = db();
  const { shop, shops } = await pickShop(d, sp.shop);
  const days = [7, 30, 90].includes(Number(sp.dage)) ? Number(sp.dage) : 30;
  const data = await dashboardData(d, shop, days, sp.test === "1", shops);
  return <DashboardView data={data} />;
}
