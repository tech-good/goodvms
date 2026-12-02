import { describe, expect, test } from "vitest";
import { pageCsp } from "@/server/headers";

describe("HRD-4: the Content Security Policy", () => {
  test("HRD-4: scripts run only with the request's nonce; nothing loads from elsewhere", () => {
    const csp = pageCsp("bm9uY2U=");
    expect(csp).toContain("script-src 'self' 'nonce-bm9uY2U=' 'strict-dynamic'");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|https?:/);
  });

  test("HRD-4: unsafe-eval is added only in development", () => {
    expect(pageCsp("n", { dev: true })).toContain("'unsafe-eval'");
  });
});
