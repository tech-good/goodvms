import { describe, expect, test } from "vitest";
import { checkPassword, hashPassword, verifyPassword } from "@/auth/password";
import { allow } from "@/auth/rate-limit";
import { hashRecoveryCode, newRecoveryCode, normaliseRecoveryCode } from "@/auth/recovery";
import { codeAt, currentStep, matchTotp, newTotpSecret, secretForDisplay, totpUri } from "@/auth/totp";

describe("AUTH-2: passwords", () => {
  test("AUTH-2: at least 8 characters, long ones allowed, no composition rules", () => {
    expect(checkPassword("seven77")).toBe("too-short");
    expect(checkPassword("plain lowercase words")).toBeNull();
    expect(checkPassword("x".repeat(64) + " and more")).toBeNull();
    expect(checkPassword("x".repeat(129))).toBe("too-long");
  });

  test("AUTH-2: passwords on the bundled breached list are refused, in any case", () => {
    expect(checkPassword("password1")).toBe("common");
    expect(checkPassword("PassWord1")).toBe("common");
    expect(checkPassword("iloveyou")).toBe("common");
  });

  test("AUTH-2: passwords containing the person's own name or email are refused", () => {
    expect(checkPassword("mendes-forever", ["rosa", "Mendes"])).toBe("common");
  });

  test("AUTH-2: hashed with Argon2id at OWASP's minimum, and verified", async () => {
    const stored = await hashPassword("harbour lanterns at dusk");
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(stored, "harbour lanterns at dusk")).toBe(true);
    expect(await verifyPassword(stored, "harbour lanterns at dawn")).toBe(false);
    expect(await verifyPassword(null, "anything")).toBe(false);
  });
});

describe("AUTH-4: authenticator codes", () => {
  const secret = newTotpSecret();
  const now = Date.now();
  const step = currentStep(now);

  test("AUTH-4: 30-second steps, one step either side accepted", () => {
    expect(matchTotp(secret, codeAt(secret, step), null, now)).toBe(step);
    expect(matchTotp(secret, codeAt(secret, step - 1), null, now)).toBe(step - 1);
    expect(matchTotp(secret, codeAt(secret, step + 1), null, now)).toBe(step + 1);
    expect(matchTotp(secret, codeAt(secret, step - 2), null, now)).toBeNull();
    expect(matchTotp(secret, codeAt(secret, step + 2), null, now)).toBeNull();
  });

  test("AUTH-4: a code whose step was already used is refused", () => {
    expect(matchTotp(secret, codeAt(secret, step), step, now)).toBeNull();
    expect(matchTotp(secret, codeAt(secret, step - 1), step, now)).toBeNull();
    expect(matchTotp(secret, codeAt(secret, step + 1), step, now)).toBe(step + 1);
  });

  test("AUTH-4: codes are six digits; spaces are ignored", () => {
    const code = codeAt(secret, step);
    expect(code).toMatch(/^\d{6}$/);
    expect(matchTotp(secret, `${code.slice(0, 3)} ${code.slice(3)}`, null, now)).toBe(step);
    expect(matchTotp(secret, "abcdef", null, now)).toBeNull();
  });

  test("AUTH-3: the set-up details work in common authenticator apps", () => {
    expect(secretForDisplay(secret)).toMatch(/^([A-Z2-7]{4} ){7}[A-Z2-7]{4}$/);
    expect(totpUri("Harbour Food Bank", "rosa@example.org", secret)).toMatch(/^otpauth:\/\/totp\/.*period=30/);
  });
});

describe("AUTH-7: recovery codes", () => {
  test("AUTH-7: codes have at least 64 bits and are unique", () => {
    const codes = Array.from({ length: 200 }, newRecoveryCode);
    expect(new Set(codes).size).toBe(200);
    expect(codes[0]).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
    expect(16 * Math.log2(31)).toBeGreaterThan(64);
  });

  test("AUTH-7: codes match however they're typed, and are stored as hashes", () => {
    const code = newRecoveryCode();
    expect(normaliseRecoveryCode(code.toUpperCase().replace(/-/g, " "))).toBe(code);
    expect(hashRecoveryCode(code.toUpperCase())).toBe(hashRecoveryCode(code));
    expect(hashRecoveryCode(code)).not.toContain(code);
  });
});

describe("ACC-4: rate limits", () => {
  test("ACC-4: a key is refused once over its limit, and allowed again after the window", () => {
    const rule = { limit: 3, windowMs: 1000 };
    const key = `test-${Math.random()}`;
    expect([0, 1, 2, 3].map((i) => allow(key, rule, 10_000 + i))).toEqual([true, true, true, false]);
    expect(allow(key, rule, 11_001)).toBe(true);
  });
});

describe("AUTH-9: describing a new device", () => {
  test("AUTH-9: the email names the browser and system, not the raw user agent", async () => {
    const { describeDevice } = await import("@/auth/device");
    expect(describeDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0")).toBe("Edge on Windows");
    expect(describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone or iPad");
    expect(describeDevice("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0")).toBe("Firefox on Linux");
    expect(describeDevice("")).toBe("A browser on an unknown system");
  });
});
