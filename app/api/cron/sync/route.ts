import { db } from "@/lib/db";
import { nightlyAll } from "@/lib/nightly";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Natlig kørsel (Vercel Cron) for alle shops: sync, afstemning og sletning af touchpoints ældre end 13 måneder. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("nej", { status: 401 });
  return Response.json({ shops: await nightlyAll(db()) });
}
