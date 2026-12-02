import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { createEvent, createFirstAdmin, newVolunteer, publishNotice, resetData, setupLink, test } from "./support";

// QLT-1: WCAG 2.2 AA, checked by axe-core on every screen, in the light and
// dark themes. axe finds what can be found automatically; keyboard and
// screen-reader checks need people.

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function audit(page: Page, label: string) {
  const problems: string[] = [];
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    for (const v of violations) problems.push(`${label} (${scheme}) ${v.id}: ${v.help} [${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}]`);
  }
  return problems;
}

test.beforeEach(resetData);

test("QLT-1: every screen meets WCAG 2.2 AA as far as axe can tell", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const problems: string[] = [];
  const check = async (p: Page, path: string | null, label = path ?? p.url()) => {
    if (path) await p.goto(path);
    problems.push(...(await audit(p, label)));
  };

  // Before anything exists.
  await check(page, "/sign-up");
  await check(page, "/team/sign-in");
  await page.goto(setupLink());
  await check(page, null, "/setup");

  const teamEvent = await (async () => {
    await createFirstAdmin(page);
    await publishNotice(page);
    return createEvent(page);
  })();
  const { page: v } = await newVolunteer(browser);

  for (const path of ["/", "/events", "/sign-up", "/sign-in", "/check-email", "/link/expired-token-0000000000000000000000", "/unsubscribe/not-a-token", "/check-in"]) {
    await check(await (await browser.newContext()).newPage(), path);
  }
  await v.goto("/events");
  await v.getByRole("link", { name: "Saturday food distribution" }).click();
  await v.waitForURL(/\/events\/[0-9a-f-]{36}\//);
  await check(v, null, "event page");
  await check(v, "/me");
  await check(v, "/me/erase");

  for (const path of [
    "/team",
    "/team/events",
    "/team/events/new",
    teamEvent.replace(/^https?:\/\/[^/]+/, ""),
    `${teamEvent.replace(/^https?:\/\/[^/]+/, "")}/roster`,
    `${teamEvent.replace(/^https?:\/\/[^/]+/, "")}/message`,
    `${teamEvent.replace(/^https?:\/\/[^/]+/, "")}/certificates`,
    "/team/reports",
    "/team/members",
    "/team/settings",
    "/team/account",
    "/team/volunteers",
    "/team/audit",
    "/team/announcements",
    "/team/step-up",
  ]) {
    await check(page, path);
  }
  await page.goto("/team/volunteers");
  await page.getByRole("link", { name: "Amina Tester" }).click();
  await check(page, null, "volunteer record");

  expect(problems).toEqual([]);
});

test("QLT-1: the skip link comes first, and sign-up works by keyboard alone @browsers", async ({ page }) => {
  await createFirstAdmin(page);
  await publishNotice(page);
  await page.context().clearCookies();
  await page.goto("/sign-up");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  // Every field and the button are reachable in order, and visibly focused.
  const order: string[] = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return "";
      const outline = getComputedStyle(el).outlineStyle;
      const label = el.id ? document.querySelector(`label[for="${el.id}"]`)?.textContent : el.textContent;
      return `${el.tagName.toLowerCase()}:${(label ?? "").trim().slice(0, 30)}:${outline}`;
    });
    order.push(focused);
    if (focused.startsWith("button:Sign up")) break;
  }
  expect(order[0]).toMatch(/^input:Email address:/);
  expect(order.at(-1)).toMatch(/^button:Sign up:/);
  expect(order.every((o) => !o.endsWith(":none"))).toBe(true);
});
