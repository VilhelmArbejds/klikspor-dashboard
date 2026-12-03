import { NextResponse, type NextRequest } from "next/server";

/** Statussiden ligger bag fælles adgangskode (Basic Auth, brugernavn er ligegyldigt). */
export function proxy(req: NextRequest) {
  const pw = process.env.KLIKSPOR_PASSWORD;
  const auth = req.headers.get("authorization") ?? "";
  if (pw && auth.startsWith("Basic ")) {
    const [, given] = atob(auth.slice(6)).split(":");
    if (given === pw) return NextResponse.next();
  }
  return new NextResponse("Adgangskode kræves", {
    status: 401,
    headers: { "www-authenticate": 'Basic realm="Klikspor", charset="UTF-8"' },
  });
}

export const config = { matcher: ["/", "/status/:path*", "/admin/:path*"] };
