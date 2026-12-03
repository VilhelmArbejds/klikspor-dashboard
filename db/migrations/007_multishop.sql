-- Multi-shop: platformens shop-domæne (fx xxx.myshopify.com) og API-nøgler pr. shop.
-- client_secret gemmes krypteret (AES-256-GCM) med nøglen i miljøvariablen KLIKSPOR_SECRET_KEY.
alter table ks.shops add column if not exists platform_domain text unique;
update ks.shops set platform_domain = 'tz1cvy-jx.myshopify.com' where id = 'osterreich' and platform_domain is null;

create table if not exists ks.shop_credentials (
  shop_id            text primary key references ks.shops(id) on delete cascade,
  client_id          text not null,
  client_secret_enc  text not null,
  scopes             text[] not null default '{}',
  webhooks_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
alter table ks.shop_credentials enable row level security;
