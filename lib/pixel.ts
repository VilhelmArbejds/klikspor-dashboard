/**
 * Kilden til Klikspors Shopify-kode. /admin viser den færdige kode pr. shop med shoppens nøgle indsat.
 * PIXEL_TEMPLATE indsættes i Shopify → Indstillinger → Kundehændelser → Tilføj tilpasset pixel.
 * THEME_SNIPPET gemmes som snippets/klikspor-cart.liquid og indsættes med {% render 'klikspor-cart' %} før </body>.
 */
export const PIXEL_TEMPLATE = `// Klikspor custom pixel v2 (2026-12-08)
// Indsættes i Shopify: Indstillinger → Kundehændelser → Tilføj tilpasset pixel ("Klikspor").
// Kundens privatliv: Tilladelse = Påkrævet, Analyse + Markedsføring. Datasalg: "Data indsamlet kvalificerer ikke som datasalg".
// Shopify indlæser først pixelen, når kunden har givet samtykke. Uden samtykke sættes ingen cookie og intet sendes.
// v2: genforsøg ved netværksfejl, touch-id mod dubletter, Shopifys klient-id og kunde-id som ekstra nøgler.

const KS_ENDPOINT = "__ENDPOINT__"; // fælles collector for alle shops
const KS_SHOP_KEY = "__SHOP_KEY__";

const VID = "_ks_vid";              // besøgs-id, 13 måneder (Safari forkorter til 7 dage / 24 timer)
const SES = "_ks_s";                // session: <id>.<sidste kilde-signatur>, 30 min glidende
const QUEUE = "_ks_q";              // ikke-afsendte kald (localStorage), højst 20 og 3 dage gamle
const YEAR = 60 * 60 * 24 * 395;
const HALF_HOUR = 60 * 30;
const CAMPAIGN = /^(utm_(source|medium|campaign|content|term|id)|gclid|gbraid|wbraid|dclid|msclkid|fbclid|ttclid|li_fat_id|ScCid|epik|twclid|_kx|srsltid|pacid|at_gd|awc|tduid|hltid|_miid|irclickid)$/;

function rid() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function consent() {
  const c = (init && init.customerPrivacy) || {};
  return {
    analytics: !!c.analyticsProcessingAllowed,
    marketing: !!c.marketingAllowed,
    preferences: !!c.preferencesProcessingAllowed,
    sale_of_data: !!c.saleOfDataAllowed,
  };
}

// Kunde-id, når kunden er logget ind (bruges til at binde besøg på flere enheder sammen; gemmes kun som hash).
function customerId() {
  try {
    return (init.data && init.data.customer && init.data.customer.id) || undefined;
  } catch (e) {
    return undefined;
  }
}

async function post(path, body) {
  try {
    const r = await fetch(KS_ENDPOINT + path, {
      method: "POST",
      headers: { "content-type": "text/plain" }, // undgår CORS-preflight
      body: JSON.stringify(body),
      keepalive: true,
    });
    return r.ok;
  } catch (e) {
    return false;
  }
}

async function loadQueue() {
  try {
    return JSON.parse((await browser.localStorage.getItem(QUEUE)) || "[]");
  } catch (e) {
    return [];
  }
}

async function saveQueue(q) {
  try {
    if (q.length) await browser.localStorage.setItem(QUEUE, JSON.stringify(q.slice(-20)));
    else await browser.localStorage.removeItem(QUEUE);
  } catch (e) {}
}

// Sender; ved fejl gemmes kaldet og sendes igen ved næste sidevisning. Touch-id gør genforsøg ufarlige.
async function send(path, body) {
  if (await post(path, body)) return;
  const q = await loadQueue();
  q.push({ p: path, b: body, at: Date.now() });
  await saveQueue(q);
}

async function flush() {
  const q = await loadQueue();
  if (!q.length) return;
  const keep = [];
  for (const it of q) {
    if (Date.now() - it.at > 3 * 86400000) continue;
    if (!(await post(it.p, it.b))) keep.push(it);
  }
  await saveQueue(keep);
}

async function cookie(name) {
  try {
    return (await browser.cookie.get(name)) || "";
  } catch (e) {
    return "";
  }
}

function setCookie(name, value, maxAge) {
  return browser.cookie.set(name + "=" + value + "; path=/; max-age=" + maxAge + "; SameSite=Lax; Secure");
}

function host(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch (e) {
    return "";
  }
}

/** Kildesignatur: kampagneparametre + ekstern henvisning. Tom streng = ingen ny kilde. */
function signature(href, referrer) {
  let parts = [];
  try {
    const u = new URL(href);
    u.searchParams.forEach((v, k) => {
      if (CAMPAIGN.test(k) && v) parts.push(k + "=" + v);
    });
    const ref = host(referrer);
    const own = u.hostname.replace(/^www\\./, "");
    if (ref && ref !== own && !ref.endsWith("." + own)) parts.push("ref=" + ref);
  } catch (e) {}
  parts.sort();
  // Kort hash, så cookien forbliver lille.
  let h = 0;
  const s = parts.join("&");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return s ? (h >>> 0).toString(36) : "";
}

let lastHref = "";
let clientId;
let queue = Promise.resolve();

function onPage(href, referrer) {
  // Serialiseres, så to hurtige sidevisninger ikke laver to sessioner.
  queue = queue.then(async () => {
    if (!href || href === lastHref) return;
    lastHref = href;

    let vid = await cookie(VID);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(vid)) vid = rid();
    await setCookie(VID, vid, YEAR);

    const [sid0, sig0] = (await cookie(SES)).split(".");
    const isNew = !sid0;
    const sid = isNew ? rid() : sid0;
    const sig = signature(href, referrer);
    const changed = sig && sig !== sig0;
    await setCookie(SES, sid + "." + (sig || sig0 || ""), HALF_HOUR);

    if (isNew || changed) {
      await send("/api/e", {
        k: KS_SHOP_KEY, v: vid, s: sid, ns: isNew, u: href, r: referrer || null, c: consent(),
        t: rid(), ts: Date.now(), ci: clientId, cu: customerId(),
      });
    }
    await flush();
  });
  return queue;
}

analytics.subscribe("page_viewed", (event) => {
  if (event.clientId) clientId = event.clientId;
  const d = event.context.document;
  onPage(d.location.href, d.referrer);
});

// Siden, hvor pixelen blev indlæst (fx landingssiden, hvis kunden gav samtykke her), hvis page_viewed ikke kommer.
setTimeout(() => {
  try {
    const d = init.context.document;
    onPage(d.location.href, d.referrer);
  } catch (e) {}
}, 400);

analytics.subscribe("checkout_completed", async (event) => {
  if (event.clientId) clientId = event.clientId;
  const order = event.data && event.data.checkout && event.data.checkout.order;
  const vid = await cookie(VID);
  if (order && order.id && vid) {
    const cu = (order.customer && order.customer.id) || customerId();
    await send("/api/o", { k: KS_SHOP_KEY, v: vid, o: String(order.id), c: consent(), ci: clientId, cu: cu });
  }
});
`;

