import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// Secrets that are only ever compared: sign-in links, invitation links,
// session IDs, recovery codes. The database keeps their SHA-256 hash, so a
// copy of it can't be used to sign in. At 256 random bits a plain hash is
// enough; no slow hash is needed.

export function newToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("base64url");
}

export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
