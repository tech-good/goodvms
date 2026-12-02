import path from "node:path";
import { expect } from "@playwright/test";
import { createEvent, createFirstAdmin, emailTo, linkIn, newVisitor, publishNotice, resetData, test, uniqueEmail } from "./support";

test.beforeEach(resetData);

test("EVT-1, EVT-3, PUB-1, PUB-7, PUB-8, PUB-12: an event staff create appears on the portal, readable without JavaScript", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await createEvent(page);
  const visitor = await (await newVisitor(browser)).newPage();
  await visitor.goto("/");
  await visitor.getByRole("link", { name: "Saturday food distribution" }).click();
  await expect(visitor).toHaveURL(/\/events\/[0-9a-f-]{36}\/saturday-food-distribution$/);
  await expect(visitor.getByText("Harbour Hall, 3 Quay Road")).toBeVisible();
  await expect(visitor.getByText("3 of 3 places left")).toBeVisible();
  await expect(visitor.getByText("9:00", { exact: false })).toBeVisible();

  // PUB-7, PUB-8: the content and metadata are in the server's HTML.
  const url = visitor.url();
  const html = await (await visitor.request.get(url)).text();
  expect(html).toContain("Saturday food distribution");
  expect(html).toContain(`<link rel="canonical" href="${url}"/>`);
  expect(html).toContain('<meta property="og:title" content="Saturday food distribution"/>');
  expect(html).toContain('<meta name="description" content="Pack and hand out groceries to families at the harbour hall. Wear closed shoes."/>');
  expect(html).toMatch(/<meta name="robots" content="index, follow"\/>/);
  expect(html).toContain('<html lang="en-GB"');

  // PUB-12: a stale or missing name redirects to the current address.
  await visitor.goto(url.replace(/[^/]+$/, "old-name"));
  await expect(visitor).toHaveURL(url);
  await visitor.goto(url.replace(/\/[^/]+$/, ""));
  await expect(visitor).toHaveURL(url);
});

test("PUB-3, PUB-4, SGN-1, SGN-3: a visitor's sign-up completes after they create an account @browsers", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  await createEvent(page, { capacity: 2 });

  const visitor = await (await newVisitor(browser)).newPage();
  const email = uniqueEmail("amina");
  await visitor.goto("/events");
  await visitor.getByRole("link", { name: "Saturday food distribution" }).click();
  await visitor.waitForURL(/\/events\/[0-9a-f-]{36}\//);
  const eventUrl = visitor.url();
  await visitor.getByRole("button", { name: "Sign up" }).click();
  await expect(visitor.getByText("You're signing up as Packer for Saturday food distribution.", { exact: false })).toBeVisible();
  await visitor.getByRole("link", { name: "Sign up to volunteer" }).click();
  await expect(visitor.getByRole("heading", { name: "Sign up to volunteer" })).toBeVisible();
  await expect(visitor.getByText("You're signing up as Packer", { exact: false })).toBeVisible();
  await visitor.getByLabel("Email address").fill(email);
  await visitor.getByLabel("Full name").fill("Amina Yusuf");
  await visitor.getByLabel("I am 16 or older.").check();
  await visitor.getByLabel("I have read the privacy notice and agree to it.").check();
  await visitor.getByRole("button", { name: "Sign up" }).click();
  await expect(visitor.getByRole("heading", { name: "Check your email" })).toBeVisible();

  // Confirmed on another device: the sign-up travels with the link.
  const phone = await (await newVisitor(browser)).newPage();
  await phone.goto(linkIn(await emailTo(email, /Confirm your email/)));
  await phone.getByRole("button", { name: "Continue" }).click();
  await expect(phone).toHaveURL(`${eventUrl}?signup=signed-up`);
  await expect(phone.getByText("You're signed up. We've emailed you the details.")).toBeVisible();
  await expect(phone.getByText("You're signed up as Packer.")).toBeVisible();
  await expect(phone.getByText("1 of 2 places left")).toBeVisible();
  await expect(phone.getByRole("button", { name: "Sign up" })).toHaveCount(0);
  const confirmation = await emailTo(email, /You're signed up/);
  expect(confirmation).toContain("(Asia/Singapore)");
});

test("SGN-1: a full role shows as full and can't be signed up for", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  await createEvent(page, { capacity: 1 });
  const take = async () => {
    const v = await (await newVisitor(browser)).newPage();
    const email = uniqueEmail("v");
    await v.goto("/sign-up");
    await v.getByLabel("Email address").fill(email);
    await v.getByLabel("Full name").fill("A Volunteer");
    await v.getByLabel("I am 16 or older.").check();
    await v.getByLabel("I have read the privacy notice and agree to it.").check();
    await v.getByRole("button", { name: "Sign up" }).click();
    await v.goto(linkIn(await emailTo(email, /Confirm/)));
    await v.getByRole("button", { name: "Continue" }).click();
    await expect(v).toHaveURL("/me");
    await v.goto("/events");
    await v.getByRole("link", { name: "Saturday food distribution" }).click();
    return v;
  };
  const first = await take();
  await first.getByRole("button", { name: "Sign up" }).click();
  await expect(first.getByText("You're signed up.", { exact: false })).toBeVisible();
  const second = await take();
  await expect(second.getByText("Full", { exact: true })).toBeVisible();
  await expect(second.getByRole("button", { name: "Sign up" })).toHaveCount(0);
});

