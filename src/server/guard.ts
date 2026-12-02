import { BlockList, isIP } from "node:net";
import type { IncomingHttpHeaders } from "node:http";

// The front guard (HRD-3). It sits between whatever the organisation runs
// in front (nginx, Caddy, a load balancer...) and Next.js, so the app
// protects itself however that is set up:
//
// - it drops x-middleware-subrequest and Next.js's other internal headers,
//   which let a request skip middleware (CVE-2025-29927);
// - it trusts X-Forwarded-For and X-Forwarded-Proto only from the proxy
//   addresses configured in TRUSTED_PROXIES, and sets them itself;
// - it redirects plain-HTTP GET and HEAD requests to APP_ORIGIN over
//   HTTPS, and refuses other plain-HTTP requests, unless
//   ALLOW_INSECURE_HTTP=local-testing;
// - the caller (start.ts) adds HSTS and the fixed security headers.

export type GuardConfig = {
  appOrigin: URL;
  trustedProxies: BlockList;
  allowInsecureHttp: boolean;
};

export type GuardRequest = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  remoteAddress: string;
};

export type Decision =
  | { action: "forward"; headers: IncomingHttpHeaders; secure: boolean }
  | { action: "redirect"; location: string }
  | { action: "refuse"; status: number; reason: string };

const INTERNAL_HEADER = /^(x-middleware-|x-invoke-|x-nextjs-)/;
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const FORWARDING = new Set(["forwarded", "x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "x-forwarded-port", "x-real-ip"]);

export function configFromEnv(env: Record<string, string | undefined>): GuardConfig {
  const origin = env.APP_ORIGIN;
  if (!origin) throw new Error("APP_ORIGIN isn't set: the address people use, such as https://volunteer.example.org");
  const appOrigin = new URL(origin);
  const allowInsecureHttp = env.ALLOW_INSECURE_HTTP === "local-testing";
  if (appOrigin.protocol !== "https:" && !allowInsecureHttp) {
    throw new Error("APP_ORIGIN must use https://, unless ALLOW_INSECURE_HTTP=local-testing.");
  }
  return { appOrigin, trustedProxies: parseTrustedProxies(env.TRUSTED_PROXIES ?? ""), allowInsecureHttp };
}

/** Comma-separated addresses and CIDR ranges, IPv4 or IPv6. */
export function parseTrustedProxies(list: string): BlockList {
  const blocks = new BlockList();
  for (const entry of list.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [address, prefix] = entry.split("/");
    const type = isIP(address ?? "");
    if (!type) throw new Error(`TRUSTED_PROXIES: "${entry}" isn't an IP address or range.`);
    const family = type === 4 ? "ipv4" : "ipv6";
    if (prefix === undefined) blocks.addAddress(address!, family);
    else {
      const bits = Number(prefix);
      if (!Number.isInteger(bits) || bits < 0 || bits > (type === 4 ? 32 : 128)) {
        throw new Error(`TRUSTED_PROXIES: "${entry}" has an invalid prefix length.`);
      }
      blocks.addSubnet(address!, bits, family);
    }
  }
  return blocks;
}

/** IPv4 addresses arrive as ::ffff:a.b.c.d on dual-stack sockets. */
export function normaliseAddress(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  return mapped ? mapped[1]! : address;
}

export function isTrusted(blocks: BlockList, address: string): boolean {
  const a = normaliseAddress(address);
  const type = isIP(a);
  return type !== 0 && blocks.check(a, type === 4 ? "ipv4" : "ipv6");
}

function isLoopback(address: string) {
  const a = normaliseAddress(address);
  return a === "::1" || a.startsWith("127.");
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The client's address: walking X-Forwarded-For from the right, the first
 * hop that isn't a trusted proxy. Only consulted when the peer is trusted.
 */
export function clientAddress(cfg: GuardConfig, peer: string, forwardedFor: string | undefined): string {
  if (!isTrusted(cfg.trustedProxies, peer) || !forwardedFor) return normaliseAddress(peer);
  const hops = forwardedFor.split(",").map((s) => s.trim()).filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = normaliseAddress(hops[i]!);
    if (!isIP(hop)) return normaliseAddress(peer);
    if (!isTrusted(cfg.trustedProxies, hop)) return hop;
  }
  return normaliseAddress(hops[0] ?? peer);
}

export function inspect(req: GuardRequest, cfg: GuardConfig): Decision {
  const peerTrusted = isTrusted(cfg.trustedProxies, req.remoteAddress);
  const forwardedProto = peerTrusted ? first(req.headers["x-forwarded-proto"])?.split(",")[0]?.trim().toLowerCase() : undefined;
  const secure = forwardedProto === "https";

  const path = req.url.startsWith("/") ? req.url : "/";
  // The container's own health check talks plain HTTP over loopback.
  const localHealthCheck = path === "/api/health" && isLoopback(req.remoteAddress);

  if (!secure && !cfg.allowInsecureHttp && !localHealthCheck) {
    if (req.method === "GET" || req.method === "HEAD") {
      // Built by joining, not new URL(path, base): a path such as //evil.example
      // would otherwise resolve to another host.
      return { action: "redirect", location: `https://${cfg.appOrigin.host}${path}` };
    }
    return { action: "refuse", status: 403, reason: "This site only accepts HTTPS." };
  }

  const headers: IncomingHttpHeaders = {};
  const connectionTokens = new Set(
    (first(req.headers.connection) ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
  );
  for (const [name, value] of Object.entries(req.headers)) {
    const n = name.toLowerCase();
    if (INTERNAL_HEADER.test(n) || HOP_BY_HOP.has(n) || connectionTokens.has(n) || FORWARDING.has(n)) continue;
    headers[n] = value;
  }
  headers["x-forwarded-for"] = clientAddress(cfg, req.remoteAddress, first(req.headers["x-forwarded-for"]));
  headers["x-forwarded-proto"] = secure ? "https" : "http";
  headers["x-forwarded-host"] = cfg.appOrigin.host;
  return { action: "forward", headers, secure };
}

/** Response headers to pass on: drops hop-by-hop headers. */
export function responseHeaders(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const tokens = new Set(
    (first(headers.connection) ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
  );
  const out: IncomingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (HOP_BY_HOP.has(name) || tokens.has(name) || name === "x-powered-by") continue;
    out[name] = value;
  }
  return out;
}
