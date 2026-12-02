import path from "node:path";
import { expect } from "@playwright/test";
import { sql } from "drizzle-orm";
import { OWNER, createEvent, createFirstAdmin, newVisitor, newVolunteer, publishNotice, resetData, test } from "./support";

test.beforeEach(resetData);

test("SESS-3: team sessions last only as long as the browser; there's no 'remember me'", async ({ page }) => {
  await createFirstAdmin(page);
  const cookies = await page.context().cookies();
  const session = cookies.find((c) => c.name.endsWith("vms-session"))!;
  expect(session).toMatchObject({ httpOnly: true, sameSite: "Lax", expires: -1 });
  await page.goto("/team/sign-in");
  await expect(page.getByText(/remember/i)).toHaveCount(0);
});

test("OPS-7: the health check answers for monitoring and reveals nothing else", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: "ok" });
  expect(res.headers()["cache-control"]).toBe("no-store");
});

test("I18N-6, HRD-5: fonts come from the installation; pages request nothing from anywhere else @browsers", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const { page: v } = await newVolunteer(browser);
  const outside: string[] = [];
  v.on("request", (r) => {
    const url = new URL(r.url());
    if (url.host !== "localhost:18300" && !url.protocol.startsWith("data")) outside.push(r.url());
  });
  for (const p of ["/", "/events", "/me", "/sign-up"]) await v.goto(p, { waitUntil: "networkidle" });
  expect(outside).toEqual([]);
  // The browser itself says the bundled face loaded and is the one in use.
  const loaded = await v.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check('16px "Noto Sans Variable"') && [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Noto Sans Variable" && f.status === "loaded");
  });
  expect(loaded).toBe(true);
  expect(await v.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/^"?Noto Sans Variable"?,/);
});

test("BRD-1, BRD-2, BRD-3: admins brand the site; unreadable colours and SVG logos are refused @browsers", async ({ page }) => {
  await createFirstAdmin(page);
  await page.goto("/team/settings");
  const branding = page.getByRole("region", { name: "Branding" });
  await branding.getByLabel("Welcome text on the home page").fill("Help us feed families around the harbour.");
  await branding.getByLabel("Contact details in the footer").fill("hello@harbour.example");
  await branding.getByLabel("Accent colour").fill("#a0e0d0");
  await branding.getByRole("button", { name: "Save branding" }).click();
  await expect(branding.getByText("That colour is too light to read on the page.")).toBeVisible();
  await branding.getByLabel("Accent colour").fill("#7a2e8b");
  await branding.getByRole("button", { name: "Save branding" }).click();
  await expect(branding.getByText("Branding saved.")).toBeVisible();

  const fixtures = path.resolve(__dirname, "../fixtures");
  await branding.getByLabel("Logo").setInputFiles(path.join(fixtures, "logo.svg"));
  await branding.getByRole("button", { name: "Upload logo" }).click();
  await expect(branding.getByText("That isn't a PNG, JPEG or WebP image.")).toBeVisible();
  await branding.getByLabel("Logo").setInputFiles(path.join(fixtures, "logo.png"));
  await branding.getByRole("button", { name: "Upload logo" }).click();
  await expect(branding.getByText("Logo saved.")).toBeVisible();

  await page.goto("/");
  await expect(page.getByText("Help us feed families around the harbour.")).toBeVisible();
  await expect(page.getByRole("contentinfo").getByText("hello@harbour.example")).toBeVisible();
  const logo = page.getByRole("banner").locator("img");
  await expect(logo).toHaveAttribute("src", /^\/brand\/logo\?v=\d+$/);
  expect((await page.request.get((await logo.getAttribute("src"))!)).headers()["content-type"]).toBe("image/png");
  // BRD-8: the browser's icon is made from the logo.
  const icon = await page.locator('link[rel="icon"]').getAttribute("href");
  expect(icon).toMatch(/^\/brand\/icon\/32\?v=\d+$/);
  expect((await page.request.get(icon!)).headers()["content-type"]).toBe("image/png");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", /^\/brand\/icon\/180\?v=\d+$/);
  await page.emulateMedia({ colorScheme: "light" });
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-accent").trim());
  expect(accent).toBe("#7a2e8b");
});

