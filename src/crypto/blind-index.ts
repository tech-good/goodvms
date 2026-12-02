import { createHmac } from "node:crypto";
import type { KeyRing } from "./keys";

// ENC-3: people are found by email through a blind index, an HMAC-SHA256
// of the normalised address under its own key. No other field gets one,
// since a blind index shows which records share a value.

export function normaliseEmail(email: string): string {
  return email.normalize("NFC").trim().toLowerCase();
}

export function emailIndex(ring: KeyRing, email: string): string {
  return createHmac("sha256", ring.blindIndexKey)
    .update("people.email|" + normaliseEmail(email), "utf8")
    .digest("base64url");
}
