import { and, asc, eq, sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { KeyRing } from "@/crypto/keys";
import { encryptOptional } from "@/crypto/envelope";
import { isDemo } from "@/demo/mode";
import { toLocal } from "@/domain/events";
import { weekdayOf, type Weekday } from "@/domain/recurrence";
import { appendAudit } from "./audit";
import { setLogo, updateBranding } from "./branding";
import { issueEventCertificates, issueProgrammeCertificates, sendCertificates, updateCertificateSettings } from "./certificates";
import type { Database } from "./db";
import { addRole, createEvent, getTeamEvent, signUpForRole } from "./events";
import { updateFollowUps } from "./followup";
import { loadDataKey } from "./keys";
import { addMember } from "./members";
import { adjustHours } from "./participation";
import { setListingPhoto } from "./listing-photos";
import { insertPerson } from "./people";
import { createProgramme } from "./programmes";
import {
  consents,
  emailOutbox,
  eventSignups,
  feedback,
  people,
  programmeMembers,
  programmeSessions,
  sessionAttendance,
  settings,
} from "./schema";
import { publishNotice } from "./settings";

// DEMO-2, DEMO-6: the demo's fictional data, made the same way every time
// from hand-written lists and a generator with a fixed seed. Dates are
// relative to the day it's seeded, so the demo always looks current.
// Every address is on .test. Run as the database owner, since a reset
// empties tables, the append-only audit log included.

const ORG = "The Giving Charity (Demo)";
const TZ = "Asia/Singapore";
const DOMAIN = "volunteers.test";
const DAY = 86_400_000;

/** A small generator with a fixed seed (mulberry32), so every demo is the same. */
function generator(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!,
    some: <T>(list: readonly T[], n: number) => [...list].sort(() => next() - 0.5).slice(0, n),
  };
}

// Fictional people: names from many backgrounds, none of anyone in particular.
const FIRST = ["Amina", "Kofi", "Lena", "Tom", "Priya", "Ben", "Mei", "Ravi", "Sofia", "Daniel", "Aisha", "Marcus", "Hana", "Joel", "Nadia", "Oliver", "Farah", "Wei", "Grace", "Samuel", "Leila", "Arjun", "Chloe", "Ibrahim", "Yuki", "Noah", "Zara", "Ethan", "Siti", "Lucas", "Maya", "Hamid", "Elena", "Kwame", "Ana", "Rohan", "Isla", "Tariq", "Mia", "Jonas"];
const LAST = ["Yusuf", "Mensah", "Okafor", "Becker", "Nair", "Carter", "Tan", "Kumar", "Rossi", "Levi", "Rahman", "Brown", "Sato", "Lim", "Haddad", "Wright", "Aziz", "Chen", "Ong", "Adeyemi", "Karimi", "Shah", "Dubois", "Musa", "Mori", "Fischer", "Ali", "Park", "Hassan", "Silva", "Novak", "Osei", "Costa", "Das", "Reid", "Bauer", "Khan", "Moreau", "Ivanova", "Lund"];
const COMMENTS = [
  "Lovely team, and well organised.",
  "More gloves in small sizes, please!",
  "Great morning. I'll bring a friend next time.",
  "The queue at the start was long; maybe open the doors earlier?",
  "Thank you for the tea and biscuits.",
  "Mrs Lee told me about her garden. I loved it.",
  "A bit chaotic at the start, then fine.",
];

const NOTICE_V1 =
  "The Giving Charity keeps your name, email address and phone number, and the events you sign up for, so we can organise volunteering and keep you safe on the day. Only our staff see your details. You can download your data or ask us to delete it at any time from your profile.";
const NOTICE_V2 = `${NOTICE_V1}\n\nNew: after an event, we email you a thank-you and ask how it went. Your comments are shared with our staff without your name.`;

const localDate = (offsetDays: number, now: Date) => toLocal(new Date(now.getTime() + offsetDays * DAY), TZ).date;

/** Every table a reset empties, the same list as the tests' reset. */
const TABLES = sql`people, data_keys, audit_log, notice_versions, consents, auth_tokens, sign_in_attempts, team_factors, recovery_codes, sessions,
  known_devices, email_outbox, events, event_roles, event_signups, backups, brand_logo, brand_photos, programmes, programme_sessions,
  programme_members, session_attendance, certificates, certificate_signature, checkin_displays, feedback, follow_ups, listing_photos`;

