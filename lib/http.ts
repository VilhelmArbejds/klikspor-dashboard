/** Pixelen kører i Shopifys sandbox med "null"-origin, så collectoren svarer alle origins uden cookies. */
export const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

export const noContent = () => new Response(null, { status: 204, headers: CORS });
export const preflight = () => new Response(null, { status: 204, headers: CORS });

/** Læser en lille JSON-krop sendt som text/plain (undgår preflight). Maks. 4 kB. */
export async function readSmallJson<T>(req: Request): Promise<T | null> {
  const text = await req.text();
  if (!text || text.length > 4096) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
