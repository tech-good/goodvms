import { execFileSync } from "node:child_process";
import { test as base, expect, type Browser, type Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import { codeAt, currentStep } from "../../src/auth/totp";
import { connect } from "../../src/data/db";

/**
 * Each test browser arrives from its own address, as different visitors do
 * through a trusted proxy, so the rate limits (ACC-4) apply per test.
 */
function clientAddress() {
  return `198.18.${Math.floor(Math.random() * 255)}.${1 + Math.floor(Math.random() * 254)}`;
}

export const test = base.extend({
  context: async ({ context }, provide) => {
    await context.setExtraHTTPHeaders({ "X-Forwarded-For": clientAddress() });
    await provide(context);
  },
});

export function newVisitor(browser: Browser) {
  return browser.newContext({ extraHTTPHeaders: { "X-Forwarded-For": clientAddress() } });
}

export const OWNER = connect("postgres://vms_owner:test-owner@127.0.0.1:55432/vms", 1);
const MAILPIT = "http://127.0.0.1:58025/api/v1";
export const PASSWORD = "harbour lanterns at dusk";
export const NOTICE =
  "We keep your name, email address and the events you sign up for, so we can organise volunteering. Only our team sees them. Ask us for a copy or to delete them at any time.";

/** Empties the app's tables between journeys, as the owner. */
export async function resetData() {
  await OWNER.db.execute(sql`TRUNCATE people, data_keys, audit_log, notice_versions, consents, auth_tokens,
    sign_in_attempts, team_factors, recovery_codes, sessions, known_devices, email_outbox, events, event_roles, event_signups, backups, brand_logo, brand_photos, programmes, programme_sessions, programme_members, session_attendance, certificates, certificate_signature, checkin_displays, feedback, follow_ups, listing_photos RESTART IDENTITY CASCADE`);
  await OWNER.db.execute(sql`UPDATE settings SET organisation_name = 'Harbour Food Bank', time_zone = 'Asia/Singapore', welcome_text = '', footer_contact = '', accent_colour = '', reviewed_at = NULL, fields_required_at = NULL, social_links = '{}', map_service = 'openstreetmap', certificate_design = 'classic', signatory_name = '', signatory_title = '', certificate_verification = false, demo = false,
    profile_fields = '{"preferredName":"optional","phone":"optional","address":"off","dateOfBirth":"off","emergencyContacts":"off","healthNotes":"off","languagesSpoken":"off","skills":"off","availability":"off"}'`);
  await OWNER.db.execute(sql`UPDATE email_health SET ok = true, problem = NULL`);
  // Audit IDs restart from 1 above, so the alert rules start over too.
  await OWNER.db.execute(sql`UPDATE alert_state SET last_audit_id = 0`);
  await fetch(`${MAILPIT}/messages`, { method: "DELETE" });
}

/** The first-admin link, as `vms install` prints it. */
export function setupLink(): string {
  const out = execFileSync("node", ["dist/cli.mjs", "setup-link"], {
    env: { ...process.env, APP_ORIGIN: "http://localhost:18300", DATABASE_URL: "postgres://vms_app:test-app@127.0.0.1:55432/vms" },
  }).toString();
  return out.match(/https?:\/\/\S+\/setup\/\S+/)![0];
}

/** The newest email to an address, once the worker has sent it. */
export async function emailTo(address: string, subject: RegExp, timeout = 20_000): Promise<string> {
  let found: string | undefined;
  await expect
    .poll(
      async () => {
        const res = await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:${address}`)}`);
        const { messages } = (await res.json()) as { messages: { ID: string; Subject: string }[] };
        found = messages.find((m) => subject.test(m.Subject))?.ID;
        return Boolean(found);
      },
      { timeout },
    )
    .toBe(true);
  const res = await fetch(`${MAILPIT}/message/${found}`);
  return ((await res.json()) as { Text: string }).Text;
}

export function linkIn(text: string): string {
  return text.match(/https?:\/\/\S+\/(link|invitation)\/[A-Za-z0-9_-]+/)![0];
}

/** Reads the key shown on the set-up page, as a person would type it into an app. */
export async function secretFrom(page: Page): Promise<Uint8Array> {
  const shown = (await page.locator("code").first().textContent())!.replace(/\s/g, "");
  return base32Decode(shown);
}

export function code(secret: Uint8Array, offset = 0) {
  return codeAt(secret, currentStep() + offset);
}

function base32Decode(s: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of s) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes = bits.match(/.{8}/g)!.map((b) => parseInt(b, 2));
  return new Uint8Array(bytes);
}

const setUpWith = new WeakMap<Uint8Array, number>();

/** The exact code used at set-up, which may not be used again (AUTH-3), whatever the clock says now. */
export function setUpCode(secret: Uint8Array): string {
  return codeAt(secret, setUpWith.get(secret)!);
}

