-- Klikspor-dashboard, trin 1: indsamling, ordrer og afstemning.
-- Alt ligger i schema "ks", som Supabase ikke udstiller via sit Data API.
-- RLS er slået til uden politikker, så anon/authenticated-roller intet kan læse, hvis schemaet en dag udstilles.

create schema if not exists ks;

create table if not exists ks.shops (
  id             text primary key,                 -- kort slug, fx 'osterreich'
  name           text not null,
  domain         text not null,                    -- primært domæne uden www, fx 'osterreich.dk'
  own_hosts      text[] not null default '{}',     -- egne værter (www, myshopify, ks-subdomæne): ikke en henvisning
  platform       text not null check (platform in ('shopify', 'woocommerce', 'other')),
  shop_key       uuid not null unique default gen_random_uuid(),  -- offentlig nøgle i pixelen
  currency       text not null default 'DKK',
  vat_rate       numeric(5,4) not null default 0.25,
  timezone       text not null default 'Europe/Copenhagen',
  order_sources  text[] not null default '{web}', -- Shopify source_name der tæller som onlinesalg
  lookback_days  integer not null default 30 check (lookback_days between 1 and 90),
  is_demo        boolean not null default false,
  created_at     timestamptz not null default now()
);

-- Et touchpoint er starten på en session eller et skift af kilde midt i en session.
-- Vi gemmer kun kildeoplysninger: ingen IP, ingen user agent, intet om kurv eller kunde.
create table if not exists ks.touchpoints (
  id              bigint generated always as identity primary key,
  shop_id         text not null references ks.shops(id) on delete cascade,
  visitor_id      text not null,
  session_id      text not null,
  occurred_at     timestamptz not null default now(),
  landing_host    text,
  landing_path    text,
  utm_source      text,
  utm_medium      text,
  utm_campaign    text,
  utm_content     text,
  utm_term        text,
  utm_id          text,
  click_id_types  text[] not null default '{}',   -- fx {gclid,fbclid}; værdierne gemmes ikke
  aff_params      jsonb not null default '{}',    -- fx {"pacid":"12345"}; netværkets partner-id
  referrer_host   text,
  new_session     boolean not null default true,
  consent         jsonb not null default '{}',    -- samtykke-snapshot fra Shopify
  is_test         boolean not null default false  -- KSTEST-værdier eller utm_source=klikspor
);
create index if not exists touchpoints_visitor_idx on ks.touchpoints (shop_id, visitor_id, occurred_at);
create index if not exists touchpoints_time_idx on ks.touchpoints (shop_id, occurred_at);

-- Shoppens ordrer er facit. Beløb er ekskl. moms; refusioner ligger i ks.refunds på refusionsdatoen.
create table if not exists ks.orders (
  shop_id            text not null references ks.shops(id) on delete cascade,
  order_id           text not null,               -- platformens numeriske id
  order_name         text,                        -- fx #1042
  created_at         timestamptz not null,
  source_name        text,                        -- web, pos, shopify_draft_order ...
  is_test            boolean not null default false,
  cancelled_at       timestamptz,
  financial_status   text,
  currency           text not null,
  taxes_included     boolean,
  gross_ex_vat       numeric(12,2) not null,      -- varer før rabat
  discounts_ex_vat   numeric(12,2) not null,      -- rabat på varer
  shipping_ex_vat    numeric(12,2) not null default 0,
  total_incl_vat     numeric(12,2) not null,      -- det kunden betalte oprindeligt
  discount_codes     text[] not null default '{}',
  tags               text[] not null default '{}',
  ks_vid             text,                        -- besøgs-id fra cart attribute (_ks_vid)
  shopify_journey    jsonb,                       -- Shopifys egen kildeopsummering, kun til sammenligning
  updated_at         timestamptz,
  synced_at          timestamptz not null default now(),
  primary key (shop_id, order_id)
);
create index if not exists orders_time_idx on ks.orders (shop_id, created_at);

create table if not exists ks.refunds (
  shop_id          text not null references ks.shops(id) on delete cascade,
  refund_id        text not null,
  order_id         text not null,
  created_at       timestamptz not null,
  returns_ex_vat   numeric(12,2) not null,        -- returnerede varer ekskl. moms (som Shopifys "returneringer")
  shipping_ex_vat  numeric(12,2) not null default 0,
  primary key (shop_id, refund_id)
);
create index if not exists refunds_order_idx on ks.refunds (shop_id, order_id);

-- Kobling mellem ordre og besøgs-id. Begge veje gemmes, så vi kan måle, hvor robust hver er.
create table if not exists ks.order_links (
  shop_id     text not null references ks.shops(id) on delete cascade,
  order_id    text not null,
  visitor_id  text not null,
  method      text not null check (method in ('pixel', 'cart_attribute')),
  consent     jsonb not null default '{}',
  linked_at   timestamptz not null default now(),
  primary key (shop_id, order_id, method)
);

create table if not exists ks.sync_runs (
  id           bigint generated always as identity primary key,
  shop_id      text not null references ks.shops(id) on delete cascade,
  kind         text not null,                     -- webhook, nightly, manual, recon
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  ok           boolean,
  orders       integer,
  message      text
);

-- Afstemning pr. dag mod platformens egen rapport (ShopifyQL), hvis den kan hentes.
create table if not exists ks.recon_daily (
  shop_id           text not null references ks.shops(id) on delete cascade,
  day               date not null,
  ks_orders         integer not null,
  ks_net_ex_vat     numeric(12,2) not null,
  shop_orders       integer,
  shop_net_ex_vat   numeric(12,2),
  checked_at        timestamptz not null default now(),
  note              text,
  primary key (shop_id, day)
);

alter table ks.shops       enable row level security;
alter table ks.touchpoints enable row level security;
alter table ks.orders      enable row level security;
alter table ks.refunds     enable row level security;
alter table ks.order_links enable row level security;
alter table ks.sync_runs   enable row level security;
alter table ks.recon_daily enable row level security;

create table if not exists ks.migrations (
  name        text primary key,
  applied_at  timestamptz not null default now()
);
