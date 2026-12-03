-- Pilotshoppen. shop_key genereres her og indsættes i pixelen (se /status eller npm run shopify:setup).
insert into ks.shops (id, name, domain, own_hosts, platform, order_sources)
values ('osterreich', 'Österreich Vin', 'osterreich.dk',
        '{osterreich.dk,www.osterreich.dk,ks.osterreich.dk}', 'shopify', '{web}')
on conflict (id) do nothing;
