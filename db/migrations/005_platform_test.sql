-- Shopifys salgsrapport tæller ordrer tagget klikspor-test med; kun Shopifys egne testordrer (bogus gateway) er udeladt.
-- platform_test = Shopifys testflag. is_test = platform_test eller tagget klikspor-test (udelades i kanaltal).
alter table ks.orders add column if not exists platform_test boolean not null default false;
update ks.orders set platform_test = is_test and not ('klikspor-test' = any(tags));
