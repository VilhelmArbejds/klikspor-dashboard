/**
 * Kanalregler v1. En touchpoint-række oversættes til én kanal ved forespørgsel,
 * så ændrede regler slår igennem bagud. Rækkefølgen er prioriteten:
 * affiliate-parametre → klik-id'er → UTM → henvisning → direkte.
 */
export const RULES_VERSION = "2026-12-08";

export type ChannelGroup =
  | "annoncer"
  | "affiliate"
  | "prissammenligning"
  | "nyhedsbrev"
  | "organisk"
  | "henvisning"
  | "direkte"
  | "ukendt";

export interface Channel {
  id: string;
  name: string;
  group: ChannelGroup;
  paid: boolean;
}

export interface TouchInput {
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  click_id_types?: string[] | null;
  aff_params?: Record<string, string> | null;
  referrer_host?: string | null;
}

const C = (id: string, name: string, group: ChannelGroup, paid: boolean): Channel => ({ id, name, group, paid });

export const CHANNELS = {
  google_ads: C("google_ads", "Google Ads", "annoncer", true),
  microsoft_ads: C("microsoft_ads", "Microsoft Ads", "annoncer", true),
  meta_ads: C("meta_ads", "Meta Ads", "annoncer", true),
  tiktok_ads: C("tiktok_ads", "TikTok Ads", "annoncer", true),
  pinterest_ads: C("pinterest_ads", "Pinterest Ads", "annoncer", true),
  linkedin_ads: C("linkedin_ads", "LinkedIn Ads", "annoncer", true),
  snapchat_ads: C("snapchat_ads", "Snapchat Ads", "annoncer", true),
  x_ads: C("x_ads", "X Ads", "annoncer", true),
  other_paid: C("other_paid", "Anden betalt annoncering", "annoncer", true),
  aff_partnerads: C("aff_partnerads", "Partner-ads", "affiliate", true),
  aff_adtraction: C("aff_adtraction", "Adtraction", "affiliate", true),
  aff_awin: C("aff_awin", "Awin", "affiliate", true),
  aff_tradedoubler: C("aff_tradedoubler", "Tradedoubler", "affiliate", true),
  aff_heylink: C("aff_heylink", "Heylink", "affiliate", true),
  aff_addrevenue: C("aff_addrevenue", "Addrevenue", "affiliate", true),
  aff_makeinfluence: C("aff_makeinfluence", "Makeinfluence", "affiliate", true),
  aff_other: C("aff_other", "Anden affiliate", "affiliate", true),
  pricerunner: C("pricerunner", "Pricerunner", "prissammenligning", true),
  prisjagt: C("prisjagt", "Prisjagt", "prissammenligning", true),
  vivino: C("vivino", "Vivino", "prissammenligning", false),
  other_price: C("other_price", "Anden prisportal", "prissammenligning", true),
  email: C("email", "Nyhedsbrev", "nyhedsbrev", false),
  organic_search: C("organic_search", "Organisk søgning", "organisk", false),
  google_free: C("google_free", "Google Shopping, gratis", "organisk", false),
  ai_search: C("ai_search", "AI-søgning", "organisk", false),
  organic_social: C("organic_social", "Organisk social", "organisk", false),
  other_campaign: C("other_campaign", "Øvrige kampagner", "henvisning", false),
  referral: C("referral", "Henvisning", "henvisning", false),
  direct: C("direct", "Direkte", "direkte", false),
  unknown: C("unknown", "Intet spor", "ukendt", false),
} as const satisfies Record<string, Channel>;

export type ChannelId = keyof typeof CHANNELS;

/** Klik-id'er vi registrerer (kun typen gemmes, aldrig værdien). */
export const CLICK_ID_PARAMS = [
  "gclid", "gbraid", "wbraid", "dclid", "msclkid", "fbclid", "ttclid",
  "li_fat_id", "ScCid", "epik", "twclid", "_kx", "srsltid",
] as const;

