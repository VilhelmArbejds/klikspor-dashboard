// Klikspor custom pixel v1 (2026-12-03)
// Indsættes i Shopify: Indstillinger → Kundehændelser → Tilføj tilpasset pixel ("Klikspor").
// Kundens privatliv: Tilladelse = Påkrævet, Analyse + Markedsføring. Datasalg: "Data indsamlet kvalificerer ikke som datasalg".
// Shopify indlæser først pixelen, når kunden har givet samtykke. Uden samtykke sættes ingen cookie og intet sendes.

const KS_ENDPOINT = "https://klikspor-dashboard.vercel.app"; // fælles collector for alle shops
const KS_SHOP_KEY = "INDSÆT-SHOP-KEY";           // fra ks.shops.shop_key

const VID = "_ks_vid";              // besøgs-id, 13 måneder (Safari forkorter til 7 dage / 24 timer)
const SES = "_ks_s";                // session: <id>.<sidste kilde-signatur>, 30 min glidende
const YEAR = 60 * 60 * 24 * 395;
const HALF_HOUR = 60 * 30;
const CAMPAIGN = /^(utm_(source|medium|campaign|content|term|id)|gclid|gbraid|wbraid|dclid|msclkid|fbclid|ttclid|li_fat_id|ScCid|epik|twclid|_kx|pacid|at_gd|awc|tduid|hltid)$/;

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

function send(path, body) {
  return fetch(KS_ENDPOINT + path, {
    method: "POST",
    headers: { "content-type": "text/plain" }, // undgår CORS-preflight
    body: JSON.stringify(body),
    keepalive: true,
  }).catch(() => {});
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
    const own = u.hostname.replace(/^www\./, "");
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
      await send("/api/e", { k: KS_SHOP_KEY, v: vid, s: sid, ns: isNew, u: href, r: referrer || null, c: consent() });
    }
  });
  return queue;
}

// Siden, hvor pixelen blev indlæst (fx landingssiden, hvis kunden gav samtykke her).
try {
  const d = init.context.document;
  onPage(d.location.href, d.referrer);
} catch (e) {}

analytics.subscribe("page_viewed", (event) => {
  const d = event.context.document;
  onPage(d.location.href, d.referrer);
});

analytics.subscribe("checkout_completed", async (event) => {
  const order = event.data && event.data.checkout && event.data.checkout.order;
  const vid = await cookie(VID);
  if (order && order.id && vid) await send("/api/o", { k: KS_SHOP_KEY, v: vid, o: String(order.id), c: consent() });
});
