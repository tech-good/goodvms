import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { authTokens, consents, people } from "@/data/schema";
import { lookupSession } from "@/data/sessions";
import { updateSettings, getSettings } from "@/data/settings";
import { purgeExpired } from "@/data/maintenance";
import {
  agreeToNotice,
  getOwnProfile,
  linkIsValid,
  noticeToReview,
  requestSignInLink,
  signUpVolunteer,
  updateOwnProfile,
  redeemLink,
} from "@/data/volunteers";
import { reset, testKeys } from "./env";
import { META, ORIGIN, age, app, publishTestNotice, queued, system, tokenOf } from "./helpers";

const keys = testKeys();
const ctx = { db: app.db, keys, origin: ORIGIN };
const amina = { fullName: "Amina Yusuf", preferredName: "Mina", phone: "+65 8123 4567" };

async function signUp(over: Partial<Parameters<typeof signUpVolunteer>[1]> = {}) {
  const notice = await noticeVersion();
  return signUpVolunteer(ctx, { email: "amina@example.org", profile: amina, noticeVersion: notice, olderThanConsentAge: true, ...over });
}
async function noticeVersion() {
  const [row] = await app.db.execute<{ v: number }>(sql`SELECT coalesce(max(version), 0)::int AS v FROM notice_versions`).then((r) => r.rows);
  return row!.v;
}
async function confirmedVolunteer() {
  await signUp();
  const [mail] = await queued(keys);
  const session = ((await redeemLink(ctx, tokenOf(mail!.payload.link), META))?.session ?? null);
  const info = await lookupSession(app.db, session!);
  return { session: session!, caller: { kind: "person" as const, personId: info!.personId, role: "volunteer" as const, steppedUpAt: new Date() } };
}

beforeEach(async () => {
  await reset();
  await publishTestNotice(keys);
});
afterAll(() => app.pool.end());

describe("VOL-1, VOL-2, VOL-3: signing up", () => {
  test("VOL-2, PRV-2: sign-up records which notice was agreed to, and when", async () => {
    expect(await signUp()).toBe("sent");
    const [person] = await app.db.select().from(people);
    expect(person!.status).toBe("pending");
    const rows = await app.db.select().from(consents);
    expect(rows).toMatchObject([{ personId: person!.id, noticeVersion: 1, method: "sign-up" }]);
  });

  test("VOL-2: sign-up is closed until a privacy notice is published", async () => {
    await reset();
    expect(await signUp({ noticeVersion: 0 })).toBe("closed");
  });

  test("VOL-2: agreeing to an older notice than the current one is refused", async () => {
    await publishTestNotice(keys, "A second version of the notice, which now also mentions photos taken at events.");
    expect(await signUp({ noticeVersion: 1 })).toBe("notice-changed");
  });

  test("VOL-3: a confirmation link is emailed, and confirming activates the account and signs in", async () => {
    await signUp();
    const mail = await queued(keys);
    expect(mail).toMatchObject([{ template: "confirm-email" }]);
    expect(String(mail[0]!.payload.link)).toMatch(new RegExp(`^${ORIGIN}/link/`));
    const session = ((await redeemLink(ctx, tokenOf(mail[0]!.payload.link), META))?.session ?? null);
    expect(session).toBeTruthy();
    const [person] = await app.db.select().from(people);
    expect(person!.status).toBe("active");
    expect(await lookupSession(app.db, session!)).toMatchObject({ role: "volunteer", kind: "volunteer" });
  });

  test("VOL-3: an unconfirmed sign-up is deleted after 24 hours", async () => {
    await signUp();
    await age("people", "created_at", "25 hours");
    expect(await purgeExpired(app.db)).toMatchObject({ pendingRemoved: 1 });
    expect(await app.db.select().from(people)).toEqual([]);
  });

  test("VOL-1: signing up with a used address emails the owner instead, and creates nothing", async () => {
    await confirmedVolunteer();
    await app.db.execute(sql`DELETE FROM email_outbox`);
    expect(await signUp({ profile: { fullName: "Someone Else" } })).toBe("sent");
    expect(await app.db.select().from(people)).toHaveLength(1);
    expect(await queued(keys)).toMatchObject([{ template: "already-registered" }]);
  });

  test("VOL-4: required fields are enforced and fields turned off are never stored", async () => {
    const s = await getSettings({ caller: system, db: app.db });
    await updateSettings({ caller: system, db: app.db, keys }, {
      ...s,
      profileFields: { ...s.profileFields, phone: "required", preferredName: "off" },
    });
    expect(await signUp({ profile: { fullName: "Amina Yusuf" } })).toEqual({ invalid: { phone: "This is required." } });
    expect(await signUp({ profile: { ...amina, phone: "8123" } })).toMatchObject({ invalid: { phone: expect.stringContaining("country code") } });
    expect(await signUp()).toBe("sent");
    const [person] = await app.db.select().from(people);
    expect(person!.preferredName).toBeNull();
    expect(person!.phone).toMatch(/^f1\./);
  });
});

