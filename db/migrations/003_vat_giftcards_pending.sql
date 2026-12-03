-- Fund fra første afstemning mod osterreich.dk (3. dec. 2026):
-- 1) Shopify beregner ingen moms på ordrerne. derive_vat = true får Klikspor til selv at trække momsen ud med vat_rate.
-- 2) Ordrer, der kun består af gavekort, tæller ikke som ordrer i Shopify, men refusion af gavekort tæller som returnering.
-- 3) Refusioner, hvor pengene endnu ikke er sendt (pending), bogføres først, når de er gennemført.

alter table ks.shops   add column if not exists derive_vat boolean not null default false;
alter table ks.orders  add column if not exists giftcard_only boolean not null default false;
alter table ks.orders  add column if not exists vat_derived boolean not null default false;
alter table ks.refunds add column if not exists giftcard_amount numeric(12,2) not null default 0;
alter table ks.refunds add column if not exists pending boolean not null default false;

update ks.shops set derive_vat = true where id = 'osterreich';
