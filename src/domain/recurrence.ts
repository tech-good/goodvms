// PRG-2: programme schedules as iCalendar (RFC 5545) recurrence rules, the
// subset the specification needs: daily, weekly on chosen days, and monthly
// on a date or on a weekday of the month, each every N days, weeks or
// months, ending on a date or after a number of sessions.
//
// Rules are expanded on local calendar dates (YYYY-MM-DD). Each date is
// then turned into an instant with the programme's local start time, in
// the organisation's time zone (toInstant), so a session at 09:00 stays at
// 09:00 across daylight-saving changes.

export const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type Schedule =
  | { repeat: "once" }
  | { repeat: "daily"; interval: number; end: End }
  | { repeat: "weekly"; interval: number; days: Weekday[]; end: End }
  | { repeat: "monthly-date"; interval: number; end: End }
  /** On the start date's weekday: its nth in the month (as on the start date), or the last. */
  | { repeat: "monthly-weekday"; interval: number; last: boolean; end: End };

/** A schedule ends on a local date (inclusive) or after a number of sessions. */
export type End = { until: string } | { count: number };

/** Sessions are never generated past this many, whatever the rule says. */
export const MAX_SESSIONS = 1000;

// ---- calendar arithmetic on local dates ------------------------------------

/** Days since 1970-01-01 for a local date; calendar maths only, no time zone. */
function dayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

function fromDayNumber(n: number): string {
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return fromDayNumber(dayNumber(date) + days);
}

/** 0 for Monday to 6 for Sunday (ISO 8601). */
export function weekdayIndex(date: string): number {
  return (new Date(dayNumber(date) * 86_400_000).getUTCDay() + 6) % 7;
}

