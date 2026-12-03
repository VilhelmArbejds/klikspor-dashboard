import "../dashboard.css";
import "./auth.css";
import { redirect } from "next/navigation";
import { currentUser, safeNext } from "@/lib/session";
import LoginForm from "./login-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Log ind · Klikspor", robots: { index: false } };

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (await currentUser()) redirect(next);
  return (
    <div className="dash auth">
      <div className="card authbox">
        <div className="brandrow">Klikspor</div>
        <div><h2>Log ind</h2><p className="sub small">Har du glemt din adgangskode, så bed os om et nyt link.</p></div>
        <LoginForm next={next} />
      </div>
    </div>
  );
}
