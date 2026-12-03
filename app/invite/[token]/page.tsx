import "../../dashboard.css";
import "../../login/auth.css";
import { db } from "@/lib/db";
import { peekLoginToken } from "@/lib/auth";
import SetPasswordForm from "./set-password-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Vælg adgangskode · Klikspor", robots: { index: false } };

export default async function Invite({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await peekLoginToken(db(), token);
  return (
    <div className="dash auth">
      <div className="card authbox">
        <div className="brandrow">Klikspor</div>
        {t ? (
          <>
            <div>
              <h2>{t.purpose === "invite" ? "Velkommen" : "Ny adgangskode"}{t.name ? `, ${t.name}` : ""}</h2>
              <p className="sub small">Vælg en adgangskode til <b>{t.email}</b>. Linket kan kun bruges én gang.</p>
            </div>
            <SetPasswordForm token={token} email={t.email} />
          </>
        ) : (
          <div>
            <h2>Linket virker ikke</h2>
            <p className="sub small">Det er udløbet eller allerede brugt. Bed om et nyt link. Har du allerede en adgangskode, kan du <a href="/login">logge ind her</a>.</p>
          </div>
        )}
      </div>
    </div>
  );
}
