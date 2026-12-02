import { cookies, headers } from "next/headers";
import type { RequestMeta } from "@/data/sessions";

// Cookies are HttpOnly, SameSite=Lax and, unless testing locally over
// plain HTTP, Secure with the __Host- prefix, so no subdomain or plain-HTTP
// page can set or read them (SESS-5). Team sessions have no expiry date:
// they end when the browser closes, and there is no "remember me"
// (SESS-3).

const secure = process.env.ALLOW_INSECURE_HTTP !== "local-testing";
const name = (n: string) => (secure ? `__Host-vms-${n}` : `vms-${n}`);

export const COOKIES = {
  session: name("session"),
  /** A team sign-in or enrolment waiting for its code. */
  attempt: name("attempt"),
  /** Recognises devices a team member has used (AUTH-9). */
  device: name("device"),
  /** CHK-4: a fresh check-in code scanned while signed out (plan 5.6). */
  checkinPass: name("checkin-pass"),
} as const;

const base = { httpOnly: true, secure, sameSite: "lax" as const, path: "/" };

export async function readCookie(cookie: string) {
  return (await cookies()).get(cookie)?.value;
}

export async function setCookie(cookie: string, value: string, maxAgeSeconds?: number) {
  (await cookies()).set(cookie, value, { ...base, ...(maxAgeSeconds ? { maxAge: maxAgeSeconds } : {}) });
}

export async function clearCookie(cookie: string) {
  (await cookies()).set(cookie, "", { ...base, maxAge: 0 });
}

/** The client's address and browser, as the front guard passes them on. */
export async function requestMeta(): Promise<RequestMeta> {
  const h = await headers();
  return { ip: h.get("x-forwarded-for") ?? "", userAgent: h.get("user-agent") ?? "" };
}

/** The public address, for links in emails. */
export function appOrigin(): string {
  const origin = process.env.APP_ORIGIN;
  if (!origin) throw new Error("APP_ORIGIN isn't set.");
  return origin.replace(/\/$/, "");
}
