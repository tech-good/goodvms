import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Locator, type Page, type TestInfo } from "@playwright/test";
import sharp from "sharp";
import { sql } from "drizzle-orm";
import { OWNER, code, daysFromNow, emailTo, linkIn, resetData, secretFrom, setupLink } from "../e2e/support";
import { parseKeyFile } from "../../src/crypto/keys";
import { feedbackToken } from "../../src/data/followup";

// Screenshots for docs/guide, at the desktop and mobile sizes of
// playwright.guide.config.ts. One story, in order: an admin sets up The
// Giving Charity, staff create events, a volunteer signs up and takes
// part. Secrets on screen are masked.

const OUT = path.resolve(__dirname, "../../docs/guide/screenshots");
const MAILPIT = "http://127.0.0.1:58025/api/v1";
const ORG = "The Giving Charity";
const DOMAIN = "givingcharity.example";

const MAX_MOBILE_HEIGHT = 2400;
let size = "desktop";

/** Days from today to the first Saturday at least `min` days away, so the Saturday event falls on one. */
function toSaturday(min: number) {
  const d = new Date();
  let n = min;
  while (new Date(d.getTime() + n * 86_400_000).getUTCDay() !== 6) n++;
  return n;
}
async function shot(target: Page | Locator, name: string, options: { full?: boolean; mask?: Locator[] } = {}) {
  const page = "page" in target ? target.page() : target;
  await page.waitForLoadState("networkidle");
  const file = path.join(OUT, `${name}.${size}.png`);
  const common = { scale: "css" as const, animations: "disabled" as const, mask: options.mask, maskColor: "#56616b" };
  // A palette PNG: screens have few colours, so it's a quarter of the size and looks the same.
  const save = (png: Buffer) => sharp(png).png({ palette: true, quality: 90, effort: 10, compressionLevel: 9 }).toFile(file);
  if ("page" in target) return save(await target.screenshot(common));
  const fullPage = options.full ?? true;
  // Long phone pages are cut where the guide's reader would stop scrolling.
  const height = fullPage && size === "mobile" ? await page.evaluate(() => document.documentElement.scrollHeight) : 0;
  const clip = height > MAX_MOBILE_HEIGHT ? { x: 0, y: 0, width: page.viewportSize()!.width, height: MAX_MOBILE_HEIGHT } : undefined;
  await save(await target.screenshot({ ...common, fullPage, clip }));
}

/** An email as the recipient sees it, rendered from the test inbox. */
async function emailShot(browser: Browser, info: TestInfo, address: string, subject: RegExp, name: string) {
  await emailTo(address, subject);
  const res = await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:${address}`)}`);
  const { messages } = (await res.json()) as { messages: { ID: string; Subject: string }[] };
  const message = messages.find((m) => subject.test(m.Subject))!;
  const full = (await (await fetch(`${MAILPIT}/message/${message.ID}`)).json()) as { HTML: string };
  const page = await (await browser.newContext({ ...info.project.use })).newPage();
  const escaped = message.Subject.replace(/[<&>]/g, (c) => ({ "<": "&lt;", "&": "&amp;", ">": "&gt;" })[c]!);
  await page.setContent(
    `<meta name="viewport" content="width=device-width, initial-scale=1"><div id="mail" style="max-width:40rem"><div style="font-family:system-ui,sans-serif;border-bottom:1px solid #ccc;padding:12px 16px;background:#f3f4f2"><strong>${escaped}</strong><br><small>From: volunteer@${DOMAIN} · To: ${address}</small></div><div style="padding:8px 16px">${full.HTML}</div></div>`,
  );
  await shot(page.locator("#mail"), name);
  await page.context().close();
}

async function visitor(browser: Browser, info: TestInfo) {
  const context = await browser.newContext({ ...info.project.use, extraHTTPHeaders: { "X-Forwarded-For": `198.18.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}` } });
  return context.newPage();
}

