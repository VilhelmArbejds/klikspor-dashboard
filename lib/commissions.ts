import type { Db } from "./db";
import type { Shop } from "./collect";
import { parseAmount, parseCsv, parseDate } from "./csv";

/** Netværk, der kan uploades for, og deres kanal i Klikspor. */
export const NETWORKS = [
  { id: "partnerads", name: "Partner-ads", channel: "aff_partnerads" },
  { id: "adtraction", name: "Adtraction", channel: "aff_adtraction" },
  { id: "awin", name: "Awin", channel: "aff_awin" },
  { id: "tradedoubler", name: "Tradedoubler", channel: "aff_tradedoubler" },
  { id: "heylink", name: "Heylink", channel: "aff_heylink" },
  { id: "addrevenue", name: "Addrevenue", channel: "aff_addrevenue" },
  { id: "makeinfluence", name: "Makeinfluence", channel: "aff_makeinfluence" },
  { id: "other", name: "Andet netværk", channel: "aff_other" },
] as const;
export type NetworkId = (typeof NETWORKS)[number]["id"];
export const networkName = (id: string) => NETWORKS.find((n) => n.id === id)?.name ?? id;

const norm = (h: string) => h.toLowerCase().normalize("NFKD").replace(/[^a-z0-9æøå]/g, "");
/** Mulige kolonnenavne pr. felt (dansk og engelsk, som netværkene skriver dem). Første match vinder. */
const COLS = {
  order: ["ordreid", "ordrenummer", "ordrenr", "ordreref", "ordrereference", "orderid", "ordernumber", "orderref", "orderreference", "advertiserorderid", "transactionref", "transaktionsid", "ordre", "order"],
  commission: ["provision", "kommission", "commission", "commissionamount", "publishercommission", "payout", "udbetaling", "provisionkr"],
  amount: ["ordrebeløb", "ordrevaerdi", "ordreværdi", "salgsbeløb", "salesamount", "saleamount", "ordervalue", "orderamount", "omsætning", "beløb", "amount", "value"],
  status: ["status", "state", "transactionstatus", "ordrestatus", "commissionstatus"],
  date: ["dato", "salgsdato", "ordredato", "transactiondate", "saledate", "date", "tidspunkt", "tid", "time", "created"],
  partner: ["partner", "partnernavn", "publisher", "publishername", "affiliate", "site", "website", "websitename", "kanal", "medie"],
} as const;

export function detectColumns(headers: string[]) {
  const h = headers.map(norm);
  const find = (names: readonly string[]) => {
    for (const n of names) {
      const i = h.indexOf(norm(n));
      if (i >= 0) return i;
    }
    for (const n of names) {
      const i = h.findIndex((x) => x.includes(norm(n)) && norm(n).length >= 5);
      if (i >= 0) return i;
    }
    return -1;
  };
  return {
    order: find(COLS.order), commission: find(COLS.commission), amount: find(COLS.amount),
    status: find(COLS.status), date: find(COLS.date), partner: find(COLS.partner),
  };
}

export function normStatus(v: string | undefined): "godkendt" | "afventer" | "afvist" | "ukendt" {
  const s = (v ?? "").toLowerCase();
  if (/afvist|rejected|declined|deleted|annuller|cancel|void|refund/.test(s)) return "afvist";
  if (/godkend|approved|confirmed|accepted|paid|betalt|udbetalt|valid/.test(s)) return "godkendt";
  if (/afvent|pending|open|åben|new|ny|unconfirmed|awaiting/.test(s)) return "afventer";
  return "ukendt";
}

