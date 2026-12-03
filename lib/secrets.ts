import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Kryptering af API-hemmeligheder i databasen (AES-256-GCM).
 * Nøglen ligger kun i miljøvariablen KLIKSPOR_SECRET_KEY (32 bytes, hex eller base64), aldrig i databasen.
 */
function key(): Buffer {
  const raw = process.env.KLIKSPOR_SECRET_KEY ?? "";
  const k = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("KLIKSPOR_SECRET_KEY mangler eller er ikke 32 bytes (64 hex-tegn)");
  return k;
}

export function hasSecretKey(): boolean {
  try {
    key();
    return true;
  } catch {
    return false;
  }
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

export function decrypt(enc: string): string {
  const [v, iv, tag, ct] = enc.split(":");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("Ukendt krypteringsformat");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}