export class NotADemoError extends Error {
  name = "NotADemoError";
  constructor() {
    super("This isn't a demo (VMS_DEMO isn't 1). Seeding would overwrite a real installation's data, so it won't run.");
  }
}

/** DEMO-6: empties every data table, keeping the keys and the database itself. */
export async function wipeDemo(db: Database) {
  if (!isDemo()) throw new NotADemoError();
  await db.execute(sql`TRUNCATE ${TABLES} RESTART IDENTITY CASCADE`);
  await db.execute(sql`UPDATE alert_state SET last_audit_id = 0`);
  await db.execute(sql`UPDATE email_health SET ok = true, problem = NULL, checked_at = NULL, last_ok_at = NULL`);
}

export type SeedSummary = { volunteers: number; events: number; attendances: number; sessions: number; certificates: number; ratings: number; followUps: number };

/** DEMO-2: fills an empty demo. Run `wipeDemo` first to start again. */
export async function seedDemo(db: Database, keys: KeyRing, origin: string, now = new Date()): Promise<SeedSummary> {
  if (!isDemo()) throw new NotADemoError();
  const rand = generator(20261128);
  const system = { caller: { kind: "system", job: "demo-seed" } as const, db, keys };

  // ---- The organisation -----------------------------------------------------------
  await db
    .update(settings)
    .set({
      demo: true,
      organisationName: ORG,
      timeZone: TZ,
      portalTitle: "Volunteer with The Giving Charity (Demo)",
      portalDescription: "Food distribution every Saturday, beach clean-ups and befriending visits. A demo of GoodVMS with made-up data.",
      profileFields: { preferredName: "optional", phone: "optional", address: "off", dateOfBirth: "off", emergencyContacts: "optional", healthNotes: "off", languagesSpoken: "off", skills: "optional", availability: "optional" },
      skillTags: ["Driving", "Cooking", "First aid", "Languages", "Lifting"],
      certificateDesign: "classic",
      signatoryName: "Rosa Mendes",
      signatoryTitle: "Volunteer Manager",
      certificateVerification: true,
      reviewedAt: now,
    })
    .where(eq(settings.id, 1));
  await updateBranding(system, {
    welcomeText: "Every Saturday we sort and hand out food to families in our town, and once a month we clean up the beach. Give us a morning: no experience needed.",
    footerContact: "The Giving Charity (Demo) · 3 Quay Road · hello@givingcharity.test",
    accentColour: "",
    mapService: "openstreetmap",
    social_website: "https://www.givingcharity.test/",
  });
  const logo = await sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="128" cy="128" r="120" fill="#1f6f5c"/><path d="M128 196s-58-35-58-80a32 32 0 0 1 58-19 32 32 0 0 1 58 19c0 45-58 80-58 80z" fill="#fbfbf8"/></svg>`),
  )
    .png()
    .toBuffer();
  await setLogo(system, logo);
  await updateCertificateSettings(system, { design: "classic", signatoryName: "Rosa Mendes", signatoryTitle: "Volunteer Manager", verification: "on" });
  // Two versions of the privacy notice: everyone agreed to the first; some have seen the second.
  await publishNotice(system, NOTICE_V1);

  // ---- People ------------------------------------------------------------------------
  // Staff and a viewer, for the records they appear in. No admin: the person
  // trying the demo sets one up with the first-run link and their own app.
  const team: Record<string, string> = {};
  for (const [name, role] of [["Kofi Mensah", "staff"], ["Rosa Mendes", "staff"], ["Vera Lim", "viewer"]] as const) {
    const id = await db.transaction(async (tx) => (await insertPerson(tx, keys, { kind: "team", role, email: `${name.split(" ")[0]!.toLowerCase()}@givingcharity.test`, fullName: name })).id);
    team[name] = id;
  }
  const staff = { caller: { kind: "person", personId: team["Kofi Mensah"]!, role: "staff", steppedUpAt: now } as const, db, keys };

  type V = { id: string; name: string; email: string };
  const volunteers: V[] = [];
  for (let i = 0; i < FIRST.length; i++) {
    const name = `${FIRST[i]} ${LAST[i]}`;
    const email = `${FIRST[i]!.toLowerCase()}.${LAST[i]!.toLowerCase()}@${DOMAIN}`;
    const id = await db.transaction(async (tx) => {
      const { id } = await insertPerson(
        tx,
        keys,
        { kind: "volunteer", role: "volunteer", email, fullName: name, ...(i % 5 === 0 ? { preferredName: FIRST[i]!.slice(0, 3) } : {}) },
        { phone: `+65 8000 ${String(1000 + i * 37).slice(-4)}`, skills: rand.some(["Driving", "Cooking", "First aid", "Languages", "Lifting"], 1 + Math.floor(rand.next() * 2)) },
      );
      await tx.insert(consents).values({ personId: id, noticeVersion: 1, method: "sign-up" });
      return id;
    });
    volunteers.push({ id, name, email });
  }
  // Joined over the past two years; most were active recently.
  for (const [i, v] of volunteers.entries()) {
    const joined = new Date(now.getTime() - (30 + Math.floor(rand.next() * 700)) * DAY);
    await db.update(people).set({ createdAt: joined, confirmedAt: joined, lastActiveAt: new Date(now.getTime() - Math.floor(rand.next() * 40) * DAY) }).where(eq(people.id, v.id));
    // PRV-7: two haven't been seen for nearly the retention period.
    if (i >= volunteers.length - 2) await db.update(people).set({ createdAt: new Date(now.getTime() - 900 * DAY), lastActiveAt: new Date(now.getTime() - 708 * DAY) }).where(eq(people.id, v.id));
  }
  // The second notice, published a fortnight ago; a few have agreed to it since.
  await publishNotice(system, NOTICE_V2);
  for (const v of volunteers.slice(0, 12)) await db.insert(consents).values({ personId: v.id, noticeVersion: 2, method: "review" });

  // ---- Events ------------------------------------------------------------------------
  const daysToWeekday = (weekday: number, from: number) => {
    for (let k = from; ; k++) if (new Date(now.getTime() + k * DAY).getUTCDay() === weekday) return k;
  };
  type Made = { id: string; roles: string[]; startsAt: Date; endsAt: Date };
  async function event(title: string, offset: number, start: string, end: string, location: string, tags: string, description: string, roles: [string, string, number][]): Promise<Made> {
    const id = await createEvent(staff, { title, description, date: localDate(offset, now), startTime: start, endTime: end, location, tags, visibility: "public" });
    for (const [name, what, capacity] of roles) await addRole(staff, id, { name, description: what, capacity });
    const e = (await getTeamEvent(staff, id))!;
    return { id, roles: e.roles.map((r) => r.id), startsAt: e.startsAt, endsAt: e.endsAt };
  }
  const FOOD = ["Saturday food distribution", "09:00", "12:00", "Community Hall, 3 Quay Road", "Food, Weekend", "Sort donated food, pack bags and hand them out to families. Wear closed shoes; we provide gloves and aprons."] as const;
  const BEACH = ["Beach clean-up", "08:00", "10:30", "East Beach car park", "Outdoors", "Litter-pick along East Beach with the park rangers. Bags, gloves and pickers provided."] as const;
  const firstSat = daysToWeekday(6, 1);
  const past: Made[] = [];
  // Twenty past Saturdays of food distribution, and four beach clean-ups.
  for (let w = 1; w <= 20; w++) past.push(await event(FOOD[0], firstSat - 7 * w, FOOD[1], FOOD[2], FOOD[3], FOOD[4], FOOD[5], [["Packer", "Sort donations and pack bags", 12], ["Driver", "Collect donations from two supermarkets; needs a licence", 2]]));
  for (const back of [16, 46, 76, 106]) past.push(await event(BEACH[0], daysToWeekday(0, -back), BEACH[1], BEACH[2], BEACH[3], BEACH[4], BEACH[5], [["Litter picker", "Work in pairs along the tide line", 20]]));
  // Coming up.
  const coming: Made[] = [];
  for (let w = 0; w < 3; w++) coming.push(await event(FOOD[0], firstSat + 7 * w, FOOD[1], FOOD[2], FOOD[3], FOOD[4], FOOD[5], [["Packer", "Sort donations and pack bags", 12], ["Driver", "Collect donations from two supermarkets; needs a licence", 2]]));
  coming.push(await event(BEACH[0], daysToWeekday(0, 9), BEACH[1], BEACH[2], BEACH[3], BEACH[4], BEACH[5], [["Litter picker", "Work in pairs along the tide line", 20]]));
  coming.push(await event("Harbour festival stewards", daysToWeekday(6, 16), "16:00", "21:00", "Harbour Promenade", "Events", "Help visitors find their way and keep the paths clear at the harbour festival.", [["Steward", "Point the way and keep the paths clear", 10]]));

  // History, written directly: sign-ups, attendance (some by check-in), hours and thank-yous.
  const regulars = volunteers.slice(0, 24);
  const stopped = [volunteers.find((v) => v.name === "Tom Becker")!, volunteers.find((v) => v.name === "Priya Nair")!];
  const quietSince = now.getTime() - 70 * DAY;
  let attendances = 0;
  const recentAttended: { id: string; personId: string; eventId: string }[] = [];
  for (const e of past) {
    let crew = rand.some(regulars, 6 + Math.floor(rand.next() * 5));
    // ENG-4: two regulars came often until about ten weeks ago, then stopped.
    crew = crew.filter((v) => !stopped.includes(v));
    if (e.startsAt.getTime() < quietSince && e.startsAt.getTime() > now.getTime() - 160 * DAY) crew.push(...stopped);
    for (const [k, v] of crew.entries()) {
      const status = rand.next() < 0.1 ? "no-show" : "attended";
      const selfCheckIn = status === "attended" && rand.next() < 0.4;
      const minutes = Math.round((e.endsAt.getTime() - e.startsAt.getTime()) / 60_000);
      const [row] = await db
        .insert(eventSignups)
        .values({
          eventId: e.id,
          roleId: e.roles[k === 0 && e.roles.length > 1 ? 1 : 0]!,
          personId: v.id,
          status,
          minutes: status === "attended" ? minutes : null,
          markedBy: selfCheckIn ? v.id : team["Kofi Mensah"],
          markedAt: new Date(e.startsAt.getTime() + 20 * 60_000),
          remindedAt: new Date(e.startsAt.getTime() - DAY),
          thankedAt: status === "attended" ? new Date(e.endsAt.getTime() + 2 * 3_600_000) : null,
          createdAt: new Date(e.startsAt.getTime() - 6 * DAY),
        })
        .returning({ id: eventSignups.id });
      if (status === "attended") {
        attendances++;
        if (e.startsAt.getTime() > now.getTime() - 28 * DAY) recentAttended.push({ id: row!.id, personId: v.id, eventId: e.id });
      }
    }
  }
  // HRS-2: one attendance's hours adjusted, with a reason.
  if (recentAttended[0]) await adjustHours(staff, recentAttended[0].id, 120, "Left an hour early, as agreed");

  // Sign-ups for what's coming, through the app, as volunteers make them.
  for (const e of coming) {
    for (const v of rand.some(regulars.filter((x) => !stopped.includes(x)), 4 + Math.floor(rand.next() * 5))) {
      await signUpForRole({ caller: { kind: "person", personId: v.id, role: "volunteer", steppedUpAt: now }, db, keys }, e.roles[0]!, origin);
    }
  }

  // ---- A weekly programme --------------------------------------------------------------
  const startDate = localDate(-70, now);
  const programmeId = await createProgramme(staff, {
    title: "Befriending visits",
    description: "Spend a morning chatting, playing cards or going for a walk with an older neighbour who lives alone. We pair you with the same person each week.",
    location: "Harbour View Senior Home, 12 Quay Road",
    tags: "Seniors",
    visibility: "public",
    memberLimit: 12,
    startDate,
    startTime: "10:00",
    endTime: "12:00",
    repeat: "weekly",
    interval: 1,
    days: ["TU", "TH"],
    ends: "count",
    until: "",
    count: 60,
  });
  const members = volunteers.slice(24, 32);
  const memberDays: Weekday[][] = [[], [], ["TH"], [], ["TU"], [], [], []];
  for (const [i, v] of members.entries()) await addMember(staff, programmeId, v.email, memberDays[i]!, origin);
  await db.update(programmeMembers).set({ joinedAt: new Date(now.getTime() - 75 * DAY) }).where(eq(programmeMembers.programmeId, programmeId));
  // ENG-4: Yuki came to the first sessions, then missed the last three that were marked.
  const yuki = members[0]!;
  const sessions = await db
    .select()
    .from(programmeSessions)
    .where(and(eq(programmeSessions.programmeId, programmeId), sql`${programmeSessions.endsAt} < ${now}`))
    .orderBy(asc(programmeSessions.startsAt));
  const sessionsPast = sessions.filter((s) => s.endsAt < now);
  for (const [n, s] of sessionsPast.entries()) {
    const day = weekdayOf(s.occurrence);
    for (const [i, v] of members.entries()) {
      if (memberDays[i]!.length && !memberDays[i]!.includes(day)) continue;
      const missedLately = v === yuki && n >= sessionsPast.length - 3;
      const status = missedLately || rand.next() < 0.08 ? "absent" : "attended";
      await db.insert(sessionAttendance).values({
        sessionId: s.id,
        personId: v.id,
        status,
        minutes: status === "attended" ? 120 : null,
        markedBy: team["Rosa Mendes"],
        markedAt: new Date(s.startsAt.getTime() + 15 * 60_000),
        thankedAt: status === "attended" ? new Date(s.endsAt.getTime() + 2 * 3_600_000) : null,
      });
      if (status === "attended") attendances++;
    }
  }
  // Yuki came to the start of the programme; make sure of it.
  for (const s of sessionsPast.slice(0, 4)) {
    await db.update(sessionAttendance).set({ status: "attended", minutes: 120 }).where(and(eq(sessionAttendance.sessionId, s.id), eq(sessionAttendance.personId, yuki.id)));
  }

  // ---- Photos (EVT-5, PRG-8): on what's coming, the latest of each, and the programme --------
  const photo = (file: string) => readFileSync(path.join(process.env.VMS_DATA_DIR ?? path.join(process.cwd(), "data"), "demo-photos", file));
  const food = photo("food-distribution.jpg");
  const beach = photo("beach-clean-up.jpg");
  const lastFoodEvent = past[0]!;
  const lastBeachEvent = past.find((e) => e.roles.length === 1)!;
  for (const e of [...coming.slice(0, 3), lastFoodEvent]) await setListingPhoto(staff, { eventId: e.id }, food, "A large crate of red and yellow apples in a food bank's warehouse, with volunteers at work in the distance");
  for (const e of [coming[3]!, lastBeachEvent]) await setListingPhoto(staff, { eventId: e.id }, beach, "Two volunteers picking up litter on a sandy beach under a blue sky");
  await setListingPhoto(staff, { programmeId }, photo("befriending-visits.jpg"), "Two people sitting side by side on a park bench, seen from behind, looking out over the grass");

  // ---- Ratings, certificates and the follow-up list ------------------------------------
  let ratings = 0;
  for (const a of recentAttended) {
    if (rand.next() < 0.45) continue;
    const r = rand.next();
    const rating = r < 0.65 ? 3 : r < 0.92 ? 2 : 1;
    const comment = rand.next() < 0.35 ? rand.pick(COMMENTS) : null;
    const id = crypto.randomUUID();
    const key = await loadDataKey(db, keys, a.personId);
    await db.insert(feedback).values({ id, signupId: a.id, eventId: a.eventId, personId: a.personId, rating, comment: encryptOptional(key, { table: "feedback", column: "comment", rowId: id }, comment) });
    ratings++;
  }
  const lastFood = past[0]!;
  const lastBeach = past.find((e) => e.roles.length === 1)!;
  const issued = (await issueEventCertificates(staff, lastFood.id)) as { issued: number };
  await sendCertificates(staff, { eventId: lastFood.id }, origin);
  const beachIssued = (await issueEventCertificates(staff, lastBeach.id)) as { issued: number };
  const programmeIssued = (await issueProgrammeCertificates(staff, programmeId, { from: startDate, to: localDate(-1, now) })) as { issued: number };
  const followUps = await updateFollowUps(db, now);

  // An alert-worthy action in the audit log: a bulk export by staff.
  await appendAudit(db, staff.caller, "export.bulk", "people", String(volunteers.length), { records: volunteers.length });

  // The seed's own emails (confirmations, certificates) aren't sent: the inbox starts empty.
  await db.delete(emailOutbox);

  return {
    volunteers: volunteers.length,
    events: past.length + coming.length,
    attendances,
    sessions: sessionsPast.length,
    certificates: issued.issued + beachIssued.issued + programmeIssued.issued,
    ratings,
    followUps: followUps.added,
  };
}
