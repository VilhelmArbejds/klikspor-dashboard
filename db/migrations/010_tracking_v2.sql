-- Tracking v2: idempotente touches, sekundære nøgler (Shopifys klient-id og kunde-id som pseudonyme hashes)
-- og markering af sessioner, der startede inde på shoppen (fx samtykke givet på side 2).
alter table ks.touchpoints add column if not exists touch_id text;
alter table ks.touchpoints add column if not exists client_ref text;
alter table ks.touchpoints add column if not exists customer_ref text;
alter table ks.touchpoints add column if not exists internal_start boolean not null default false;
alter table ks.touchpoints add column if not exists received_at timestamptz not null default now();
create unique index if not exists touchpoints_touch_id_idx on ks.touchpoints (shop_id, touch_id) where touch_id is not null;
create index if not exists touchpoints_client_idx on ks.touchpoints (shop_id, client_ref) where client_ref is not null;
create index if not exists touchpoints_customer_idx on ks.touchpoints (shop_id, customer_ref) where customer_ref is not null;

alter table ks.order_links add column if not exists client_ref text;
alter table ks.order_links add column if not exists customer_ref text;
create index if not exists order_links_customer_idx on ks.order_links (shop_id, customer_ref) where customer_ref is not null;
create index if not exists order_links_visitor_idx on ks.order_links (shop_id, visitor_id);
