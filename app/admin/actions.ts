"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { addShopifyShop, type AddShopResult } from "@/lib/onboarding";
import { nightlyForShop } from "@/lib/nightly";
import { appUrl } from "@/lib/appurl";
import { hasSecretKey } from "@/lib/secrets";
import type { Shop } from "@/lib/collect";

export type AddState = { ok: true; result: AddShopResult } | { ok: false; error: string } | null;

export async function addShopAction(_prev: AddState, form: FormData): Promise<AddState> {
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
  const id = String(form.get("shopId") ?? "");
  const d = db();
  const [shop] = await d.query<Shop>("select * from ks.shops where id = $1 and not is_demo", [id]);
  if (shop) await nightlyForShop(d, shop);
  revalidatePath("/admin");
}