test("BRD-5, BRD-6: the home page's slideshow moves on by itself, stops when asked, and works by hand @browsers", async ({ page }) => {
  await page.goto("/");
  const slideshow = page.getByRole("group", { name: "Photos" });
  const slides = slideshow.locator("[aria-roledescription=slide]");
  await expect(slides).toHaveCount(3);
  await expect(slides.nth(0).getByRole("img")).toHaveAttribute("alt", /volunteers/i);
  // Every photo is described, even those not showing yet.
  for (const img of await slides.locator("img").all()) expect((await img.getAttribute("alt"))!.length).toBeGreaterThan(10);
  for (const img of await slides.locator("img").all()) expect((await page.request.get((await img.getAttribute("src"))!)).headers()["content-type"]).toBe("image/webp");

  await page.mouse.move(0, 0);
  await expect(slides.nth(1)).toHaveAttribute("aria-hidden", "false", { timeout: 10_000 });
  await slideshow.getByRole("button", { name: "Pause the slideshow" }).click();
  await expect(slideshow.getByRole("button", { name: "Play the slideshow" })).toBeVisible();
  await slideshow.getByRole("button", { name: "Show photo 3" }).click();
  await expect(slides.nth(2)).toHaveAttribute("aria-hidden", "false");
  await expect(slideshow.getByRole("button", { name: "Show photo 3" })).toHaveAttribute("aria-current", "true");
  await slideshow.getByRole("button", { name: "Next photo" }).click();
  await expect(slides.nth(0)).toHaveAttribute("aria-hidden", "false");
  await slideshow.getByRole("button", { name: "Previous photo" }).press("Enter");
  await expect(slides.nth(2)).toHaveAttribute("aria-hidden", "false");

  // Visitors who ask for less motion get a still photo, and a button to play it.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(slideshow.getByRole("button", { name: "Play the slideshow" })).toBeVisible();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(8000);
  await expect(slides.nth(0)).toHaveAttribute("aria-hidden", "false");
});

test("BRD-3, BRD-5: admins replace a home page photo with a description, and can restore the default", async ({ page }) => {
  await createFirstAdmin(page);
  await page.goto("/team/settings");
  const photos = page.getByRole("region", { name: "Home page photos" });
  const fixtures = path.resolve(__dirname, "../fixtures");
  await photos.getByLabel("New photo 1").setInputFiles(path.join(fixtures, "logo.svg"));
  await photos.getByLabel("Description of photo 1").fill("Our volunteers at the harbour");
  await photos.getByRole("button", { name: "Replace photo 1" }).click();
  await expect(photos.getByText("That isn't a PNG, JPEG or WebP image.")).toBeVisible();
  await photos.getByLabel("New photo 1").setInputFiles(path.join(fixtures, "logo.png"));
  await photos.getByLabel("Description of photo 1").fill("");
  await photos.getByRole("button", { name: "Replace photo 1" }).click();
  await expect(photos.getByText("Describe the photo, in up to 200 characters.")).toBeVisible();
  await photos.getByLabel("New photo 1").setInputFiles(path.join(fixtures, "logo.png"));
  await photos.getByLabel("Description of photo 1").fill("Our volunteers at the harbour");
  await photos.getByRole("button", { name: "Replace photo 1" }).click();
  await expect(photos.getByText("Photo saved.")).toBeVisible();

  await page.goto("/");
  const first = page.getByRole("group", { name: "Photos" }).getByRole("img").first();
  await expect(first).toHaveAttribute("alt", "Our volunteers at the harbour");
  await expect(first).toHaveAttribute("src", /^\/brand\/photos\/1\?v=\d+$/);
  const served = await page.request.get((await first.getAttribute("src"))!);
  expect(served.headers()["content-type"]).toBe("image/webp");

  await page.goto("/team/settings");
  await photos.getByRole("button", { name: "Restore the default photo" }).click();
  await expect(photos.getByText("Default photo restored.")).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("group", { name: "Photos" }).getByRole("img").first()).toHaveAttribute("src", "/home/photo-1-1920.webp");
});

