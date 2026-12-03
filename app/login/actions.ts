"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { consumeLoginToken, login } from "@/lib/auth";
import { endSession, safeNext, startSession } from "@/lib/session";

export type FormState = { error: string } | null;

export async function loginAction(_prev: FormState, form: FormData): Promise<FormState> {
  let ok = false;
  try {
    const u = await login(db(), String(form.get("email") ?? ""), String(form.get("password") ?? ""));
    await startSession(u.id);
    ok = true;
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (ok) redirect(safeNext(String(form.get("next") ?? "/")));
  return null;
}

export async function setPasswordAction(_prev: FormState, form: FormData): Promise<FormState> {
  const pw = String(form.get("password") ?? "");
  if (pw !== String(form.get("password2") ?? "")) return { error: "De to adgangskoder er ikke ens." };
  let ok = false;
  try {
    const u = await consumeLoginToken(db(), String(form.get("token") ?? ""), pw);
    await startSession(u.id);
    ok = true;
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (ok) redirect("/");
  return null;
}

export async function logoutAction(): Promise<void> {
  await endSession();
  redirect("/login");
}
