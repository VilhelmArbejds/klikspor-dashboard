import { directDb } from "../lib/db";
import { migrate } from "../lib/migrate";

try { process.loadEnvFile(".env.local"); } catch {}
const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error("Sæt DIRECT_URL i .env.local");
const db = directDb(url);
try {
  const applied = await migrate(db);
  console.log(applied.length ? `Kørt: ${applied.join(", ")}` : "Databasen er allerede opdateret.");
} finally {
  await db.end();
}
