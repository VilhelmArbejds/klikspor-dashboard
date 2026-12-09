import { NextResponse, type NextRequest } from "next/server";

/**
 * Hurtigt første filter: uden sessions-cookie sendes man til /login.
 * Selve sessionen og rettighederne tjekkes på siderne (lib/session.ts) mod databasen.
 */
export function proxy(req: NextRequest) {
  if (req.cookies.get("ks_session")?.value) return NextResponse.next();
  const url = req.nextUrl.clone();
  const next = req.nextUrl.pathname + req.nextUrl.search;
  url.pathname = "/login";
  url.search = "?next=" + encodeURIComponent(next);
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/", "/status/:path*", "/admin/:path*", "/provision/:path*"] };
