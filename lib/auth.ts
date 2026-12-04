import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Db } from "./db";

/**
 * Brugere, adgangskoder, sessioner og engangslinks. Ren databaselogik uden Next.js,
 * så det kan testes med PGlite. Cookie-håndteringen ligger i lib/session.ts.
 */
const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;

const N = 16384, R = 8, P = 1, LEN = 32;
export const SESSION_DAYS = 30;
export const INVITE_DAYS = 7;
export const MAX_FAILED = 8; // pr. e-mail pr. 15 min
export const MIN_PASSWORD = 10;

export type Role = "admin" | "customer";
export interface User {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  disabled: boolean;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const token = () => randomBytes(32).toString("base64url");
export const normEmail = (e: string) => e.trim().toLowerCase();

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const h = await scrypt(pw, salt, LEN, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 });
  return ["scrypt", N, R, P, salt.toString("base64"), h.toString("base64")].join("$");
}

export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  // Uden gemt hash regnes alligevel en hash, så svartiden ikke afslører om brugeren findes.
  const parts = (stored ?? "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=").split("$");
  const [alg, n, r, p, salt, hash] = parts;
  if (alg !== "scrypt") return false;
  const want = Buffer.from(hash, "base64");
  const got = await scrypt(pw, Buffer.from(salt, "base64"), want.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return stored !== null && got.length === want.length && timingSafeEqual(got, want);
}

export function passwordProblem(pw: string): string | null {
  if (pw.length < MIN_PASSWORD) return `Adgangskoden skal være mindst ${MIN_PASSWORD} tegn.`;
  if (pw.length > 200) return "Adgangskoden er for lang.";
  return null;
}

/* ---------- Brugere ---------- */

export async function createUser(db: Db, input: { email: string; name?: string; role: Role; shopIds?: string[] }): Promise<User> {
  const email = normEmail(input.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Ugyldig e-mail.");
  const [u] = await db.query<User>(
    `insert into ks.users (email, name, role) values ($1, $2, $3)
     on conflict (email) do update set name = coalesce(excluded.name, ks.users.name), role = excluded.role, disabled = false
     returning id, email, name, role, disabled`,
    [email, input.name?.trim() || null, input.role],
  );
  await setUserShops(db, u.id, input.shopIds ?? []);
  return u;
}

export async function setUserShops(db: Db, userId: string, shopIds: string[]): Promise<void> {
  await db.query("delete from ks.user_shops where user_id = $1", [userId]);
  for (const s of [...new Set(shopIds)]) {
    await db.query("insert into ks.user_shops (user_id, shop_id) values ($1, $2) on conflict do nothing", [userId, s]);
  }
}

/** Shops brugeren må se: alle for administratorer, ellers dem der er tildelt. */
export async function shopIdsFor(db: Db, user: User): Promise<string[] | "all"> {
  if (user.role === "admin") return "all";
  return (await db.query<{ shop_id: string }>("select shop_id from ks.user_shops where user_id = $1", [user.id])).map((r) => r.shop_id);
}

/* ---------- Engangslinks ---------- */

/** Laver et invitations- eller nulstillingslink. Tidligere ubrugte links til samme bruger ugyldiggøres. */
export async function createLoginToken(db: Db, userId: string, purpose: "invite" | "reset"): Promise<string> {
  const t = token();
  await db.query("update ks.login_tokens set used_at = now() where user_id = $1 and used_at is null", [userId]);
  await db.query(
    `insert into ks.login_tokens (token_hash, user_id, purpose, expires_at) values ($1, $2, $3, now() + ($4 || ' days')::interval)`,
    [sha(t), userId, purpose, String(INVITE_DAYS)],
  );
  return t;
}

export async function peekLoginToken(db: Db, t: string): Promise<{ email: string; name: string | null; purpose: string } | null> {
  const [r] = await db.query<{ email: string; name: string | null; purpose: string }>(
    `select u.email, u.name, k.purpose from ks.login_tokens k join ks.users u on u.id = k.user_id
     where k.token_hash = $1 and k.used_at is null and k.expires_at > now() and not u.disabled`,
    [sha(t)],
  );
  return r ?? null;
}

/** Bruger linket: sætter adgangskoden og returnerer brugeren (linket kan kun bruges én gang). */
export async function consumeLoginToken(db: Db, t: string, password: string): Promise<User> {
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  const [row] = await db.query<{ user_id: string }>(
    `update ks.login_tokens set used_at = now()
     where token_hash = $1 and used_at is null and expires_at > now()
     returning user_id`,
    [sha(t)],
  );
  if (!row) throw new Error("Linket er udløbet eller allerede brugt. Bed om et nyt.");
  const [u] = await db.query<User>(
    // At sætte adgangskoden logger også ind, så det tæller som et login.
    `update ks.users set password_hash = $2, last_login_at = now() where id = $1 and not disabled returning id, email, name, role, disabled`,
    [row.user_id, await hashPassword(password)],
  );
  if (!u) throw new Error("Brugeren er deaktiveret.");
  await db.query("delete from ks.sessions where user_id = $1", [u.id]); // ny adgangskode logger andre enheder ud
  return u;
}

/* ---------- Login og sessioner ---------- */

export async function login(db: Db, emailIn: string, password: string): Promise<User> {
  const email = normEmail(emailIn);
  const [{ n }] = await db.query<{ n: string }>(
    "select count(*) as n from ks.auth_events where email = $1 and not ok and at > now() - interval '15 minutes'",
    [email],
  );
  if (Number(n) >= MAX_FAILED) throw new Error("For mange forsøg. Vent 15 minutter, og prøv igen.");
  const [u] = await db.query<User & { password_hash: string | null }>(
    "select id, email, name, role, disabled, password_hash from ks.users where email = $1",
    [email],
  );
  const ok = (await verifyPassword(password, u?.password_hash ?? null)) && !!u && !u.disabled;
  await db.query("insert into ks.auth_events (email, ok) values ($1, $2)", [email, ok]);
  await db.query("delete from ks.auth_events where at < now() - interval '30 days'");
  if (!ok) throw new Error("Forkert e-mail eller adgangskode.");
  await db.query("update ks.users set last_login_at = now() where id = $1", [u.id]);
  return { id: u.id, email: u.email, name: u.name, role: u.role, disabled: u.disabled };
}

export async function createSession(db: Db, userId: string): Promise<{ token: string; expires: Date }> {
  const t = token();
  const [r] = await db.query<{ expires_at: Date | string }>(
    `insert into ks.sessions (token_hash, user_id, expires_at) values ($1, $2, now() + ($3 || ' days')::interval) returning expires_at`,
    [sha(t), userId, String(SESSION_DAYS)],
  );
  return { token: t, expires: new Date(r.expires_at) };
}

export async function userForSession(db: Db, t: string | undefined | null): Promise<User | null> {
  if (!t || t.length > 100) return null;
  const [u] = await db.query<User>(
    `update ks.sessions s set last_seen_at = now()
     from ks.users u
     where s.token_hash = $1 and s.expires_at > now() and u.id = s.user_id and not u.disabled
     returning u.id, u.email, u.name, u.role, u.disabled`,
    [sha(t)],
  );
  return u ?? null;
}

export async function deleteSession(db: Db, t: string | undefined | null): Promise<void> {
  if (t) await db.query("delete from ks.sessions where token_hash = $1", [sha(t)]);
}

export async function disableUser(db: Db, userId: string, disabled: boolean): Promise<void> {
  await db.query("update ks.users set disabled = $2 where id = $1", [userId, disabled]);
  if (disabled) await db.query("delete from ks.sessions where user_id = $1", [userId]);
}