/** Affiliate-parametre pr. netværk (samme liste som scanneren). */
export const AFFILIATE_PARAMS: Record<string, ChannelId> = {
  pacid: "aff_partnerads",
  at_gd: "aff_adtraction",
  awc: "aff_awin",
  tduid: "aff_tradedoubler",
  hltid: "aff_heylink",
  _miid: "aff_makeinfluence",
  irclickid: "aff_other", // Impact
};

const PAID_MEDIUM = /^(cpc|ppc|cpm|cpv|paid|paid[ _-]?(social|search|media|ads?)|social[ _-]?paid|display|banner|retargeting|remarketing|sponsored|ads?)$/i;
const EMAIL_MEDIUM = /^(e-?mail|newsletter|nyhedsbrev|mail|sms|flow|automation)$/i;
const EMAIL_SOURCE = /^(klaviyo|mailchimp|newsletter|nyhedsbrev|heyloyalty|rule|ubivox|peytz|agillic|brevo|sendinblue|mailerlite|activecampaign|omnisend|shopify[_ ]?email)$/i;
const AFF_MEDIUM = /^(affiliate|affiliates|partner|cpa)$/i;

/** Værter, der aldrig er en kilde: checkout, betaling, 3-D Secure og login. */
const EXCLUDED_REFERRER = [
  /(^|\.)myshopify\.com$/, /(^|\.)shopify\.com$/, /(^|\.)shop\.app$/, /(^|\.)shopifycdn\.com$/,
  /(^|\.)paypal\.com$/, /(^|\.)mobilepay\.(dk|fi|no)$/, /(^|\.)vipps(mobilepay)?\.(no|dk|com)$/,
  /(^|\.)nets\.eu$/, /(^|\.)dibspayment\.(eu|com)$/, /(^|\.)quickpay\.net$/, /(^|\.)klarna\.(com|net)$/,
  /(^|\.)stripe\.com$/, /(^|\.)adyen\.com$/, /(^|\.)viabill\.(com|dk)$/, /(^|\.)reepay\.com$/,
  /(^|\.)billwerk\.(com|plus)$/, /(^|\.)onpay\.(io|dk)$/, /(^|\.)swipbox\.com$/,
  /(^|\.)cardinalcommerce\.com$/, /(^|\.)arcot\.com$/, /(^|\.)netcetera\.(com|ch)$/, /(^|\.)3dsecure\./,
  /(^|\.)mitid\.dk$/, /(^|\.)nemid\.nu$/, /(^|\.)accounts\.google\.com$/,
];

/** Netværk, der kendes på utm_source (fx Addrevenue sætter utm_source=addrevenue.io&utm_medium=affiliate). */
const AFF_SOURCES: [RegExp, ChannelId][] = [
  [/addrevenue/, "aff_addrevenue"], [/partner-?ads/, "aff_partnerads"], [/adtraction/, "aff_adtraction"],
  [/awin/, "aff_awin"], [/tradedoubler/, "aff_tradedoubler"], [/heylink/, "aff_heylink"], [/makeinfluence/, "aff_makeinfluence"],
];

/**
 * Referrers fra Android-apps kommer som android-app://<pakke>/, så værten er pakkenavnet.
 * Gmail-appen er e-mail, Google-appen (Discover og søgning) er organisk søgning.
 */
const APP_HOSTS: [RegExp, ChannelId][] = [
  [/^com\.google\.android\.gm$/, "email"],
  [/^com\.microsoft\.office\.outlook$/, "email"],
  [/^com\.google\.android\.googlequicksearchbox$/, "organic_search"],
  [/^com\.(facebook\.(katana|orca|lite)|instagram\.android|zhiliaoapp\.musically|ss\.android\.ugc\.trill|pinterest|linkedin\.android|reddit\.frontpage|snapchat\.android|twitter\.android)$/, "organic_social"],
  [/^com\.openai\.chatgpt$|^ai\.perplexity\.app\.android$|^com\.google\.android\.apps\.bard$/, "ai_search"],
];
/** Webmail: et klik i en mail uden UTM. Tjekkes før søgemaskiner (mail.yahoo.com er ikke søgning). */
const EMAIL_HOSTS = /(^|\.)(mail\.google\.com|outlook\.(live|office|office365)\.com|mail\.yahoo\.com|webmail\.[a-z.]+|mail\.[a-z0-9-]+\.(dk|com))$/;

