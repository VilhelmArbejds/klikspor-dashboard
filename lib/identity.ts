import { createHmac } from "node:crypto";

/**
 * Pseudonyme nøgler til at binde besøg sammen: Shopifys klient-id (samme browser, selvom vores cookie er slettet)
 * og Shopifys kunde-id (samme kunde på tværs af enheder). Rå id'er gemmes aldrig, kun en HMAC pr. shop.
 * Kun fra besøg med samtykke. Uden KLIKSPOR_SECRET_KEY gemmes ingen nøgle.
 */
export function ref(kind: "client" | "customer", shopId: string, raw: unknown): string | null {
  const key = process.env.KLIKSPOR_SECRET_KEY;
  const v = String(raw ?? "").trim();
  if (!key || !v || v.length > 200) return null;
  // Kunde-id kan komme som gid://shopify/Customer/123 eller 123.
  const norm = kind === "customer" ? (v.match(/(\d{3,20})$/)?.[1] ?? null) : v;
  if (!norm) return null;
  return createHmac("sha256", key).update(`${kind}:${shopId}:${norm}`).digest("hex").slice(0, 32);
}
