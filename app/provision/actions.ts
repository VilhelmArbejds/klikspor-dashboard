"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { shopIdsFor } from "@/lib/auth";
import { NETWORKS, parseCommissionCsv, storeCommissions, networkName } from "@/lib/commissions";
import type { Shop } from "@/lib/collect";

export type UploadState = { ok: true; text: string } | { ok: false; error: string } | null;

const MAX_BYTES = 5 * 1024 * 1024;

async function shopFor(shopId: string) {
  const user = await requireUser("/provision");
  const d = db();
  const allowed = await shopIdsFor(d, user);
  if (allowed !== "all" && !allowed.includes(shopId)) throw new Error("Ingen adgang til shoppen.");
  const [shop] = await d.query<Shop>("select * from ks.shops where id = $1", [shopId]);
  if (!shop) throw new Error("Ukendt shop.");
  return { user, d, shop };
}

/** Upload af en salgs-/provisionseksport fra et affiliate-netværk (CSV). */
export async function uploadCommissionsAction(_prev: UploadState, form: FormData): Promise<UploadState> {
  try {
    const { user, d, shop } = await shopFor(String(form.get("shopId") ?? ""));
    const network = String(form.get("network") ?? "");
    if (!NETWORKS.some((n) => n.id === network)) return { ok: false, error: "Vælg netværk." };
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Vælg en CSV-fil." };
    if (file.size > MAX_BYTES) return { ok: false, error: "Filen er større end 5 MB. Eksportér en kortere periode." };
    const text = await file.text();
    const parsed = parseCommissionCsv(text);
    if (parsed.missing.includes("ordre-id")) {
      return { ok: false, error: "Fandt ingen kolonne med ordre-id. Kolonnen skal hedde fx \"Ordre-ID\", \"Ordrenummer\" eller \"Order Ref\"." };
    }
    if (!parsed.rows.length) return { ok: false, error: "Filen indeholder ingen ordrer." };
    const r = await storeCommissions(d, shop, network, file.name, parsed.rows, user.id);
    revalidatePath("/provision");
    return {
      ok: true,
      text: `${networkName(network)}: ${r.rows} ordrer læst, ${r.matched} fundet i Shopify.`
        + (parsed.missing.includes("provision") ? " Ingen provisionskolonne fundet, så beløb vises som 0 kr." : "")
        + (parsed.skipped ? ` ${parsed.skipped} linjer uden ordre-id sprunget over.` : ""),
    };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function deleteUploadAction(form: FormData): Promise<void> {
  const { d, shop } = await shopFor(String(form.get("shopId") ?? ""));
  await d.query("delete from ks.commission_uploads where id = $1 and shop_id = $2", [Number(form.get("uploadId")), shop.id]);
  revalidatePath("/provision");
}