/** "#1014", " 1014 ", "1014.0" → "1014". Shopify-ordre-id (gid eller langt tal) bevares som tal. */
export const normOrderRef = (v: string) => v.trim().replace(/^#/, "").replace(/\.0+$/, "").replace(/^gid:\/\/shopify\/Order\//, "");

export interface ParsedCommission {
  order_ref: string; claimed_at: Date | null; commission: number | null; order_amount: number | null; status: ReturnType<typeof normStatus>; partner: string | null;
}

export function parseCommissionCsv(text: string): { rows: ParsedCommission[]; missing: string[]; skipped: number } {
  const { headers, rows } = parseCsv(text);
  const c = detectColumns(headers);
  const missing = [c.order < 0 ? "ordre-id" : null, c.commission < 0 ? "provision" : null].filter(Boolean) as string[];
  if (c.order < 0) return { rows: [], missing, skipped: rows.length };
  const out = new Map<string, ParsedCommission>();
  let skipped = 0;
  for (const r of rows) {
    const ref = normOrderRef(r[c.order] ?? "");
    if (!ref || ref.length > 80) { skipped++; continue; }
    const p: ParsedCommission = {
      order_ref: ref,
      claimed_at: c.date >= 0 ? parseDate(r[c.date]) : null,
      commission: c.commission >= 0 ? parseAmount(r[c.commission]) : null,
      order_amount: c.amount >= 0 ? parseAmount(r[c.amount]) : null,
      status: c.status >= 0 ? normStatus(r[c.status]) : "ukendt",
      partner: c.partner >= 0 ? (r[c.partner] ?? "").trim().slice(0, 120) || null : null,
    };
    // Samme ordre flere gange i filen (fx flere linjer pr. ordre): provision lægges sammen.
    const prev = out.get(ref);
    if (prev) {
      prev.commission = (prev.commission ?? 0) + (p.commission ?? 0);
      if (prev.status === "afvist" && p.status !== "afvist") prev.status = p.status;
    } else out.set(ref, p);
  }
  return { rows: [...out.values()], missing, skipped };
}

/** Gemmer en upload; samme netværk og ordre erstatter tidligere række. Returnerer antal rækker og fundne ordrer. */
export async function storeCommissions(
  db: Db, shop: Shop, network: string, filename: string, rows: ParsedCommission[], userId: string | null,
): Promise<{ rows: number; matched: number; uploadId: number }> {
  const [u] = await db.query<{ id: string }>(
    "insert into ks.commission_uploads (shop_id, network, filename, rows, uploaded_by) values ($1,$2,$3,$4,$5) returning id",
    [shop.id, network, filename.slice(0, 200), rows.length, userId],
  );
  const uploadId = Number(u.id);
  for (let i = 0; i < rows.length; i += 200) {
    const batch = rows.slice(i, i + 200);
    await db.query(
      `insert into ks.commissions (shop_id, network, order_ref, order_id, claimed_at, commission, order_amount, status, partner, upload_id)
       select $1, $2, x.ref,
              (select o.order_id from ks.orders o where o.shop_id = $1 and (o.order_id = x.ref or ltrim(o.order_name, '#') = x.ref) limit 1),
              x.at, x.com, x.amt, x.st, x.partner, $3
       from json_to_recordset($4::text::json) as x(ref text, at timestamptz, com numeric, amt numeric, st text, partner text)
       on conflict (shop_id, network, order_ref) do update set
         order_id = excluded.order_id, claimed_at = excluded.claimed_at, commission = excluded.commission,
         order_amount = excluded.order_amount, status = excluded.status, partner = excluded.partner, upload_id = excluded.upload_id`,
      [shop.id, network, uploadId, JSON.stringify(batch.map((r) => ({
        ref: r.order_ref, at: r.claimed_at?.toISOString() ?? null, com: r.commission, amt: r.order_amount, st: r.status, partner: r.partner,
      })))],
    );
  }
  const [m] = await db.query<{ n: string }>("select count(*) as n from ks.commissions where upload_id = $1 and order_id is not null", [uploadId]);
  await db.query("update ks.commission_uploads set matched = $2 where id = $1", [uploadId, Number(m.n)]);
  return { rows: rows.length, matched: Number(m.n), uploadId };
}

/** Ordrer, der kommer ind efter uploaden, kobles til provisionsrækker, der endnu ikke var fundet. */
export async function rematchCommissions(db: Db, shopId: string) {
  await db.query(
    `update ks.commissions c set order_id = o.order_id from ks.orders o
     where c.shop_id = $1 and c.order_id is null and o.shop_id = c.shop_id
       and (o.order_id = c.order_ref or ltrim(o.order_name, '#') = c.order_ref)`,
    [shopId],
  );
}
