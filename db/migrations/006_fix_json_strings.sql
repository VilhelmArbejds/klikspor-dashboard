-- JSON-felter blev gemt som JSON-tekststrenge (dobbelt kodet) af postgres.js. Pak dem ud til rigtige objekter.
update ks.touchpoints set aff_params = (aff_params #>> '{}')::jsonb where jsonb_typeof(aff_params) = 'string';
update ks.touchpoints set consent = (consent #>> '{}')::jsonb where jsonb_typeof(consent) = 'string';
update ks.order_links set consent = (consent #>> '{}')::jsonb where jsonb_typeof(consent) = 'string';
update ks.orders set shopify_journey = (shopify_journey #>> '{}')::jsonb where jsonb_typeof(shopify_journey) = 'string';