test("BRD-7, PUB-18, PUB-19, PUB-20: social links in the footer, the map and share links, and the menu's next events", async ({ page, browser }) => {
  await createFirstAdmin(page);
  // Before a logo, the bundled icon.
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/icon.svg");
  await page.goto("/team/settings");
  const branding = page.getByRole("region", { name: "Branding" });
  await branding.getByLabel("Instagram").fill("http://www.instagram.com/harbour");
  await branding.getByRole("button", { name: "Save branding" }).click();
  await expect(branding.getByText("Use an address starting https://", { exact: false })).toBeVisible();
  await branding.getByLabel("Instagram").fill("https://www.instagram.com/harbour");
  await branding.getByLabel("Website").fill("https://harbour.example/");
  await branding.getByLabel("Maps").selectOption("google");
  await branding.getByRole("button", { name: "Save branding" }).click();
  await expect(branding.getByText("Branding saved.")).toBeVisible();
  await createEvent(page);

  const visitor = await (await newVisitor(browser)).newPage();
  await visitor.goto("/");
  const footer = visitor.getByRole("navigation", { name: "Find us online" });
  await expect(footer.getByRole("link", { name: "Instagram" })).toHaveAttribute("href", "https://www.instagram.com/harbour");
  await expect(footer.getByRole("link", { name: "Website" })).toHaveAttribute("href", "https://harbour.example/");

  // PUB-20: the menu opens a list of the next events.
  const menu = visitor.getByRole("navigation", { name: "Main menu" });
  await menu.getByText("Events", { exact: true }).click();
  await menu.getByRole("link", { name: "Saturday food distribution" }).click();
  await expect(visitor.getByRole("heading", { level: 1, name: "Saturday food distribution" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Saturday food distribution" })).toBeHidden();

  // PUB-18, PUB-19: plain links; the page loads nothing from these services.
  await expect(visitor.getByRole("link", { name: /^Open in Google Maps/ })).toHaveAttribute("href", "https://www.google.com/maps/search/?api=1&query=Harbour%20Hall%2C%203%20Quay%20Road");
  const share = visitor.getByRole("region", { name: "Share" });
  await expect(share.getByRole("link", { name: /^WhatsApp/ })).toHaveAttribute("href", /^https:\/\/wa\.me\/\?text=Saturday%20food%20distribution%20http/);
  await expect(share.getByRole("link", { name: "Email" })).toHaveAttribute("href", /^mailto:\?subject=Saturday%20food%20distribution/);
});

test("VOL-14: when a field becomes required, volunteers are asked for it on their profile", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const { page: v } = await newVolunteer(browser);
  await v.goto("/me");
  await expect(v.getByText(/Please add your/)).toHaveCount(0);

  await page.goto("/team/settings");
  const settings = page.getByRole("region", { name: "Settings" });
  await settings.getByLabel("Availability").selectOption("required");
  await settings.getByRole("button", { name: "Save settings" }).click();
  await expect(settings.getByText("Settings saved.")).toBeVisible();

  await v.reload();
  await expect(v.getByText("Please add your availability to your profile.", { exact: false })).toBeVisible();
  await v.getByLabel("Availability").fill("Saturday mornings");
  await v.getByRole("button", { name: "Save" }).first().click();
  await expect(v.getByText("Your profile is saved.")).toBeVisible();
  await v.reload();
  await expect(v.getByText(/Please add your/)).toHaveCount(0);
});

test("I18N-3, BRD-4: times on screen follow the organisation's time zone, not the server's", async ({ page }) => {
  await createFirstAdmin(page);
  await OWNER.db.execute(sql`UPDATE settings SET time_zone = 'America/New_York'`);
  await page.goto("/team/audit");
  const shown = (await page.getByRole("cell").first().textContent())!;
  const hourThere = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).format(new Date());
  const hourHere = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23" }).format(new Date());
  // "1 Nov 2026, 23:34:29": the hour must be New York's.
  const [, hour] = shown.match(/(\d{2}):(\d{2}):(\d{2})/)!;
  expect(hour).toBe(hourThere);
  if (hourThere !== hourHere) expect(hour).not.toBe(hourHere);
});
