# Klikspor-dashboard

Attribution for danske webshops. Trin 1: first-party indsamling med samtykke, kobling til ordrer, ordresync og afstemning mod shoppens egne tal. Pilot: osterreich.dk (Shopify).

Arkitektur og datamodel: se projektdokumentet `claude/dashboard-arkitektur.md` i Klikspor-projektet.

## Sådan hænger det sammen

```
Besøg med samtykke → Shopify custom pixel (lib/pixel.ts) → /api/e → ks.touchpoints
Køb               → pixel checkout_completed → /api/o ──────────────┐
                  → cart attribute _ks_vid (theme-snippet) → ordren ─┴→ ks.order_links
Shopify-webhooks (alle shops) + natlig sync (/api/cron/sync) → ks.orders, ks.refunds, ks.recon_daily
/        → dashboard med shopvælger
/admin   → shops, Tilføj shop, pixelkode pr. shop
/status  → teknisk status (afstemning pr. dag, seneste kilder, kørsler)
```

- Kun kildeoplysninger gemmes: tilfældigt besøgs-id, tidspunkt, UTM, *typen* af klik-id, affiliate-partner-id, henvisningens værtsnavn. Ingen IP, ingen kundedata, ingen varer.
- Ordrer uden kobling tælles som **Ukendt**, så summen altid er shoppens tal.
- Beløb er nettosalg ekskl. moms og fragt (som Shopifys salgsrapport). Gavekort, testordrer og andre salgskanaler (fx POS i butikken) er udeladt.
- Kanalregler: `lib/channels.ts`. Modeller: `lib/attribution.ts`. Begge er dækket af tests.

## Opsætning

**Første gang (Klikspor selv):**
1. Kopiér `.env.example` til `.env.local` og udfyld `DATABASE_URL`, `DIRECT_URL`, `CRON_SECRET` og `KLIKSPOR_SECRET_KEY` (64 hex-tegn: `openssl rand -hex 32`).
2. `npm install` og `npm run migrate`.
3. Vercel: importér repoet og sæt de samme miljøvariabler (undtagen `DIRECT_URL`). Region Frankfurt (`vercel.json`).
4. Første administrator: `npm run user:add -- --email du@firma.dk --navn "Navn" --admin` giver et invitationslink. Flere brugere (team og kunder) inviteres fra `/admin`.
5. Valgfrit: `npm run seed:demo` opretter demo-shoppen til salg.

**Login:** administratorer ser alle shops, `/admin` og `/status`; kunder ser kun dashboardet for deres egne shops. Invitations- og nulstillingslinks laves på `/admin` og sendes manuelt (gyldige 7 dage, én gang). Adgangskoder hashes med scrypt; sessioner i httpOnly-cookie (30 dage).

**Ny shop (ingen kode, ingen DNS):** gå til `/admin` → *Tilføj Shopify-shop*.
- Kunden opretter en app i Shopify Dev Dashboard (scopes `read_orders, read_reports`) og installerer den.
- Indsæt myshopify-domæne, Client ID og Client secret. Klikspor tjekker nøglerne, gemmer dem krypteret, opretter webhooks, henter ordrer og afstemmer mod Shopify.
- Kopiér pixelkode og theme-snippet fra shoppens kort og installer dem (står trin for trin på siden).
- Samme kan gøres fra kommandolinjen: `npm run shop:add -- --domain xxx.myshopify.com --client-id … --client-secret … [--moms-udledt]`.

## Test af trin 1

- `npm test`: kanalregler, modeller (hver model summer til shoppens tal), indsamling, pixel og Shopify-omregning.
- Kontrollerede testrejser på shoppen med `KSTEST`-værdier eller `utm_source=klikspor` (markeres som test). Testordrer tagges `klikspor-test`.
- /status viser afstemning pr. dag mod Shopify, koblingsrate pr. metode og hver ordres rejse.

## Kommandoer

| | |
|---|---|
| `npm run dev` | lokal udvikling |
| `npm test` | tests (PGlite, ingen database nødvendig) |
| `npm run migrate` | kør nye migrationer |
| `npm run shop:add -- …` | tilføj/opdatér en Shopify-shop (som /admin) |
| `npm run sync` | natlig kørsel for alle shops nu |
| `npm run seed:demo` | genskab demo-shoppen |
| `npm run user:add -- …` | opret bruger og få invitationslink |
