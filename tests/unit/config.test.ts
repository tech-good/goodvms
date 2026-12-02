import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const root = path.resolve(import.meta.dirname, "../..");
const read = (f: string) => readFileSync(path.join(root, f), "utf8");

function* files(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else if (/\.(ts|tsx)$/.test(entry.name)) yield full;
  }
}

describe("HRD-1, HRD-6: the deployment", () => {
  const compose = read("deploy/compose.yaml");
  const service = (name: string) => compose.split(/\n(?=  [a-z-]+:\n)/).find((block) => block.startsWith(`  ${name}:`)) ?? "";

  test("HRD-1: the app listens on the local machine only by default; PostgreSQL is never published", () => {
    expect(service("app")).toContain('- "${VMS_BIND:-127.0.0.1}:${VMS_PORT:-8080}:8080"');
    expect(service("db")).not.toMatch(/^\s+ports:/m);
    expect(compose).toMatch(/internal:\n\s+internal: true/);
  });

  test("HRD-6: containers run as a non-root user, read-only, with no capabilities", () => {
    expect(read("Dockerfile")).toMatch(/^USER vms$/m);
    expect(compose).toContain("read_only: true");
    expect(compose).toContain("cap_drop: [ALL]");
    expect(compose).toContain('security_opt: ["no-new-privileges:true"]');
  });
});

describe("REL-5: keeping secrets out of the repository", () => {
  test("REL-5: key, environment and backup files are ignored", () => {
    const ignore = read(".gitignore");
    for (const pattern of [".env", "keys.json", "backups/", "*.age"]) expect(ignore).toContain(pattern);
    expect(read(".dockerignore")).toContain("keys.json");
  });
});

describe("ACC-3: the public routes", () => {
  // Every page, route and action open to anyone, and why. Anything else is
  // role-gated (ACC-1); adding a public one means adding it here.
  const ALLOWED: Record<string, string> = {
    "app/page.tsx": "the portal's home (PUB-1)",
    "app/events/page.tsx": "the portal's events (PUB-1)",
    "app/events/[id]/page.tsx": "the portal's events (PUB-12)",
    "app/events/[id]/[slug]/page.tsx": "the portal's events (PUB-2)",
    "app/programmes/page.tsx": "the portal's programmes (PRG-4)",
    "app/programmes/[id]/page.tsx": "the portal's programmes (PUB-12)",
    "app/programmes/[id]/[slug]/page.tsx": "the portal's programmes (PRG-4)",
    "app/sign-up/page.tsx": "sign-up",
    "app/sign-in/page.tsx": "sign-in",
    "app/check-email/page.tsx": "sign-up and sign-in",
    "app/link/[token]/page.tsx": "email confirmation links",
    "app/team/sign-in/page.tsx": "sign-in",
    "app/team/sign-in/code/page.tsx": "sign-in",
    "app/team/enrol/page.tsx": "sign-up, for team members, by enrolment cookie",
    "app/setup/[token]/page.tsx": "first-run set-up, by single-use link (OPS-1)",
    "app/invitation/[token]/page.tsx": "sign-up, for invited team members, by single-use link",
    "app/unsubscribe/[token]/page.tsx": "email links (EML-5)",
    "app/api/unsubscribe/[token]/route.ts": "email links (EML-5)",
    "app/api/health/route.ts": "the health check for monitoring (OPS-7)",
    "app/api/session/route.ts": "the caller's own session's time left (SESS-4)",
    "app/brand/logo/route.ts": "static assets: the logo (BRD-1)",
    "app/brand/photos/[slot]/route.ts": "static assets: the home page's photos (BRD-5)",
    "app/media/[kind]/[id]/route.ts": "static assets: events' and programmes' photos, as visible as the listing (EVT-5, PRG-8)",
    "app/brand/icon/[size]/route.ts": "static assets: the site's icons, from the logo (BRD-8)",
    "app/verify/[number]/page.tsx": "certificate verification, only while admins have it on (CRT-7)",
    "app/check-in/page.tsx": "check-in by typed code; signed-out visitors go to sign-in (CHK-4)",
    "app/check-in/[displayId]/[token]/route.ts": "what a check-in QR code opens; signed-out visitors go to sign-in (CHK-4)",
    "app/check-in/display/[displayId]/page.tsx": "the check-in display, opened by its random address, with no sign-in (CHK-2)",
    "app/check-in/result/[displayId]/page.tsx": "what happened when checking in (CHK-4 to CHK-6)",
    "app/api/check-in/[displayId]/route.ts": "the check-in display's current code (CHK-2, CHK-3)",
    "src/actions/checkin.ts": "check-in by typed code (CHK-4)",
    "app/feedback/[token]/page.tsx": "rating an event from the thank-you email's link (ENG-3)",
    "src/actions/followup.ts": "rating an event from the thank-you email's link (ENG-3)",
    "src/actions/volunteer.ts": "sign-up, sign-in, links, and signing out",
    "src/actions/team-auth.ts": "sign-in, set-up and enrolment",
    "src/actions/messaging.ts": "email links (EML-5)",
  };

  test("ACC-3: only the expected pages, routes and actions are public", () => {
    const found = [...files(path.join(root, "app")), ...files(path.join(root, "src"))]
      .filter((f) => /definePublic(Route|FormAction|Action)?\(/.test(readFileSync(f, "utf8")) && !f.includes("src/access/"))
      .map((f) => path.relative(root, f))
      .sort();
    expect(found).toEqual(Object.keys(ALLOWED).sort());
  });
});
