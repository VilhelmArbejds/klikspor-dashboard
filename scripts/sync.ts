/** Manuel natlig kørsel for alle shops: npm run sync */
import { directDb } from "../lib/db";
import { nightlyAll } from "../lib/nightly";

try { process.loadEnvFile(".env.local"); } catch {}
const db = directDb(process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "");
try {
  for (const r of await nightlyAll(db)) console.log(r);
} finally {
  await db.end();
}
