import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";
import { createSession, deleteSession, userForSession, type User } from "./auth";

/** Next.js-limen omkring lib/auth: sessions-cookie og adgangskrav på sider og server actions. */
export const COOKIE = "ks_session";

export async function currentUser(): Promise<User | null> {
  const jar = await cookies();
  return userForSession(db(), jar.get(COOKIE)?.value);
}

export async function requireUser(next = "/"): Promise<User> {
  const u = await currentUser();
  if (!u) redirect("/login?next=" + encodeURIComponent(next));
  return u;
}

export async function requireAdmin(next = "/admin"): Promise<User> {
  const u = await requireUser(next);
  if (u.role !== "admin") redirect("/");
  return u;
}

export async function startSession(userId: string): Promise<void> {
  const { token, expires } = await createSession(db(), userId);
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  await deleteSession(db(), jar.get(COOKIE)?.value);
  jar.delete(COOKIE);
}

/** Kun relative stier må bruges som ?next=, så login ikke kan sende videre til et fremmed domæne. */
export function safeNext(n: string | null | undefined): string {
  return n && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/";
}
