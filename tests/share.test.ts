import { expect, it } from "vitest";
import { testDb } from "./pg";
import { createShareLink, listShareLinks, resolveShareLink, revokeShareLink } from "@/lib/share";

it("delelink virker for sin shop, kan trækkes tilbage og udløber", async () => {
  const db = await testDb();
  const token = await createShareLink(db, "osterreich", null, 30, "Revisor");
  expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(await resolveShareLink(db, token)).toBe("osterreich");
  expect(await resolveShareLink(db, token + "x")).toBeNull();
  expect(await resolveShareLink(db, "../etc")).toBeNull();
  const [l] = await listShareLinks(db);
  expect(l.label).toBe("Revisor");
  expect(l.last_used_at).not.toBeNull();
  await revokeShareLink(db, l.token_hash);
  expect(await resolveShareLink(db, token)).toBeNull();

  const old = await createShareLink(db, "osterreich", null, 30);
  await db.query("update ks.share_links set expires_at = now() - interval '1 minute' where revoked_at is null");
  expect(await resolveShareLink(db, old)).toBeNull();
});
