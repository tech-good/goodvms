import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { Caller } from "@/access/roles";
import { createPerson, insertPerson } from "@/data/people";
import { remindIncompleteProfiles } from "@/data/profile-reminders";
import { people, settings } from "@/data/schema";
import { getSettings, updateSettings } from "@/data/settings";
import { owner, reset, testKeys } from "./env";
import { ORIGIN, app, queued, system } from "./helpers";

const keys = testKeys();
const admin: Caller = { kind: "person", personId: crypto.randomUUID(), role: "admin", steppedUpAt: new Date() };
const as = (caller: Caller) => ({ caller, db: app.db, keys });

beforeEach(reset);
afterAll(() => app.pool.end());

describe("VOL-14: asking for newly required fields", () => {
  test("VOL-14: when a field becomes required, volunteers without it are emailed once; those with it, and later sign-ups, aren't", async () => {
    const without = (await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: "amina@example.org", fullName: "Amina" })).id;
    const withIt = (await app.db.transaction((tx) => insertPerson(tx, keys, { kind: "volunteer", role: "volunteer", email: "ben@example.org", fullName: "Ben" }, { phone: "+6581234567" }))).id;
    // They signed up a while ago.
    await owner.db.execute(sql`UPDATE people SET created_at = now() - interval '1 day'`);
    const s = await getSettings({ caller: system, db: app.db });

    // Optional to optional: nothing to ask.
    await updateSettings(as(admin), { ...s, profileFields: { ...s.profileFields, phone: "optional" } });
    expect((await app.db.select({ at: settings.fieldsRequiredAt }).from(settings))[0]!.at).toBeNull();
    expect(await remindIncompleteProfiles(app.db, keys, ORIGIN)).toEqual({ checked: 0, emailed: 0 });

    await updateSettings(as(admin), { ...s, profileFields: { ...s.profileFields, phone: "required", availability: "required" } });
    // Someone who signs up now gives every required field then.
    await owner.db.execute(sql`UPDATE settings SET fields_required_at = now() - interval '1 second'`);
    await createPerson(as(system), { kind: "volunteer", role: "volunteer", email: "chen@example.org", fullName: "Chen" });

    expect(await remindIncompleteProfiles(app.db, keys, ORIGIN)).toEqual({ checked: 2, emailed: 2 });
    expect(await remindIncompleteProfiles(app.db, keys, ORIGIN)).toEqual({ checked: 0, emailed: 0 });
    const [mail] = await queued(keys, without);
    expect(mail).toMatchObject({ template: "profile-incomplete", payload: { fields: "phone number and availability", link: `${ORIGIN}/me#profile` } });
    expect((await queued(keys, withIt))[0]!.payload.fields).toBe("availability");
    expect((await app.db.select({ at: people.profileCheckedAt }).from(people).where(eq(people.id, withIt)))[0]!.at).not.toBeNull();
  });
});
