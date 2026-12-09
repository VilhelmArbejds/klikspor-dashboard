"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { addShopifyShop, type AddShopResult } from "@/lib/onboarding";
import { nightlyForShop } from "@/lib/nightly";
import { appUrl } from "@/lib/appurl";
import { hasSecretKey } from "@/lib/secrets";
import type { Shop } from "@/lib/collect";
import { requireAdmin } from "@/lib/session";
import { createLoginToken, createUser, disableUser, type Role } from "@/lib/auth";
import { createShareLink, revokeShareLink } from "@/lib/share";

export type AddState = { ok: true; result: AddShopResult } | { ok: false; error: string } | null;

export async function addShopAction(_prev: AddState, form: FormData): Promise<AddState> {
  await requireAdmin();
  if (!hasSecretKey()) return { ok: false, error: "KLIKSPOR_SECRET_KEY er ikke sat i Vercel. Nøgler kan ikke gemmes sikkert uden den." };
  try {
    const result = await addShopifyShop(
      db(),
      {
        platformDomain: String(form.get("platformDomain") ?? ""),
        clientId: String(form.get("clientId") ?? ""),
        clientSecret: String(form.get("clientSecret") ?? ""),
        name: String(form.get("name") ?? ""),
        deriveVat: form.get("deriveVat") === "on",
      },
      appUrl(),
    );
    revalidatePath("/admin");
    revalidatePath("/");
    return { ok: true, result };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function syncShopAction(form: FormData): Promise<void> {
  await requireAdmin();
  const id = String(form.get("shopId") ?? "");
  const d = db();
  const [shop] = await d.query<Shop>("select * from ks.shops where id = $1 and not is_demo", [id]);
  if (shop) await nightlyForShop(d, shop);
  revalidatePath("/admin");
}

export type LinkState = { ok: true; link: string; email: string } | { ok: false; error: string } | null;

/** Opretter (eller opdaterer) en bruger og laver et invitationslink, som I selv sender til personen. */
export async function inviteUserAction(_prev: LinkState, form: FormData): Promise<LinkState> {
  await requireAdmin();
  try {
    const role = (form.get("role") === "admin" ? "admin" : "customer") as Role;
    const shopIds = form.getAll("shops").map(String);
    if (role === "customer" && !shopIds.length) return { ok: false, error: "Vælg mindst én shop til kunden." };
    const u = await createUser(db(), {
      email: String(form.get("email") ?? ""),
      name: String(form.get("name") ?? ""),
      role,
      shopIds: role === "admin" ? [] : shopIds,
    });
    const t = await createLoginToken(db(), u.id, "invite");
    revalidatePath("/admin");
    return { ok: true, link: `${appUrl()}/invite/${t}`, email: u.email };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function resetLinkAction(_prev: LinkState, form: FormData): Promise<LinkState> {
  await requireAdmin();
  const userId = String(form.get("userId") ?? "");
  const t = await createLoginToken(db(), userId, "reset");
  return { ok: true, link: `${appUrl()}/invite/${t}`, email: String(form.get("email") ?? "") };
}

export async function toggleUserAction(form: FormData): Promise<void> {
  const me = await requireAdmin();
  const userId = String(form.get("userId") ?? "");
  if (userId === me.id) return; // man kan ikke deaktivere sig selv
  await disableUser(db(), userId, form.get("disable") === "1");
  revalidatePath("/admin");
}

export type ShareState = { ok: true; link: string } | { ok: false; error: string } | null;

/** Delelink med læseadgang til én shop i 30 dage. Linket vises kun én gang. */
export async function createShareAction(_prev: ShareState, form: FormData): Promise<ShareState> {
  const me = await requireAdmin();
  const shopId = String(form.get("shopId") ?? "");
  const [shop] = await db().query<{ id: string }>("select id from ks.shops where id = $1", [shopId]);
  if (!shop) return { ok: false, error: "Ukendt shop." };
  const token = await createShareLink(db(), shopId, me.id, 30, String(form.get("label") ?? ""));
  revalidatePath("/admin");
  return { ok: true, link: `${appUrl()}/del/${token}` };
}

export async function revokeShareAction(form: FormData): Promise<void> {
  await requireAdmin();
  await revokeShareLink(db(), String(form.get("hash") ?? ""));
  revalidatePath("/admin");
}