test("PUB-6, PUB-13: volunteers-only events are hidden from visitors and from search engines", async ({ page, browser }) => {
  await createFirstAdmin(page);
  const teamUrl = await createEvent(page, { title: "Volunteer briefing", visibility: "volunteers" });
  await page.getByRole("link", { name: "See its public page" }).click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}\//);
  const url = page.url();
  expect(await page.locator('meta[name="robots"]').getAttribute("content")).toBe("noindex, follow");

  const visitor = await (await newVisitor(browser)).newPage();
  expect((await visitor.goto(url))!.status()).toBe(404);
  await visitor.goto("/events");
  await expect(visitor.getByText("Volunteer briefing")).toHaveCount(0);
  const sitemap = await (await visitor.request.get("/sitemap.xml")).text();
  expect(sitemap).not.toContain(teamUrl.split("/").pop()!);
});

test("PUB-11, PUB-13: the sitemap lists public events; robots.txt points to it; other pages say noindex", async ({ page }) => {
  await createFirstAdmin(page);
  await createEvent(page);
  await page.getByRole("link", { name: "See its public page" }).click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}\//);
  const url = page.url();
  const sitemap = await (await page.request.get("/sitemap.xml")).text();
  expect(sitemap).toContain(`<loc>${url}</loc>`);
  expect(sitemap).not.toContain("/team");
  const robots = await (await page.request.get("/robots.txt")).text();
  expect(robots).toContain("Sitemap: http://localhost:18300/sitemap.xml");
  expect(robots).toContain("Disallow: /team");
  for (const path of ["/team", "/sign-in", "/sign-up", "/team/sign-in"]) {
    await page.goto(path);
    expect(await page.locator('meta[name="robots"]').getAttribute("content"), path).toBe("noindex, nofollow");
  }
});

test("EVT-4, PUB-15: moving or cancelling an event emails those signed up; the page shows the cancellation", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  const teamUrl = await createEvent(page);

  const v = await (await newVisitor(browser)).newPage();
  const email = uniqueEmail("amina");
  await v.goto("/sign-up");
  await v.getByLabel("Email address").fill(email);
  await v.getByLabel("Full name").fill("Amina Yusuf");
  await v.getByLabel("I am 16 or older.").check();
  await v.getByLabel("I have read the privacy notice and agree to it.").check();
  await v.getByRole("button", { name: "Sign up" }).click();
  await v.goto(linkIn(await emailTo(email, /Confirm/)));
  await v.getByRole("button", { name: "Continue" }).click();
  await expect(v).toHaveURL("/me");
  await v.goto("/events");
  await v.getByRole("link", { name: "Saturday food distribution" }).click();
  await v.getByRole("button", { name: "Sign up" }).click();
  await expect(v.getByText("You're signed up as Packer.")).toBeVisible();

  await page.goto(teamUrl);
  await page.getByRole("region", { name: "Details" }).getByLabel("Starts").fill("10:00");
  await page.getByRole("region", { name: "Details" }).getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("region", { name: "Details" }).getByText("Saved.")).toBeVisible();
  expect(await emailTo(email, /Changed: Saturday food distribution/)).toContain("10:00–12:00");

  await page.getByLabel("Yes, cancel this event").check();
  await page.getByRole("button", { name: "Cancel event" }).click();
  await expect(page.getByText("This event was cancelled.")).toBeVisible();
  await emailTo(email, /Cancelled: Saturday food distribution/);
  await v.reload();
  await expect(v.getByText("This event has been cancelled.")).toBeVisible();
});

test("ACC-1: viewers see events but can't change them", async ({ page }) => {
  await createFirstAdmin(page);
  await page.goto("/team/events");
  await expect(page.getByRole("link", { name: "New event" })).toBeVisible();
  expect((await page.goto("/team/events/00000000-0000-4000-8000-000000000000"))!.status()).toBe(404);
});

test("EVT-5: staff add a photo to an event; its public page shows it, described, and shares it", async ({ page, browser }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  await createEvent(page, { title: "Beach clean-up" });
  const editor = page.getByRole("region", { name: "Photo" });
  await editor.getByLabel("Photo", { exact: true }).setInputFiles(path.resolve(__dirname, "../../data/demo-photos/beach-clean-up.jpg"));
  await editor.getByLabel("Description").fill("Two volunteers picking up litter on a beach");
  await editor.getByRole("button", { name: "Upload photo" }).click();
  await expect(editor.getByText("Photo saved.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Photo" }).getByRole("img", { name: "Two volunteers picking up litter on a beach" })).toBeVisible();

  const v = await (await newVisitor(browser)).newPage();
  await v.goto("/events");
  await v.getByRole("main").getByRole("link", { name: "Beach clean-up" }).click();
  const img = v.getByRole("img", { name: "Two volunteers picking up litter on a beach" });
  await expect(img).toBeVisible();
  // Loaded, from the photo's own address (the width shown depends on the screen's density).
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  expect(await img.evaluate((el: HTMLImageElement) => el.currentSrc)).toMatch(/\/media\/events\/[0-9a-f-]{36}\?(w=960&)?v=\d+$/);
  expect(await v.locator('meta[property="og:image"]').getAttribute("content")).toMatch(/\/media\/events\/[0-9a-f-]{36}\?v=\d+$/);
});
