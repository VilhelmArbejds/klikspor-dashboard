# Klikspor-dashboard

Attribution for danske webshops. Trin 1: first-party indsamling med samtykke, kobling til ordrer, ordresync og afstemning mod shoppens egne tal. Pilot: osterreich.dk (Shopify).

Arkitektur og datamodel: se projektdokumentet `claude/dashboard-arkitektur.md` i Klikspor-projektet.

## Sådan hænger det sammen

```
Besøg med samtykke → Shopify custom pixel (shopify/custom-pixel.js) → /api/e → ks.touchpoints
Køb               → pixel checkout_completed → /api/o ──────────────┐
                  → cart attribute _ks_vid (shopify/klikspor-cart.liquid) → ordren ─┴→ ks.order_links
Shopify-webhooks + natlig sync (/api/cron/sync) → ks.orders, ks.refunds, ks.recon_daily
/status           → kanaler pr. model, ordrer med rejse, afstemning, seneste kilder
```

- Kun kildeoplysninger gemmes: tilfældigt besøgs-id, tidspunkt, UTM, *typen* af klik-id, affiliate-partner-id, henvisningens værtsnavn. Ingen IP, ingen kundedata, ingen varer.
- Ordrer uden kobling tælles som **Ukendt**, så summen altid er shoppens tal.
- Beløb er nettosalg ekskl. moms og fragt (som Shopifys salgsrapport). Gavekort, testordrer og andre salgskanaler (fx POS i butikken) er udeladt.
- Kanalregler: `lib/channels.ts`. Modeller: `lib/attribution.ts`. Begge er dækket af tests.

## Opsætning (første gang)

1. **Miljøvariabler.** Kopiér `.env.example` til `.env.local` og udfyld:
   - `DATABASE_URL` og `DIRECT_URL` fra Supabase → *Connect* (Transaction pooler, port 6543 / Session pooler, port 5432).
   - `SHOPIFY_SHOP`, `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET` fra appen i Shopify Dev Dashboard (scopes `read_orders`, `read_all_orders`, `read_reports`).
   - `KLIKSPOR_PASSWORD` (adgangskode til /status) og `CRON_SECRET` (en lang tilfældig streng).
2. `npm install` og `npm run migrate` (opretter tabellerne i schemaet `ks`).
3. `npm run shopify:setup` tjekker adgangen, viser `shop_key`, henter ordrer og afstemmer mod Shopify.
4. **Vercel:** importér repoet, sæt de samme miljøvariabler (undtagen `DIRECT_URL`), deploy. Regionen er Frankfurt (`vercel.json`).
5. `npm run shopify:setup -- https://klikspor-dashboard.vercel.app` opretter webhooks.
6. Collectoren er fælles for alle shops (`klikspor-dashboard.vercel.app`, senere et Klikspor-domæne). Et subdomæne på shoppens eget domæne (CNAME) er ikke nødvendigt.
7. **Pixel:** Shopify → Indstillinger → Kundehændelser → *Tilføj tilpasset pixel* "Klikspor". Indsæt `shopify/custom-pixel.js` med jeres `shop_key`. Kundens privatliv: *Påkrævet*, Analyse + Markedsføring. Gem og *Forbind*.
8. **Tema:** opret snippet `klikspor-cart` med indholdet af `shopify/klikspor-cart.liquid`, og indsæt `{% render 'klikspor-cart' %}` lige før `</body>` i `layout/theme.liquid`.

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
| `npm run shopify:setup [-- url]` | tjek Shopify, hent ordrer, opret webhooks |
| `npm run sync [-- dage]` | manuel sync og afstemning |