/** Sets up the first admin through the browser; returns their app's secret. */
export async function createFirstAdmin(page: Page): Promise<Uint8Array> {
  await page.goto(setupLink());
  await page.getByLabel("Full name").fill("Rosa Mendes");
  await page.getByLabel("Email address").fill("rosa@example.org");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Set up your authenticator app" })).toBeVisible();
  const secret = await secretFrom(page);
  const step = currentStep();
  setUpWith.set(secret, step);
  await page.getByLabel("Code from your authenticator app").fill(codeAt(secret, step));
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("heading", { name: "Save your recovery codes" })).toBeVisible();
  await page.getByRole("link", { name: "I've saved them: continue" }).click();
  await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
  return secret;
}

export async function publishNotice(page: Page) {
  await page.goto("/team/settings");
  await page.getByLabel("Notice text").fill(NOTICE);
  await page.getByRole("button", { name: "Publish new version" }).click();
  await expect(page.getByText("Version 1 is published.")).toBeVisible();
}

/** A fresh address per test, as the per-address email limit (ACC-4) would otherwise block reruns. */
export function uniqueEmail(name: string) {
  return `${name}+${Math.random().toString(36).slice(2, 8)}@example.org`;
}

/** A date some days from now, as the date field wants it. */
export function daysFromNow(n: number) {
  return new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
}

/** Creates an event with one role through the team screens; returns its team page URL. */
export async function createEvent(
  page: Page,
  options: { title?: string; visibility?: "public" | "volunteers"; capacity?: number; tags?: string; daysAhead?: number } = {},
) {
  await page.goto("/team/events/new");
  await page.getByLabel("Title").fill(options.title ?? "Saturday food distribution");
  await page.getByLabel("Description").first().fill("Pack and hand out groceries to families at the harbour hall. Wear closed shoes.");
  await page.getByLabel("Date").fill(daysFromNow(options.daysAhead ?? 10));
  await page.getByLabel("Starts").fill("09:00");
  await page.getByLabel("Ends").fill("12:00");
  await page.getByLabel("Location").fill("Harbour Hall, 3 Quay Road");
  await page.getByLabel("Categories").fill(options.tags ?? "Food, Weekend");
  if (options.visibility === "volunteers") await page.getByLabel("Who can see it").selectOption("volunteers");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page.getByRole("heading", { name: "Roles" })).toBeVisible();
  const section = page.getByRole("region", { name: "Roles" });
  await section.getByLabel("Role").last().fill("Packer");
  await section.getByLabel("Places").last().fill(String(options.capacity ?? 3));
  await section.getByRole("button", { name: "Add role" }).click();
  await expect(section.getByText(/0 of \d+ taken/)).toBeVisible();
  return page.url();
}

/** Creates a weekly programme through the team screens; returns its team page URL. */
export async function createProgramme(
  page: Page,
  options: { title?: string; days?: string[]; count?: number; memberLimit?: number; daysAhead?: number; startTime?: string; endTime?: string } = {},
) {
  await page.goto("/team/programmes/new");
  await page.getByLabel("Title").fill(options.title ?? "Seniors befriender programme");
  await page.getByLabel("Description").first().fill("Visit and chat with seniors living alone. Training is given on the first day.");
  await page.getByLabel("Location").fill("Bukit Timah Senior Home");
  await page.getByLabel("First session").fill(daysFromNow(options.daysAhead ?? 2));
  await page.getByLabel("Starts").fill(options.startTime ?? "09:00");
  await page.getByLabel("Ends", { exact: true }).fill(options.endTime ?? "11:00");
  await page.getByLabel("Repeats").selectOption("weekly");
  for (const day of options.days ?? ["Tuesday", "Thursday"]) await page.getByLabel(day).check();
  await page.getByLabel("Schedule ends").selectOption("count");
  await page.getByLabel("Number of sessions").fill(String(options.count ?? 12));
  if (options.memberLimit) await page.getByLabel("Most members").fill(String(options.memberLimit));
  await page.getByLabel("Categories").fill("Seniors");
  await page.getByRole("button", { name: "Create programme" }).click();
  await expect(page.getByRole("heading", { name: "Sessions" })).toBeVisible();
  return page.url();
}

/** Signs a new volunteer up and in, in their own browser; returns their page and address. */
export async function newVolunteer(browser: Browser, name = "amina") {
  const page = await (await newVisitor(browser)).newPage();
  const email = uniqueEmail(name);
  await page.goto("/sign-up");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Full name").fill(`${name[0]!.toUpperCase()}${name.slice(1)} Tester`);
  await page.getByLabel("I am 16 or older.").check();
  await page.getByLabel("I have read the privacy notice and agree to it.").check();
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await page.goto(linkIn(await emailTo(email, /Confirm your email/)));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL("/me");
  return { page, email };
}
