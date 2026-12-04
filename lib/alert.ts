import type { Issue } from "./health";
import { appUrl } from "./appurl";

/**
 * Alarm på mail via Resend (gratis op til 100 mails pr. dag). Sættes op med RESEND_API_KEY og ALERT_EMAIL i Vercel.
 * Uden eget domæne må afsenderen kun være onboarding@resend.dev, og modtageren kun den e-mail, Resend-kontoen er oprettet med.
 * Uden nøgle sendes intet; resultatet står stadig på /admin.
 */
export interface ShopChange {
  id: string;
  shop: string;
  issues: Issue[];
  resolved: boolean;
}

export function alertConfigured() {
  return !!(process.env.RESEND_API_KEY && process.env.ALERT_EMAIL);
}

export function alertText(changes: ShopChange[]) {
  const lines: string[] = [];
  for (const c of changes) {
    lines.push(c.resolved ? `✓ ${c.shop}: alt i orden igen` : `✗ ${c.shop}`);
    for (const i of c.issues) lines.push(`  - ${i.level === "fejl" ? "Fejl" : "Advarsel"}: ${i.text}`);
  }
  lines.push("", `Se detaljer: ${appUrl()}/admin`);
  return lines.join("\n");
}

export async function sendAlert(changes: ShopChange[]): Promise<boolean> {
  if (!changes.length || !alertConfigured()) return false;
  const bad = changes.filter((c) => !c.resolved).length;
  const subject = bad
    ? `Klikspor: problem på ${bad} shop${bad > 1 ? "s" : ""} (${changes.filter((c) => !c.resolved).map((c) => c.shop).join(", ")})`
    : "Klikspor: alt i orden igen";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: process.env.ALERT_FROM ?? "Klikspor <onboarding@resend.dev>",
      to: process.env.ALERT_EMAIL!.split(",").map((s) => s.trim()).filter(Boolean),
      subject,
      text: alertText(changes),
    }),
  });
  if (!res.ok) console.error("alarm-mail fejlede", res.status, (await res.text()).slice(0, 300));
  return res.ok;
}
