import { randomBytes } from "node:crypto";
import { hashToken } from "@/crypto/tokens";

// Recovery codes (AUTH-7): 10 single-use codes of 80 random bits, shown
// once and stored as hashes.

export const RECOVERY_CODE_COUNT = 10;
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i

export function newRecoveryCode(): string {
  // 16 characters from 31 symbols: about 79 bits.
  const bytes = randomBytes(32);
  let code = "";
  for (const b of bytes) {
    if (b >= 248) continue; // keep the distribution uniform: 248 = 8 * 31
    code += ALPHABET[b % 31];
    if (code.length === 16) break;
  }
  if (code.length < 16) return newRecoveryCode();
  return code.match(/.{4}/g)!.join("-");
}

export function normaliseRecoveryCode(code: string): string {
  return code.toLowerCase().replace(/[^a-z0-9]/g, "").match(/.{1,4}/g)?.join("-") ?? "";
}

export function hashRecoveryCode(code: string): string {
  return hashToken("recovery|" + normaliseRecoveryCode(code));
}