const PRICE_HOSTS: [RegExp, ChannelId][] = [
  [/(^|\.)pricerunner\.(dk|com|se|co\.uk|de)$/, "pricerunner"],
  [/(^|\.)(prisjagt|prisjakt|pricespy)\.(dk|nu|no|se|co\.uk|com)$/, "prisjagt"],
  [/(^|\.)vivino\.com$/, "vivino"],
  [/(^|\.)(kelkoo|idealo|shopalike|pricespy)\.[a-z.]+$/, "other_price"],
];
const SEARCH_HOSTS = /(^|\.)(google|bing|duckduckgo|yahoo|ecosia|startpage|qwant|yandex|baidu|brave|search\.brave|seznam|naver|ask|kagi)\.[a-z.]+$|(^|\.)search\.(yahoo|aol)\.[a-z.]+$|(^|\.)msn\.com$/;
const AI_HOSTS = /(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|gemini\.google\.com|bard\.google\.com|copilot\.microsoft\.com|copilot\.cloud\.microsoft|claude\.ai|you\.com|phind\.com|deepseek\.com|meta\.ai|grok\.com|chat\.mistral\.ai)$/;
const SOCIAL_HOSTS = /(^|\.)(facebook\.com|fb\.com|fb\.me|instagram\.com|messenger\.com|threads\.(net|com)|t\.co|x\.com|twitter\.com|linkedin\.com|lnkd\.in|pinterest\.[a-z.]+|pin\.it|reddit\.com|youtube\.com|youtu\.be|tiktok\.com|snapchat\.com|bsky\.app)$/;

const lc = (v?: string | null) => (v ?? "").trim().toLowerCase();

export function isExcludedReferrer(host: string | null | undefined, ownHosts: string[] = []): boolean {
  const h = lc(host);
  if (!h) return false;
  if (ownHosts.some((o) => h === o || h.endsWith("." + o))) return true;
  return EXCLUDED_REFERRER.some((re) => re.test(h));
}

function paidBySource(src: string): ChannelId {
  if (/^(google|adwords|google[_ -]?ads|youtube)$/.test(src)) return "google_ads";
  if (/^(bing|microsoft|microsoft[_ -]?ads)$/.test(src)) return "microsoft_ads";
  if (/^(facebook|fb|instagram|ig|meta|facebook[_ -]?ads|meta[_ -]?ads)$/.test(src)) return "meta_ads";
  if (/^tiktok/.test(src)) return "tiktok_ads";
  if (/^pinterest/.test(src)) return "pinterest_ads";
  if (/^linkedin/.test(src)) return "linkedin_ads";
  if (/^snapchat/.test(src)) return "snapchat_ads";
  if (/^(twitter|x)$/.test(src)) return "x_ads";
  if (/pricerunner/.test(src)) return "pricerunner";
  if (/prisjagt|prisjakt|pricespy/.test(src)) return "prisjagt";
  return "other_paid";
}

/**
 * Oversætter et touchpoint til en kanal.
 * Returnerer null, hvis touchpointet ikke er en ny kilde (fx tilbage fra MobilePay eller egen side).
 */
