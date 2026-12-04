-- Sundhedstjek pr. shop: seneste resultat og hvornår der sidst blev sendt en alarm.
create table if not exists ks.shop_health (
  shop_id      text primary key references ks.shops(id) on delete cascade,
  checked_at   timestamptz not null default now(),
  issues       jsonb not null default '[]'::jsonb,
  signature    text not null default '',
  notified_at  timestamptz
);
alter table ks.shop_health enable row level security;
