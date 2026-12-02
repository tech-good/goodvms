import { connection } from "next/server";
import { cache } from "react";
import { findSession } from "@/data/sessions";
import { COOKIES, readCookie } from "./cookies";
import type { Caller } from "./roles";

/**
 * The caller of the current request, from the session cookie, looked up
 * once per request. Reading the cookie renders every page per request,
 * which the Content Security Policy's nonce needs (HRD-4).
 */
export const getCaller = cache(async (): Promise<Caller> => {
  await connection();
  const token = await readCookie(COOKIES.session);
  if (!token) return { kind: "anonymous" };
  const session = await findSession(token);
  if (!session) return { kind: "anonymous" };
  return {
    kind: "person",
    personId: session.personId,
    role: session.role,
    steppedUpAt: session.steppedUpAt,
    idleExpiresAt: session.idleExpiresAt,
    idleRemainingMs: session.idleExpiresAt ? session.idleExpiresAt.getTime() - Date.now() : null,
  };
});

export async function sessionToken() {
  return readCookie(COOKIES.session);
}
