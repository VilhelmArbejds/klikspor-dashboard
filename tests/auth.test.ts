import { describe, expect, it } from "vitest";
import { testDb } from "./pg";
import {
  consumeLoginToken, createLoginToken, createSession, createUser, disableUser, hashPassword, login, MAX_FAILED,
  peekLoginToken, shopIdsFor, userForSession, verifyPassword,
} from "@/lib/auth";

describe("adgangskoder", () => {
  it("hash og tjek", async () => {
    const h = await hashPassword("rigtig-lang-kode");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("rigtig-lang-kode", h)).toBe(true);
    expect(await verifyPassword("forkert-kode!!", h)).toBe(false);
    expect(await verifyPassword("hvadsomhelst", null)).toBe(false);
  });
});

describe("invitation, login og sessioner", () => {
  it("hele forløbet for en kunde", async () => {
    const db = await testDb();
    const u = await createUser(db, { email: " Kunde@Shop.DK ", name: "Kunde", role: "customer", shopIds: ["osterreich"] });
    expect(u.email).toBe("kunde@shop.dk");

    // Kan ikke logge ind før invitationen er brugt
    await expect(login(db, "kunde@shop.dk", "hvadsomhelst")).rejects.toThrow(/Forkert/);

    const t = await createLoginToken(db, u.id, "invite");
    expect(await peekLoginToken(db, t)).toMatchObject({ email: "kunde@shop.dk", purpose: "invite" });
    await expect(consumeLoginToken(db, t, "kort")).rejects.toThrow(/mindst/);
    await consumeLoginToken(db, t, "en-god-lang-kode");
    await expect(consumeLoginToken(db, t, "en-anden-lang-kode")).rejects.toThrow(/udløbet eller allerede brugt/);
    expect(await peekLoginToken(db, t)).toBeNull();

    const me = await login(db, "KUNDE@shop.dk", "en-god-lang-kode");
    const s = await createSession(db, me.id);
    expect((await userForSession(db, s.token))?.email).toBe("kunde@shop.dk");
    expect(await userForSession(db, s.token + "x")).toBeNull();
    expect(await shopIdsFor(db, me)).toEqual(["osterreich"]);

    // Deaktivering logger ud med det samme
    await disableUser(db, u.id, true);
    expect(await userForSession(db, s.token)).toBeNull();
    await expect(login(db, "kunde@shop.dk", "en-god-lang-kode")).rejects.toThrow(/Forkert/);
  });

  it("nyt link ugyldiggør det gamle og logger andre enheder ud", async () => {
    const db = await testDb();
    const u = await createUser(db, { email: "a@klikspor.dk", role: "admin" });
    await consumeLoginToken(db, await createLoginToken(db, u.id, "invite"), "foerste-kode-123");
    const s = await createSession(db, u.id);
    const old = await createLoginToken(db, u.id, "reset");
    const fresh = await createLoginToken(db, u.id, "reset");
    expect(await peekLoginToken(db, old)).toBeNull();
    await consumeLoginToken(db, fresh, "anden-kode-12345");
    expect(await userForSession(db, s.token)).toBeNull();
    expect(await shopIdsFor(db, u)).toBe("all");
  });

  it("begrænser gentagne forkerte forsøg", async () => {
    const db = await testDb();
    const u = await createUser(db, { email: "b@shop.dk", role: "customer" });
    await consumeLoginToken(db, await createLoginToken(db, u.id, "invite"), "korrekt-kode-123");
    for (let i = 0; i < MAX_FAILED; i++) await expect(login(db, "b@shop.dk", "forkert")).rejects.toThrow(/Forkert/);
    await expect(login(db, "b@shop.dk", "korrekt-kode-123")).rejects.toThrow(/For mange forsøg/);
  });

  it("udløbne sessioner og links virker ikke", async () => {
    const db = await testDb();
    const u = await createUser(db, { email: "c@shop.dk", role: "customer" });
    const t = await createLoginToken(db, u.id, "invite");
    await db.query("update ks.login_tokens set expires_at = now() - interval '1 minute'");
    expect(await peekLoginToken(db, t)).toBeNull();
    const s = await createSession(db, u.id);
    await db.query("update ks.sessions set expires_at = now() - interval '1 minute'");
    expect(await userForSession(db, s.token)).toBeNull();
  });
});