export function classify(t: TouchInput, ownHosts: string[] = []): Channel | null {
  const src = lc(t.utm_source);
  const med = lc(t.utm_medium);
  const camp = lc(t.utm_campaign);
  const clicks = new Set((t.click_id_types ?? []).map((c) => c.toLowerCase()));
  const aff = t.aff_params ?? {};
  const ref = lc(t.referrer_host);

  // 1. Affiliate-netværkets egen parameter vinder: netværket betaler kun ved den.
  for (const p of Object.keys(AFFILIATE_PARAMS)) if (aff[p]) return CHANNELS[AFFILIATE_PARAMS[p]];

  // 2. Klik-id'er. fbclid, epik og twclid sættes også på organiske klik og kræver betalt UTM.
  if (clicks.has("gclid") || clicks.has("gbraid") || clicks.has("wbraid") || clicks.has("dclid")) return CHANNELS.google_ads;
  if (clicks.has("msclkid")) return CHANNELS.microsoft_ads;
  if (clicks.has("ttclid")) return CHANNELS.tiktok_ads;
  if (clicks.has("li_fat_id")) return CHANNELS.linkedin_ads;
  if (clicks.has("sccid")) return CHANNELS.snapchat_ads;
  if (clicks.has("fbclid")) return PAID_MEDIUM.test(med) ? CHANNELS.meta_ads : CHANNELS.organic_social;
  if (clicks.has("epik")) return PAID_MEDIUM.test(med) ? CHANNELS.pinterest_ads : CHANNELS.organic_social;
  if (clicks.has("twclid")) return PAID_MEDIUM.test(med) ? CHANNELS.x_ads : CHANNELS.organic_social;
  if (clicks.has("_kx")) return CHANNELS.email;

  // 3. UTM-parametre.
  if (src || med) {
    if (EMAIL_MEDIUM.test(med) || EMAIL_SOURCE.test(src)) return CHANNELS.email;
    // Shopifys Google & YouTube-app sætter disse på gratis produktvisninger. Et betalt klik har også gclid og er fanget ovenfor.
    if (med === "product_sync" && camp === "sag_organic") return CHANNELS.google_free;
    // Et affiliate-netværk i utm_source er affiliate, uanset medium (fx Addrevenue uden egen klik-parameter).
    for (const [re, id] of AFF_SOURCES) if (re.test(src)) return CHANNELS[id];
    if (AFF_MEDIUM.test(med)) return CHANNELS.aff_other;
    if (/pricerunner/.test(src)) return CHANNELS.pricerunner;
    if (/prisjagt|prisjakt|pricespy/.test(src)) return CHANNELS.prisjagt;
    if (/vivino/.test(src)) return CHANNELS.vivino;
    if (PAID_MEDIUM.test(med)) return CHANNELS[paidBySource(src)];
    if (/chatgpt|openai|perplexity|gemini|copilot|claude/.test(src)) return CHANNELS.ai_search;
    if (med === "organic") return CHANNELS.organic_search;
    if (/^(social|social[-_ ]?network|sm|social[-_ ]?media)$/.test(med)) return CHANNELS.organic_social;
    if (med === "referral" && src) return CHANNELS.referral;
    return CHANNELS.other_campaign;
  }

  // 4. Henvisning. Checkout, betaling og egne sider er ikke en kilde.
  if (ref) {
    if (isExcludedReferrer(ref, ownHosts)) return null;
    for (const [re, id] of APP_HOSTS) if (re.test(ref)) return CHANNELS[id];
    if (EMAIL_HOSTS.test(ref)) return CHANNELS.email;
    for (const [re, id] of PRICE_HOSTS) if (re.test(ref)) return CHANNELS[id];
    if (AI_HOSTS.test(ref)) return CHANNELS.ai_search;
    if (SEARCH_HOSTS.test(ref)) return CHANNELS.organic_search;
    if (SOCIAL_HOSTS.test(ref)) return CHANNELS.organic_social;
    return CHANNELS.referral;
  }

  // 5. Googles produktklik (srsltid) uden henvisning: organisk Google. Safari kan fjerne henvisningen, ikke parameteren.
  if (clicks.has("srsltid")) return CHANNELS.organic_search;

  // 6. Ingen kilde.
  return CHANNELS.direct;
}
