/**
 * Opret en bruger og få et invitationslink (bruges til den første administrator).
 *   npm run user:add -- --email du@firma.dk --navn "Dit navn" --admin
 *   npm run user:add -- --email kunde@shop.dk --shop osterreich
 */
import { directDb } from "../lib/db";
import { createLoginToken, createUser } from "../lib/auth";
import { appUrl } from "../lib/appurl";

try { process.loadEnvFile(".env.local"); } catch {}
const arg = (n: string) => {
  const i = process.argv.indexOf("--" + n);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const shops = process.argv.flatMap((a, i) => (a === "--shop" ? [process.argv[i + 1]] : []));
const db = directDb(process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "");
try {
  const admin = process.argv.includes("--admin");
  const u = await createUser(db, { email: arg("email") ?? "", name: arg("navn"), role: admin ? "admin" : "customer", shopIds: shops });
  const t = await createLoginToken(db, u.id, "invite");
  console.log(`✓ ${u.email} (${admin ? "administrator" : "kunde: " + shops.join(", ")})`);
  console.log(`  Invitationslink (7 dage, én gang): ${appUrl()}/invite/${t}`);
} finally {
  await db.end();
}