describe("VOL-9: the guardian-consent age", () => {
  test("VOL-9: without a date of birth field, people confirm they're old enough; no one younger is stored", async () => {
    expect(await signUp({ olderThanConsentAge: false })).toBe("under-age");
    expect(await app.db.select().from(people)).toEqual([]);
  });

  test("VOL-9: with the date of birth field on, the age comes from it", async () => {
    const s = await getSettings({ caller: system, db: app.db });
    await updateSettings({ caller: system, db: app.db, keys }, { ...s, profileFields: { ...s.profileFields, dateOfBirth: "required" } });
    const fifteen = new Date();
    fifteen.setUTCFullYear(fifteen.getUTCFullYear() - 15);
    expect(await signUp({ profile: { ...amina, dateOfBirth: fifteen.toISOString().slice(0, 10) } })).toBe("under-age");
    expect(await signUp({ profile: { ...amina, dateOfBirth: "1990-05-17" }, olderThanConsentAge: false })).toBe("sent");
  });
});

describe("VOL-6: signing in with an emailed link", () => {
  test("VOL-6: a link signs in once, and only within 15 minutes", async () => {
    await confirmedVolunteer();
    await app.db.execute(sql`DELETE FROM email_outbox`);
    await requestSignInLink(ctx, " AMINA@example.org ");
    const [mail] = await queued(keys);
    expect(mail!.template).toBe("sign-in-link");
    const token = tokenOf(mail!.payload.link);
    expect(await linkIsValid(ctx, token)).toBe(true);
    expect(((await redeemLink(ctx, token, META))?.session ?? null)).toBeTruthy();
    expect(((await redeemLink(ctx, token, META))?.session ?? null)).toBeNull();

    await requestSignInLink(ctx, "amina@example.org");
    const latest = (await queued(keys)).at(-1)!;
    await age("auth_tokens", "expires_at", "16 minutes");
    expect(((await redeemLink(ctx, tokenOf(latest.payload.link), META))?.session ?? null)).toBeNull();
  });

  test("VOL-6: a new link cancels the earlier one", async () => {
    await confirmedVolunteer();
    await requestSignInLink(ctx, "amina@example.org");
    await requestSignInLink(ctx, "amina@example.org");
    const links = (await queued(keys)).filter((m) => m.template === "sign-in-link");
    expect(((await redeemLink(ctx, tokenOf(links[0]!.payload.link), META))?.session ?? null)).toBeNull();
    expect(((await redeemLink(ctx, tokenOf(links[1]!.payload.link), META))?.session ?? null)).toBeTruthy();
  });

  test("VOL-6: unknown addresses get no email, and the caller can't tell", async () => {
    await expect(requestSignInLink(ctx, "nobody@example.org")).resolves.toBeUndefined();
    expect(await queued(keys)).toEqual([]);
  });

  test("ACC-6: link tokens are stored only as hashes", async () => {
    await signUp();
    const [mail] = await queued(keys);
    const [row] = await app.db.select().from(authTokens);
    expect(row!.tokenHash).not.toBe(tokenOf(mail!.payload.link));
  });
});

describe("VOL-7, VOL-8, PRV-1: a volunteer's own record", () => {
  test("VOL-7: a volunteer sees and corrects their own profile", async () => {
    const { caller } = await confirmedVolunteer();
    expect(await getOwnProfile({ caller, db: app.db, keys })).toMatchObject({ fullName: "Amina Yusuf", phone: "+6581234567", email: "amina@example.org" });
    expect(await updateOwnProfile({ caller, db: app.db, keys }, { fullName: "Amina B. Yusuf", phone: "" })).toBeNull();
    expect(await getOwnProfile({ caller, db: app.db, keys })).toMatchObject({ fullName: "Amina B. Yusuf", phone: null });
  });

  test("VOL-8: only a volunteer can use their own-profile functions; they never take an ID", async () => {
    await confirmedVolunteer();
    const staff = { kind: "person" as const, personId: crypto.randomUUID(), role: "staff" as const, steppedUpAt: new Date() };
    await expect(getOwnProfile({ caller: staff, db: app.db, keys })).rejects.toThrow("permission");
    await expect(getOwnProfile({ caller: { kind: "anonymous" }, db: app.db, keys })).rejects.toThrow("permission");
  });

  test("PRV-1: a new notice is reviewed at the next visit, and the agreement recorded", async () => {
    const { caller } = await confirmedVolunteer();
    expect(await noticeToReview({ caller, db: app.db })).toBeNull();
    await publishTestNotice(keys, "Version two of the notice: we now also keep the hours you volunteer for reports.");
    expect(await noticeToReview({ caller, db: app.db })).toMatchObject({ version: 2 });
    expect(await agreeToNotice({ caller, db: app.db }, 1)).toBe(false);
    expect(await agreeToNotice({ caller, db: app.db }, 2)).toBe(true);
    expect(await noticeToReview({ caller, db: app.db })).toBeNull();
    const rows = await app.db.select().from(consents).where(eq(consents.method, "review"));
    expect(rows).toHaveLength(1);
  });
});

describe("SESS-7: volunteers' sessions", () => {
  test("SESS-7: a volunteer's session ends 30 days after sign-in, however active", async () => {
    const { session } = await confirmedVolunteer();
    await age("sessions", "created_at", "29 days");
    expect(await lookupSession(app.db, session)).toBeTruthy();
    await age("sessions", "created_at", "2 days");
    expect(await lookupSession(app.db, session)).toBeNull();
  });
});
