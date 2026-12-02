#!/usr/bin/env node
// QLT-3: 95% of page requests under 1 second, at 10,000 volunteers and 50
// team members on 2 virtual CPUs and 4 GB. Simulates people browsing at
// once: visitors on the portal, volunteers on their pages, team members on
// rosters, the volunteer list and reports.
//
//   BASE=http://localhost:8080 SESSIONS=test-results/perf-sessions.json node tests/perf/load.mjs [seconds] [concurrency]

import { readFileSync } from "node:fs";

const base = process.env.BASE ?? "http://localhost:8080";
const seconds = Number(process.argv[2] ?? 60);
const concurrency = Number(process.argv[3] ?? 20);
const sessions = JSON.parse(readFileSync(process.env.SESSIONS ?? "test-results/perf-sessions.json", "utf8"));
const cookieName = process.env.COOKIE ?? "vms-session";

async function get(path, session) {
  const t = performance.now();
  const res = await fetch(base + path, { headers: { ...(session ? { cookie: `${cookieName}=${session}` } : {}), "x-forwarded-for": `198.18.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}` }, redirect: "manual" });
  await res.arrayBuffer();
  return { ms: performance.now() - t, status: res.status };
}

// Discover some pages first.
const portal = await (await fetch(`${base}/events`)).text();
const eventPaths = [...new Set([...portal.matchAll(/href="(\/events\/[0-9a-f-]{36}\/[^"]+)"/g)].map((m) => m[1]))];
const team = await (await fetch(`${base}/team/events?when=past`, { headers: { cookie: `${cookieName}=${sessions.admin}` } })).text();
const teamEvents = [...new Set([...team.matchAll(/href="(\/team\/events\/[0-9a-f-]{36})"/g)].map((m) => m[1]))];
if (!eventPaths.length || !teamEvents.length) throw new Error("No events found: seed first.");
const programmeList = await (await fetch(`${base}/programmes`)).text();
const programmePaths = [...new Set([...programmeList.matchAll(/href="(\/programmes\/[0-9a-f-]{36}\/[^"]+)"/g)].map((m) => m[1]))];
const teamProgrammeList = await (await fetch(`${base}/team/programmes`, { headers: { cookie: `${cookieName}=${sessions.admin}` } })).text();
const teamProgrammes = [...new Set([...teamProgrammeList.matchAll(/href="(\/team\/programmes\/[0-9a-f-]{36})"/g)].map((m) => m[1]))];
const sessionSheets = [];
for (const p of teamProgrammes.slice(0, 5)) {
  const page = await (await fetch(`${base}${p}?when=earlier`, { headers: { cookie: `${cookieName}=${sessions.admin}` } })).text();
  sessionSheets.push(...new Set([...page.matchAll(/href="(\/team\/programmes\/[0-9a-f-]{36}\/sessions\/[0-9a-f-]{36})"/g)].map((m) => m[1])));
}
if (!programmePaths.length || !teamProgrammes.length || !sessionSheets.length) throw new Error("No programmes found: seed first.");

const pick = (a) => a[Math.floor(Math.random() * a.length)];
// What people do, and how often.
const mix = [
  { name: "portal home", weight: 15, run: () => get("/") },
  { name: "events list", weight: 15, run: () => get("/events") },
  { name: "event page", weight: 15, run: () => get(pick(eventPaths)) },
  { name: "programme page", weight: 8, run: () => get(pick(programmePaths)) },
  { name: "volunteer profile", weight: 15, run: () => get("/me", pick(sessions.volunteers)) },
  { name: "team events", weight: 8, run: () => get("/team/events", sessions.admin) },
  { name: "roster", weight: 8, run: () => get(`${pick(teamEvents)}/roster`, sessions.admin) },
  { name: "team programme", weight: 4, run: () => get(pick(teamProgrammes), sessions.admin) },
  { name: "session sheet", weight: 4, run: () => get(pick(sessionSheets), sessions.admin) },
  { name: "programme members", weight: 3, run: () => get(`${pick(teamProgrammes)}/members`, sessions.admin) },
  { name: "volunteer search", weight: 7, run: () => get(`/team/volunteers?q=${String(Math.floor(Math.random() * 9999)).padStart(5, "0")}`, sessions.admin) },
  { name: "reports", weight: 5, run: () => get("/team/reports", sessions.admin) },
  { name: "volunteer list", weight: 5, run: () => get("/team/volunteers", sessions.admin) },
];
const total = mix.reduce((n, m) => n + m.weight, 0);
const choose = () => {
  let r = Math.random() * total;
  for (const m of mix) if ((r -= m.weight) < 0) return m;
  return mix[0];
};

const results = new Map(mix.map((m) => [m.name, []]));
const errors = [];
const until = Date.now() + seconds * 1000;
await Promise.all(
  Array.from({ length: concurrency }, async () => {
    while (Date.now() < until) {
      const m = choose();
      try {
        const r = await m.run();
        if (r.status >= 400) errors.push(`${m.name}: ${r.status}`);
        results.get(m.name).push(r.ms);
      } catch (e) {
        errors.push(`${m.name}: ${e.message}`);
      }
    }
  }),
);

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
};
const all = [...results.values()].flat();
console.log(`${all.length} requests in ${seconds} s from ${concurrency} at once (${Math.round(all.length / seconds)}/s), ${errors.length} errors`);
console.log("route".padEnd(20), "count".padStart(6), "p50 ms".padStart(8), "p95 ms".padStart(8), "max ms".padStart(8));
for (const [name, xs] of results) console.log(name.padEnd(20), String(xs.length).padStart(6), pct(xs, 50).toFixed(0).padStart(8), pct(xs, 95).toFixed(0).padStart(8), Math.max(...xs).toFixed(0).padStart(8));
const p95 = pct(all, 95);
console.log(`Overall p95: ${p95.toFixed(0)} ms (QLT-3 needs under 1000 ms)`);
if (errors.length) console.log("First errors:", errors.slice(0, 5));
process.exit(p95 < 1000 && errors.length === 0 ? 0 : 1);
