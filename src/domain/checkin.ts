import { createHmac, timingSafeEqual } from "node:crypto";

// CHK-3: a check-in display's codes change every 30 seconds. Each step's
// code comes from the display's secret, so nothing is stored per step;
// only the current step and the one before are accepted.

export const STEP_MS = 30_000;
/** CHK-2: the display opens this long before the start (assumed). */
export const OPENS_BEFORE_MS = 30 * 60_000;
/** A signed-out volunteer has this long, after scanning, to sign in and finish (plan 5.6). */
export const PASS_MS = 15 * 60_000;

/** Letters and digits that can't be mistaken for each other: no 0/O, 1/I/L, 2/Z, 5/S, 8/B. */
export const SHORT_ALPHABET = "ACDEFGHJKMNPQRTUVWXY34679";
export const SHORT_LENGTH = 6;

export const stepAt = (at: number | Date) => Math.floor((typeof at === "number" ? at : at.getTime()) / STEP_MS);

export type StepCodes = { token: string; short: string };

/** The URL token and short code for one step. */
export function codesFor(secret: string, step: number): StepCodes {
  const mac = createHmac("sha256", Buffer.from(secret, "base64url")).update(`check-in|${step}`).digest();
  const token = mac.subarray(0, 12).toString("base64url");
  let short = "";
  for (let i = 0; i < SHORT_LENGTH; i++) short += SHORT_ALPHABET[mac[12 + i]! % SHORT_ALPHABET.length];
  return { token, short };
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** CHK-3: whether a token is this step's or the last one's. */
export function acceptsToken(secret: string, token: string, now = Date.now()): boolean {
  const step = stepAt(now);
  return [step, step - 1].some((s) => same(codesFor(secret, s).token, token));
}

/** The same for a typed short code, forgiving case and spaces. */
export function acceptsShort(secret: string, typed: string, now = Date.now()): boolean {
  const short = normaliseShort(typed);
  const step = stepAt(now);
  return [step, step - 1].some((s) => same(codesFor(secret, s).short, short));
}

export const normaliseShort = (typed: string) => typed.replace(/[\s-]/g, "").toUpperCase();

/** When the current step's code is replaced. */
export const nextStepAt = (now = Date.now()) => (stepAt(now) + 1) * STEP_MS;

// ---- the check-in pass (plan 5.6) ---------------------------------------------------

/**
 * A signed-out volunteer who scanned a fresh code gets a pass for that
 * display, so the sign-in link can carry the check-in. Signed with a key
 * from the installation's key file; it names the display and when it ends.
 */
export function makePass(key: Uint8Array, displayId: string, now = Date.now()): string {
  const until = now + PASS_MS;
  const mac = createHmac("sha256", key).update(`check-in-pass|${displayId}|${until}`).digest("base64url");
  return `${displayId}.${until}.${mac}`;
}

/** The display a pass is for, if it's genuine and unexpired. */
export function readPass(key: Uint8Array, pass: string | undefined, now = Date.now()): string | null {
  const [displayId, until, mac] = (pass ?? "").split(".");
  if (!displayId || !until || !mac || !/^\d+$/.test(until) || Number(until) < now) return null;
  const expected = createHmac("sha256", key).update(`check-in-pass|${displayId}|${until}`).digest("base64url");
  return same(expected, mac) ? displayId : null;
}
