import { randomBytes } from "node:crypto";
import { encodeBase32NoPadding } from "@oslojs/encoding";
import { createTOTPKeyURI, generateHOTP } from "@oslojs/otp";

// Authenticator apps (AUTH-4): 30-second steps, 6 digits, one step either
// side accepted, and a code's step may not be used twice.

export const STEP_SECONDS = 30;
const DIGITS = 6;

export function newTotpSecret(): Uint8Array {
  return new Uint8Array(randomBytes(20));
}

export function secretForDisplay(secret: Uint8Array): string {
  return encodeBase32NoPadding(secret).replace(/(.{4})/g, "$1 ").trim();
}

export function totpUri(issuer: string, account: string, secret: Uint8Array): string {
  return createTOTPKeyURI(issuer, account, secret, STEP_SECONDS, DIGITS);
}

export function currentStep(now = Date.now()): number {
  return Math.floor(now / 1000 / STEP_SECONDS);
}

/** The code for a step; tests use it to act as an authenticator app. */
export function codeAt(secret: Uint8Array, step: number): string {
  return generateHOTP(secret, BigInt(step), DIGITS);
}

/**
 * The step the code matches, or null. Steps at or before `lastUsedStep`
 * are refused, so a code can't be replayed.
 */
export function matchTotp(secret: Uint8Array, code: string, lastUsedStep: number | null, now = Date.now()): number | null {
  const digits = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(digits)) return null;
  const step = currentStep(now);
  for (const candidate of [step - 1, step, step + 1]) {
    if (lastUsedStep !== null && candidate <= lastUsedStep) continue;
    if (codeAt(secret, candidate) === digits) return candidate;
  }
  return null;
}
