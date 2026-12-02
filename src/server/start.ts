import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { log } from "@/log";
import { configFromEnv, inspect, responseHeaders, type GuardConfig } from "./guard";
import { FALLBACK_CSP, FIXED_HEADERS, HSTS } from "./headers";

// Starts Next.js's standalone server on an internal loopback port, and the
// front guard (guard.ts) on HOST:PORT in front of it. Every request reaches
// Next.js through the guard.

export function createGuardServer(cfg: GuardConfig, upstream: { host: string; port: number }) {
  const agent = new http.Agent({ keepAlive: true });

  return http.createServer((req, res) => {
    const decision = inspect(
      { method: req.method ?? "GET", url: req.url ?? "/", headers: req.headers, remoteAddress: req.socket.remoteAddress ?? "" },
      cfg,
    );

    const finish = (status: number, headers: Record<string, string>, body = "") => {
      res.writeHead(status, { ...FIXED_HEADERS, "Content-Security-Policy": FALLBACK_CSP, ...headers });
      res.end(body);
    };

    if (decision.action === "redirect") {
      return finish(308, { Location: decision.location, "Content-Length": "0" });
    }
    if (decision.action === "refuse") {
      return finish(decision.status, { "Content-Type": "text/plain; charset=utf-8" }, decision.reason + "\n");
    }

    const proxied = http.request(
      { host: upstream.host, port: upstream.port, method: req.method, path: req.url, headers: decision.headers, agent },
      (upstreamRes) => {
        const headers = responseHeaders(upstreamRes.headers);
        for (const [name, value] of Object.entries(FIXED_HEADERS)) headers[name.toLowerCase()] = value;
        headers["content-security-policy"] ??= FALLBACK_CSP;
        if (decision.secure) headers["strict-transport-security"] = HSTS;
        else delete headers["strict-transport-security"];
        res.writeHead(upstreamRes.statusCode ?? 502, headers);
        upstreamRes.pipe(res);
      },
    );
    proxied.on("error", (error) => {
      log.warn("Upstream request failed", { error });
      if (!res.headersSent) finish(502, { "Content-Type": "text/plain; charset=utf-8" }, "The app is starting or unavailable.\n");
      else res.destroy();
    });
    req.pipe(proxied);
  });
}

function findNextServer(): string {
  if (process.env.NEXT_SERVER_JS) return process.env.NEXT_SERVER_JS;
  if (existsSync("server.js")) return path.resolve("server.js");
  // Running from a local build: copy what `next build` leaves outside the
  // standalone folder, as `next start` would serve it.
  const standalone = path.resolve(".next/standalone");
  if (!existsSync(path.join(standalone, "server.js"))) throw new Error("No Next.js build found. Run `npm run build` first.");
  cpSync(".next/static", path.join(standalone, ".next/static"), { recursive: true });
  if (existsSync("public")) cpSync("public", path.join(standalone, "public"), { recursive: true });
  return path.join(standalone, "server.js");
}

export function main() {
  const cfg = configFromEnv(process.env);
  const host = process.env.HOST ?? "127.0.0.1";
  const port = Number(process.env.PORT ?? 8080);
  const internalPort = Number(process.env.INTERNAL_PORT ?? port + 1);

  const next: ChildProcess = spawn(process.execPath, [findNextServer()], {
    env: { ...process.env, HOSTNAME: "127.0.0.1", PORT: String(internalPort) },
    stdio: "inherit",
  });

  const server = createGuardServer(cfg, { host: "127.0.0.1", port: internalPort });
  server.listen(port, host, () => {
    log.info("Listening", { host, port, origin: cfg.appOrigin.origin, insecureHttp: cfg.allowInsecureHttp });
  });

  next.on("exit", (code, signal) => {
    log.error("Next.js exited", { exitCode: code, signal });
    server.close();
    process.exit(code ?? 1);
  });
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      server.close();
      next.kill(signal);
    });
  }
}

