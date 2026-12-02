import { describe, expect, test } from "vitest";
import { TEMPLATES, render, type TemplateName } from "@/email/templates";
import { mailConfigFromEnv } from "@/email/transport";

const ctx = { organisation: "Harbour Food Bank", recipientName: "Amina" };
const samples: Record<string, string | number> = {
  link: "https://v.example.org/link/abc",
  role: "staff",
  device: "Firefox on Linux",
  change: "password",
  remaining: 9,
  event: "Saturday food distribution",
  when: "Saturday 7 November 2026, 09:00–12:00 (Asia/Singapore)",
  place: "Harbour Hall",
  programme: "Seniors befriender programme",
  schedule: "Every week on Tuesday and Thursday, 09:00–12:00 (Asia/Singapore)",
  subject: "Parking",
  body: "Park behind the hall.",
  unsubscribe: "https://v.example.org/unsubscribe/abc",
  kind: "bulk-export",
  months: 24,
  fields: "phone number and availability",
  activity: "Saturday food distribution",
  hours: 3,
  count: 2,
  certificate: "0f7e5a3e-1b1c-4e3d-9d55-0d5d4d1e9c11",
};

describe("EML-2: email templates", () => {
  test("EML-2: every template renders a subject, a text part and an HTML part", () => {
    for (const name of Object.keys(TEMPLATES) as TemplateName[]) {
      const email = render(name, samples, ctx);
      expect(email.subject, name).not.toMatch(/\{|Email\./);
      expect(email.text, name).toContain("Hello Amina,");
      expect(email.text, name).not.toMatch(/\{\w+/);
      expect(email.html, name).toContain("<p>");
    }
  });

  test("EML-2: links appear in both parts", () => {
    const email = render("sign-in-link", { link: "https://v.example.org/link/abc" }, ctx);
    expect(email.text).toContain("https://v.example.org/link/abc");
    expect(email.html).toContain('href="https://v.example.org/link/abc"');
    // The link says what it does.
    expect(email.html).toContain(">Sign in</a>");
    expect(render("thank-you", { activity: "Beach clean-up", when: "5 Dec", hours: 3, link: "https://v.example.org/f" }, ctx).html).toContain(">Tell us how it went</a>");
  });

  test("EML-2: names are escaped in HTML", () => {
    const email = render("sign-in-link", { link: "https://v.example.org/x" }, { ...ctx, recipientName: "<script>x</script>" });
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
  });

  test("EML-2: every wording a template can choose renders", () => {
    for (const kind of ["bulk-export", "settings-changed", "failed-sign-ins", "many-views", "backup-failed", "audit-chain-broken"]) {
      expect(render("admin-alert", { kind, link: "x" }, ctx).text, kind).not.toMatch(/\{|Email\./);
    }
    for (const change of ["password", "authenticator", "recovery-codes"]) {
      expect(render("security-change", { change }, ctx).text, change).not.toMatch(/\{|Email\./);
      expect(render("admin-security-change", { change }, ctx).text, change).not.toMatch(/\{|Email\./);
    }
    for (const role of ["admin", "staff", "viewer"]) expect(render("invitation", { link: "x", role }, ctx).text).toContain(role === "admin" ? "an admin" : role);
    expect(render("security-change", { change: "recovery-codes" }, ctx).text).toContain("New recovery codes were made");
  });

  test("EML-2: a template missing a value refuses to render", () => {
    expect(() => render("invitation", { link: "x" }, ctx)).toThrow(/role/);
  });
});

describe("HRD-5: the mail server", () => {
  test("HRD-5: TLS is required unless explicitly turned off", () => {
    expect(mailConfigFromEnv({})).toBeNull();
    expect(mailConfigFromEnv({ SMTP_HOST: "smtp.example.org", MAIL_FROM: "v@example.org" })).toMatchObject({ tls: "starttls", port: 587 });
    expect(mailConfigFromEnv({ SMTP_HOST: "smtp.example.org", SMTP_TLS: "tls", MAIL_FROM: "v@example.org" })).toMatchObject({ port: 465 });
    expect(() => mailConfigFromEnv({ SMTP_HOST: "smtp.example.org", SMTP_TLS: "maybe", MAIL_FROM: "v@example.org" })).toThrow();
    expect(() => mailConfigFromEnv({ SMTP_HOST: "smtp.example.org" })).toThrow(/MAIL_FROM/);
  });
});

describe("DEMO-4: demo labels on email and downloads", () => {
  test("DEMO-4: a demo's emails say so in the subject and first", () => {
    const email = render("sign-in-link", { link: "https://v.example.org/link/abc" }, { ...ctx, demo: true });
    expect(email.subject).toBe("[DEMO] Your sign-in link");
    expect(email.text.split("\n")[0]).toContain("[DEMO] This email comes from a demo");
    expect(email.html).toContain("[DEMO] This email comes from a demo");
    expect(render("sign-in-link", { link: "x" }, { ...ctx, demo: false }).subject).toBe("Your sign-in link");
  });

  test("DEMO-4: downloads are named and headed as demo data; the name keeps Demo", async () => {
    const { demoFile, demoJson, demoName } = await import("@/demo/mode");
    const demo = { VMS_DEMO: "1" };
    expect(demoFile("volunteers-2026-11-28.json", demo)).toBe("DEMO-volunteers-2026-11-28.json");
    expect(demoFile("volunteers.json", {})).toBe("volunteers.json");
    expect(Object.keys(demoJson({ exportedAt: "x" }, demo))[0]).toBe("demo");
    expect(demoName("The Giving Charity", demo)).toBe("The Giving Charity (Demo)");
    expect(demoName("Demo charity", demo)).toBe("Demo charity");
    expect(demoName("The Giving Charity", {})).toBe("The Giving Charity");
  });
});
