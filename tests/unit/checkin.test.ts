import { randomBytes } from "node:crypto";
import { describe, expect, test } from "vitest";
import { acceptsShort, acceptsToken, codesFor, makePass, normaliseShort, PASS_MS, readPass, SHORT_ALPHABET, STEP_MS, stepAt } from "@/domain/checkin";
import { qrPath } from "@/domain/qr";

const secret = randomBytes(32).toString("base64url");
const t0 = 1_800_000_000_000;

describe("CHK-3: codes that change every 30 seconds", () => {
  test("CHK-3, CHK-8: each step has its own token and short code; there is no static code", () => {
    const seen = new Set<string>();
    for (let s = 0; s < 50; s++) {
      const { token, short } = codesFor(secret, stepAt(t0) + s);
      expect(token).toMatch(/^[A-Za-z0-9_-]{16}$/);
      expect(short).toHaveLength(6);
      for (const ch of short) expect(SHORT_ALPHABET).toContain(ch);
      seen.add(token);
    }
    expect(seen.size).toBe(50);
    expect(codesFor(randomBytes(32).toString("base64url"), stepAt(t0)).token).not.toBe(codesFor(secret, stepAt(t0)).token);
  });

  test("CHK-3: only the current code and the one before it are accepted", () => {
    const step = stepAt(t0);
    expect(acceptsToken(secret, codesFor(secret, step).token, t0)).toBe(true);
    expect(acceptsToken(secret, codesFor(secret, step - 1).token, t0)).toBe(true);
    expect(acceptsToken(secret, codesFor(secret, step - 2).token, t0)).toBe(false);
    expect(acceptsToken(secret, codesFor(secret, step + 1).token, t0)).toBe(false);
    expect(acceptsToken(secret, codesFor(secret, step).token, t0 + 2 * STEP_MS)).toBe(false);
    const short = codesFor(secret, step).short;
    expect(acceptsShort(secret, ` ${short.slice(0, 3).toLowerCase()} ${short.slice(3)} `, t0)).toBe(true);
    expect(normaliseShort("ab-c d")).toBe("ABCD");
  });

  test("CHK-4: the short code avoids characters that look alike", () => {
    for (const ch of "01OIL25SZB8") expect(SHORT_ALPHABET).not.toContain(ch);
  });

  test("CHK-7: the QR code is made here, as an SVG path with a quiet zone", () => {
    const { size, path } = qrPath("https://volunteer.example.org/check-in/x/y");
    expect(size).toBeGreaterThan(25);
    expect(path).toMatch(/^M\d+ \d+h1v1h-1z/);
  });
});

describe("CHK-4: the pass for checking in after signing in", () => {
  const key = randomBytes(32);
  const display = crypto.randomUUID();
  test("CHK-4: a pass names its display, can't be altered, and runs out after 15 minutes", () => {
    const pass = makePass(key, display, t0);
    expect(readPass(key, pass, t0)).toBe(display);
    expect(readPass(key, pass, t0 + PASS_MS + 1)).toBeNull();
    expect(readPass(randomBytes(32), pass, t0)).toBeNull();
    expect(readPass(key, pass.replace(display, crypto.randomUUID()), t0)).toBeNull();
    const [id, until, mac] = pass.split(".");
    expect(readPass(key, `${id}.${Number(until) + 600_000}.${mac}`, t0)).toBeNull();
    expect(readPass(key, undefined, t0)).toBeNull();
  });
});