export function weekdayOf(date: string): Weekday {
  return WEEKDAYS[weekdayIndex(date)]!;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function ymd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Which of its weekday the date is in its month: 1 to 5, or -1 when it's the last. */
export function weekdayOrdinal(date: string): { nth: number; last: boolean } {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return { nth: Math.ceil(d / 7), last: d + 7 > daysInMonth(y, m) };
}

// ---- RRULE text ---------------------------------------------------------------

/**
 * The RFC 5545 RRULE for a schedule starting on `start`. Monthly-by-weekday
 * takes its weekday and ordinal from the start date, such as 2SA for the
 * second Saturday, or -1SA for the last.
 */
export function toRRule(schedule: Schedule, start: string): string | null {
  if (schedule.repeat === "once") return null;
  const parts: string[] = [];
  const end = (e: End) => ("until" in e ? `UNTIL=${e.until.replaceAll("-", "")}` : `COUNT=${e.count}`);
  switch (schedule.repeat) {
    case "daily":
      parts.push("FREQ=DAILY");
      break;
    case "weekly":
      parts.push("FREQ=WEEKLY", `BYDAY=${sortDays(schedule.days).join(",")}`, "WKST=MO");
      break;
    case "monthly-date":
      parts.push("FREQ=MONTHLY", `BYMONTHDAY=${Number(start.slice(8, 10))}`);
      break;
    case "monthly-weekday": {
      parts.push("FREQ=MONTHLY", `BYDAY=${schedule.last ? -1 : weekdayOrdinal(start).nth}${weekdayOf(start)}`);
      break;
    }
  }
  if (schedule.interval > 1) parts.splice(1, 0, `INTERVAL=${schedule.interval}`);
  parts.push(end(schedule.end));
  return parts.join(";");
}

/** Reads back an RRULE this module wrote. Anything else is refused. */
export function parseRRule(rule: string | null, start: string): Schedule {
  if (!rule) return { repeat: "once" };
  const fields = new Map(rule.split(";").map((p) => p.split("=") as [string, string]));
  const interval = Number(fields.get("INTERVAL") ?? 1);
  const until = fields.get("UNTIL");
  const count = fields.get("COUNT");
  const end: End = until ? { until: `${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6, 8)}` } : { count: Number(count) };
  if (!until && !count) throw new Error("A schedule must end.");
  const freq = fields.get("FREQ");
  if (freq === "DAILY") return { repeat: "daily", interval, end };
  if (freq === "WEEKLY") return { repeat: "weekly", interval, days: (fields.get("BYDAY") ?? weekdayOf(start)).split(",") as Weekday[], end };
  if (freq === "MONTHLY" && fields.has("BYMONTHDAY")) return { repeat: "monthly-date", interval, end };
  if (freq === "MONTHLY" && fields.has("BYDAY")) return { repeat: "monthly-weekday", interval, last: fields.get("BYDAY")!.startsWith("-1"), end };
  throw new Error(`Unsupported rule: ${rule}`);
}

export function sortDays(days: readonly Weekday[]): Weekday[] {
  return [...new Set(days)].sort((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b));
}

// ---- expansion ----------------------------------------------------------------

/**
 * The local dates of a schedule's sessions, from `start`, in order, up to
 * and including `horizon` (a local date). COUNT counts from the first
 * session, so a rule ending after 10 sessions gives 10 dates in total even
 * when the horizon is later.
 */
export function occurrences(schedule: Schedule, start: string, horizon: string): string[] {
  if (schedule.repeat === "once") return start <= horizon ? [start] : [];
  const limit = "count" in schedule.end ? Math.min(schedule.end.count, MAX_SESSIONS) : MAX_SESSIONS;
  const last = "until" in schedule.end && schedule.end.until < horizon ? schedule.end.until : horizon;
  const out: string[] = [];
  const push = (date: string) => {
    if (date < start || date > last || out.length >= limit) return false;
    out.push(date);
    return true;
  };
  const step = Math.max(1, schedule.interval);

  if (schedule.repeat === "daily") {
    for (let d = start; d <= last && out.length < limit; d = addDays(d, step)) push(d);
    return out;
  }

  if (schedule.repeat === "weekly") {
    const days = sortDays(schedule.days.length ? schedule.days : [weekdayOf(start)]).map((w) => WEEKDAYS.indexOf(w));
    // Weeks start on Monday (WKST=MO); the interval counts from the start's week.
    for (let monday = addDays(start, -weekdayIndex(start)); monday <= last && out.length < limit; monday = addDays(monday, 7 * step)) {
      for (const i of days) push(addDays(monday, i));
    }
    return out;
  }

  const [y0, m0] = start.split("-").map(Number) as [number, number];
  const { nth } = weekdayOrdinal(start);
  const lastWeekday = schedule.repeat === "monthly-weekday" && schedule.last;
  const weekday = weekdayIndex(start);
  const day = Number(start.slice(8, 10));
  for (let k = 0; out.length < limit; k += step) {
    const month0 = m0 - 1 + k;
    const year = y0 + Math.floor(month0 / 12);
    const month = (month0 % 12) + 1;
    if (ymd(year, month, 1) > last) break;
    if (schedule.repeat === "monthly-date") {
      // Months without that date are skipped, as RFC 5545 says.
      if (day <= daysInMonth(year, month)) push(ymd(year, month, day));
      continue;
    }
    const first = ymd(year, month, 1);
    const firstMatch = 1 + ((weekday - weekdayIndex(first) + 7) % 7);
    let date = firstMatch + 7 * (nth - 1);
    if (lastWeekday) {
      date = firstMatch;
      while (date + 7 <= daysInMonth(year, month)) date += 7;
    }
    // A month without a fifth such weekday is skipped.
    if (date <= daysInMonth(year, month)) push(ymd(year, month, date));
  }
  return out;
}

// ---- in words, for emails and pages -------------------------------------------

const DAY_NAMES: Record<Weekday, string> = { MO: "Monday", TU: "Tuesday", WE: "Wednesday", TH: "Thursday", FR: "Friday", SA: "Saturday", SU: "Sunday" };
const ORDINALS = ["first", "second", "third", "fourth", "fifth"];

function list(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function longDate(date: string, locale: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(locale, { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * "Every week on Tuesday and Thursday, 09:00–12:00, from 5 January 2027
 * until 30 June 2027 (Asia/Singapore)". English, like the MVP's emails
 * (EML-2); the interface follows with the other languages (I18N-5).
 */
export function describeSchedule(
  p: { schedule: Schedule; startDate: string; startTime: string; endTime: string; timeZone: string },
  locale = "en-GB",
): string {
  const { schedule: s, startDate } = p;
  const times = `${p.startTime}–${p.endTime}`;
  if (s.repeat === "once") return `${longDate(startDate, locale)}, ${times} (${p.timeZone})`;
  const every = (unit: string) => (s.interval > 1 ? `Every ${s.interval} ${unit}s` : `Every ${unit}`);
  let what: string;
  if (s.repeat === "daily") what = every("day");
  else if (s.repeat === "weekly") what = `${every("week")} on ${list(sortDays(s.days).map((d) => DAY_NAMES[d]))}`;
  else if (s.repeat === "monthly-date") what = `${every("month")} on day ${Number(startDate.slice(8, 10))}`;
  else what = `${every("month")} on the ${s.last ? "last" : ORDINALS[weekdayOrdinal(startDate).nth - 1]} ${DAY_NAMES[weekdayOf(startDate)]}`;
  const end = "until" in s.end ? ` until ${longDate(s.end.until, locale)}` : `, ${s.end.count} sessions`;
  return `${what}, ${times}, from ${longDate(startDate, locale)}${end} (${p.timeZone})`;
}
