import { NextResponse, type NextRequest } from "next/server";
import { pageCsp } from "@/server/headers";

// Next.js's proxy (formerly middleware) only adds the Content Security
// Policy's nonce (HRD-4). It never decides who may see what: the access
// wrappers and the data access layer do that (ACC-1, ACC-2).

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = pageCsp(nonce, {
    dev: process.env.NODE_ENV === "development",
    insecureHttp: process.env.ALLOW_INSECURE_HTTP === "local-testing",
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
