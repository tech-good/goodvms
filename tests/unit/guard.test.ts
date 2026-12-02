import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { clientAddress, configFromEnv, inspect, isTrusted, parseTrustedProxies, type GuardConfig } from "@/server/guard";
import { FIXED_HEADERS, HSTS } from "@/server/headers";
import { createGuardServer } from "@/server/start";

const cfg: GuardConfig = configFromEnv({
  APP_ORIGIN: "https://volunteer.example.org",
  TRUSTED_PROXIES: "10.0.0.5, 172.30.80.0/24, fd00::1",
});

const request = (over: Partial<Parameters<typeof inspect>[0]> = {}) => ({
  method: "GET",
  url: "/events",
  remoteAddress: "10.0.0.5",
  headers: { host: "volunteer.example.org", "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.7" },
  ...over,
});

describe("HRD-3: the front guard", () => {
  test("HRD-3: x-middleware-subrequest and other Next.js internal headers are dropped", () => {
    const d = inspect(
      request({
        headers: {
          "x-forwarded-proto": "https",
          "x-middleware-subrequest": "middleware:middleware:middleware:middleware:middleware",
          "X-Middleware-Prefetch": "1",
          "x-invoke-path": "/team",
          "x-nextjs-data": "1",
          accept: "text/html",
        },
      }),
      cfg,
    );
    expect(d.action).toBe("forward");
    if (d.action !== "forward") return;
    expect(Object.keys(d.headers).filter((h) => /middleware|invoke|nextjs/.test(h))).toEqual([]);
    expect(d.headers.accept).toBe("text/html");
  });

  test("HRD-3: plain-HTTP GET and HEAD redirect to the configured origin over HTTPS", () => {
    for (const method of ["GET", "HEAD"]) {
      expect(inspect(request({ method, headers: { "x-forwarded-proto": "http" } }), cfg)).toEqual({
        action: "redirect",
        location: "https://volunteer.example.org/events",
      });
    }
  });

  test("HRD-3: the redirect ignores the Host header and can't be pointed elsewhere", () => {
    const d = inspect(request({ url: "//evil.example/x", headers: { host: "evil.example" } }), cfg);
    expect(d).toEqual({ action: "redirect", location: "https://volunteer.example.org//evil.example/x" });
  });

  test("HRD-3: other plain-HTTP requests are refused", () => {
    expect(inspect(request({ method: "POST", headers: {} }), cfg)).toMatchObject({ action: "refuse", status: 403 });
  });

  test("HRD-3: forwarded headers are trusted only from configured proxies", () => {
    const spoofed = inspect(request({ remoteAddress: "198.51.100.9" }), cfg);
    expect(spoofed.action).toBe("redirect");

    const viaProxy = inspect(request(), cfg);
    expect(viaProxy).toMatchObject({ action: "forward", secure: true });
    if (viaProxy.action === "forward") {
      expect(viaProxy.headers["x-forwarded-for"]).toBe("203.0.113.7");
      expect(viaProxy.headers["x-forwarded-host"]).toBe("volunteer.example.org");
    }
  });

  test("HRD-3: the client address skips trusted hops and ignores spoofed ones", () => {
    expect(clientAddress(cfg, "10.0.0.5", "1.2.3.4, 203.0.113.7, 172.30.80.9")).toBe("203.0.113.7");
    expect(clientAddress(cfg, "198.51.100.9", "1.2.3.4")).toBe("198.51.100.9");
    expect(clientAddress(cfg, "::ffff:10.0.0.5", "203.0.113.7")).toBe("203.0.113.7");
  });

  test("HRD-3: trusted proxies accept addresses and ranges, IPv4 and IPv6", () => {
    const blocks = parseTrustedProxies("127.0.0.1,172.30.80.0/24,fd00::/8");
    expect(isTrusted(blocks, "172.30.80.200")).toBe(true);
    expect(isTrusted(blocks, "::ffff:127.0.0.1")).toBe(true);
    expect(isTrusted(blocks, "fd12::3")).toBe(true);
    expect(isTrusted(blocks, "172.30.81.1")).toBe(false);
    expect(() => parseTrustedProxies("proxy.local")).toThrow(/TRUSTED_PROXIES/);
  });

  test("HRD-3: plain HTTP is allowed only when configured for local testing", () => {
    expect(() => configFromEnv({ APP_ORIGIN: "http://localhost:8080" })).toThrow(/https/);
    const local = configFromEnv({ APP_ORIGIN: "http://localhost:8080", ALLOW_INSECURE_HTTP: "local-testing" });
    expect(inspect(request({ method: "POST", headers: {} }), local)).toMatchObject({ action: "forward", secure: false });
  });

  test("HRD-3: the container's health check works over loopback without HTTPS", () => {
    expect(inspect(request({ url: "/api/health", remoteAddress: "127.0.0.1", headers: {} }), cfg).action).toBe("forward");
    expect(inspect(request({ url: "/api/health", remoteAddress: "198.51.100.9", headers: {} }), cfg).action).toBe("redirect");
  });
});

describe("HRD-3, HRD-4: through a running guard", () => {
  let upstream: http.Server;
  let guard: http.Server;
  let base: string;
  let seen: http.IncomingHttpHeaders = {};

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      seen = req.headers;
      res.setHeader("Set-Cookie", ["a=1", "b=2"]);
      res.setHeader("X-Powered-By", "Next.js");
      if (req.url === "/page") res.setHeader("Content-Security-Policy", "default-src 'self'");
      res.end("hello");
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    const local = configFromEnv({ APP_ORIGIN: "https://volunteer.example.org", TRUSTED_PROXIES: "127.0.0.1,::1" });
    guard = createGuardServer(local, { host: "127.0.0.1", port: (upstream.address() as AddressInfo).port });
    await new Promise<void>((r) => guard.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(guard.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    guard.close();
    upstream.close();
  });

  test("HRD-3: requests reach Next.js without x-middleware-subrequest", async () => {
    const res = await fetch(`${base}/page`, {
      headers: { "x-forwarded-proto": "https", "x-middleware-subrequest": "middleware" },
    });
    expect(await res.text()).toBe("hello");
    expect(seen["x-middleware-subrequest"]).toBeUndefined();
  });

  test("HRD-3: HTTPS responses carry HSTS; the page's own policy is kept", async () => {
    const res = await fetch(`${base}/page`, { headers: { "x-forwarded-proto": "https" } });
    expect(res.headers.get("strict-transport-security")).toBe(HSTS);
    expect(res.headers.get("content-security-policy")).toBe("default-src 'self'");
    expect(res.headers.get("x-powered-by")).toBeNull();
    expect(res.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  });

  test("HRD-4: every response carries the standard security headers and a policy", async () => {
    const res = await fetch(`${base}/api/anything`, { headers: { "x-forwarded-proto": "https" } });
    for (const [name, value] of Object.entries(FIXED_HEADERS)) expect(res.headers.get(name)).toBe(value);
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  test("HRD-3: plain HTTP is redirected before reaching Next.js", async () => {
    seen = {};
    const res = await fetch(`${base}/events?x=1`, { redirect: "manual" });
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://volunteer.example.org/events?x=1");
    expect(res.headers.get("strict-transport-security")).toBeNull();
    expect(seen).toEqual({});
  });
});