export const THEME_SNIPPET = `{% comment %}
  Klikspor v1: lægger besøgs-id'et (_ks_vid) på kurven som skjult attribut, så ordren kan kobles,
  selv hvis pixelens checkout_completed ikke når frem. Kører kun med samtykke (Analyse + Markedsføring).
  Gem som snippets/klikspor-cart.liquid og indsæt {% render 'klikspor-cart' %} lige før </body> i layout/theme.liquid.
{% endcomment %}
<script>
(function () {
  var KEY = "ks_cart_vid";
  function readVid() {
    var m = document.cookie.match(/(?:^|;\\s*)_ks_vid=([A-Za-z0-9_-]{8,64})/);
    return m ? m[1] : null;
  }
  function allowed() {
    var p = window.Shopify && window.Shopify.customerPrivacy;
    return !!(p && p.analyticsProcessingAllowed() && p.marketingAllowed());
  }
  function sync(tries) {
    if (!allowed()) return;
    var vid = readVid();
    if (!vid) {
      // Pixelen sætter cookien asynkront; prøv igen lidt senere.
      if (tries < 5) setTimeout(function () { sync(tries + 1); }, 1500);
      return;
    }
    try { if (sessionStorage.getItem(KEY) === vid) return; } catch (e) {}
    fetch("/cart/update.js", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ attributes: { _ks_vid: vid } })
    }).then(function (r) {
      if (r.ok) { try { sessionStorage.setItem(KEY, vid); } catch (e) {} }
    }).catch(function () {});
  }
  function start() {
    window.Shopify.loadFeatures([{ name: "consent-tracking-api", version: "0.1" }], function (err) {
      if (err) return;
      sync(0);
      document.addEventListener("visitorConsentCollected", function () { sync(0); });
    });
  }
  if (window.Shopify && window.Shopify.loadFeatures) start();
  else document.addEventListener("DOMContentLoaded", function () { if (window.Shopify && window.Shopify.loadFeatures) start(); });
})();
</script>
`;

export const THEME_RENDER_TAG = "{% render 'klikspor-cart' %}";

export function pixelCode(endpoint: string, shopKey: string): string {
  return PIXEL_TEMPLATE.replace("__ENDPOINT__", endpoint).replace("__SHOP_KEY__", shopKey);
}