test("the guide's screenshots", async ({ page, browser }, info) => {
  size = info.project.name;
  await resetData();
  await OWNER.db.execute(sql`UPDATE settings SET organisation_name = '', time_zone = 'Asia/Singapore', welcome_text = '', footer_contact = '', accent_colour = '', skill_tags = '{}'`);

  // ---- Admins: first-time set-up --------------------------------------------------
  await page.goto(setupLink());
  await page.getByLabel("Full name").fill("Rosa Mendes");
  await page.getByLabel("Email address").fill(`rosa@${DOMAIN}`);
  await page.getByLabel("Password").fill("harbour lanterns at dusk");
  await shot(page, "admins/01-create-first-admin");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Set up your authenticator app" })).toBeVisible();
  const secret = await secretFrom(page);
  await shot(page, "admins/02-authenticator", { mask: [page.locator("img[src^='data:image/svg']"), page.locator("code")] });
  await page.getByLabel("Code from your authenticator app").fill(code(secret));
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("heading", { name: "Save your recovery codes" })).toBeVisible();
  await shot(page, "admins/03-recovery-codes", { mask: [page.getByRole("list", { name: "Save your recovery codes" })] });
  await page.getByRole("link", { name: "I've saved them: continue" }).click();
  await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
  await shot(page, "admins/04-team-overview");

  // Settings: organisation, then branding and the privacy notice.
  await page.goto("/team/settings");
  await page.getByLabel("Organisation name").fill(ORG);
  await page.getByLabel("Time zone").selectOption("Asia/Singapore");
  await page.getByLabel("Skills and interests to choose from").fill("Driving, Cooking, First aid, Languages");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();
  await shot(page.getByRole("region", { name: "Settings" }), "admins/05-settings");
  const branding = page.getByRole("region", { name: "Branding" });
  await branding.getByLabel("Welcome text on the home page").fill("Every Saturday we sort and hand out food to families in our town, and once a month we clean up the beach. Give us a morning: no experience needed.");
  await branding.getByLabel("Contact details in the footer").fill(`${ORG} · 3 Quay Road · hello@${DOMAIN}`);
  await branding.getByLabel("Website").fill(`https://www.${DOMAIN}/`);
  await branding.getByLabel("Facebook").fill("https://www.facebook.com/givingcharity");
  await branding.getByLabel("Instagram").fill("https://www.instagram.com/givingcharity");
  await branding.getByRole("button", { name: "Save branding" }).click();
  await expect(branding.getByText("Branding saved.")).toBeVisible();
  await branding.getByLabel("Logo").setInputFiles(path.resolve(__dirname, "../fixtures/logo.png"));
  await branding.getByRole("button", { name: "Upload logo" }).click();
  await expect(branding.getByText("Logo saved.")).toBeVisible();
  await shot(branding, "admins/06-branding");
  await shot(page.getByRole("region", { name: "Home page photos" }), "admins/06-home-photos");
  const notice = page.getByRole("region", { name: "Privacy notice" });
  await notice
    .getByLabel("Notice text")
    .fill(
      `${ORG} keeps your name, email address and phone number, and the events you sign up for, so we can organise volunteering and keep you safe on the day.\n\nOnly our staff see your details. We keep them while you volunteer with us, and delete them after 24 months without activity.\n\nYou can download your data or ask us to delete it at any time from your profile.`,
    );
  await notice.getByRole("button", { name: "Publish new version" }).click();
  await expect(notice.getByText("Version 1 is published.")).toBeVisible();
  await shot(notice, "admins/07-privacy-notice");
  // Certificates: the design, the signatory and a signature (CRT-4, CRT-10).
  const certificates = page.getByRole("region", { name: "Certificates" });
  await certificates.getByLabel("Design").selectOption("classic");
  await certificates.getByLabel("Signatory's name").fill("Rosa Mendes");
  await certificates.getByLabel("Signatory's title").fill("Volunteer Manager");
  await certificates.getByLabel("Verification page").selectOption("on");
  await certificates.getByRole("button", { name: "Save certificate settings" }).click();
  await expect(certificates.getByText("Certificate settings saved.")).toBeVisible();
  const signature = await sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="110"><path d="M12 82 C 40 12, 70 12, 92 70 S 140 108, 168 42 S 228 22, 252 76 S 318 62, 348 30" fill="none" stroke="#1b2a4a" stroke-width="4"/></svg>`),
  )
    .png()
    .toBuffer();
  await certificates.getByLabel("Signature image").setInputFiles({ name: "signature.png", mimeType: "image/png", buffer: signature });
  await certificates.getByRole("button", { name: "Upload signature" }).click();
  await expect(certificates.getByText("Signature saved.")).toBeVisible();
  await page.reload();
  await shot(page.getByRole("region", { name: "Certificates" }), "admins/16-certificates");

  // Inviting a staff member.
  await page.goto("/team/members");
  await page.getByLabel("Full name").fill("Kofi Mensah");
  await page.getByLabel("Email address").fill(`kofi@${DOMAIN}`);
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("Invitation sent.")).toBeVisible();
  await shot(page, "admins/08-members");
  await emailShot(browser, info, `kofi@${DOMAIN}`, /invited/, "admins/09-invitation-email");
  const kofi = await visitor(browser, info);
  await kofi.goto(linkIn(await emailTo(`kofi@${DOMAIN}`, /invited/)));
  await kofi.getByLabel("Password").fill("kettle orchard semaphore");
  await shot(kofi, "admins/10-accept-invitation");
  await kofi.getByRole("button", { name: "Set password" }).click();
  const kofiSecret = await secretFrom(kofi);
  await kofi.getByLabel("Code from your authenticator app").fill(code(kofiSecret));
  await kofi.getByRole("button", { name: "Confirm" }).click();
  await kofi.getByRole("link", { name: "I've saved them: continue" }).click();
  await expect(kofi.getByText("Signed in as staff.")).toBeVisible();

  // ---- Team: signing in, events ---------------------------------------------------
  await kofi.getByRole("button", { name: "Sign out" }).click();
  await kofi.goto("/team/sign-in");
  await kofi.getByLabel("Email address").fill(`kofi@${DOMAIN}`);
  await kofi.getByLabel("Password").fill("kettle orchard semaphore");
  await shot(kofi, "team/01-sign-in");
  await kofi.getByRole("button", { name: "Continue" }).click();
  // The form posts without a navigation: wait for the next step, not the network.
  await expect(kofi.getByRole("heading", { name: "Enter your code" })).toBeVisible();
  await shot(kofi, "team/02-code");
  await kofi.getByLabel(/Code from your authenticator app/).fill(code(kofiSecret, 1));
  await kofi.getByRole("button", { name: "Sign in" }).click();
  await expect(kofi.getByRole("heading", { name: "Team", exact: true })).toBeVisible();

  const createEvent = async (title: string, days: number, start: string, end: string, location: string, tags: string, description: string, roles: [string, number, string][], visibility: "public" | "volunteers" = "public") => {
    await kofi.goto("/team/events/new");
    await kofi.getByLabel("Title").fill(title);
    await kofi.getByLabel("Description").first().fill(description);
    await kofi.getByLabel("Date").fill(daysFromNow(days));
    await kofi.getByLabel("Starts").fill(start);
    await kofi.getByLabel("Ends").fill(end);
    await kofi.getByLabel("Location").fill(location);
    await kofi.getByLabel("Categories").fill(tags);
    if (visibility === "volunteers") await kofi.getByLabel("Who can see it").selectOption("volunteers");
    if (title === "Saturday food distribution") await shot(kofi, "team/04-new-event");
    await kofi.getByRole("button", { name: "Create event" }).click();
    await expect(kofi.getByRole("heading", { name: "Roles" })).toBeVisible();
    const region = kofi.getByRole("region", { name: "Roles" });
    for (const [i, [name, places, what]] of roles.entries()) {
      await region.getByLabel("Role").last().fill(name);
      await region.getByLabel("Places").last().fill(String(places));
      await region.getByLabel("What they'll do").last().fill(what);
      await region.getByRole("button", { name: "Add role" }).click();
      await expect(region.getByText(/0 of \d+ taken/)).toHaveCount(i + 1);
    }
    return kofi.url();
  };
  const saturday = toSaturday(4);
  const food = await createEvent("Saturday food distribution", saturday, "09:00", "12:30", "Community Hall, 3 Quay Road", "Food, Weekend",
    "Sort donated food, pack bags and hand them out to families. Wear closed shoes; we provide gloves and aprons.",
    [["Packer", 8, "Sort donations and pack bags"], ["Driver", 2, "Collect donations from two supermarkets; needs a licence"]]);
  await createEvent("Beach clean-up", saturday + 7, "10:00", "12:00", "East Beach car park", "Outdoors", "Litter-pick along East Beach with the park rangers. Bags and pickers provided.", [["Litter picker", 15, "Work in pairs along the tide line"]]);
  await createEvent("Volunteer briefing", saturday - 2, "18:30", "19:30", "Community Hall", "Training", "What to expect on a Saturday shift, and safety on the day.", [["Attendee", 30, ""]], "volunteers");
  await kofi.goto(food);
  await shot(kofi, "team/05-event");
  // A photo for the event (EVT-5).
  const photo = kofi.getByRole("region", { name: "Photo" });
  await photo.getByLabel("Photo", { exact: true }).setInputFiles(path.resolve(__dirname, "../../data/demo-photos/food-distribution.jpg"));
  await photo.getByLabel("Description").fill("A crate of apples in the food bank's warehouse, with volunteers in the distance");
  await photo.getByRole("button", { name: "Upload photo" }).click();
  await expect(photo.getByText("Photo saved.")).toBeVisible();
  await shot(kofi.getByRole("region", { name: "Photo" }), "team/05-event-photo");
  await kofi.goto("/team/events");
  await shot(kofi, "team/03-events");

  // Programmes: a weekly visit, on Tuesdays and Thursdays.
  await kofi.goto("/team/programmes/new");
  await kofi.getByLabel("Title").fill("Befriending visits");
  await kofi.getByLabel("Description").first().fill("Spend a morning chatting, playing cards or going for a walk with an older neighbour who lives alone. We pair you with the same person each week.");
  await kofi.getByLabel("Location").fill("Harbour View Senior Home, 12 Quay Road");
  await kofi.getByLabel("First session").fill(daysFromNow(1));
  await kofi.getByLabel("Starts").fill("10:00");
  await kofi.getByLabel("Ends", { exact: true }).fill("12:00");
  await kofi.getByLabel("Repeats").selectOption("weekly");
  for (const day of ["Tuesday", "Thursday"]) await kofi.getByLabel(day).check();
  await kofi.getByLabel("Schedule ends").selectOption("count");
  await kofi.getByLabel("Number of sessions").fill("24");
  await kofi.getByLabel("Most members").fill("12");
  await kofi.getByLabel("Categories").fill("Seniors, Weekday");
  await shot(kofi, "team/13-new-programme");
  await kofi.getByRole("button", { name: "Create programme" }).click();
  await expect(kofi.getByRole("heading", { name: "Sessions" })).toBeVisible();
  const programme = kofi.url();
  await shot(kofi, "team/14-programme");

  // ---- Volunteers ------------------------------------------------------------
  const v = await visitor(browser, info);
  await v.goto("/");
  await shot(v, "volunteers/01-portal-home");
  await v.goto("/events");
  await shot(v, "volunteers/02-events");
  await v.getByRole("link", { name: "Saturday food distribution" }).click();
  await v.waitForURL(/\/events\/[0-9a-f-]{36}\//);
  const eventUrl = v.url();
  await shot(v, "volunteers/03-event");
  await v.getByRole("button", { name: "Sign up" }).first().click();
  await expect(v.getByRole("heading", { name: "Sign in to sign up" })).toBeVisible();
  await shot(v, "volunteers/04-sign-in-to-sign-up");
  await v.getByRole("link", { name: "Sign up to volunteer" }).click();
  await expect(v.getByRole("heading", { name: "Sign up to volunteer" })).toBeVisible();
  await v.getByLabel("Email address").fill("amina@example.org");
  await v.getByLabel("Full name").fill("Amina Yusuf");
  await v.getByLabel(/Preferred name/).fill("Mina");
  await v.getByLabel(/Phone/).fill("+65 8123 4567");
  await v.getByLabel("I am 16 or older.").check();
  await v.getByLabel("I have read the privacy notice and agree to it.").check();
  await shot(v, "volunteers/05-sign-up");
  await v.getByRole("button", { name: "Sign up" }).click();
  await expect(v.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await shot(v, "volunteers/06-check-email");
  await emailShot(browser, info, "amina@example.org", /Confirm your email/, "volunteers/07-confirm-email");
  const phone = await visitor(browser, info);
  await phone.goto(linkIn(await emailTo("amina@example.org", /Confirm your email/)));
  await shot(phone, "volunteers/08-continue");
  await phone.getByRole("button", { name: "Continue" }).click();
  await phone.waitForURL(`${eventUrl}?signup=signed-up`);
  await shot(phone, "volunteers/09-signed-up");
  await emailShot(browser, info, "amina@example.org", /You're signed up/, "volunteers/10-signed-up-email");
  await phone.goto("/me");
  await shot(phone, "volunteers/11-profile");

  // Joining a programme, for Thursdays only.
  await phone.goto("/programmes");
  await phone.getByRole("main").getByRole("link", { name: "Befriending visits" }).click();
  await phone.getByLabel("Tuesday").uncheck();
  await shot(phone, "volunteers/18-programme");
  await phone.getByRole("button", { name: "Join this programme" }).click();
  await expect(phone.getByText("You've joined. We've emailed you the details.")).toBeVisible();
  await shot(phone, "volunteers/19-programme-member");

  // The roster after the event: the event is moved into the past for this.
  await OWNER.db.execute(sql`UPDATE events SET starts_at = starts_at - interval '7 days' * ${Math.ceil(saturday / 7)}, ends_at = ends_at - interval '7 days' * ${Math.ceil(saturday / 7)} WHERE title = 'Saturday food distribution'`);
  for (const [name, email] of [["Lena Okafor", "lena@example.org"], ["Tom Becker", "tom@example.org"]] as const) {
    const p = await visitor(browser, info);
    await p.goto("/sign-up");
    await p.getByLabel("Email address").fill(email);
    await p.getByLabel("Full name").fill(name);
    await p.getByLabel("I am 16 or older.").check();
    await p.getByLabel("I have read the privacy notice and agree to it.").check();
    await p.getByRole("button", { name: "Sign up" }).click();
    await p.goto(linkIn(await emailTo(email, /Confirm your email/)));
    await p.getByRole("button", { name: "Continue" }).click();
    await p.waitForURL("/me");
    await p.context().close();
  }
  await kofi.goto(`${food}/roster`);
  const add = kofi.getByRole("region", { name: /^(Add a volunteer|Add someone who came)$/ });
  for (const email of ["lena@example.org", "tom@example.org"]) {
    await add.getByLabel("Email address").fill(email);
    await add.getByRole("button", { name: "Add to role" }).click();
    await expect(add.getByText("Added. They've been emailed.")).toBeVisible();
  }
  await kofi.reload();
  await shot(kofi, "team/06-roster");
  const marks: [string, string][] = [["Amina Yusuf (Mina)", "attended"], ["Lena Okafor", "attended"], ["Tom Becker", "no-show"]];
  for (const [name, status] of marks) {
    const entry = kofi.getByRole("listitem").filter({ hasText: name });
    await entry.getByLabel("Attendance").selectOption(status);
    await entry.getByRole("button", { name: "Mark" }).click();
    await expect(kofi.getByRole("listitem").filter({ hasText: name }).getByLabel("Attendance")).toHaveValue(status);
  }
  const lena = kofi.getByRole("listitem").filter({ hasText: "Lena Okafor" });
  await lena.getByText("Adjust hours").click();
  await lena.getByLabel("Minutes").fill("150");
  await lena.getByLabel("Reason").fill("Left early, as agreed");
  await lena.getByRole("button", { name: "Save hours" }).click();
  await expect(kofi.getByText("Attended · 2.5 h · Left early, as agreed")).toBeVisible();
  await shot(kofi, "team/07-attendance");
  // Certificates for those who came (CRT-1, CRT-3).
  await kofi.goto(`${food}/certificates`);
  await kofi.getByRole("button", { name: "Create certificates" }).click();
  await expect(kofi.getByText(/Created \d+ certificates?\./)).toBeVisible();
  await kofi.getByRole("button", { name: /^Send \d+ certificates?$/ }).click();
  await expect(kofi.getByText(/Sent \d+ certificates?\./)).toBeVisible();
  await shot(kofi, "team/16-certificates");

  await kofi.goto(`${programme}/members`);
  const addMember = kofi.getByRole("region", { name: "Add a member" });
  await addMember.getByLabel("Email address").fill("lena@example.org");
  await addMember.getByRole("button", { name: "Add member" }).click();
  await expect(addMember.getByText("Added. They've been emailed.")).toBeVisible();
  await kofi.reload();
  await shot(kofi, "team/15-members");

  await kofi.goto("/team/events");
  await kofi.getByRole("link", { name: "Beach clean-up" }).click();
  await kofi.waitForURL(/\/team\/events\/[0-9a-f-]{36}$/);
  await kofi.goto(`${kofi.url()}/message`);
  await kofi.getByLabel("Subject").fill("Parking on Saturday");
  await kofi.getByLabel("Message").fill("The East Beach car park is closed for resurfacing. Please park on Shore Road and walk down: it's five minutes.");
  await shot(kofi, "team/08-message-volunteers");
  await kofi.goto("/team/announcements");
  await kofi.getByLabel("Subject").fill("Thank you for a record month");
  await kofi.getByLabel("Message").fill("You packed 1,200 bags in October. Thank you! Our next food drive is on the 14th.");
  await kofi.getByLabel(/^Yes, email/).check();
  await shot(kofi, "team/09-announcement");
  await kofi.getByRole("button", { name: "Send" }).click();
  await expect(kofi.getByText(/Sent to \d+ volunteers?\./)).toBeVisible();
  await kofi.goto("/team/reports");
  await shot(kofi, "team/10-reports");
  await kofi.goto("/team/volunteers");
  await shot(kofi, "team/11-volunteers");
  await kofi.getByRole("link", { name: "Amina Yusuf (Mina)" }).click();
  await kofi.waitForURL(/\/team\/volunteers\/[0-9a-f-]{36}$/);
  await shot(kofi, "team/12-volunteer-record");

  // The volunteer, afterwards: hours, data, announcements, signing in again.
  await phone.goto("/me");
  await shot(phone, "volunteers/12-hours");
  await shot(phone.getByRole("region", { name: "Your certificates" }), "volunteers/20-certificates");
  await emailShot(browser, info, "amina@example.org", /Your certificate from/, "volunteers/21-certificate-email");
  await shot(phone.getByRole("region", { name: "Your data" }), "volunteers/13-your-data");
  await emailShot(browser, info, "amina@example.org", /Thank you for a record month/, "volunteers/14-announcement-email");
  const unsubscribe = (await emailTo("amina@example.org", /Thank you for a record month/)).match(/https?:\/\/\S+\/unsubscribe\/\S+/)![0];
  const u = await visitor(browser, info);
  await u.goto(unsubscribe);
  await shot(u, "volunteers/15-unsubscribe");
  await phone.goto("/me/erase");
  await shot(phone, "volunteers/16-erase");
  await phone.goto("/me");
  await phone.getByRole("button", { name: "Sign out", exact: true }).first().click();
  await phone.goto("/sign-in");
  await phone.getByLabel("Email address").fill("amina@example.org");
  await shot(phone, "volunteers/17-sign-in");

  // ---- QR check-in at the beach clean-up, moved to now (CHK-1 to CHK-4) -------------
  await OWNER.db.execute(sql`UPDATE events SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '110 minutes' WHERE title = 'Beach clean-up'`);
  await kofi.goto("/team/events");
  await kofi.getByRole("link", { name: "Beach clean-up" }).click();
  await kofi.waitForURL(/\/team\/events\/[0-9a-f-]{36}$/);
  await kofi.goto(`${kofi.url()}/roster`);
  const beach = kofi.getByRole("region", { name: /^(Add a volunteer|Add someone who came)$/ });
  await beach.getByLabel("Email address").fill("amina@example.org");
  await beach.getByRole("button", { name: "Add to role" }).click();
  await expect(beach.getByText("Added. They've been emailed.")).toBeVisible();
  await kofi.reload();
  await shot(kofi.getByRole("region", { name: "QR check-in" }), "team/17-check-in-start");
  await kofi.getByRole("button", { name: "Start QR check-in" }).click();
  await kofi.waitForURL(/\/check-in\/display\//);
  await shot(kofi, "team/18-check-in-display");
  // Amina, signed out, scans the code, signs in by email and is checked in.
  await phone.goto((await kofi.getByRole("img", { name: "QR code for checking in" }).getAttribute("data-url"))!);
  await phone.getByLabel("Email address").fill("amina@example.org");
  await shot(phone, "volunteers/22-check-in-sign-in");
  await phone.getByRole("button", { name: "Email me a link" }).click();
  await phone.goto(linkIn(await emailTo("amina@example.org", /Your sign-in link/)));
  await phone.getByRole("button", { name: "Continue" }).click();
  await expect(phone.getByRole("heading", { name: "You're checked in" })).toBeVisible();
  await shot(phone, "volunteers/23-checked-in");

  // ---- Follow-up (ENG-3 to ENG-5) ---------------------------------------------------------
  // Amina rates the food distribution from her thank-you email's link, made as the worker makes it.
  const keys = parseKeyFile(readFileSync(path.resolve(__dirname, "../../test-results/e2e-keys.json"), "utf8"));
  const { rows: thanked } = await OWNER.db.execute<{ id: string }>(
    sql`UPDATE event_signups s SET thanked_at = now() FROM events e WHERE e.id = s.event_id AND e.title = 'Saturday food distribution' AND s.status = 'attended' RETURNING s.id`,
  );
  const rate = await visitor(browser, info);
  await rate.goto(`/feedback/${feedbackToken(keys, { kind: "e", id: thanked[0]!.id })}`);
  await shot(rate, "volunteers/24-how-was-it");
  await rate.getByRole("button", { name: "Great", exact: true }).click();
  await expect(rate.getByText("Thank you. We've passed it on.")).toBeVisible();
  await rate.getByLabel("Anything to tell us? (optional)").fill("Lovely team, and well organised. More gloves in small sizes, please!");
  await rate.getByRole("button", { name: "Send comment" }).click();
  await expect(rate.getByText("Thank you for your comment.", { exact: false })).toBeVisible();
  await kofi.goto(food);
  await shot(kofi.getByRole("region", { name: "How it went" }), "team/19-how-it-went");
  // The nightly job found that Tom, a regular, stopped coming (ENG-4).
  await OWNER.db.execute(sql`INSERT INTO follow_ups (person_id, kind, last_attended_at, detected_at) SELECT person_id, 'events', now() - interval '64 days', now() - interval '1 day' FROM event_signups WHERE status = 'no-show' LIMIT 1`);
  await kofi.goto("/team/follow-up");
  await shot(kofi, "team/20-follow-up");

  // ---- Admins: privacy and audit -----------------------------------------------
  await OWNER.db.execute(sql`UPDATE sessions SET last_step_up_at = now() - interval '20 minutes' WHERE person_id = (SELECT id FROM people WHERE role = 'admin')`);
  await page.goto("/team/volunteers");
  await page.getByRole("button", { name: "Prepare export" }).click();
  await expect(page.getByRole("heading", { name: "Confirm it's you" })).toBeVisible();
  await shot(page, "admins/11-confirm-its-you");
  await page.getByLabel(/Code from your authenticator app/).fill(code(secret, 1));
  await page.getByRole("button", { name: "Confirm" }).click();
  await page.waitForURL("/team/volunteers");
  await page.getByRole("button", { name: "Prepare export" }).click();
  await expect(page.getByRole("link", { name: "Download the export" })).toBeVisible();
  await shot(page.getByRole("region", { name: "Export all volunteers" }), "admins/12-export");
  await page.goto(`/team/audit?account=kofi%40${DOMAIN}`);
  await shot(page, "admins/13-audit-log");
  await page.goto("/team/account");
  await shot(page, "admins/14-account");
  await page.goto("/team");
  await shot(page, "admins/15-overview-after");
});
