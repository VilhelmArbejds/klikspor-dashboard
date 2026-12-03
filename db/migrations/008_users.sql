-- Brugerlogin. Administratorer (Klikspor) ser alle shops og /admin; kunder kun deres egne shops.
create table if not exists ks.users (
  id             uuid primary key default gen_random_uuid(),
  email          text not null unique check (email = lower(email)),
  name           text,
  role           text not null default 'customer' check (role in ('admin', 'customer')),
  password_hash  text,                        -- scrypt; null indtil invitationen er brugt
  disabled       boolean not null default false,
  created_at     timestamptz not null default now(),
  last_login_at  timestamptz
);

create table if not exists ks.user_shops (
  user_id  uuid not null references ks.users(id) on delete cascade,
  shop_id  text not null references ks.shops(id) on delete cascade,
  primary key (user_id, shop_id)
);

-- Kun en hash af sessions-tokenet gemmes; selve tokenet ligger i brugerens cookie.
create table if not exists ks.sessions (
  token_hash    text primary key,
  user_id       uuid not null references ks.users(id) on delete cascade,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  last_seen_at  timestamptz not null default now()
);
create index if not exists sessions_user_idx on ks.sessions (user_id);

-- Engangslinks til invitation og ny adgangskode (hash af tokenet).
create table if not exists ks.login_tokens (
  token_hash  text primary key,
  user_id     uuid not null references ks.users(id) on delete cascade,
  purpose     text not null check (purpose in ('invite', 'reset')),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz
);

-- Loginforsøg til begrænsning (kun e-mail og udfald; ingen IP).
create table if not exists ks.auth_events (
  id     bigint generated always as identity primary key,
  email  text not null,
  ok     boolean not null,
  at     timestamptz not null default now()
);
create index if not exists auth_events_email_idx on ks.auth_events (email, at);

alter table ks.users        enable row level security;
alter table ks.user_shops   enable row level security;
alter table ks.sessions     enable row level security;
alter table ks.login_tokens enable row level security;
alter table ks.auth_events  enable row level security;
