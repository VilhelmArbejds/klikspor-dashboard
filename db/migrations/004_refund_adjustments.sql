-- Shopify bogfører penge refunderet uden varer (og udligning af ventende refusioner) som "order adjustments".
-- De indgår i Shopifys returneringer; vi gemmer summen (beløb minus moms, med fortegn som i Shopify).
alter table ks.refunds add column if not exists adjustments_amount numeric(12,2) not null default 0;
