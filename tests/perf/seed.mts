// QLT-3: test data at the specification's scale: 10,000 volunteers, 50
// team members, a year of events with sign-ups and attendance, and weekly
// programmes with members and attendance. Every address ends in .invalid;
// none of it is real.
//
//   DATABASE_URL=... VMS_KEY_FILE=... npx tsx tests/perf/seed.mts [volunteers]
//
// Prints session tokens for an admin and for some volunteers, for the load test.
import { writeFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { loadKeyRing } from "@/crypto/keys";
import { connect } from "@/data/db";
import { insertPerson } from "@/data/people";
import { materialise } from "@/data/programmes";
import { eventRoles, events, eventSignups, people, programmeMembers, programmes, programmeSessions, sessionAttendance } from "@/data/schema";
import { issueSession } from "@/data/sessions";

const VOLUNTEERS = Number(process.argv[2] ?? 10_000);
const TEAM = 50;
const EVENTS = 250;
const PROGRAMMES = 20;
const { db, pool } = connect(process.env.DATABASE_URL!, 8);
const keys = loadKeyRing(process.env.VMS_KEY_FILE!);
const pad = (n: number) => String(n).padStart(5, "0");

const started = Date.now();
const volunteerIds: string[] = [];
const teamIds: string[] = [];

// People, eight at a time.
async function createPeople(count: number, kind: "volunteer" | "team", into: string[]) {
  for (let i = 0; i < count; i += 8) {
    const batch = Array.from({ length: Math.min(8, count - i) }, (_, j) => i + j);
    const ids = await Promise.all(
      batch.map((n) =>
        db.transaction(async (tx) => {
          const role = kind === "volunteer" ? "volunteer" : n === 0 ? "admin" : n < 30 ? "staff" : "viewer";
          const { id } = await insertPerson(tx, keys, {
            kind,
            role,
            email: `${kind}-${pad(n)}@test.invalid`,
            fullName: `Test ${kind === "volunteer" ? "Volunteer" : "Team"} ${pad(n)}`,
          }, kind === "volunteer" ? { phone: `+6580${pad(n)}0`, healthNotes: n % 7 === 0 ? "Test note" : undefined } : {});
          return id;
        }),
      ),
    );
    into.push(...ids);
  }
}
await createPeople(TEAM, "team", teamIds);
await createPeople(VOLUNTEERS, "volunteer", volunteerIds);
await db.update(people).set({ lastActiveAt: new Date() });
console.log(`People: ${Date.now() - started} ms`);

// Events over the last nine months and the next three, three roles each.
const day = 86_400_000;
for (let e = 0; e < EVENTS; e++) {
  const offset = Math.round((e / EVENTS) * 365 - 270);
  const startsAt = new Date(Date.now() + offset * day + 9 * 3_600_000);
  const [event] = await db
    .insert(events)
    .values({ title: `Test event ${pad(e)}`, description: "Test data for the performance test.", startsAt, endsAt: new Date(startsAt.getTime() + 3 * 3_600_000), timeZone: "UTC", location: "Test Hall", tags: [e % 2 ? "Food" : "Outdoors"] })
    .returning({ id: events.id });
  const roles = await db
    .insert(eventRoles)
    .values(["Packer", "Driver", "Greeter"].map((name, position) => ({ eventId: event!.id, name, capacity: 40, position })))
    .returning({ id: eventRoles.id });
  // About 80 volunteers per event; past ones marked attended.
  const picks = new Set<string>();
  while (picks.size < 80) picks.add(volunteerIds[Math.floor(Math.random() * volunteerIds.length)]!);
  const past = offset < 0;
  await db.insert(eventSignups).values(
    [...picks].map((personId, i) => ({
      eventId: event!.id,
      roleId: roles[i % 3]!.id,
      personId,
      status: past ? (i % 10 === 0 ? ("no-show" as const) : ("attended" as const)) : ("signed-up" as const),
      minutes: past && i % 10 ? 180 : null,
    })),
  );
}
console.log(`Events and sign-ups: ${Date.now() - started} ms`);

// Programmes: weekly on Tuesdays and Thursdays from 13 weeks ago, for a
// year, with 60 members each; past sessions marked.
const local = (d: Date) => d.toISOString().slice(0, 10);
for (let p = 0; p < PROGRAMMES; p++) {
  const [programme] = await db
    .insert(programmes)
    .values({
      title: `Test programme ${pad(p)}`,
      description: "Test data for the performance test.",
      location: "Test Home",
      tags: [p % 2 ? "Seniors" : "Youth"],
      timeZone: "UTC",
      startDate: local(new Date(Date.now() - 91 * day)),
      startTime: "09:00",
      endTime: "11:00",
      rrule: "FREQ=WEEKLY;BYDAY=TU,TH;WKST=MO;COUNT=104",
    })
    .returning();
  await db.transaction((tx) => materialise(tx, programme!, new Date(0)));
  const members = new Set<string>();
  while (members.size < 60) members.add(volunteerIds[Math.floor(Math.random() * volunteerIds.length)]!);
  await db.insert(programmeMembers).values([...members].map((personId) => ({ programmeId: programme!.id, personId, joinedAt: new Date(Date.now() - 100 * day) })));
  const past = (await db.select({ id: programmeSessions.id, startsAt: programmeSessions.startsAt }).from(programmeSessions).where(sql`${programmeSessions.programmeId} = ${programme!.id} AND ${programmeSessions.endsAt} < now()`));
  for (const s of past) {
    await db.insert(sessionAttendance).values(
      [...members].map((personId, i) => ({ sessionId: s.id, personId, status: i % 5 === 0 ? ("absent" as const) : ("attended" as const), minutes: i % 5 === 0 ? null : 120 })),
    );
  }
}
console.log(`Programmes, members and attendance: ${Date.now() - started} ms`);

// Sessions for the load test.
const admin = await db.transaction((tx) => issueSession(tx, keys, teamIds[0]!, { ip: "127.0.0.1", userAgent: "load test" }));
const vols = await Promise.all(volunteerIds.slice(0, 20).map((id) => db.transaction((tx) => issueSession(tx, keys, id, { ip: "127.0.0.1", userAgent: "load test" }))));
const [counts] = (
  await db.execute<{ people: number; signups: number; events: number; sessions: number; attendance: number }>(
    sql`SELECT (SELECT count(*) FROM people)::int AS people, (SELECT count(*) FROM event_signups)::int AS signups, (SELECT count(*) FROM events)::int AS events,
               (SELECT count(*) FROM programme_sessions)::int AS sessions, (SELECT count(*) FROM session_attendance)::int AS attendance`,
  )
).rows;
writeFileSync(process.env.SESSIONS_FILE ?? "test-results/perf-sessions.json", JSON.stringify({ admin, volunteers: vols }));
console.log(`Seeded in ${Math.round((Date.now() - started) / 1000)} s:`, counts);
await pool.end();
