import { sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { codeAt, currentStep } from "@/auth/totp";
import type { Caller } from "@/access/roles";
import { setPhoto, updateBranding } from "@/data/branding";
import { createEvent } from "@/data/events";
import { getSettings, updateSettings } from "@/data/settings";
import { setupProgress } from "@/data/setup";
import { completeEnrolment, createFirstAdminLink, enrolment, inviteTeamMember, setUpFirstAdmin } from "@/data/team";
import { owner, reset, testKeys } from "./env";
import { META, ORIGIN, app, publishTestNotice, system, tokenOf } from "./helpers";

const keys = testKeys();
const ctx = { db: app.db, keys };

async function firstAdmin(): Promise<Extract<Caller, { kind: "person" }>> {
  const link = await createFirstAdminLink(ctx, ORIGIN);
  const result = await setUpFirstAdmin(ctx, { token: tokenOf(link!), fullName: "Rosa Mendes", email: "rosa@example.org", password: "harbour lanterns at dusk" });
  if (!("attempt" in result)) throw new Error(JSON.stringify(result));
  const { secret } = (await enrolment(ctx, result.attempt))!;
  const done = await completeEnrolment(ctx, result.attempt, codeAt(secret, currentStep()), META, { deviceId: "d", description: "Firefox on Linux" });
  if (!("session" in done)) throw new Error(JSON.stringify(done));
  const [row] = (await app.db.execute<{ id: string }>(sql`SELECT id FROM people WHERE kind = 'team'`)).rows;
  return { kind: "person", personId: row!.id, role: "admin", steppedUpAt: new Date() };
}

beforeEach(reset);
afterAll(() => app.pool.end());

describe("OPS-1: the first steps after setting up", () => {
  test("OPS-1: each first step is ticked off by what the installation holds, and only admins see them", async () => {
    const admin = await firstAdmin();
    const as = { caller: admin, db: app.db, keys };
    expect(await setupProgress(as)).toEqual({ notice: false, fields: false, branding: false, team: false, event: false });

    await publishTestNotice(keys);
    await updateSettings(as, await getSettings({ caller: system, db: app.db }));
    expect(await setupProgress(as)).toMatchObject({ notice: true, fields: true, branding: false });

    // A home page photo alone makes the portal the organisation's own.
    const photo = new Uint8Array(await sharp({ create: { width: 64, height: 36, channels: 3, background: "#284" } }).png().toBuffer());
    expect(await setPhoto(as, 3, photo, "Our volunteers")).toBeNull();
    expect((await setupProgress(as)).branding).toBe(true);
    await owner.db.execute(sql`DELETE FROM brand_photos`);
    await updateBranding(as, { accentColour: "#1f6f5c" });
    expect((await setupProgress(as)).branding).toBe(true);

    // An invitation is enough: the step is to invite, not to wait.
    await inviteTeamMember(as, { email: "kofi@example.org", fullName: "Kofi Mensah", role: "staff" }, ORIGIN);
    expect((await setupProgress(as)).team).toBe(true);

    await createEvent({ caller: { ...admin, role: "staff" }, db: app.db, keys }, { title: "Beach clean-up", description: "x", date: "2027-01-09", startTime: "09:00", endTime: "11:00", location: "East Beach", tags: "", visibility: "public" });
    expect(await setupProgress(as)).toEqual({ notice: true, fields: true, branding: true, team: true, event: true });

    await expect(setupProgress({ caller: { ...admin, role: "staff" }, db: app.db })).rejects.toThrow("permission");
  });
});
