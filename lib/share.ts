import { createHash, randomBytes } from "node:crypto";
import type { Db } from "./db";

/**
 * Delelinks: læseadgang til ét shop-dashboard uden login, fx til ledelse, bureau eller revisor.
 * Kun administratorer kan oprette dem. Tokenet gemmes kun som hash, udløber og kan tilbagekaldes.
 */
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

export async function createShareLink(db: Db, shopId: string, userId: string | null, days = 30, label?: string): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  await db.query(
    "insert into ks.share_links (token_hash, shop_id, label, created_by, expires_at) values ($1, $2, $3, $4, now() + ($5 || ' days')::interval)",
    [sha(token), shopId, label?.slice(0, 80) || null, userId, String(days)],
  );
  return token;
}

/** Shoppens id for et gyldigt token, ellers null. Registrerer seneste brug. */
export async function resolveShareLink(db: Db, token: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const rows = await db.query<{ shop_id: string }>(
    `update ks.share_links set last_used_at = now()
     where token_hash = $1 and revoked_at is null and expires_at > now() returning shop_id`,
    [sha(token)],
  );
  return rows[0]?.shop_id ?? null;
}

export async function listShareLinks(db: Db) {
  return db.query<{ token_hash: string; shop_id: string; label: string | null; created_at: Date; expires_at: Date; last_used_at: Date | null }>(
    "select token_hash, shop_id, label, created_at, expires_at, last_used_at from ks.share_links where revoked_at is null and expires_at > now() order by created_at desc",
  );
}

export async function revokeShareLink(db: Db, tokenHash: string) {
  await db.query("update ks.share_links set revoked_at = now() where token_hash = $1", [tokenHash]);
}
