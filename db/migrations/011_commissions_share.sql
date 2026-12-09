-- Provision fra affiliate-netværk (uploadet som CSV) og delelinks til læseadgang uden login.
create table if not exists ks.commission_uploads (
  id          bigserial primary key,
  shop_id     text not null references ks.shops(id) on delete cascade,
  network     text not null,
  filename    text,
  rows        int not null default 0,
  matched     int not null default 0,
  uploaded_by uuid references ks.users(id) on delete set null,
  uploaded_at timestamptz not null default now()
);
create table if not exists ks.commissions (
  shop_id      text not null references ks.shops(id) on delete cascade,
  network      text not null,
  order_ref    text not null,               -- ordre-id som netværket kender det (fx 1014 eller #1014)
  order_id     text,                        -- Shopify-ordren, når den er fundet
  claimed_at   timestamptz,
  commission   numeric,                     -- provision i DKK (som netværket opgør den)
  order_amount numeric,                     -- ordrebeløb ifølge netværket
  status       text not null default 'ukendt', -- godkendt | afventer | afvist | ukendt
  partner      text,
  upload_id    bigint references ks.commission_uploads(id) on delete cascade,
  primary key (shop_id, network, order_ref)
);
create index if not exists commissions_order_idx on ks.commissions (shop_id, order_id);

create table if not exists ks.share_links (
  token_hash   text primary key,
  shop_id      text not null references ks.shops(id) on delete cascade,
  label        text,
  created_by   uuid references ks.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  last_used_at timestamptz
);
alter table ks.commission_uploads enable row level security;
alter table ks.commissions enable row level security;
alter table ks.share_links enable row level security;
